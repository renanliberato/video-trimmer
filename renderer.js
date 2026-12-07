const { formatClock, parseClock, isVideoFile, sanitizeBaseName, extensionOf } = window.CutUtils;
const api = window.videoCutter;

const MIN_CLIP = 0.1;

const CARD_TEMPLATE = `
  <div class="preview">
    <video preload="metadata" playsinline></video>
    <div class="preview-meta"><span class="meta-res"></span><span class="meta-dur"></span></div>
  </div>
  <div class="body">
    <div class="clip-head">
      <div class="clip-titles">
        <h3 class="source"></h3>
        <p class="source-info"></p>
      </div>
      <button class="icon remove" type="button" title="Remover vídeo">&#10005;</button>
    </div>
    <div class="timeline">
      <div class="track">
        <div class="selection"></div>
        <div class="playhead"></div>
        <button class="handle handle-start" type="button" aria-label="Ponto de início"></button>
        <button class="handle handle-end" type="button" aria-label="Ponto de fim"></button>
      </div>
      <div class="timeline-meta">
        <span class="tl-start">0:00.000</span>
        <span class="tl-length"></span>
        <span class="tl-end">0:00.000</span>
      </div>
    </div>
    <div class="fields">
      <label class="field">
        <span>Início</span>
        <input class="time time-start" type="text" spellcheck="false" />
      </label>
      <button class="mini use-start" type="button" title="Usar o tempo atual do vídeo">usar atual</button>
      <label class="field">
        <span>Fim</span>
        <input class="time time-end" type="text" spellcheck="false" />
      </label>
      <button class="mini use-end" type="button" title="Usar o tempo atual do vídeo">usar atual</button>
      <label class="field field-name">
        <span>Nome do arquivo</span>
        <div class="name-wrap">
          <input class="name" type="text" spellcheck="false" />
          <span class="ext">.mp4</span>
        </div>
      </label>
    </div>
    <div class="clip-progress" hidden>
      <div class="bar"><div class="fill"></div></div>
      <span class="pct">0%</span>
    </div>
    <p class="clip-status"></p>
  </div>
`;

const state = {
  clips: [],
  folder: '',
  fastCopy: false,
  exporting: false,
  queue: [],
  lastExportFolder: ''
};

let clipSeq = 0;
let dragDepth = 0;

const els = {
  add: document.getElementById('add'),
  addEmpty: document.getElementById('add-empty'),
  export: document.getElementById('export'),
  cancel: document.getElementById('cancel'),
  reveal: document.getElementById('reveal'),
  chooseFolder: document.getElementById('choose-folder'),
  folderName: document.getElementById('folder-name'),
  fastCopy: document.getElementById('fast-copy'),
  empty: document.getElementById('empty'),
  clips: document.getElementById('clips'),
  status: document.getElementById('status'),
  overall: document.getElementById('overall'),
  overallBar: document.querySelector('#overall .overall-bar'),
  overlay: document.getElementById('drop-overlay'),
  toasts: document.getElementById('toasts'),
  banner: document.getElementById('banner')
};

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function clamp01(value) {
  return clamp(Number(value) || 0, 0, 1);
}

function baseName(filePath) {
  return String(filePath || '').split(/[\\/]/).pop() || filePath;
}

function defaultClipName(sourceName) {
  return sanitizeBaseName(String(sourceName || '').replace(/\.[a-z0-9]+$/i, ''));
}

function toast(message, kind = 'info') {
  const node = document.createElement('div');
  node.className = `toast ${kind}`;
  node.textContent = message;
  els.toasts.appendChild(node);
  while (els.toasts.children.length > 4) els.toasts.firstElementChild.remove();
  setTimeout(() => {
    node.classList.add('out');
    setTimeout(() => node.remove(), 240);
  }, 4200);
}

function setClipStatus(clip, text, kind = '') {
  clip.el.status.textContent = text;
  clip.el.status.className = `clip-status${kind ? ` ${kind}` : ''}`;
}

function setProgress(clip, percent) {
  clip.percent = clamp(percent, 0, 100);
  clip.el.progress.hidden = false;
  clip.el.fill.style.width = `${clip.percent}%`;
  clip.el.pct.textContent = `${Math.round(clip.percent)}%`;
}

function updateExtensionLabel(clip) {
  const extension = state.fastCopy ? extensionOf(clip.media.name) || '.mp4' : '.mp4';
  clip.el.ext.textContent = extension;
}

function createClip(media) {
  const card = document.createElement('article');
  card.className = 'clip';
  card.innerHTML = CARD_TEMPLATE;

  const clip = {
    key: `clip-${++clipSeq}`,
    media,
    duration: Number(media.duration) > 0 ? Number(media.duration) : 0,
    start: 0,
    end: Number(media.duration) > 0 ? Number(media.duration) : 0,
    name: defaultClipName(media.name),
    percent: 0,
    el: {}
  };

  const query = (selector) => card.querySelector(selector);
  clip.el = {
    card,
    video: query('video'),
    metaRes: query('.meta-res'),
    metaDur: query('.meta-dur'),
    source: query('.source'),
    sourceInfo: query('.source-info'),
    remove: query('.remove'),
    track: query('.track'),
    selection: query('.selection'),
    playhead: query('.playhead'),
    handleStart: query('.handle-start'),
    handleEnd: query('.handle-end'),
    tlStart: query('.tl-start'),
    tlLength: query('.tl-length'),
    tlEnd: query('.tl-end'),
    timeStart: query('.time-start'),
    timeEnd: query('.time-end'),
    useStart: query('.use-start'),
    useEnd: query('.use-end'),
    name: query('.name'),
    ext: query('.ext'),
    progress: query('.clip-progress'),
    fill: query('.clip-progress .fill'),
    pct: query('.clip-progress .pct'),
    status: query('.clip-status')
  };

  clip.el.source.textContent = media.name;
  clip.el.source.title = media.name;

  const extension = extensionOf(media.name);
  clip.el.metaRes.textContent = media.width && media.height
    ? `${media.width}×${media.height}`
    : extension.replace('.', '').toUpperCase() || 'vídeo';
  clip.el.metaDur.textContent = clip.duration ? formatClock(clip.duration) : '--:--';
  clip.el.name.value = clip.name;
  updateExtensionLabel(clip);

  const video = clip.el.video;
  video.src = media.url;
  video.addEventListener('loadedmetadata', () => {
    const duration = Number(video.duration);
    if (Number.isFinite(duration) && duration > 0) {
      const hasDuration = clip.duration > 0;
      clip.duration = duration;
      if (!hasDuration) clip.end = duration;
      clip.end = Math.min(clip.end, duration);
      if (clip.end - clip.start < MIN_CLIP) {
        clip.start = Math.max(0, clip.end - MIN_CLIP);
      }
      clip.el.metaDur.textContent = formatClock(duration);
      refreshClip(clip);
    }
    const target = Math.max(0, Math.min(clip.start + 0.5, clip.duration - 0.05));
    if (target > 0) {
      try {
        video.currentTime = target;
      } catch {
        /* seeking can fail while the decoder is still warming up */
      }
    }
  }, { once: true });
  video.addEventListener('timeupdate', () => updatePlayhead(clip));
  video.addEventListener('seeked', () => updatePlayhead(clip));
  video.addEventListener('error', () => {
    if (video.error) toast(`Não foi possível carregar ${media.name}.`, 'error');
  });

  clip.el.remove.addEventListener('click', () => removeClip(clip));
  clip.el.track.addEventListener('pointerdown', (event) => {
    if (event.target.closest('.handle')) return;
    const rect = clip.el.track.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = clamp01((event.clientX - rect.left) / rect.width);
    seekVideo(clip, ratio * clip.duration);
  });

  wireHandleDrag(clip, 'start');
  wireHandleDrag(clip, 'end');

  bindTimeInput(clip, clip.el.timeStart, (value) => {
    setStart(clip, value);
  });
  bindTimeInput(clip, clip.el.timeEnd, (value) => {
    setEnd(clip, value);
  });

  clip.el.useStart.addEventListener('click', () => {
    setStart(clip, clip.el.video.currentTime);
    seekVideo(clip, clip.start);
  });
  clip.el.useEnd.addEventListener('click', () => {
    setEnd(clip, clip.el.video.currentTime);
    seekVideo(clip, Math.max(0, clip.end - 0.04));
  });

  clip.el.name.addEventListener('input', () => {
    clip.name = clip.el.name.value;
  });

  setClipStatus(clip, '');
  refreshClip(clip);
  els.clips.appendChild(card);
  return clip;
}

function bindTimeInput(clip, input, apply) {
  input.addEventListener('focus', () => input.select());
  input.addEventListener('change', () => {
    const value = parseClock(input.value);
    if (value === null) {
      toast('Tempo inválido. Use mm:ss.mmm ou segundos.', 'error');
      refreshClip(clip);
      return;
    }
    apply(value);
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') input.blur();
    if (event.key === 'Escape') {
      refreshClip(clip);
      input.blur();
    }
  });
}

function wireHandleDrag(clip, which) {
  const handle = which === 'start' ? clip.el.handleStart : clip.el.handleEnd;
  handle.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    event.stopPropagation();
    handle.setPointerCapture(event.pointerId);

    let frame = 0;
    let pendingTime = null;

    const onMove = (moveEvent) => {
      const rect = clip.el.track.getBoundingClientRect();
      if (!rect.width) return;
      const ratio = clamp01((moveEvent.clientX - rect.left) / rect.width);
      const time = ratio * (clip.duration || 0);
      if (which === 'start') {
        setStart(clip, time);
        pendingTime = clip.start;
      } else {
        setEnd(clip, time);
        pendingTime = Math.max(0, clip.end - 0.04);
      }
      if (!frame) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          if (pendingTime !== null) seekVideo(clip, pendingTime);
        });
      }
    };

    const onUp = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
      document.body.classList.remove('dragging');
      if (pendingTime !== null) seekVideo(clip, pendingTime);
    };

    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
    document.body.classList.add('dragging');
    onMove(event);
  });
}

function seekVideo(clip, time) {
  if (!Number.isFinite(time)) return;
  const limit = Math.max(0, (clip.duration || 0) - 0.001);
  try {
    clip.el.video.currentTime = clamp(time, 0, limit);
  } catch {
    /* ignore transient seek errors */
  }
  updatePlayhead(clip);
}

function setStart(clip, value) {
  const duration = clip.duration || 0;
  const limit = Math.max(0, Math.min(clip.end - MIN_CLIP, duration));
  clip.start = clamp(Number(value) || 0, 0, limit);
  refreshClip(clip);
}

function setEnd(clip, value) {
  const duration = clip.duration || 0;
  const floorValue = Math.min(duration, clip.start + MIN_CLIP);
  clip.end = clamp(Number(value) || 0, floorValue, duration);
  refreshClip(clip);
}

function refreshClip(clip) {
  const duration = clip.duration || 0;
  clip.start = clamp(clip.start, 0, duration);
  clip.end = clamp(clip.end, 0, duration);

  if (duration >= MIN_CLIP && clip.end - clip.start < MIN_CLIP) {
    clip.end = Math.min(duration, clip.start + MIN_CLIP);
    if (clip.end - clip.start < MIN_CLIP) clip.start = Math.max(0, clip.end - MIN_CLIP);
  }

  if (document.activeElement !== clip.el.timeStart) {
    clip.el.timeStart.value = formatClock(clip.start);
  }
  if (document.activeElement !== clip.el.timeEnd) {
    clip.el.timeEnd.value = formatClock(clip.end);
  }
  if (document.activeElement !== clip.el.name) {
    clip.el.name.value = clip.name;
  }

  clip.el.tlStart.textContent = formatClock(clip.start);
  clip.el.tlEnd.textContent = formatClock(clip.end);
  clip.el.tlLength.textContent = `${formatClock(Math.max(0, clip.end - clip.start))} de corte`;

  updateTimeline(clip);
  updateSummary();
}

function updateTimeline(clip) {
  const unit = clip.duration > 0 ? clip.duration : 1;
  const from = clamp01(clip.start / unit) * 100;
  const to = clamp01(clip.end / unit) * 100;
  clip.el.selection.style.left = `${from}%`;
  clip.el.selection.style.width = `${Math.max(0, to - from)}%`;
  clip.el.handleStart.style.left = `${from}%`;
  clip.el.handleEnd.style.left = `${to}%`;
  updatePlayhead(clip);
}

function updatePlayhead(clip) {
  const duration = clip.duration || 0;
  if (!duration) {
    clip.el.playhead.style.left = '0%';
    return;
  }
  const ratio = clamp01((clip.el.video.currentTime || 0) / duration) * 100;
  clip.el.playhead.style.left = `${ratio}%`;
}

function removeClip(clip) {
  if (state.exporting) return;
  try {
    clip.el.video.pause();
    clip.el.video.removeAttribute('src');
    clip.el.video.load();
  } catch {
    /* ignore teardown errors */
  }
  clip.el.card.remove();
  state.clips = state.clips.filter((item) => item !== clip);
  refresh();
}

async function addPaths(paths) {
  const accepted = [];
  let skipped = 0;

  for (const filePath of paths) {
    if (isVideoFile(filePath)) accepted.push(filePath);
    else skipped += 1;
  }

  if (skipped) {
    toast(`${skipped} arquivo${skipped > 1 ? 's' : ''} ignorado${skipped > 1 ? 's' : ''} (não é vídeo).`, 'warn');
  }
  if (!accepted.length) return;

  els.status.textContent = 'Carregando vídeos…';
  let added = 0;

  for (const filePath of accepted) {
    try {
      const media = await api.registerPath(filePath);
      state.clips.push(createClip(media));
      added += 1;
    } catch (error) {
      toast(error.message || String(error), 'error');
    }
  }

  refresh();
  if (added) {
    toast(`${added} vídeo${added > 1 ? 's' : ''} adicionado${added > 1 ? 's' : ''}.`, 'success');
  }
}

async function addViaDialog() {
  if (state.exporting) return;
  try {
    const paths = await api.addFiles();
    if (paths && paths.length) await addPaths(paths);
  } catch (error) {
    toast(error.message || String(error), 'error');
  }
}

async function chooseFolder() {
  if (state.exporting) return;
  try {
    const folder = await api.chooseFolder();
    if (folder) {
      state.folder = folder;
      updateFolderUi();
    }
  } catch (error) {
    toast(error.message || String(error), 'error');
  }
}

function updateFolderUi() {
  if (state.folder) {
    els.folderName.textContent = state.folder.replace(/^\/Users\/[^/]+/, '~');
    els.chooseFolder.title = state.folder;
  } else {
    els.folderName.textContent = 'Escolher pasta';
    els.chooseFolder.title = 'Escolher a pasta de destino';
  }
  updateSummary();
}

function updateSummary() {
  if (state.exporting) return;
  if (!state.clips.length) {
    els.status.textContent = 'Nenhum vídeo adicionado';
    return;
  }
  const total = state.clips.reduce(
    (sum, clip) => sum + Math.max(0, (clip.end || 0) - (clip.start || 0)),
    0
  );
  const label = state.clips.length === 1 ? '1 vídeo' : `${state.clips.length} vídeos`;
  const suffix = state.folder ? '' : ' · escolha uma pasta para exportar';
  els.status.textContent = `${label} · ${formatClock(total)} de cortes${suffix}`;
}

function refresh() {
  const hasClips = state.clips.length > 0;
  els.empty.hidden = hasClips;
  els.clips.hidden = !hasClips;
  els.export.disabled = !hasClips || state.exporting;
  updateSummary();
}

function setExportingUi(exporting) {
  els.export.disabled = exporting || !state.clips.length;
  els.add.disabled = exporting;
  els.addEmpty.disabled = exporting;
  els.chooseFolder.disabled = exporting;
  els.fastCopy.disabled = exporting;
  els.cancel.hidden = !exporting;
  els.overall.hidden = !exporting;
  for (const clip of state.clips) clip.el.remove.disabled = exporting;
  if (!exporting) updateSummary();
}

function updateOverall() {
  if (!state.queue.length) return;
  const total = state.queue.reduce((sum, clip) => sum + (clip.percent || 0), 0);
  els.overallBar.style.width = `${total / state.queue.length}%`;
}

function onExportProgress(data) {
  const clip = state.queue[data.index];
  if (!clip) return;

  if (data.status === 'start') {
    setProgress(clip, 0);
    setClipStatus(clip, 'Exportando…');
    updateOverall();
    return;
  }

  if (data.status === 'progress') {
    setProgress(clip, data.percent);
    setClipStatus(clip, `Exportando ${Math.round(clip.percent)}%`);
    updateOverall();
    return;
  }

  if (data.status === 'done') {
    setProgress(clip, 100);
    setClipStatus(clip, `Concluído · ${formatClock(clip.end - clip.start)}`, 'ok');
    updateOverall();
    return;
  }

  if (data.status === 'error') {
    setClipStatus(clip, data.error || 'Falhou.', 'error');
    return;
  }

  if (data.status === 'canceled') {
    setClipStatus(clip, 'Cancelado.', 'warn');
  }
}

async function startExport() {
  if (state.exporting || !state.clips.length) return;

  let folder = state.folder;
  if (!folder) {
    folder = await api.chooseFolder();
    if (!folder) return;
    state.folder = folder;
    updateFolderUi();
  }

  state.exporting = true;
  state.queue = state.clips.slice();
  state.queue.forEach((clip) => {
    clip.percent = 0;
    clip.el.progress.hidden = true;
    setClipStatus(clip, 'Na fila…');
  });
  setExportingUi(true);
  els.overallBar.style.width = '0%';

  try {
    const result = await api.exportClips({
      folder,
      fastCopy: state.fastCopy,
      clips: state.queue.map((clip) => ({
        id: clip.media.id,
        start: clip.start,
        end: clip.end,
        name: clip.name
      }))
    });

    const done = result.results.filter((item) => item.ok).length;
    if (result.canceled) {
      toast('Exportação cancelada.', 'warn');
    } else if (done === state.queue.length) {
      toast(
        `${done} ${done === 1 ? 'clipe exportado' : 'clipes exportados'} em ${folder}.`,
        'success'
      );
    } else {
      toast(`${done} de ${state.queue.length} clipes exportados. Veja os erros nos cards.`, 'warn');
    }

    if (done > 0) {
      state.lastExportFolder = result.folder || folder;
      els.reveal.hidden = false;
    }
  } catch (error) {
    toast(error.message || String(error), 'error');
  } finally {
    state.exporting = false;
    setExportingUi(false);
  }
}

function onDragEnter(event) {
  if (!hasFiles(event)) return;
  event.preventDefault();
  dragDepth += 1;
  els.overlay.hidden = false;
}

function onDragOver(event) {
  if (!hasFiles(event)) return;
  event.preventDefault();
}

function onDragLeave() {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) els.overlay.hidden = true;
}

async function onDrop(event) {
  event.preventDefault();
  dragDepth = 0;
  els.overlay.hidden = true;

  if (state.exporting) {
    toast('Espere a exportação terminar.', 'warn');
    return;
  }

  const paths = [];
  for (const file of Array.from(event.dataTransfer.files || [])) {
    const filePath = api.pathForFile(file);
    if (filePath) paths.push(filePath);
  }

  if (!paths.length) {
    toast('Não foi possível ler os arquivos soltos.', 'warn');
    return;
  }
  await addPaths(paths);
}

function hasFiles(event) {
  return Boolean(event.dataTransfer && Array.from(event.dataTransfer.types || []).includes('Files'));
}

function wireEvents() {
  els.add.addEventListener('click', addViaDialog);
  els.addEmpty.addEventListener('click', addViaDialog);
  els.chooseFolder.addEventListener('click', chooseFolder);
  els.export.addEventListener('click', startExport);
  els.cancel.addEventListener('click', () => {
    api.cancelExport();
  });
  els.reveal.addEventListener('click', () => {
    if (state.lastExportFolder) api.revealPath(state.lastExportFolder);
  });
  els.fastCopy.addEventListener('change', () => {
    state.fastCopy = els.fastCopy.checked;
    api.saveConfig({ fastCopy: state.fastCopy }).catch(() => {});
    for (const clip of state.clips) updateExtensionLabel(clip);
  });

  window.addEventListener('dragenter', onDragEnter);
  window.addEventListener('dragover', onDragOver);
  window.addEventListener('dragleave', onDragLeave);
  window.addEventListener('drop', onDrop);

  window.addEventListener('keydown', (event) => {
    if (event.metaKey && event.key.toLowerCase() === 'o') {
      event.preventDefault();
      addViaDialog();
    }
    if (event.metaKey && event.key === 'Enter') {
      event.preventDefault();
      startExport();
    }
  });

  api.onExportProgress(onExportProgress);
}

async function init() {
  wireEvents();
  try {
    const config = await api.getConfig();
    state.folder = config.folder || '';
    state.fastCopy = Boolean(config.fastCopy);
    els.fastCopy.checked = state.fastCopy;
    updateFolderUi();
    if (!config.ffmpegOk) {
      els.banner.hidden = false;
      els.banner.textContent =
        'ffmpeg não foi encontrado. Instale com "brew install ffmpeg" e abra o app novamente.';
    }
  } catch (error) {
    toast(error.message || String(error), 'error');
  }
  refresh();
}

init();
