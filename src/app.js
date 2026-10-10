import { grayFromImageData, cannyEdgeMap, traceContours, mergeContours } from './canny.js';
import { orderContours } from './pathorder.js';
import { extractSilhouette } from './silhouette.js';
import { sampleSVGPath } from './svgpath.js';
import { generatePreset } from './presets.js';
import { ERROR_DESCRIPTION } from './realseries.js';
import { createScene, sceneFromSeries, sceneFromLegacy, prepareScene } from './scene.js';
import { resetPlayback, advancePlayback } from './playback.js';
import { renderScene, PALETTE } from './renderer.js';
import { encodeScene, decodeScene, decodeHumanCoefficients } from './codec.js';
import { createPortraitRecording, createRecordingSchedule, recordingFrame, recordingFormat, RECORDING_FPS, PORTRAIT_SIZE } from './recording.js';

const $ = id => document.getElementById(id);
const canvas = $('mainCanvas'), ctx = canvas.getContext('2d'), stage = $('stage');
const settings = { mode: 'real', playback: 'fixed', order: 'frequency', N: 10, speed: 0.2, fade: 50, opacity: 0.22, overlay: false, spectrum: false };
let scene = null, prepared = null, playback = null, playing = true, dirty = true;
let width = 1, height = 1, lastTime = null, zoom = 1, drawing = false, pointer = null, points = [];
let imagePixels = null, inputGeneration = 0, recording = null, recordingContext = null, downloadURL = null;
let statusTimer = null, pinchDistance = 0, recordingStopping = false, outlineName = 'knight';
let recordingSchedule = null, recordingFrameIndex = -1, recordingElapsed = 0;

function status(message = '', error = false, duration = 6000) {
  clearTimeout(statusTimer); $('status').textContent = message; $('status').classList.toggle('error', error);
  if (message && duration) statusTimer = setTimeout(() => { $('status').textContent = ''; }, duration);
}
function maxN() { return settings.mode === 'real' ? Math.min(200, scene.series.K) : Math.min(2000, scene.coefficients.length); }
function resize() {
  const dpr = window.devicePixelRatio || 1;
  width = Math.max(1, stage.clientWidth); height = Math.max(1, stage.clientHeight);
  canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); dirty = true;
}
new ResizeObserver(resize).observe(stage);
window.addEventListener('resize', resize);
function syncUI() {
  $('seriesMode').value = settings.mode; $('playbackMode').value = settings.playback; $('armOrder').value = settings.order;
  $('circleSlider').max = maxN(); $('circleSlider').value = playback.N;
  $('circleSlider').disabled = settings.playback === 'ramp' || drawing;
  $('circleVal').textContent = playback.N;
  $('countLabel').textContent = settings.mode === 'real' ? 'N / axis' : 'Arms';
  $('countNote').textContent = settings.mode === 'real' ? 'N harmonics in each coordinate. One arm per harmonic.' : 'N complex arms, selected by amplitude.';
  $('armOrder').disabled = settings.mode === 'complex';
  $('speedSlider').value = Math.round(1000 * Math.log(settings.speed / 0.05) / Math.log(200));
  $('speedVal').textContent = settings.speed.toFixed(2); $('fadeSlider').value = settings.fade; $('fadeVal').textContent = `${settings.fade}%`;
  $('circleOpacitySlider').value = settings.opacity * 100; $('circleOpacityVal').textContent = `${Math.round(settings.opacity * 100)}%`;
  $('metric').textContent = `error = ${prepared.error.toFixed(2)}%`; $('metric').title = ERROR_DESCRIPTION;
  $('btnPlay').textContent = playing ? 'Pause' : 'Play'; $('btnPlay').disabled = drawing;
  $('btnReset').disabled = drawing || Boolean(recording);
  $('btnPlay').disabled = drawing || Boolean(recording); $('btnCopyLink').disabled = drawing || Boolean(recording);
  $('btnRecord').disabled = drawing || recordingStopping;
  const schedule = recordingSchedule || createRecordingSchedule(playback, settings.speed);
  const format = recording?.format || recordingFormat();
  $('recordingNote').textContent = `1080 × 1350 ${format?.label || 'video'} · about ${schedule.duration.toFixed(1)} s (${schedule.steps.length} ${schedule.steps.length === 1 ? 'lap' : 'laps'} + 1.5 s hold). Keep this tab visible.`;
  $('btnOverlay').classList.toggle('active', settings.overlay); $('btnOverlay').setAttribute('aria-pressed', settings.overlay);
  $('btnSpectrum').classList.toggle('active', settings.spectrum); $('btnSpectrum').setAttribute('aria-pressed', settings.spectrum);
  canvas.setAttribute('aria-label', `${settings.mode === 'real' ? 'Two Fourier chains' : 'A complex Fourier chain'} tracing an outline with N = ${playback.N}, error ${prepared.error.toFixed(2)} percent`);
}
function prepare() {
  prepared = prepareScene(scene, { mode: settings.mode, N: playback.N, order: settings.order });
  playback.N = prepared.N; dirty = true; syncUI();
}
function restart() {
  settings.N = Math.min(settings.N, maxN());
  playback = resetPlayback(settings.playback, settings.N, maxN()); playing = true; lastTime = null; prepare();
}
function setTarget(input, name = 'Outline ready', slug = 'outline') {
  const next = createScene(input);
  scene = next; outlineName = slug; drawing = false; pointer = null; points = []; zoom = 1;
  $('prompt').classList.add('hidden'); $('btnDraw').classList.remove('active');
  restart(); status(name);
}
function clearDownload() {
  if (downloadURL) URL.revokeObjectURL(downloadURL);
  downloadURL = null; $('downloadLink').classList.add('hidden'); $('downloadLink').removeAttribute('href');
}
function finishRecordingUI() {
  recording = null; recordingContext = null; recordingSchedule = null; recordingStopping = false; $('settings').disabled = false;
  $('btnRecord').textContent = 'Record portrait'; $('btnRecord').classList.remove('active'); syncUI();
}
function stopRecording() { if (recording && !recordingStopping) { recordingStopping = true; $('btnRecord').textContent = 'Saving…'; $('btnRecord').disabled = true; recording.stop(); } }
function startRecording() {
  try {
    clearDownload(); restart(); recordingStopping = false;
    recordingSchedule = createRecordingSchedule(playback, settings.speed); recordingFrameIndex = -1; recordingElapsed = 0;
    const filename = `fourier-${outlineName}-${settings.playback === 'ramp' ? 'ramp' : `N${playback.N}`}`;
    const exportCanvas = document.createElement('canvas');
    recording = createPortraitRecording(exportCanvas, {
      paintInitialFrame(canvas) {
        recordingContext = canvas.getContext('2d', { alpha: false });
        renderScene(recordingContext, PORTRAIT_SIZE.width, PORTRAIT_SIZE.height, scene, prepared, playback, { ...settings, zoom: 1, spectrum: false });
      },
      onComplete(blob, format) {
        downloadURL = URL.createObjectURL(blob);
        $('downloadLink').href = downloadURL; $('downloadLink').classList.remove('hidden');
        $('downloadLink').download = `${filename}.${format.extension}`;
        $('downloadLink').textContent = `Download ${format.label}`;
        finishRecordingUI(); $('downloadLink').click(); status(`Portrait saved · 1080 × 1350 ${format.label}`);
      },
      onError(error) { finishRecordingUI(); status(error.message, true, 0); }
    });
    $('settings').disabled = true; syncUI();
    $('btnRecord').textContent = 'Stop & save'; $('btnRecord').classList.add('active');
    status(`Recording ${recordingSchedule.steps.length} ${recordingSchedule.steps.length === 1 ? 'lap' : 'laps'} · about ${recordingSchedule.duration.toFixed(1)} s including final hold`, false, 0);
  } catch (error) { finishRecordingUI(); status(error.message, true, 0); }
}

$('btnControls').addEventListener('click', () => {
  const collapsed = $('app').classList.toggle('collapsed');
  $('btnControls').textContent = collapsed ? 'Controls' : 'Hide controls'; $('btnControls').setAttribute('aria-expanded', !collapsed);
});
if (window.matchMedia('(max-width:700px)').matches) { $('app').classList.add('collapsed'); $('btnControls').textContent = 'Controls'; $('btnControls').setAttribute('aria-expanded', 'false'); }
$('presetSelect').addEventListener('change', event => {
  inputGeneration++; imagePixels = null;
  setTarget(generatePreset(event.target.value), `${event.target.selectedOptions[0].textContent} · 1024 contour samples`, event.target.value);
});
$('seriesMode').addEventListener('change', event => { settings.mode = event.target.value; restart(); });
$('playbackMode').addEventListener('change', event => { settings.playback = event.target.value; restart(); });
$('armOrder').addEventListener('change', event => { settings.order = event.target.value; prepare(); });
$('circleSlider').addEventListener('input', event => { settings.N = Number(event.target.value); restart(); });
$('speedSlider').addEventListener('input', event => { settings.speed = 0.05 * 200 ** (Number(event.target.value) / 1000); syncUI(); });
$('fadeSlider').addEventListener('input', event => { settings.fade = Number(event.target.value); dirty = true; syncUI(); });
$('circleOpacitySlider').addEventListener('input', event => { settings.opacity = Number(event.target.value) / 100; dirty = true; syncUI(); });
$('btnOverlay').addEventListener('click', () => { settings.overlay = !settings.overlay; dirty = true; syncUI(); });
$('btnSpectrum').addEventListener('click', () => { settings.spectrum = !settings.spectrum; dirty = true; syncUI(); });
$('btnPlay').addEventListener('click', () => { if (playback.finished) restart(); else playing = !playing; lastTime = null; syncUI(); });
$('btnReset').addEventListener('click', restart);
$('btnRecord').addEventListener('click', () => recording ? stopRecording() : startRecording());
$('btnSVG').addEventListener('click', () => {
  try { const path = sampleSVGPath($('svgInput').value); inputGeneration++; imagePixels = null; setTarget(path, 'SVG outline · 1024 contour samples'); }
  catch (error) { status(error.message, true, 0); }
});
$('btnCopyLink').addEventListener('click', async () => {
  try {
    const link = `${location.origin}${location.pathname}#c=${encodeScene({ series: scene.series, ...settings, N: playback.N })}`;
    await navigator.clipboard.writeText(link); status('Link copied · includes the target and display settings');
  } catch (error) { status(`Could not copy link: ${error.message}`, true, 0); }
});

function enterDrawMode() {
  inputGeneration++; imagePixels = null; drawing = true; pointer = null; points = []; playing = false; dirty = true;
  $('prompt').classList.remove('hidden'); $('btnDraw').classList.add('active'); syncUI(); status('Draw one continuous outline', false, 0);
}
$('btnDraw').addEventListener('click', enterDrawMode);
function localPoint(event) { const rect = canvas.getBoundingClientRect(); return { x: event.clientX - rect.left, y: event.clientY - rect.top }; }
canvas.addEventListener('pointerdown', event => {
  if (!drawing || pointer !== null || event.isPrimary === false) return;
  pointer = event.pointerId; points = [localPoint(event)]; canvas.setPointerCapture(pointer); $('prompt').classList.add('hidden'); dirty = true;
});
canvas.addEventListener('pointermove', event => {
  if (pointer !== event.pointerId) return;
  const point = localPoint(event), last = points.at(-1);
  if (Math.hypot(point.x - last.x, point.y - last.y) > 1) { points.push(point); dirty = true; }
});
canvas.addEventListener('pointerup', event => {
  if (pointer !== event.pointerId) return;
  canvas.releasePointerCapture(pointer); pointer = null;
  if (points.length >= 3) {
    try { setTarget(points, 'Your outline · 1024 contour samples'); } catch (error) { status(error.message, true); }
  } else { $('prompt').classList.remove('hidden'); status('Draw a longer outline'); }
});
canvas.addEventListener('pointercancel', () => { pointer = null; points = []; dirty = true; if (drawing) $('prompt').classList.remove('hidden'); });
canvas.addEventListener('wheel', event => {
  if (drawing) return; event.preventDefault(); zoom = Math.max(0.3, Math.min(5, zoom * (event.deltaY > 0 ? 0.9 : 1.1))); dirty = true;
}, { passive: false });
canvas.addEventListener('touchstart', event => {
  if (event.touches.length === 2 && !drawing) pinchDistance = Math.hypot(event.touches[0].clientX - event.touches[1].clientX, event.touches[0].clientY - event.touches[1].clientY);
}, { passive: true });
canvas.addEventListener('touchmove', event => {
  if (event.touches.length !== 2 || drawing || !pinchDistance) return;
  const distance = Math.hypot(event.touches[0].clientX - event.touches[1].clientX, event.touches[0].clientY - event.touches[1].clientY);
  zoom = Math.max(0.3, Math.min(5, zoom * distance / pinchDistance)); pinchDistance = distance; dirty = true;
}, { passive: true });
canvas.addEventListener('touchend', () => { pinchDistance = 0; });

function processImage() {
  if (!imagePixels || recording) return;
  try {
    const { data, width: w, height: h } = imagePixels;
    let path, description;
    if ($('imageMode').value === 'silhouette') {
      const result = extractSilhouette(data, w, h, { invert: $('invertMask').checked });
      path = result.points; description = `Silhouette · ${result.source === 'alpha' ? 'alpha mask' : 'Otsu threshold'} · largest component`;
    } else {
      const gray = grayFromImageData(data);
      if ($('invertMask').checked) for (let i = 0; i < gray.length; i++) gray[i] = 255 - gray[i];
      const edge = cannyEdgeMap(gray, w, h);
      path = orderContours(mergeContours(traceContours(edge, w, h))); description = 'Line art · ordered Canny edges';
    }
    setTarget(path, description);
  } catch (error) { status(error.message, true, 0); }
}
function queueImageProcess() { const generation = inputGeneration; status('Finding the outline…', false, 0); setTimeout(() => { if (generation === inputGeneration) processImage(); }, 20); }
$('imageMode').addEventListener('change', () => { if (imagePixels) queueImageProcess(); });
$('invertMask').addEventListener('change', () => { if (imagePixels) queueImageProcess(); });
$('btnUpload').addEventListener('click', () => $('fileInput').click());
$('fileInput').addEventListener('change', event => { const file = event.target.files[0]; if (file) loadImage(file); event.target.value = ''; });
function loadImage(file) {
  if (recording) return;
  if (!file.type.startsWith('image/')) { status('Choose an image file', true); return; }
  const generation = ++inputGeneration, img = new Image(), url = URL.createObjectURL(file);
  status('Loading image…', false, 0);
  img.onload = () => {
    URL.revokeObjectURL(url); if (generation !== inputGeneration) return;
    try {
      const scale = Math.min(600 / img.naturalWidth, 600 / img.naturalHeight, 1);
      const w = Math.max(1, Math.round(img.naturalWidth * scale)), h = Math.max(1, Math.round(img.naturalHeight * scale));
      const scratch = document.createElement('canvas'); scratch.width = w; scratch.height = h;
      const imageContext = scratch.getContext('2d', { willReadFrequently: true });
      imageContext.drawImage(img, 0, 0, w, h); imagePixels = imageContext.getImageData(0, 0, w, h); queueImageProcess();
    } catch (error) { status(`Could not read image: ${error.message}`, true, 0); }
  };
  img.onerror = () => { URL.revokeObjectURL(url); if (generation === inputGeneration) status('Could not load this image', true, 0); };
  img.src = url;
}
document.addEventListener('dragover', event => event.preventDefault());
document.addEventListener('drop', event => { event.preventDefault(); const file = event.dataTransfer.files[0]; if (file) loadImage(file); });

function loadHash() {
  if (!location.hash || recording) return false;
  try {
    const hash = location.hash.slice(1);
    const next = hash.startsWith('c=') ? decodeScene(hash.slice(2)) : hash.startsWith('h=') ?
      { version: 1, coefficients: decodeHumanCoefficients(hash.slice(2)), mode: 'complex' } : null;
    if (!next) return false;
    if (next.version === 2) {
      scene = sceneFromSeries(next.series);
      for (const key of ['mode', 'playback', 'order', 'N', 'speed', 'fade', 'opacity']) settings[key] = next[key];
      // A ramp resumes at the shared N, then completes the remaining steps.
      restart();
      if (settings.playback === 'ramp') {
        const index = playback.steps.indexOf(next.N);
        if (index >= 0) { playback.index = index; playback.N = next.N; prepare(); }
      }
    } else {
      scene = sceneFromLegacy(next.coefficients); settings.mode = 'complex'; settings.playback = 'fixed'; settings.N = Math.min(2000, next.coefficients.length); restart();
    }
    inputGeneration++; imagePixels = null; drawing = false; zoom = 1; $('prompt').classList.add('hidden'); $('btnDraw').classList.remove('active');
    outlineName = 'outline';
    syncUI(); status(next.version === 1 ? 'Legacy drawing loaded · target inferred from shared arms' : 'Shared drawing loaded');
    return true;
  } catch (error) { status(error.message, true, 0); return false; }
}
window.addEventListener('hashchange', loadHash);

function frame(timestamp) {
  const seconds = lastTime === null ? 0 : Math.min(0.1, (timestamp - lastTime) / 1000); lastTime = timestamp;
  if (!drawing && playing && !recording) {
    const previousN = playback.N;
    playback = advancePlayback(playback, seconds, settings.speed);
    if (playback.N !== previousN) prepare();
    if (playback.finished) { playing = false; syncUI(); }
    dirty = true;
  }
  if (recording && !recordingStopping && !document.hidden) {
    const interval = 1 / RECORDING_FPS;
    recordingElapsed += seconds;
    if (recordingElapsed + 1e-9 >= interval) {
      // Paint one scheduled frame per callback. Never skip a lap's closing
      // frame when callbacks are late or the tab has been hidden.
      recordingElapsed = Math.max(0, Math.min(interval, recordingElapsed - interval));
      const previousN = playback.N;
      playback = recordingFrame(recordingSchedule, ++recordingFrameIndex);
      if (playback.N !== previousN) prepare();
      if (playback.finished) playing = false;
      dirty = true;
    }
  }
  if (dirty) {
    if (drawing) {
      ctx.fillStyle = PALETTE.background; ctx.fillRect(0, 0, width, height);
      if (points.length) {
        ctx.beginPath(); ctx.moveTo(points[0].x, points[0].y); for (const p of points.slice(1)) ctx.lineTo(p.x, p.y);
        ctx.strokeStyle = PALETTE.curve; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.stroke();
      }
    } else {
      renderScene(ctx, width, height, scene, prepared, playback, { ...settings, zoom, pixelRatio: window.devicePixelRatio || 1 });
      if (recording && recordingContext) {
        renderScene(recordingContext, PORTRAIT_SIZE.width, PORTRAIT_SIZE.height, scene, prepared, playback, { ...settings, zoom: 1, spectrum: false });
        if (playback.done) stopRecording();
      }
    }
    dirty = false;
  }
  requestAnimationFrame(frame);
}
scene = createScene(generatePreset('knight')); restart(); resize();
loadHash();
requestAnimationFrame(frame);
document.addEventListener('visibilitychange', () => {
  lastTime = null;
  if (!recording || recordingStopping) return;
  if (document.hidden && recording.recorder.state === 'recording') recording.recorder.pause();
  else if (!document.hidden && recording.recorder.state === 'paused') recording.recorder.resume();
});
window.addEventListener('pagehide', () => { clearTimeout(statusTimer); inputGeneration++; if (recording) recording.cancel(); if (downloadURL) URL.revokeObjectURL(downloadURL); });
