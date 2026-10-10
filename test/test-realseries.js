import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeRealSeries, reconstructReal, sampleRealSeries, realSeriesError, rmsErrorPercent, coordinateEnergy, computeRealChain } from '../src/realseries.js';
import { computeDFT, computeEpicycles, dftCentroid } from '../src/dft.js';
import { generatePreset } from '../src/presets.js';

test('real-series knight RMS error is non-increasing and vanishes at full K', () => {
  const target = generatePreset('knight', 256), series = computeRealSeries(target);
  let previous = Infinity;
  for (let N = 0; N <= series.K; N++) {
    const error = realSeriesError(series, N);
    assert.ok(error <= previous + 1e-12); previous = error;
    if ([0, 1, 10, 50, series.K].includes(N)) assert.ok(Math.abs(error - rmsErrorPercent(target, sampleRealSeries(series, N))) < 1e-10);
  }
  assert.equal(previous, 0);
  assert.ok(rmsErrorPercent(target, sampleRealSeries(series)) < 1e-10);
});
test('Parseval holds for both coordinates, odd/even sizes and nonzero Nyquist', () => {
  for (const M of [7, 8, 31, 32, 127]) {
    const points = Array.from({ length: M }, (_, i) => ({ x: 3 + Math.sin(i * 2.3) + (i % 2 ? 2 : -2), y: -4 + Math.cos(i * 0.7) }));
    const series = computeRealSeries(points);
    for (const key of ['x', 'y']) {
      const energy = points.reduce((sum, p) => sum + p[key] ** 2, 0) / M;
      assert.ok(Math.abs(coordinateEnergy(series[key]) - energy) < 1e-10, `${M} ${key}`);
    }
  }
});
test('real and complex DFT agree with the target at every full-K sample', () => {
  for (const M of [7, 8, 63, 64]) {
    const points = generatePreset('cat', M), series = computeRealSeries(points), coeffs = computeDFT(points), center = dftCentroid(points);
    for (let i = 0; i < M; i++) {
      const real = reconstructReal(series, i / M), complex = computeEpicycles(coeffs, i / M, M, center.x, center.y);
      assert.ok(Math.hypot(real.x - complex.tipX, real.y - complex.tipY) < 1e-9);
      assert.ok(Math.hypot(real.x - points[i].x, real.y - points[i].y) < 1e-9);
    }
  }
});
test('rotated y-chain and x-chain project to the reconstruction for either arm order', () => {
  const series = computeRealSeries(generatePreset('knight', 128));
  for (const order of ['frequency', 'amplitude']) for (const t of [0, 0.137, 0.9]) {
    const x = computeRealChain(series.x, t, 10, { x: series.x.a0, y: -100 }, 0, order);
    const y = computeRealChain(series.y, t, 10, { x: -100, y: series.y.a0 }, Math.PI / 2, order);
    const p = reconstructReal(series, t, 10);
    assert.ok(Math.abs(x.tipX - p.x) < 1e-10); assert.ok(Math.abs(y.tipY - p.y) < 1e-10);
    assert.equal(x.circles.length, 10); assert.equal(y.circles.length, 10);
  }
});
test('constant targets and invalid series have predictable errors', () => {
  const points = Array.from({ length: 8 }, () => ({ x: 2, y: 3 }));
  assert.equal(realSeriesError(computeRealSeries(points), 0), 0);
  assert.equal(rmsErrorPercent(points, points), 0);
  assert.throws(() => computeRealSeries([]), /periodic/);
  assert.throws(() => computeRealSeries(points, 5), /harmonic/);
});
