import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPortraitRecording, recordingFormat, createRecordingSchedule, recordingFrame, RECORDING_FPS, RECORDING_HOLD_SECONDS } from '../src/recording.js';
import { resetPlayback, RAMP_STEPS } from '../src/playback.js';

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
  assert.equal(c.width, 1080); assert.equal(c.height, 1350); assert.equal(c.fps, 30);
  assert.equal(recording.recorder.options.videoBitsPerSecond, 8000000);
  assert.equal(recording.recorder.timeslice, 1000);
  recording.recorder.ondataavailable({ data: new Blob(['first-frame']) }); recording.stop();
  assert.equal(blob.size, 21); assert.ok(blob.type.startsWith('video/webm')); assert.equal(c.stopped, 1);
  recording.stop(); assert.equal(c.stopped, 1);
});
test('MP4 is preferred when supported and WebM remains a correctly typed fallback', () => {
  class MP4Recorder extends Recorder { static isTypeSupported(type) { return ['video/mp4;codecs=avc1', 'video/webm;codecs=vp8'].includes(type); } }
  assert.deepEqual(recordingFormat(MP4Recorder), { mimeType: 'video/mp4;codecs=avc1', extension: 'mp4', label: 'MP4' });
  assert.equal(recordingFormat(Recorder).extension, 'webm');
  let saved;
  const recording = createPortraitRecording(canvas(), { Recorder: MP4Recorder, onComplete: (blob, format) => { saved = { blob, format }; } });
  recording.stop();
  assert.equal(recording.recorder.options.mimeType, 'video/mp4;codecs=avc1');
  assert.equal(saved.blob.type, 'video/mp4;codecs=avc1'); assert.equal(saved.format.extension, 'mp4');
});
test('the full initial frame is painted at export size before capture or encoding starts', () => {
  const events = [], c = canvas();
  c.captureStream = fps => { events.push('capture'); assert.equal(fps, RECORDING_FPS); return { getTracks: () => [] }; };
  class PaintedRecorder extends Recorder { start() { events.push('start'); super.start(); } }
  createPortraitRecording(c, { Recorder: PaintedRecorder, paintInitialFrame: target => {
    assert.equal(target.width, 1080); assert.equal(target.height, 1350); events.push('paint');
  } });
  assert.deepEqual(events, ['paint', 'capture', 'start']);
});
test('max-speed recording closes every ramp step, then holds N=100 for 1.5 seconds before stopping', () => {
  const schedule = createRecordingSchedule(resetPlayback('ramp'), 10);
  assert.deepEqual(schedule.steps, [...RAMP_STEPS]); assert.equal(schedule.duration, 2.6);
  const frames = Array.from({ length: schedule.totalFrames }, (_, i) => recordingFrame(schedule, i));
  const closing = frames.filter(frame => frame.completed && !frame.holding);
  assert.deepEqual(closing.map(frame => frame.N), [...RAMP_STEPS]);
  assert.ok(frames.every((frame, i) => frame.done === (i === frames.length - 1)));
  assert.ok(frames.slice(0, schedule.lapFrames - 1).every(frame => !frame.finished));
  const hold = frames.filter(frame => frame.holding);
  assert.equal(hold.length / RECORDING_FPS, RECORDING_HOLD_SECONDS);
  assert.ok(hold.every(frame => frame.N === 100 && frame.time === 1 && frame.completed && frame.finished));
  for (const N of RAMP_STEPS) {
    const lap = frames.filter(frame => frame.N === N && !frame.holding);
    assert.equal(lap.length, 3); assert.equal(lap.at(-1).time, 1);
    assert.ok(lap.slice(0, -1).every(frame => !frame.completed));
  }
});
test('fixed and limited-series schedules capture exactly their available laps plus the hold', () => {
  const fixed = createRecordingSchedule(resetPlayback('fixed', 200), 0.2);
  assert.equal(fixed.duration, 6.5); assert.deepEqual(fixed.steps, [200]);
  assert.equal(recordingFrame(fixed, fixed.lapFrames - 1).time, 1);
  assert.equal(recordingFrame(fixed, fixed.lapFrames).done, false);
  assert.equal(recordingFrame(fixed, fixed.totalFrames - 1).done, true);
  const limited = createRecordingSchedule(resetPlayback('ramp', 10, 10), 3.7);
  assert.deepEqual(limited.steps, [1, 2, 3, 5, 8, 10]);
  for (let i = 0; i < limited.steps.length; i++) {
    assert.equal(recordingFrame(limited, (i + 1) * limited.framesPerLap - 1).N, limited.steps[i]);
    assert.equal(recordingFrame(limited, (i + 1) * limited.framesPerLap - 1).completed, true);
  }
  assert.throws(() => createRecordingSchedule(resetPlayback(), 0), /speed/);
  assert.throws(() => recordingFrame(fixed, -1), /frame/);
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
