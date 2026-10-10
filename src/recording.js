export const PORTRAIT_SIZE = Object.freeze({ width: 1080, height: 1350 });
export const RECORDING_FPS = 30;
export const RECORDING_HOLD_SECONDS = 1.5;
const MIME_TYPES = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm'];

function formatFor(mimeType) {
  const extension = mimeType.startsWith('video/mp4') ? 'mp4' : 'webm';
  return { mimeType, extension, label: extension === 'mp4' ? 'MP4' : 'WebM' };
}
export function recordingFormat(Recorder = globalThis.MediaRecorder) {
  const mimeType = MIME_TYPES.find(type => Recorder?.isTypeSupported(type));
  return mimeType ? formatFor(mimeType) : null;
}

// Frame counts guarantee that even the fastest ramp paints the closed outline
// for every N. Slow animation callbacks lengthen capture rather than skip N.
export function createRecordingSchedule(playback, speed) {
  if (!(speed > 0) || !Number.isFinite(speed)) throw new Error('Invalid recording speed');
  const steps = Object.freeze(playback.playback === 'ramp' ? [...playback.steps] : [playback.N]);
  if (!steps.length) throw new Error('No recording steps');
  const framesPerLap = Math.ceil(RECORDING_FPS / speed);
  const lapFrames = steps.length * framesPerLap;
  const holdFrames = Math.ceil(RECORDING_HOLD_SECONDS * RECORDING_FPS);
  return Object.freeze({ playback: playback.playback, steps, framesPerLap, lapFrames, holdFrames,
    totalFrames: lapFrames + holdFrames, duration: (lapFrames + holdFrames) / RECORDING_FPS });
}

export function recordingFrame(schedule, frame) {
  if (!Number.isInteger(frame) || frame < 0) throw new Error('Invalid recording frame');
  const holding = frame >= schedule.lapFrames;
  const index = holding ? schedule.steps.length - 1 : Math.floor(frame / schedule.framesPerLap);
  const time = holding ? 1 : (frame % schedule.framesPerLap + 1) / schedule.framesPerLap;
  const completed = time === 1;
  return { playback: schedule.playback, steps: schedule.steps, index, N: schedule.steps[index], time,
    laps: index + Number(completed), completed, finished: index === schedule.steps.length - 1 && completed,
    holding, done: frame >= schedule.totalFrames - 1 };
}

// Capture APIs and lifecycle follow the W3C MediaStream Recording and Media
// Capture from DOM Elements specifications. A separate canvas fixes export
// dimensions regardless of viewport size, zoom or device pixel ratio.
export function createPortraitRecording(canvas, { Recorder = globalThis.MediaRecorder, paintInitialFrame = () => {}, onComplete = () => {}, onError = () => {} } = {}) {
  if (!Recorder || typeof canvas.captureStream !== 'function') throw new Error('Canvas recording is unavailable in this browser');
  const format = recordingFormat(Recorder);
  if (!format) throw new Error('MP4 and WebM recording are unavailable in this browser');
  const { mimeType } = format;
  canvas.width = PORTRAIT_SIZE.width; canvas.height = PORTRAIT_SIZE.height;
  paintInitialFrame(canvas);
  const stream = canvas.captureStream(RECORDING_FPS);
  let recorder;
  const release = () => stream.getTracks().forEach(track => track.stop());
  try { recorder = new Recorder(stream, { mimeType, videoBitsPerSecond: 8000000 }); }
  catch (error) { release(); throw error; }
  const chunks = [];
  let discarded = false, failed = false;
  recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
  recorder.onerror = event => { failed = true; onError(event.error || new Error('Recording failed')); };
  recorder.onstop = () => {
    release();
    if (!failed && !discarded) {
      const blob = new Blob(chunks, { type: recorder.mimeType || mimeType });
      if (blob.size) onComplete(blob, formatFor(blob.type)); else onError(new Error('The recording contains no frames'));
    }
  };
  try { recorder.start(1000); } catch (error) { release(); throw error; }
  return { canvas, recorder, format, stop() { if (recorder.state !== 'inactive') recorder.stop(); },
    cancel() { discarded = true; if (recorder.state !== 'inactive') recorder.stop(); } };
}
