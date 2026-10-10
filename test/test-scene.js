import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScene, prepareScene, sceneFromSeries, sceneFromLegacy } from '../src/scene.js';
import { generatePreset } from '../src/presets.js';
import { computeDFT, computeFFT, computeEpicycles, reconstructComplex } from '../src/dft.js';
import { rmsErrorPercent } from '../src/realseries.js';
import { resetPlayback, advancePlayback, RAMP_STEPS } from '../src/playback.js';
import { fitScene, renderScene, PALETTE } from '../src/renderer.js';

function canvasSpy() {
  const calls = [], stack = [];
  let scale = 1;
  const ctx = Object.fromEntries(['save', 'restore', 'setTransform', 'fillRect', 'translate', 'scale', 'beginPath', 'moveTo', 'lineTo', 'closePath', 'arc', 'stroke', 'fill', 'setLineDash', 'fillText'].map(key => [key, (...args) => {
    calls.push({ key, args, scale, font: ctx.font, lineWidth: ctx.lineWidth, fillStyle: ctx.fillStyle, strokeStyle: ctx.strokeStyle,
      alpha: ctx.globalAlpha, composite: ctx.globalCompositeOperation, shadowBlur: ctx.shadowBlur });
    if (key === 'save') stack.push({ scale, properties: Object.fromEntries(Object.entries(ctx).filter(([, value]) => typeof value !== 'function')) });
    if (key === 'restore') { const saved = stack.pop(); scale = saved.scale; Object.assign(ctx, saved.properties); }
    if (key === 'setTransform') scale = args[0];
    if (key === 'scale') scale *= args[0];
  }]));
  return { ctx, calls };
}
test('FFT coefficients and sample RMS errors match the original complex DFT', () => {
  const points = generatePreset('knight', 128), ref = computeDFT(points), actual = computeFFT(points);
  for (const c of actual) {
    const r = ref.find(t => t.freq === c.freq);
    assert.ok(Math.hypot(c.re - r.re, c.im - r.im) < 1e-10);
  }
  const scene = createScene(points, 128);
  for (const N of [1, 10, 50, 128]) {
    const prepared = prepareScene(scene, { mode: 'complex', N, samples: 128 });
    assert.ok(Math.abs(prepared.error - rmsErrorPercent(scene.target, prepared.curve)) < 1e-10);
    const p = reconstructComplex(scene.coefficients, 0.314, N, scene.center.x, scene.center.y);
    const chain = computeEpicycles(scene.coefficients, 0.314, N, scene.center.x, scene.center.y);
    assert.ok(Math.hypot(p.x - chain.tipX, p.y - chain.tipY) < 1e-12);
  }
});
test('the fixed animation closes a complete lap and preserves its finished curve', () => {
  let state = resetPlayback('fixed', 10);
  state = advancePlayback(state, 1, 0.5); assert.equal(state.time, 0.5); assert.equal(state.completed, false);
  state = advancePlayback(state, 1, 0.5); assert.equal(state.time, 0); assert.equal(state.completed, true); assert.equal(state.laps, 1);
  state = advancePlayback(state, 0.25, 0.5); assert.equal(state.completed, true); assert.equal(state.time, 0.125);
});
test('ramp runs the exact sequence for one lap each and ends with a complete N=100 curve', () => {
  let state = resetPlayback('ramp');
  const visited = [];
  for (let i = 0; i < RAMP_STEPS.length; i++) {
    visited.push(state.N); state = advancePlayback(state, 2, 0.5);
    if (!state.finished) assert.equal(state.time, 0);
  }
  assert.deepEqual(visited, [...RAMP_STEPS]); assert.equal(state.finished, true); assert.equal(state.completed, true); assert.equal(state.time, 1); assert.equal(state.N, 100);
  assert.equal(advancePlayback(state, 1, 1), state);
  assert.deepEqual(advancePlayback(resetPlayback('ramp'), 11, 1), state);
});
test('ramp skips harmonics beyond the available series and rejects invalid time', () => {
  const state = resetPlayback('ramp', 10, 10);
  assert.deepEqual(state.steps, [1, 2, 3, 5, 8, 10]);
  assert.equal(advancePlayback(state, 10, 1).N, 10);
  assert.throws(() => advancePlayback(state, Infinity, 1), /interval/);
});
test('both display modes fit desktop, mobile and portrait geometry inside the canvas', () => {
  const scene = createScene(generatePreset('knight'));
  for (const mode of ['real', 'complex']) for (const N of [1, 10, 200]) for (const [width, height] of [[1080, 1350], [390, 750], [1100, 800]]) {
    const prepared = prepareScene(scene, { mode, N, samples: 64 }), layout = fitScene(scene, prepared, width, height);
    assert.ok(layout.scale > 0);
    assert.ok(layout.tx + layout.minX * layout.scale >= layout.pad - 1e-9);
    assert.ok(layout.tx + layout.maxX * layout.scale <= width - layout.pad + 1e-9);
    assert.ok(layout.ty + layout.minY * layout.scale >= layout.header - 1e-9);
    assert.ok(layout.ty + layout.maxY * layout.scale <= height - layout.footer + 1e-9);
  }
});
test('renderer uses two batched chains, warm closed strokes and captured N/error labels', () => {
  const scene = createScene(generatePreset('knight')), prepared = prepareScene(scene, { N: 200, samples: 256 });
  const { ctx, calls } = canvasSpy();
  const result = renderScene(ctx, 1080, 1350, scene, prepared, { ...resetPlayback('fixed', 200), completed: true, time: 0.4 });
  assert.ok(Number.isFinite(result.tipX) && Number.isFinite(result.tipY));
  assert.ok(calls.some(c => c.key === 'fillText' && c.args[0] === 'N = 200'));
  assert.ok(calls.some(c => c.key === 'fillText' && c.args[0].startsWith('error = ')));
  assert.equal(calls.filter(c => c.key === 'arc').length, 403);
  assert.ok(calls.filter(c => c.key === 'stroke').length <= 7, 'arms and circles are batched');
  assert.equal(calls.filter(c => c.key === 'closePath').length, 2, 'target and full traced curve close');
  assert.ok(calls.some(c => c.key === 'setLineDash' && c.args[0].length === 2));
});
test('every portrait frame starts with an opaque full background before any scene drawing', () => {
  const scene = createScene(generatePreset('knight')), { ctx, calls } = canvasSpy();
  for (const mode of ['real', 'complex']) for (const N of [1, 10, 100]) {
    // Simulate a context left with a transform, transparency and compositing.
    ctx.setTransform(3, 0, 0, 3, 400, 200); ctx.globalAlpha = 0.1; ctx.globalCompositeOperation = 'destination-in'; ctx.shadowBlur = 20;
    const start = calls.length;
    renderScene(ctx, 1080, 1350, scene, prepareScene(scene, { mode, N, samples: 64 }), resetPlayback('ramp'));
    const first = calls.slice(start, start + 3);
    assert.deepEqual(first.map(c => c.key), ['save', 'setTransform', 'fillRect']);
    assert.deepEqual(first[1].args, [1, 0, 0, 1, 0, 0]);
    assert.deepEqual(first[2].args, [0, 0, 1080, 1350]);
    assert.equal(first[2].fillStyle, PALETTE.background); assert.equal(first[2].alpha, 1);
    assert.equal(first[2].composite, 'copy'); assert.equal(first[2].shadowBlur, 0);
  }
});
test('portrait typography, lines, dots, dashes and glow scale with frame height', () => {
  const scene = createScene(generatePreset('knight')), prepared = prepareScene(scene, { N: 10, samples: 64 });
  const playback = { ...resetPlayback(), completed: true, time: 0.4 };
  const frames = [[540, 675], [1080, 1350]].map(([width, height]) => {
    const { ctx, calls } = canvasSpy();
    renderScene(ctx, width, height, scene, prepared, playback, { spectrum: true, overlay: true });
    return calls;
  });
  const texts = frames.map(calls => calls.filter(c => c.key === 'fillText'));
  for (let i = 0; i < texts[0].length; i++) {
    assert.equal(texts[0][i].args[0], texts[1][i].args[0]);
    const pixels = texts.map(calls => Number(calls[i].font.match(/([\d.]+)px/)[1]) * calls[i].scale);
    assert.ok(Math.abs(pixels[1] - 2 * pixels[0]) < 1e-9, `${texts[1][i].args[0]} scales with height`);
    const minimum = texts[1][i].args[0].startsWith('N =') ? 70 : 18;
    assert.ok(pixels[1] >= minimum, `${texts[1][i].args[0]} is readable at export size`);
  }
  for (const key of ['stroke', 'arc', 'setLineDash']) {
    const items = frames.map(calls => calls.filter(c => c.key === key));
    assert.equal(items[0].length, items[1].length);
    for (let i = 0; i < items[0].length; i++) {
      const sizes = items.map(calls => key === 'stroke' ? calls[i].lineWidth * calls[i].scale :
        key === 'arc' ? calls[i].args[2] * calls[i].scale : (calls[i].args[0][0] || 0) * calls[i].scale);
      assert.ok(Math.abs(sizes[1] - 2 * sizes[0]) < 1e-9, `${key} scales with height`);
    }
  }
  const curve = frames[1].find(c => c.key === 'stroke' && c.strokeStyle === PALETTE.curve);
  assert.ok(curve.lineWidth * curve.scale >= 5, 'the warm contour is bold');
  const glow = frames.map(calls => calls.find(c => c.key === 'stroke' && c.shadowBlur > 0));
  assert.equal(glow[1].shadowBlur, 2 * glow[0].shadowBlur);
});
test('screen DPR fills the backing store while keeping layout in logical pixels', () => {
  const scene = createScene(generatePreset('cat')), prepared = prepareScene(scene, { samples: 64 });
  const { ctx, calls } = canvasSpy();
  const result = renderScene(ctx, 390, 750, scene, prepared, resetPlayback(), { pixelRatio: 2 });
  assert.deepEqual(calls.find(c => c.key === 'fillRect').args, [0, 0, 780, 1500]);
  assert.deepEqual(calls.filter(c => c.key === 'setTransform')[1].args, [2, 0, 0, 2, 0, 0]);
  assert.deepEqual(result.layout, fitScene(scene, prepared, 390, 750));
});
test('restoring a real target or a legacy scene preserves its reconstruction', () => {
  const scene = createScene(generatePreset('cat', 128), 128), restored = sceneFromSeries(scene.series);
  assert.ok(rmsErrorPercent(scene.target, restored.target) < 1e-10);
  const coeffs = [{ freq: 1, amp: 5, phase: 0, re: 5, im: 0 }], legacy = sceneFromLegacy(coeffs);
  assert.deepEqual(legacy.coefficients, coeffs); assert.equal(legacy.target[0].x, 5);
});
