import { fftComplex } from './fft.js';
export const ERROR_DESCRIPTION = 'RMS distance between reconstruction and target at the M equally spaced contour samples, divided by the target bounding-box diagonal, as a percentage.';
const TAU = 2 * Math.PI;

export function pathBounds(points) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of points) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
  return { minX, minY, maxX, maxY, diagonal: Math.hypot(maxX - minX, maxY - minY) };
}

export function computeRealSeries(points, K = Math.floor(points.length / 2)) {
  const M = points.length;
  if (M < 2 || points.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))) throw new Error('A finite periodic path is required');
  if (!Number.isInteger(K) || K < 0 || K > Math.floor(M / 2)) throw new Error('Invalid maximum harmonic');
  const coordinate = key => {
    const re = Float64Array.from(points, p => p[key]), im = new Float64Array(M);
    fftComplex(re, im);
    const terms = [];
    for (let k = 1; k <= K; k++) {
      const nyquist = M % 2 === 0 && k === M / 2, factor = nyquist ? 1 : 2;
      const a = factor * re[k] / M, b = nyquist ? 0 : -factor * im[k] / M;
      terms.push({ k, a, b, amp: Math.hypot(a, b), phase: Math.atan2(-b, a), nyquist });
    }
    return { a0: re[0] / M, terms };
  };
  return { M, K, x: coordinate('x'), y: coordinate('y'), bounds: pathBounds(points) };
}

export function evaluateCoordinate(series, t, N = series.terms.length) {
  let value = series.a0;
  for (const term of series.terms) {
    if (term.k > N) continue;
    const angle = TAU * term.k * t;
    value += term.a * Math.cos(angle) + term.b * Math.sin(angle);
  }
  return value;
}

export function reconstructReal(series, t, N = series.K) {
  return { x: evaluateCoordinate(series.x, t, N), y: evaluateCoordinate(series.y, t, N) };
}

export function sampleRealSeries(series, N = series.K, samples = series.M) {
  return Array.from({ length: samples }, (_, i) => reconstructReal(series, i / samples, N));
}

export function rmsErrorPercent(target, reconstruction) {
  if (target.length !== reconstruction.length || !target.length) throw new Error('Error metric requires matching samples');
  let squared = 0;
  for (let i = 0; i < target.length; i++) squared += (target[i].x - reconstruction[i].x) ** 2 + (target[i].y - reconstruction[i].y) ** 2;
  const diagonal = pathBounds(target).diagonal;
  return diagonal ? 100 * Math.sqrt(squared / target.length) / diagonal : squared ? Infinity : 0;
}

export function coordinateEnergy(series) {
  return series.a0 ** 2 + series.terms.reduce((sum, term) => sum + (term.a ** 2 + term.b ** 2) * (term.nyquist ? 1 : 0.5), 0);
}

export function realSeriesError(series, N) {
  // Parseval makes this exactly the sample RMS metric, without evaluating M
  // points on every UI update. Requires the complete series, including Nyquist.
  if (series.K !== Math.floor(series.M / 2)) throw new Error('Error metric requires the full target series');
  let squared = 0;
  for (const coordinate of [series.x, series.y]) for (const term of coordinate.terms) {
    if (term.k > N) squared += (term.a ** 2 + term.b ** 2) * (term.nyquist ? 1 : 0.5);
  }
  return series.bounds.diagonal ? 100 * Math.sqrt(squared) / series.bounds.diagonal : 0;
}

export function orderedArms(coordinate, N, order = 'frequency') {
  const terms = coordinate.terms.filter(term => term.k <= N);
  return order === 'amplitude' ? terms.sort((a, b) => b.amp - a.amp || a.k - b.k) : terms;
}

export function computeRealChain(coordinate, t, N, origin, rotation = 0, order = 'frequency', arms = null) {
  let x = origin.x, y = origin.y;
  const circles = [];
  for (const term of arms || orderedArms(coordinate, N, order)) {
    const angle = TAU * term.k * t + term.phase + rotation;
    const cx = x, cy = y;
    x += term.amp * Math.cos(angle); y += term.amp * Math.sin(angle);
    circles.push({ cx, cy, x, y, r: term.amp, k: term.k });
  }
  return { circles, tipX: x, tipY: y };
}
