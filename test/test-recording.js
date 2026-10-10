import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPortraitRecording } from '../src/recording.js';

class Recorder {
  static isTypeSupported(type) { return type === 'video/webm;codecs=vp8'; }
  constructor(stream, options) { this.stream = stream; this.options = options; this.mimeType = options.mimeType; this.state = 'inactive'; }
  start(timeslice) { this.timeslice = timeslice; this.state = 'recording'; }
  stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['last-frame']) }); this.onstop(); }
}
function canvas() {
  return { stopped: 0, captureStream(fps) { this.fps = fps; return { getTracks: () => [{ stop: () => { this.stopped++; } }] }; } };
}
test('portrait recording fixes canvas size and delivers final data before releasing its stream', () => {
  const c = canvas(); let blob;
  const recording = createPortraitRecording(c, { Recorder, onComplete: value => { blob = value; } });
  assert.equal(c.width, 1080); assert.equal(c.height, 1350); assert.equal(c.fps, 60);
  assert.equal(recording.recorder.timeslice, 1000);
  recording.recorder.ondataavailable({ data: new Blob(['first-frame']) }); recording.stop();
  assert.equal(blob.size, 21); assert.ok(blob.type.startsWith('video/webm')); assert.equal(c.stopped, 1);
  recording.stop(); assert.equal(c.stopped, 1);
});
test('unsupported WebM and recorder startup failure report errors and release resources', () => {
  const c = canvas();
  class Unsupported extends Recorder { static isTypeSupported() { return false; } }
  assert.throws(() => createPortraitRecording(c, { Recorder: Unsupported }), /WebM/); assert.equal(c.stopped, 0);
  class Failed extends Recorder { start() { throw new Error('encoder failed'); } }
  assert.throws(() => createPortraitRecording(c, { Recorder: Failed }), /encoder failed/); assert.equal(c.stopped, 1);
});
test('cancelled or failed recordings release their tracks without saving a bad file', () => {
  let saved = 0, failed = 0;
  const c = canvas(), r = createPortraitRecording(c, { Recorder, onComplete: () => saved++, onError: () => failed++ });
  r.cancel(); assert.equal(saved, 0); assert.equal(c.stopped, 1);
  const other = canvas(), broken = createPortraitRecording(other, { Recorder, onComplete: () => saved++, onError: () => failed++ });
  broken.recorder.onerror({ error: new Error('encoding failed') }); broken.stop();
  assert.equal(saved, 0); assert.equal(failed, 1); assert.equal(other.stopped, 1);
});
