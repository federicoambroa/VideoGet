const form = document.querySelector('#download-form');
const link = document.querySelector('#link');
const download = document.querySelector('#download');
const cancel = document.querySelector('#cancel');
const progress = document.querySelector('#progress');
const video = document.querySelector('#video');
const videoToggle = document.querySelector('#video-toggle');
const videoToggleIcon = videoToggle.querySelector('span');
const empty = document.querySelector('#empty');
const title = document.querySelector('#video-title');
const range = document.querySelector('#range');
const startField = document.querySelector('#start');
const nudgeButtons = document.querySelectorAll('[data-nudge]');
const selected = document.querySelector('#selection');
const timecodes = document.querySelector('#timecodes');
const total = document.querySelector('#total');
const durationLabel = document.querySelector('#duration-label');
const play = document.querySelector('#play');
const exportButton = document.querySelector('#export');
const volume = document.querySelector('#volume');
const volumeLabel = document.querySelector('#volume-label');
const saturate = document.querySelector('#saturate');
const status = document.querySelector('#status');
const details = document.querySelector('#details');
const errorDetail = document.querySelector('#error-detail');

let clip;
let start = 0;
let busy = false;
let playbackMode = null;
let frame;
let playbackRequest = 0;
let audioGraph;

function timecode(seconds) {
  const hundredths = Math.round(seconds * 100);
  const minutes = String(Math.floor(hundredths / 6000)).padStart(2, '0');
  const remainder = String(Math.floor(hundredths / 100) % 60).padStart(2, '0');
  return minutes + ':' + remainder + ',' + String(hundredths % 100).padStart(2, '0');
}

function clipLength() {
  return Math.min(5, clip.duration);
}

function maxStart() {
  return clip.duration - clipLength();
}

function announce(message = '', detail = '', failed = false) {
  status.textContent = message;
  status.classList.toggle('error', failed);
  errorDetail.textContent = detail;
  details.hidden = !detail;
  details.open = false;
}

function controls() {
  download.disabled = busy;
  link.disabled = busy;
  const locked = busy || !clip || video.readyState < 1 || !!video.error;
  const selectionLocked = locked || maxStart() <= 0;
  range.disabled = startField.disabled = selectionLocked;
  for (const button of nudgeButtons) {
    button.disabled = selectionLocked || (Number(button.dataset.nudge) < 0 ? start <= 0 : start >= maxStart());
  }
  play.disabled = exportButton.disabled = videoToggle.disabled = locked;
  volume.disabled = saturate.disabled = locked;
}

function audioOptions() {
  return { volume: volume.valueAsNumber, saturate: saturate.checked };
}

function updateAudio() {
  const options = audioOptions();
  volumeLabel.value = options.volume + ' %';
  if (!audioGraph) return;
  const level = options.volume / 100;
  audioGraph.gain.gain.value = options.saturate ? 1 : level;
  if (options.saturate) {
    const curve = new Float32Array(2049);
    for (let index = 0; index < curve.length; index++) {
      const sample = (2 * index) / (curve.length - 1) - 1;
      curve[index] = Math.tanh(sample * level);
    }
    audioGraph.shaper.curve = curve;
  } else {
    audioGraph.shaper.curve = null;
  }
}

async function prepareAudio() {
  if (!audioGraph) {
    const context = new AudioContext();
    const source = context.createMediaElementSource(video);
    const gain = context.createGain();
    const shaper = context.createWaveShaper();
    source.connect(gain).connect(shaper).connect(context.destination);
    audioGraph = { context, gain, shaper };
  }
  updateAudio();
  await audioGraph.context.resume();
}

function updatePlaybackButtons() {
  const playing = playbackMode !== null;
  videoToggle.setAttribute('aria-label', playing ? 'Pausar video' : 'Reproducir video');
  videoToggle.classList.toggle('playing', playing);
  videoToggleIcon.textContent = playing ? '❚❚' : '▶';
  play.textContent = playbackMode === 'clip' ? '■   Detener' : '▶   Reproducir recorte';
}

function pausePlayback() {
  playbackRequest++;
  playbackMode = null;
  if (frame != null) video.cancelVideoFrameCallback(frame);
  frame = null;
  video.pause();
  updatePlaybackButtons();
}

function setStart(value) {
  if (!clip || !Number.isFinite(value)) return;
  if (playbackMode === 'clip') pausePlayback();
  start = Math.max(0, Math.min(maxStart(), value));
  range.value = String(start);
  range.setAttribute('aria-valuetext', timecode(start));
  startField.value = String(Number(start.toFixed(3)));
  const startPercent = (start / clip.duration) * 100;
  const widthPercent = (clipLength() / clip.duration) * 100;
  selected.style.left = startPercent + '%';
  selected.style.width = widthPercent + '%';
  timecodes.textContent = timecode(start) + ' → ' + timecode(start + clipLength());
  if (video.readyState >= 1) video.currentTime = start;
  controls();
}

function moveStart(delta) {
  setStart(Number((start + delta).toFixed(6)));
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  pausePlayback();
  busy = true;
  progress.hidden = cancel.hidden = false;
  progress.removeAttribute('value');
  announce('Buscando el video…');
  controls();
  try {
    const response = await window.videoget.download(link.value.trim());
    if (!response.ok) {
      announce(response.message, response.detail, response.message !== 'Descarga cancelada.');
      return;
    }
    clip = response.value;
    start = 0;
    title.textContent = clip.title;
    title.title = clip.title;
    empty.hidden = true;
    video.src = clip.url;
    video.hidden = videoToggle.hidden = title.hidden = false;
    total.textContent = timecode(clip.duration);
    durationLabel.textContent = clipLength().toLocaleString('es-UY', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' s';
    range.max = startField.max = String(maxStart());
    setStart(0);
    announce(clip.duration < 5 ? 'El video dura menos de 5 segundos. Se exportará completo.' : 'Mové el inicio para elegir los 5 segundos.');
  } catch {
    announce('No se pudo completar la descarga.', '', true);
  } finally {
    busy = false;
    cancel.hidden = progress.hidden = true;
    cancel.disabled = false;
    controls();
  }
});

window.videoget.progress((update) => {
  if (cancel.disabled) return;
  if (update.preparing) {
    progress.removeAttribute('value');
    announce('Preparando la vista previa…');
  } else {
    progress.value = update.percent;
    announce('Descargando… ' + Math.floor(update.percent) + ' %');
  }
});
cancel.addEventListener('click', () => {
  cancel.disabled = true;
  announce('Cancelando…');
  void window.videoget.cancel();
});
range.addEventListener('input', () => setStart(range.valueAsNumber));
for (const button of nudgeButtons) {
  button.addEventListener('click', () => moveStart(Number(button.dataset.nudge)));
}
range.addEventListener('keydown', (event) => {
  const delta = { ArrowLeft: -0.1, ArrowDown: -0.1, ArrowRight: 0.1, ArrowUp: 0.1 }[event.key];
  if (delta === undefined) return;
  event.preventDefault();
  moveStart(delta);
});
startField.addEventListener('change', () => setStart(Number.isFinite(startField.valueAsNumber) ? startField.valueAsNumber : start));
volume.addEventListener('input', updateAudio);
saturate.addEventListener('change', updateAudio);
video.addEventListener('loadedmetadata', controls);
video.addEventListener('error', () => {
  pausePlayback();
  controls();
  if (clip) announce('No se pudo reproducir la vista previa.', '', true);
});
video.addEventListener('ended', () => {
  const wasClip = playbackMode === 'clip';
  pausePlayback();
  if (wasClip) video.currentTime = start;
});

async function startPlayback(mode) {
  pausePlayback();
  const request = playbackRequest;
  playbackMode = mode;
  updatePlaybackButtons();
  try {
    await prepareAudio();
    if (request !== playbackRequest) return;
    if (mode === 'clip') video.currentTime = start;
    await video.play();
    if (request !== playbackRequest || mode === 'video') return;
    const end = start + clipLength();
    const check = (_now, metadata) => {
      if (request !== playbackRequest) return;
      if (metadata.mediaTime >= end || video.currentTime >= end) {
        pausePlayback();
        video.currentTime = start;
      } else {
        frame = video.requestVideoFrameCallback(check);
      }
    };
    frame = video.requestVideoFrameCallback(check);
  } catch {
    if (request !== playbackRequest) return;
    pausePlayback();
    announce(mode === 'clip' ? 'No se pudo reproducir el recorte.' : 'No se pudo reproducir el video.', '', true);
  }
}

videoToggle.addEventListener('click', () => {
  if (playbackMode) pausePlayback();
  else void startPlayback('video');
});
play.addEventListener('click', () => {
  if (playbackMode === 'clip') {
    pausePlayback();
    video.currentTime = start;
  } else {
    void startPlayback('clip');
  }
});
exportButton.addEventListener('click', async () => {
  if (busy || !clip) return;
  pausePlayback();
  busy = true;
  controls();
  announce('Eligiendo dónde guardar el MP4…');
  try {
    const result = await window.videoget.exportClip({ start, audio: audioOptions() });
    if (!result.ok) announce('No se pudo guardar el MP4.', result.detail ?? result.message, true);
    else announce(result.value ? 'MP4 guardado en ' + result.value : '');
  } catch {
    announce('No se pudo guardar el MP4.', '', true);
  } finally {
    busy = false;
    controls();
  }
});
