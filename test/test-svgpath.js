import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSVGPath, sampleSVGPath } from '../src/svgpath.js';
import { generatePreset, PRESET_PATHS } from '../src/presets.js';

test('SVG M/L/H/V/Z and repeated arguments work in absolute and relative forms', () => {
  const a = parseSVGPath('M 10 10 L 20 10 20 20 H 10 V 10 Z');
  const b = parseSVGPath('m10,10 l10 0 0 10 h-10 v-10 z');
  assert.deepEqual(a, b);
  assert.deepEqual(parseSVGPath('M0 0 10 0 10 10z'), [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 0 }]);
});
test('SVG C/S/Q/T reflect the previous matching control point', () => {
  const smooth = parseSVGPath('M0 0 C10 0 10 10 20 10 S30 20 40 10 Q50 0 60 10 T80 10Z');
  const explicit = parseSVGPath('M0 0 C10 0 10 10 20 10 C30 10 30 20 40 10 Q50 0 60 10 Q70 20 80 10Z');
  const relative = parseSVGPath('m0 0 c10 0 10 10 20 10 s10 10 20 0 q10 -10 20 0 t20 0z');
  assert.deepEqual(smooth, explicit); assert.deepEqual(smooth, relative);
  assert.ok(smooth.length > 20);
});
test('SVG smooth controls reset after an unrelated command', () => {
  assert.deepEqual(parseSVGPath('M0 0 Q10 10 20 0 L30 0 T40 0 S50 0 60 0'),
    parseSVGPath('M0 0 Q10 10 20 0 L30 0 Q30 0 40 0 C40 0 50 0 60 0'));
});
test('SVG A/a elliptical arcs handle rotation, flags, implicit radius expansion and degeneracy', () => {
  const a = parseSVGPath('M10 0 A10 10 0 1 1 -10 0 a10 10 0 1 1 20 0Z', { tolerance: 0.01 });
  assert.ok(a.length > 60);
  for (const p of a) assert.ok(Math.abs(Math.hypot(p.x, p.y) - 10) < 1e-10);
  assert.deepEqual(parseSVGPath('M0 0 A0 10 20 0 0 20 0'), [{ x: 0, y: 0 }, { x: 20, y: 0 }]);
  assert.deepEqual(parseSVGPath('M0 0A5 5 0 0110 10'), parseSVGPath('M0 0 A5 5 0 0 1 10 10'));
  const rotated = parseSVGPath('M0 0 A20 10 45 0 1 30 30');
  assert.deepEqual(rotated.at(-1), { x: 30, y: 30 });
});
test('SVG parser handles signs, decimals and exponents without separators', () => {
  assert.deepEqual(parseSVGPath('M.5-.5L1e1-2E+1z').slice(0, 2), [{ x: 0.5, y: -0.5 }, { x: 10, y: -20 }]);
});
test('malformed and disconnected SVG outlines fail cleanly', () => {
  for (const d of ['', 'L0 0', 'M0', 'M0 0 R1 2', 'M0 0 A1 2 0 2 1 5 5', 'M0 0 L1 1 M3 3 L4 4', 'M0 0 L1e999 1']) assert.throws(() => parseSVGPath(d), /SVG|outline/);
});
test('all original presets provide finite arc-length periodic samples', () => {
  for (const name of [...Object.keys(PRESET_PATHS), 'square', 'star', 'heart', 'infinity']) {
    const points = generatePreset(name);
    assert.equal(points.length, 1024);
    assert.ok(points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)));
  }
  assert.equal(sampleSVGPath('M0 0H10V10H0Z', 64).length, 64);
});
