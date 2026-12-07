const { app, BrowserWindow, dialog, ipcMain, protocol, shell } = require('electron');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { Readable } = require('node:stream');
const { randomUUID } = require('node:crypto');
const {
  VIDEO_EXTENSIONS,
  isVideoFile,
  buildCutArgs,
  sanitizeBaseName,
  formatStamp,
  uniqueOutputPath,
  resolveOnPath
} = require('./lib/cut');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'clipfile',
    privileges: {
      standard: true,
      secure: true,
      stream: true,
      supportFetchAPI: true,
      corsEnabled: true,
      bypassCSP: true
    }
  }
]);

const MIME_TYPES = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.avi': 'video/x-msvideo',
  '.mpg': 'video/mpeg',
  '.mpeg': 'video/mpeg',
  '.ts': 'video/mp2t',
  '.m2ts': 'video/mp2t',
  '.wmv': 'video/x-ms-wmv',
  '.flv': 'video/x-flv',
  '.3gp': 'video/3gpp'
};

const mediaFiles = new Map();
let mainWindow = null;
let activeExport = null;
let ffmpegOk = false;

const FFMPEG = resolveOnPath('ffmpeg') || 'ffmpeg';
const FFPROBE = resolveOnPath('ffprobe') || 'ffprobe';

function binaryWorks(binary) {
  try {
    execFileSync(binary, ['-version'], { timeout: 5000, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function defaultFolder() {
  return path.join(app.getPath('videos'), 'Video Cutter');
}

function configPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

async function readConfig() {
  try {
    const raw = await fsp.readFile(configPath(), 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function writeConfig(patch) {
  const current = await readConfig();
  const next = { ...current, ...patch };
  await fsp.mkdir(path.dirname(configPath()), { recursive: true });
  await fsp.writeFile(configPath(), JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function probeVideo(filePath) {
  return new Promise((resolve) => {
    let output = '';
    let child;
    try {
      child = spawn(FFPROBE, [
        '-v', 'error',
        '-select_streams', 'v:0',
        '-show_entries', 'stream=width,height,codec_name,avg_frame_rate:format=duration',
        '-of', 'json',
        filePath
      ]);
    } catch {
      resolve(null);
      return;
    }
    child.stdout.on('data', (chunk) => {
      output += chunk;
    });
    child.on('error', () => resolve(null));
    child.on('close', (code) => {
      if (code !== 0) {
        resolve(null);
        return;
      }
      try {
        const data = JSON.parse(output);
        const stream = (data.streams || [])[0] || {};
        const duration = Number(data.format && data.format.duration) || 0;
        resolve({
          duration,
          width: Number(stream.width) || 0,
          height: Number(stream.height) || 0,
          codec: stream.codec_name || '',
          fps: stream.avg_frame_rate || ''
        });
      } catch {
        resolve(null);
      }
    });
  });
}

function isInsideMedia(id) {
  return mediaFiles.has(id);
}

function publicMedia(id) {
  const entry = mediaFiles.get(id);
  if (!entry) return null;
  const meta = entry.meta || {};
  return {
    id,
    name: entry.name,
    url: `clipfile://media/${id}`,
    duration: Number(meta.duration) || 0,
    width: Number(meta.width) || 0,
    height: Number(meta.height) || 0,
    size: entry.size
  };
}

function mimeFor(filePath) {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function sendProgress(sender, data) {
  if (!sender || sender.isDestroyed()) return;
  sender.send('export-progress', data);
}

function friendlySpawnError(error) {
  if (error && (error.code === 'ENOENT' || /ENOENT/.test(String(error.message)))) {
    return 'ffmpeg não encontrado. Instale com "brew install ffmpeg".';
  }
  return error && error.message ? error.message : String(error);
}

function describeFfmpegError(stderr, code) {
  const lines = String(stderr || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const match = lines
    .reverse()
    .find((line) => /error|invalid|failed|unknown|not found|no such/i.test(line));
  return (match || lines[0] || `ffmpeg falhou (código ${code}).`).slice(0, 400);
}

function cutOne({ entry, output, start, end, fastCopy, job, sender, index }) {
  return new Promise((resolve) => {
    const args = buildCutArgs({ input: entry.path, output, start, end, fastCopy });
    const duration = Math.max(0.001, end - start);
    let child;
    try {
      child = spawn(FFMPEG, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      resolve({ ok: false, error: friendlySpawnError(error) });
      return;
    }

    job.child = child;
    let settled = false;
    let stderr = '';
    let buffer = '';

    const finish = (result) => {
      if (settled) return;
      settled = true;
      job.child = null;
      resolve(result);
    };

    child.on('error', (error) => finish({ ok: false, error: friendlySpawnError(error) }));

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        const at = line.indexOf('=');
        if (at === -1) continue;
        const key = line.slice(0, at);
        if (key !== 'out_time_us' && key !== 'out_time_ms') continue;
        const micros = Number(line.slice(at + 1));
        if (!Number.isFinite(micros) || micros < 0) continue;
        const percent = clamp((micros / 1e6 / duration) * 100, 0, 99.5);
        sendProgress(sender, { index, status: 'progress', percent });
      }
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-6000);
    });

    child.on('close', async (code, signal) => {
      if (job.canceled || signal) {
        await fsp.rm(output, { force: true }).catch(() => {});
        finish({ ok: false, canceled: true });
        return;
      }
      if (code !== 0) {
        await fsp.rm(output, { force: true }).catch(() => {});
        finish({ ok: false, error: describeFfmpegError(stderr, code) });
        return;
      }
      finish({ ok: true, output });
    });
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1160,
    height: 840,
    minWidth: 820,
    minHeight: 580,
    backgroundColor: '#0b0d10',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 20 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadFile('index.html');

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  ffmpegOk = binaryWorks(FFMPEG);

  protocol.handle('clipfile', async (request) => {
    try {
      const url = new URL(request.url);
      if (url.host !== 'media') {
        return new Response('Not found', { status: 404 });
      }
      const id = url.pathname.replace(/^\//, '');
      const entry = mediaFiles.get(id);
      if (!entry) {
        return new Response('Not found', { status: 404 });
      }

      const stat = await fsp.stat(entry.path);
      const total = stat.size;
      const headers = {
        'content-type': mimeFor(entry.path),
        'accept-ranges': 'bytes',
        'cache-control': 'no-store'
      };

      if (request.method === 'HEAD') {
        return new Response(null, {
          status: 200,
          headers: { ...headers, 'content-length': String(total) }
        });
      }

      const range = request.headers.get('range');
      if (!range) {
        const stream = fs.createReadStream(entry.path);
        stream.on('error', () => {});
        return new Response(Readable.toWeb(stream), {
          status: 200,
          headers: { ...headers, 'content-length': String(total) }
        });
      }

      const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (!match) {
        return new Response('Bad range', {
          status: 416,
          headers: { 'content-range': `bytes */${total}` }
        });
      }

      let start = match[1] === '' ? null : Number(match[1]);
      let end = match[2] === '' ? null : Number(match[2]);

      if (start === null) {
        const length = end === null ? total : end;
        start = Math.max(0, total - length);
        end = total - 1;
      } else {
        end = end === null ? total - 1 : Math.min(end, total - 1);
      }

      if (start >= total || start > end || end < 0) {
        return new Response('Range not satisfiable', {
          status: 416,
          headers: { 'content-range': `bytes */${total}` }
        });
      }

      const stream = fs.createReadStream(entry.path, { start, end });
      stream.on('error', () => {});
      return new Response(Readable.toWeb(stream), {
        status: 206,
        headers: {
          ...headers,
          'content-length': String(end - start + 1),
          'content-range': `bytes ${start}-${end}/${total}`
        }
      });
    } catch (error) {
      return new Response(String((error && error.message) || error), { status: 500 });
    }
  });

  createWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

ipcMain.handle('get-config', async () => {
  const config = await readConfig();
  return {
    folder: typeof config.folder === 'string' && config.folder ? config.folder : defaultFolder(),
    fastCopy: Boolean(config.fastCopy),
    ffmpegOk
  };
});

ipcMain.handle('save-config', async (_event, patch) => {
  if (!patch || typeof patch !== 'object') return readConfig();
  const safe = {};
  if (typeof patch.folder === 'string') safe.folder = patch.folder;
  if (typeof patch.fastCopy === 'boolean') safe.fastCopy = patch.fastCopy;
  return writeConfig(safe);
});

ipcMain.handle('choose-folder', async (event) => {
  const config = await readConfig();
  const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
    title: 'Escolha a pasta de destino',
    defaultPath: (typeof config.folder === 'string' && config.folder) || defaultFolder(),
    buttonLabel: 'Usar esta pasta',
    properties: ['openDirectory', 'createDirectory']
  });
  if (result.canceled || !result.filePaths[0]) return null;
  await writeConfig({ folder: result.filePaths[0] });
  return result.filePaths[0];
});

ipcMain.handle('add-files', async (event) => {
  const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
    title: 'Adicionar vídeos',
    buttonLabel: 'Adicionar',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Vídeos', extensions: VIDEO_EXTENSIONS.map((ext) => ext.slice(1)) },
      { name: 'Todos os arquivos', extensions: ['*'] }
    ]
  });
  if (result.canceled) return [];
  return result.filePaths;
});

ipcMain.handle('register-media', async (_event, filePath) => {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new Error('Caminho de arquivo inválido.');
  }
  const absolute = path.resolve(filePath);
  const stat = await fsp.stat(absolute).catch(() => null);
  if (!stat || !stat.isFile()) {
    throw new Error(`Arquivo não encontrado: ${path.basename(absolute)}`);
  }
  if (!isVideoFile(absolute)) {
    throw new Error(`Não parece ser um vídeo: ${path.basename(absolute)}`);
  }

  for (const [id, entry] of mediaFiles) {
    if (
      entry.path === absolute &&
      entry.size === stat.size &&
      entry.mtimeMs === stat.mtimeMs
    ) {
      return publicMedia(id);
    }
  }

  const meta = await probeVideo(absolute).catch(() => null);
  const id = randomUUID();
  mediaFiles.set(id, {
    path: absolute,
    name: path.basename(absolute),
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    meta
  });
  return publicMedia(id);
});

ipcMain.handle('export-clips', async (event, payload) => {
  if (activeExport) {
    throw new Error('Já existe uma exportação em andamento.');
  }

  const clips = Array.isArray(payload && payload.clips) ? payload.clips : [];
  const folder = typeof (payload && payload.folder) === 'string' ? payload.folder.trim() : '';
  const fastCopy = Boolean(payload && payload.fastCopy);

  if (!clips.length) throw new Error('Adicione pelo menos um vídeo antes de exportar.');
  if (!folder) throw new Error('Escolha uma pasta de destino.');
  if (!ffmpegOk) throw new Error('ffmpeg não encontrado. Instale com "brew install ffmpeg".');

  await fsp.mkdir(folder, { recursive: true });
  await writeConfig({ folder, fastCopy });

  const job = { canceled: false, child: null };
  activeExport = job;
  const results = [];
  const sender = event.sender;

  try {
    for (let index = 0; index < clips.length; index += 1) {
      if (job.canceled) {
        results.push({ ok: false, canceled: true });
        sendProgress(sender, { index, status: 'canceled' });
        continue;
      }

      const clip = clips[index] || {};
      const entry = isInsideMedia(clip.id) ? mediaFiles.get(clip.id) : null;
      if (!entry) {
        const error = 'Vídeo não encontrado.';
        results.push({ ok: false, error });
        sendProgress(sender, { index, status: 'error', error });
        continue;
      }

      const limit = Number(entry.meta && entry.meta.duration) > 0
        ? Number(entry.meta.duration)
        : Number(clip.end) || 0;
      const start = clamp(Number(clip.start) || 0, 0, Math.max(0, limit - 0.05));
      const end = clamp(Number(clip.end) || 0, 0, limit);

      if (!(end - start >= 0.05)) {
        const error = 'Intervalo muito curto para exportar.';
        results.push({ ok: false, error });
        sendProgress(sender, { index, status: 'error', error });
        continue;
      }

      const extension = fastCopy
        ? path.extname(entry.name).toLowerCase() || '.mp4'
        : '.mp4';
      const fallbackName = `${path.parse(entry.name).name} ${formatStamp(start)}-${formatStamp(end)}`;
      const baseName = sanitizeBaseName(clip.name || fallbackName);
      const output = await uniqueOutputPath(folder, baseName, extension);

      sendProgress(sender, { index, status: 'start', output });
      const result = await cutOne({
        entry,
        output,
        start,
        end,
        fastCopy,
        job,
        sender,
        index
      });
      results.push(result);
      sendProgress(sender, {
        index,
        status: result.ok ? 'done' : result.canceled ? 'canceled' : 'error',
        output: result.ok ? output : undefined,
        error: result.error
      });
    }
  } finally {
    activeExport = null;
  }

  return {
    folder,
    results,
    canceled: results.some((result) => result.canceled)
  };
});

ipcMain.handle('cancel-export', () => {
  if (!activeExport) return false;
  activeExport.canceled = true;
  if (activeExport.child) {
    try {
      activeExport.child.kill('SIGKILL');
    } catch {
      /* the process may have already exited */
    }
  }
  return true;
});

ipcMain.handle('reveal', async (_event, target) => {
  if (typeof target !== 'string' || !target) return false;
  try {
    const stat = await fsp.stat(target);
    if (stat.isDirectory()) {
      await shell.openPath(target);
    } else {
      shell.showItemInFolder(target);
    }
    return true;
  } catch {
    return false;
  }
});
