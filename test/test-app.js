import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import zlib from 'node:zlib';
import { setCompressor } from '../src/codec.js';
import { RAMP_STEPS } from '../src/playback.js';

// Headless DOM wiring check only; the coordinator owns real browser checks.
// It exercises actual event handlers, Canvas commands and URL loading.
test('app boots, switches inputs and modes, ramps, shares, and reports bad links in Node', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const elements = new Map(), calls = [], callbacks = [], listeners = new Map();
  const context = Object.fromEntries(['save', 'restore', 'setTransform', 'fillRect', 'translate', 'scale', 'beginPath', 'moveTo', 'lineTo', 'closePath', 'arc', 'stroke', 'fill', 'setLineDash', 'fillText'].map(key => [key, (...args) => calls.push([key, ...args])]));
  class Element {
    constructor(id) {
      this.id = id; this.value = ''; this.disabled = false; this.textContent = ''; this.attributes = new Map(); this.handlers = new Map();
      const classes = new Set();
      this.classList = { add: key => classes.add(key), remove: key => classes.delete(key), contains: key => classes.has(key),
        toggle: (key, force) => { const add = force === undefined ? !classes.has(key) : force; if (add) classes.add(key); else classes.delete(key); return add; } };
      this.clientWidth = 900; this.clientHeight = 780;
    }
    addEventListener(type, fn) { this.handlers.set(type, fn); }
    dispatch(type, extra = {}) { return this.handlers.get(type)?.({ target: this, preventDefault() {}, ...extra }); }
    setAttribute(key, value) { this.attributes.set(key, value); }
    removeAttribute(key) { this.attributes.delete(key); }
    getContext() { return context; }
    getBoundingClientRect() { return { left: 0, top: 0 }; }
    setPointerCapture() {} releasePointerCapture() {} click() {}
    captureStream(fps) { this.captureFPS = fps; return { getTracks: () => [{ stop() {} }] }; }
  }
  for (const match of html.matchAll(/id="([^"]+)"/g)) elements.set(match[1], new Element(match[1]));
  const get = id => { const element = elements.get(id); assert.ok(element, `HTML contains ${id}`); return element; };
  const old = new Map(['document', 'window', 'ResizeObserver', 'requestAnimationFrame', 'location', 'navigator', 'MediaRecorder'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  let copied = '', mp4Supported = false;
  const recorders = [];
  class FakeRecorder {
    static isTypeSupported(type) { return type === 'video/webm;codecs=vp8' || mp4Supported && type === 'video/mp4;codecs=avc1'; }
    constructor(stream, options) { this.stream = stream; this.options = options; this.mimeType = options.mimeType; this.state = 'inactive'; recorders.push(this); }
    start() { this.state = 'recording'; }
    pause() { this.state = 'paused'; }
    resume() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['frame']) }); this.onstop(); }
  }
  const globals = {
    document: { hidden: false, getElementById: get, createElement: () => new Element('generated'), addEventListener: (type, fn) => listeners.set(type, fn) },
    window: { devicePixelRatio: 2, matchMedia: () => ({ matches: false }), addEventListener: (type, fn) => listeners.set(type, fn) },
    ResizeObserver: class { observe() {} }, requestAnimationFrame: callback => callbacks.push(callback),
    MediaRecorder: FakeRecorder, location: { hash: '', origin: 'https://example.test', pathname: '/' }, navigator: { clipboard: { writeText: async value => { copied = value; } } }
  };
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, value });
  setCompressor(b => zlib.deflateSync(b), b => zlib.inflateSync(b));
  try {
    await import('../src/app.js');
    const tick = time => callbacks.shift()(time);
    tick(0);
    assert.ok(calls.some(c => c[0] === 'fillText' && c[1] === 'N = 10'));
    assert.equal(get('circleVal').textContent, 10); assert.equal(get('mainCanvas').width, 1800);
    assert.ok(get('metric').title.includes('bounding-box diagonal'));
    assert.ok(get('recordingNote').textContent.includes('6.5 s (1 lap + 1.5 s hold)'), 'duration is visible before recording');
    get('seriesMode').value = 'complex'; get('seriesMode').dispatch('change'); tick(16);
    assert.equal(get('countLabel').textContent, 'Arms'); assert.equal(get('armOrder').disabled, true);
    get('seriesMode').value = 'real'; get('seriesMode').dispatch('change');
    get('playbackMode').value = 'ramp'; get('playbackMode').dispatch('change');
    assert.equal(get('circleSlider').disabled, true); assert.equal(get('circleVal').textContent, 1);
    tick(32); for (let i = 1; i <= 51; i++) tick(32 + i * 100);
    assert.equal(get('circleVal').textContent, 2);
    await get('btnCopyLink').dispatch('click'); assert.ok(copied.startsWith('https://example.test/#c=v2.'));
    globalThis.location.hash = copied.split('#')[1] ? '#' + copied.split('#')[1] : '';
    listeners.get('hashchange')(); assert.equal(get('circleVal').textContent, 2, 'shared ramp resumes at N');
    globalThis.location.hash = '#c=malformed!'; listeners.get('hashchange')();
    assert.ok(get('status').textContent.startsWith('Invalid share link:')); assert.ok(get('status').classList.contains('error'));
    get('svgInput').value = 'M0 0 H100 V100 H0 Z'; get('btnSVG').dispatch('click');
    assert.ok(get('status').textContent.startsWith('SVG outline'));
    get('btnDraw').dispatch('click');
    assert.equal(get('btnRecord').disabled, true);
    get('mainCanvas').dispatch('pointerdown', { pointerId: 1, clientX: 200, clientY: 200 });
    get('mainCanvas').dispatch('pointermove', { pointerId: 1, clientX: 300, clientY: 200 });
    get('mainCanvas').dispatch('pointermove', { pointerId: 1, clientX: 300, clientY: 300 });
    get('mainCanvas').dispatch('pointerup', { pointerId: 1 }); tick(5200);
    assert.equal(get('btnRecord').disabled, false); assert.ok(get('status').textContent.startsWith('Your outline'));
    get('playbackMode').value = 'fixed'; get('playbackMode').dispatch('change');
    const fixedN = get('circleVal').textContent;
    get('btnRecord').dispatch('click');
    assert.equal(get('settings').disabled, true); assert.equal(get('btnPlay').disabled, true);
    const recorder = recorders.at(-1);
    let timestamp = 6000;
    tick(timestamp);
    const captureTick = (interval = 1000 / 60) => { calls.length = 0; tick(timestamp += interval); };
    for (let i = 0; i < 300; i++) captureTick();
    assert.equal(recorder.state, 'recording', 'the completed lap stays on screen before stopping');
    assert.equal(calls.filter(c => c[0] === 'closePath').length, 4, 'both canvases close the fixed outline');
    for (let i = 0; i < 89; i++) captureTick();
    assert.equal(recorder.state, 'recording', 'the final hold lasts the full 1.5 seconds');
    captureTick();
    assert.equal(recorder.state, 'inactive'); assert.equal(get('settings').disabled, false);
    assert.ok(get('downloadLink').href.startsWith('blob:'));
    assert.equal(get('downloadLink').download, `fourier-outline-N${fixedN}.webm`);
    assert.equal(get('downloadLink').textContent, 'Download WebM');

    mp4Supported = true;
    get('presetSelect').value = 'knight';
    get('presetSelect').dispatch('change', { target: { value: 'knight', selectedOptions: [{ textContent: 'Chess knight' }] } });
    get('playbackMode').value = 'ramp'; get('playbackMode').dispatch('change');
    get('speedSlider').value = '1000'; get('speedSlider').dispatch('input');
    assert.ok(get('recordingNote').textContent.includes('MP4 · about 2.6 s (11 laps + 1.5 s hold)'));
    get('btnRecord').dispatch('click');
    const rampRecorder = recorders.at(-1), closed = new Set();
    assert.equal(rampRecorder.mimeType, 'video/mp4;codecs=avc1');
    captureTick(); // Establish the first timestamp after restart.
    for (let i = 0; i < 6; i++) captureTick();
    assert.equal(get('circleVal').textContent, 1); assert.equal(rampRecorder.state, 'recording', 'N=1 closure does not stop the ramp');
    assert.equal(calls.filter(c => c[0] === 'closePath').length, 4); closed.add(1);
    globalThis.document.hidden = true; listeners.get('visibilitychange')();
    assert.equal(rampRecorder.state, 'paused'); captureTick(10000);
    assert.equal(get('circleVal').textContent, 1, 'hidden time does not advance the ramp');
    globalThis.document.hidden = false; listeners.get('visibilitychange')();
    assert.equal(rampRecorder.state, 'recording'); captureTick();
    for (let i = 0; i < 60; i++) {
      captureTick();
      if (calls.filter(c => c[0] === 'closePath').length === 4) closed.add(get('circleVal').textContent);
      assert.equal(rampRecorder.state, 'recording', 'all ramp steps finish before the hold');
    }
    assert.deepEqual([...closed], [...RAMP_STEPS]); assert.equal(get('circleVal').textContent, 100);
    for (let i = 0; i < 89; i++) captureTick();
    assert.equal(rampRecorder.state, 'recording'); captureTick();
    assert.equal(rampRecorder.state, 'inactive');
    assert.equal(get('downloadLink').download, 'fourier-knight-ramp.mp4');
    assert.equal(get('downloadLink').textContent, 'Download MP4');
    assert.ok(get('status').textContent.includes('MP4'));
  } finally {
    listeners.get('pagehide')?.();
    for (const [key, descriptor] of old) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; }
  }
});
