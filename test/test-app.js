import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import zlib from 'node:zlib';
import { setCompressor } from '../src/codec.js';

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
  let copied = '';
  const recorders = [];
  class FakeRecorder {
    static isTypeSupported(type) { return type === 'video/webm;codecs=vp8'; }
    constructor(stream, options) { this.stream = stream; this.mimeType = options.mimeType; this.state = 'inactive'; recorders.push(this); }
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['frame']) }); this.onstop(); }
  }
  const globals = {
    document: { getElementById: get, createElement: () => new Element('generated'), addEventListener: (type, fn) => listeners.set(type, fn) },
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
    get('btnRecord').dispatch('click');
    assert.equal(get('settings').disabled, true); assert.equal(get('btnPlay').disabled, true);
    const recorder = recorders.at(-1); tick(6000);
    for (let i = 1; i <= 51; i++) tick(6000 + i * 100);
    assert.equal(recorder.state, 'recording', 'the completed lap stays on screen before stopping');
    tick(11500);
    assert.equal(recorder.state, 'inactive'); assert.equal(get('settings').disabled, false);
    assert.ok(get('downloadLink').href.startsWith('blob:'));
    listeners.get('pagehide')();
  } finally {
    for (const [key, descriptor] of old) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; }
  }
});
