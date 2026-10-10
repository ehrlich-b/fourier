// A filled mask, rather than scattered edge pixels, supplies one periodic outline.
import { resamplePath } from './resample.js';

export function otsuThreshold(values) {
  const hist = new Uint32Array(256);
  for (const value of values) hist[Math.max(0, Math.min(255, Math.round(value)))]++;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let weight = 0, partial = 0, best = -1, threshold = 0;
  for (let i = 0; i < 255; i++) {
    weight += hist[i]; partial += i * hist[i];
    if (!weight || weight === values.length) continue;
    const delta = partial / weight - (sum - partial) / (values.length - weight);
    const score = weight * (values.length - weight) * delta * delta;
    if (score > best) { best = score; threshold = i; }
  }
  return threshold;
}

export function foregroundMask(data, width, height, { invert = false } = {}) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      data.length !== width * height * 4) throw new Error('Invalid image dimensions');
  const n = width * height;
  const luminance = new Uint8Array(n), alpha = new Uint8Array(n);
  let transparent = false;
  for (let i = 0; i < n; i++) {
    alpha[i] = data[4 * i + 3];
    if (alpha[i] < 255) transparent = true;
    luminance[i] = Math.round(0.2126 * data[4 * i] + 0.7152 * data[4 * i + 1] + 0.0722 * data[4 * i + 2]);
  }
  const threshold = otsuThreshold(transparent ? alpha : luminance);
  const mask = new Uint8Array(n);
  let count = 0, darkBorder = 0, border = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    mask[i] = transparent ? Number(data[4 * i + 3] > threshold) : Number(luminance[i] <= threshold);
    count += mask[i];
    if (x === 0 || y === 0 || x === width - 1 || y === height - 1) { border++; darkBorder += mask[i]; }
  }
  // A border dominated by one class is strong background evidence. Otherwise
  // prefer the minority class, which also handles objects touching the frame.
  let flipped = false;
  if (!transparent && count > 0 && count < n) {
    flipped = darkBorder / border >= 0.8 || (darkBorder / border > 0.2 && count > n / 2);
  }
  if (flipped !== invert) for (let i = 0; i < n; i++) mask[i] ^= 1;
  return { mask, source: transparent ? 'alpha' : 'luminance', threshold, inverted: flipped !== invert };
}

export function largestComponent(mask, width, height) {
  const visited = new Uint8Array(mask.length), queue = new Int32Array(mask.length);
  let largest = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || visited[start]) continue;
    let head = 0, tail = 1;
    queue[0] = start; visited[start] = 1;
    while (head < tail) {
      const i = queue[head++], x = i % width, y = Math.floor(i / width);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const j = ny * width + nx;
        if (mask[j] && !visited[j]) { visited[j] = 1; queue[tail++] = j; }
      }
    }
    if (tail > largest.length) largest = Array.from(queue.subarray(0, tail));
  }
  const result = new Uint8Array(mask.length);
  for (const i of largest) result[i] = 1;
  return result;
}

export function fillHoles(mask, width, height) {
  // Complementary 4-connectivity preserves diagonal 8-connected foreground.
  const exterior = new Uint8Array(mask.length), queue = new Int32Array(mask.length);
  let head = 0, tail = 0;
  const visit = i => { if (!mask[i] && !exterior[i]) { exterior[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < width; x++) { visit(x); visit((height - 1) * width + x); }
  for (let y = 0; y < height; y++) { visit(y * width); visit(y * width + width - 1); }
  while (head < tail) {
    const i = queue[head++], x = i % width, y = Math.floor(i / width);
    if (x) visit(i - 1);
    if (x + 1 < width) visit(i + 1);
    if (y) visit(i - width);
    if (y + 1 < height) visit(i + width);
  }
  return Uint8Array.from(mask, (_, i) => exterior[i] ? 0 : 1);
}

export function polygonMetrics(points) {
  let twiceArea = 0, x = 0, y = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const cross = a.x * b.y - b.x * a.y;
    twiceArea += cross; x += (a.x + b.x) * cross; y += (a.y + b.y) * cross;
  }
  return { area: twiceArea / 2, centroid: twiceArea ? { x: x / (3 * twiceArea), y: y / (3 * twiceArea) } : { x: 0, y: 0 } };
}

export function marchingSquares(mask, width, height) {
  // Samples are at pixel centers. A zero-valued one-pixel pad closes even
  // objects touching an image edge. Saddles connect diagonal foreground.
  const pairs = [[], [3, 0], [0, 1], [3, 1], [1, 2], [0, 1, 2, 3], [0, 2], [3, 2],
    [2, 3], [0, 2], [3, 0, 1, 2], [1, 2], [1, 3], [0, 1], [3, 0], []];
  const graph = new Map();
  const sample = (x, y) => x < 0 || y < 0 || x >= width || y >= height ? 0 : Number(Boolean(mask[y * width + x]));
  const add = (a, b) => { if (!graph.has(a)) graph.set(a, []); graph.get(a).push(b); };
  for (let y = -1; y < height; y++) for (let x = -1; x < width; x++) {
    const code = sample(x, y) | sample(x + 1, y) << 1 | sample(x + 1, y + 1) << 2 | sample(x, y + 1) << 3;
    if (!code || code === 15) continue;
    const edges = [[2 * x + 1, 2 * y], [2 * x + 2, 2 * y + 1], [2 * x + 1, 2 * y + 2], [2 * x, 2 * y + 1]];
    for (let i = 0; i < pairs[code].length; i += 2) {
      const a = edges[pairs[code][i]].join(','), b = edges[pairs[code][i + 1]].join(',');
      add(a, b); add(b, a);
    }
  }
  const visited = new Set();
  let outer = [], area = 0;
  for (const start of graph.keys()) {
    if (visited.has(start)) continue;
    const loop = [];
    let previous = null, current = start;
    do {
      if (visited.has(current)) throw new Error('Silhouette boundary is not a closed loop');
      visited.add(current);
      const [x, y] = current.split(',').map(Number);
      loop.push({ x: x / 2, y: y / 2 });
      const neighbors = graph.get(current);
      const next = neighbors[0] === previous ? neighbors[1] : neighbors[0];
      previous = current; current = next;
    } while (current !== start);
    const signedArea = polygonMetrics(loop).area;
    if (Math.abs(signedArea) > area) {
      area = Math.abs(signedArea); outer = signedArea < 0 ? loop.reverse() : loop;
    }
  }
  if (outer.length) outer.push({ ...outer[0] });
  return outer; // explicitly closed, positive signed area (clockwise on screen)
}

export function smoothContour(points, sigma = 0.8) {
  if (sigma <= 0 || points.length < 4) return points.map(p => ({ ...p }));
  const closed = points[0].x === points.at(-1).x && points[0].y === points.at(-1).y;
  const n = points.length - Number(closed), radius = Math.ceil(3 * sigma);
  const weights = Array.from({ length: 2 * radius + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * sigma ** 2)));
  const total = weights.reduce((a, b) => a + b, 0);
  const result = Array.from({ length: n }, (_, i) => {
    let x = 0, y = 0;
    for (let j = -radius; j <= radius; j++) {
      const p = points[((i + j) % n + n) % n], weight = weights[j + radius] / total;
      x += p.x * weight; y += p.y * weight;
    }
    return { x, y };
  });
  result.push({ ...result[0] });
  return result;
}

export function extractSilhouette(data, width, height, { samples = 1024, sigma = 0.8, invert = false } = {}) {
  if (!Number.isInteger(samples) || samples < 3) throw new Error('At least three contour samples are required');
  const foreground = foregroundMask(data, width, height, { invert });
  const mask = fillHoles(largestComponent(foreground.mask, width, height), width, height);
  const contour = marchingSquares(mask, width, height);
  if (contour.length < 4) throw new Error('No silhouette found; try Invert or Line art');
  // M periodic samples omit the duplicate endpoint; last -> first closes them.
  const points = resamplePath(smoothContour(contour, sigma), samples);
  return { ...foreground, mask, contour, points, ...polygonMetrics(contour) };
}
