import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeDFT, dftCentroid, computeEpicycles } from '../src/dft.js';

function randomPoints(N, seed) {
  // deterministic PRNG so the test is reproducible
  let s = seed >>> 0;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const pts = [];
  for (let i = 0; i < N; i++) pts.push({ x: rnd() * 200 - 100, y: rnd() * 200 - 100 });
  return pts;
}

test('DFT -> inverse DFT round-trips a random signal to 1e-9', () => {
  for (const N of [4, 16, 32, 64]) {
    for (const seed of [1, 7, 12345]) {
      const points = randomPoints(N, seed);
      const coeffs = computeDFT(points);
      assert.equal(coeffs.length, N);
      const c = dftCentroid(points);
      let worst = 0;
      for (let i = 0; i < N; i++) {
        const { tipX, tipY } = computeEpicycles(coeffs, i / N, N, c.x, c.y);
        const ex = Math.abs(tipX - points[i].x);
        const ey = Math.abs(tipY - points[i].y);
        if (ex > worst) worst = ex;
        if (ey > worst) worst = ey;
      }
      assert.ok(worst < 1e-9, `N=${N} seed=${seed}: worst round-trip error ${worst}`);
    }
  }
});

test('DFT reconstructs an offset circle exactly', () => {
  const cx0 = 37, cy0 = -21, R = 15;
  const N = 32;
  const points = [];
  for (let i = 0; i < N; i++) {
    const a = (i / N) * 2 * Math.PI;
    points.push({ x: cx0 + R * Math.cos(a), y: cy0 + R * Math.sin(a) });
  }
  const coeffs = computeDFT(points);
  const c = dftCentroid(points);
  assert.ok(Math.abs(c.x - cx0) < 1e-9 && Math.abs(c.y - cy0) < 1e-9);
  for (let i = 0; i < N; i++) {
    const { tipX, tipY } = computeEpicycles(coeffs, i / N, N, c.x, c.y);
    assert.ok(Math.abs(tipX - points[i].x) < 1e-9);
    assert.ok(Math.abs(tipY - points[i].y) < 1e-9);
  }
});

test('DFT is amplitude-sorted and maps frequencies as 0, 1, -1, 2, -2...', () => {
  const points = randomPoints(32, 42);
  const coeffs = computeDFT(points);
  for (let i = 1; i < coeffs.length; i++) {
    assert.ok(coeffs[i - 1].amp >= coeffs[i].amp - 1e-12);
  }
  const freqs = coeffs.map((c) => c.freq).sort((a, b) => a - b);
  assert.deepEqual(freqs, [
    ...Array.from({ length: 15 }, (_, i) => -(15 - i)), // -15..-1
    0,
    ...Array.from({ length: 16 }, (_, i) => i + 1)      // 1..16
  ]);
});

test('dftCentroid is the coordinate-wise mean', () => {
  const pts = [{ x: 1, y: 2 }, { x: 3, y: 6 }, { x: 8, y: 1 }];
  const c = dftCentroid(pts);
  assert.deepEqual(c, { x: 4, y: 3 });
});

test('computeEpicycles with n=0 returns the static centroid', () => {
  const coeffs = [{ freq: 1, amp: 5, phase: 0, re: 5, im: 0 }];
  const { circles, tipX, tipY } = computeEpicycles(coeffs, 0.25, 0, 10, 20);
  assert.equal(circles.length, 0);
  assert.equal(tipX, 10);
  assert.equal(tipY, 20);
});

test('computeEpicycles applies phase at time 0', () => {
  const coeffs = [{ freq: 2, amp: 5, phase: Math.PI / 2, re: 0, im: 5 }];
  const { circles } = computeEpicycles(coeffs, 0, 1, 0, 0);
  assert.equal(circles.length, 1);
  // at t=0, angle = phase = pi/2 -> tip = (amp*cos, amp*sin) = (0, 5)
  assert.ok(Math.abs(circles[0].x - 0) < 1e-12);
  assert.ok(Math.abs(circles[0].y - 5) < 1e-12);
  assert.equal(circles[0].r, 5);
});
