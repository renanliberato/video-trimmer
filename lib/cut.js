(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CutUtils = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const VIDEO_EXTENSIONS = [
    '.mp4', '.m4v', '.mov', '.mkv', '.webm', '.avi',
    '.mpg', '.mpeg', '.ts', '.m2ts', '.wmv', '.flv', '.3gp'
  ];

  const MP4_LIKE = /\.(mp4|m4v|mov)$/i;

  function extensionOf(filePath) {
    const match = /\.([a-z0-9]+)$/i.exec(String(filePath || ''));
    return match ? `.${match[1].toLowerCase()}` : '';
  }

  function isVideoFile(filePath) {
    return VIDEO_EXTENSIONS.includes(extensionOf(filePath));
  }

  function sanitizeBaseName(input) {
    const raw = String(input == null ? '' : input).trim();
    const withoutExtension = raw.replace(
      /\.(mp4|m4v|mov|mkv|webm|avi|mpg|mpeg|ts|m2ts|wmv|flv|3gp)$/i,
      ''
    );
    const cleaned = withoutExtension
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^[.\s]+/, '')
      .replace(/[.\s]+$/, '');
    return cleaned.slice(0, 120) || 'clip';
  }

  function leftPad(value, size) {
    return String(value).padStart(size, '0');
  }

  function formatClock(seconds) {
    const totalMs = Math.round(Math.max(0, Number(seconds) || 0) * 1000);
    const hours = Math.floor(totalMs / 3600000);
    const minutes = Math.floor((totalMs % 3600000) / 60000);
    const secs = Math.floor((totalMs % 60000) / 1000);
    const millis = totalMs % 1000;
    const secsText = `${leftPad(secs, 2)}.${leftPad(millis, 3)}`;
    return hours > 0
      ? `${hours}:${leftPad(minutes, 2)}:${secsText}`
      : `${minutes}:${secsText}`;
  }

  function parseClock(input) {
    const text = String(input == null ? '' : input).trim().replace(',', '.');
    if (!text) return null;
    const parts = text.split(':');
    if (parts.length > 3) return null;
    let total = 0;
    for (const part of parts) {
      if (!/^\d+(\.\d+)?$/.test(part)) return null;
      total = total * 60 + Number(part);
    }
    return Number.isFinite(total) ? total : null;
  }

  function formatStamp(seconds) {
    const totalMs = Math.round(Math.max(0, Number(seconds) || 0) * 1000);
    const hours = Math.floor(totalMs / 3600000);
    const minutes = Math.floor((totalMs % 3600000) / 60000);
    const secs = Math.floor((totalMs % 60000) / 1000);
    const millis = totalMs % 1000;
    return hours > 0
      ? `${hours}h${leftPad(minutes, 2)}m${leftPad(secs, 2)}s${leftPad(millis, 3)}`
      : `${minutes}m${leftPad(secs, 2)}s${leftPad(millis, 3)}`;
  }

  function trimNumber(value) {
    return String(Math.round((Number(value) || 0) * 1000) / 1000);
  }

  function buildCutArgs({ input, output, start, end, fastCopy = false }) {
    const begin = Math.max(0, Number(start) || 0);
    const finish = Math.max(begin, Number(end) || 0);
    const duration = Math.max(0, finish - begin);
    const args = [
      '-hide_banner',
      '-loglevel', 'error',
      '-nostdin',
      '-y',
      '-ss', trimNumber(begin),
      '-i', input,
      '-t', trimNumber(duration)
    ];

    if (fastCopy) {
      args.push(
        '-map', '0:v:0',
        '-map', '0:a?',
        '-c', 'copy',
        '-avoid_negative_ts', 'make_zero'
      );
    } else {
      args.push(
        '-map', '0:v:0',
        '-map', '0:a?',
        '-sn',
        '-dn',
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '20',
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac',
        '-b:a', '192k'
      );
    }

    if (MP4_LIKE.test(output)) args.push('-movflags', '+faststart');
    args.push('-progress', 'pipe:1', '-nostats', output);
    return args;
  }

  function resolveOnPath(binaryName) {
    const isNode = typeof process !== 'undefined' && process.versions && process.versions.node;
    if (!isNode) return null;
    const fs = require('node:fs');
    const path = require('node:path');
    const fromEnv = process.env[`${binaryName.toUpperCase()}_PATH`];
    if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
    for (const dir of ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin']) {
      const candidate = path.join(dir, binaryName);
      if (fs.existsSync(candidate)) return candidate;
    }
    return null;
  }

  async function uniqueOutputPath(folder, baseName, extension) {
    const fsp = require('node:fs/promises');
    const path = require('node:path');
    const cleanBase = sanitizeBaseName(baseName);
    const ext = String(extension || '.mp4').startsWith('.')
      ? String(extension)
      : `.${extension}`;
    let candidate = path.join(folder, `${cleanBase}${ext}`);
    let attempt = 2;
    for (;;) {
      try {
        await fsp.access(candidate);
      } catch {
        return candidate;
      }
      candidate = path.join(folder, `${cleanBase} (${attempt})${ext}`);
      attempt += 1;
    }
  }

  return {
    VIDEO_EXTENSIONS,
    extensionOf,
    isVideoFile,
    sanitizeBaseName,
    formatClock,
    parseClock,
    formatStamp,
    buildCutArgs,
    uniqueOutputPath,
    resolveOnPath
  };
});
