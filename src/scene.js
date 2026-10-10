import { resamplePath } from './resample.js';
import { computeFFT, reconstructComplex, dftCentroid, complexSeriesError } from './dft.js';
import { computeRealSeries, sampleRealSeries, realSeriesError, orderedArms } from './realseries.js';

export function createScene(points, samples = 1024) {
  const target = resamplePath(points, samples);
  if (target.length < 3) throw new Error('Draw a longer outline');
  const bounds = computeRealSeries(target).bounds;
  const center = dftCentroid(target), size = Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY);
  if (!(size > 0)) throw new Error('The outline has no extent');
  const normalized = target.map(p => ({ x: (p.x - center.x) * 240 / size, y: (p.y - center.y) * 240 / size }));
  return sceneFromSeries(computeRealSeries(normalized), normalized);
}

export function sceneFromSeries(series, target = sampleRealSeries(series)) {
  return { series, target, coefficients: computeFFT(target), center: dftCentroid(target) };
}

export function sceneFromLegacy(coefficients) {
  if (!coefficients.length || coefficients.length > 4096) throw new Error('Shared drawing has no usable coefficients');
  // Legacy URLs had no target metadata: their decoded reconstruction becomes
  // the target. Preserve their exact coefficient order for the single chain.
  const target = Array.from({ length: 1024 }, (_, i) => {
    return reconstructComplex(coefficients, i / 1024);
  });
  const scene = sceneFromSeries(computeRealSeries(target), target);
  scene.coefficients = coefficients; scene.center = { x: 0, y: 0 };
  return scene;
}

export function prepareScene(scene, { mode = 'real', N = 10, order = 'frequency', samples = 2048 } = {}) {
  const maxN = mode === 'real' ? Math.min(200, scene.series.K) : Math.min(2000, scene.coefficients.length);
  N = Math.max(1, Math.min(Math.floor(N), maxN));
  const xArms = orderedArms(scene.series.x, N, order), yArms = orderedArms(scene.series.y, N, order);
  let curve, error;
  if (mode === 'real') {
    curve = sampleRealSeries(scene.series, N, samples); error = realSeriesError(scene.series, N);
  } else {
    curve = Array.from({ length: samples }, (_, i) => {
      return reconstructComplex(scene.coefficients, i / samples, N, scene.center.x, scene.center.y);
    });
    error = complexSeriesError(scene.coefficients, N, scene.series.bounds.diagonal);
  }
  return { mode, N, order, xArms, yArms, curve, error };
}
