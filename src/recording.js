export const PORTRAIT_SIZE = Object.freeze({ width: 1080, height: 1350 });
const WEBM_TYPES = ['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm'];

// Capture APIs and lifecycle follow the W3C MediaStream Recording and Media
// Capture from DOM Elements specifications. A separate canvas fixes export
// dimensions regardless of viewport size, zoom or device pixel ratio.
export function createPortraitRecording(canvas, { Recorder = globalThis.MediaRecorder, onComplete = () => {}, onError = () => {} } = {}) {
  if (!Recorder || typeof canvas.captureStream !== 'function') throw new Error('Canvas recording is unavailable in this browser');
  const mimeType = WEBM_TYPES.find(type => Recorder.isTypeSupported(type));
  if (!mimeType) throw new Error('WebM recording is unavailable in this browser');
  canvas.width = PORTRAIT_SIZE.width; canvas.height = PORTRAIT_SIZE.height;
  const stream = canvas.captureStream(60);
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
      if (blob.size) onComplete(blob); else onError(new Error('The recording contains no frames'));
    }
  };
  try { recorder.start(1000); } catch (error) { release(); throw error; }
  return { canvas, recorder, stop() { if (recorder.state !== 'inactive') recorder.stop(); },
    cancel() { discarded = true; if (recorder.state !== 'inactive') recorder.stop(); } };
}
