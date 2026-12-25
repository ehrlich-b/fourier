import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractSilhouette, foregroundMask, fillHoles, largestComponent, marchingSquares, polygonMetrics } from '../src/silhouette.js';
import { generatePreset } from '../src/presets.js';

function raster(width, height, contains, { light = false, alpha = false } = {}) {
  const data = new Uint8ClampedArray(width * height * 4);
  let area = 0, sx = 0, sy = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const inside = contains(x, y), i = (y * width + x) * 4;
    const v = inside === light ? 255 : 0;
    data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = alpha && !inside ? 0 : 255;
    if (inside) { area++; sx += x; sy += y; }
  }
  return { data, area, centroid: { x: sx / area, y: sy / area } };
}
function assertContour(result, expected, tolerance = 0.01) {
  assert.deepEqual(result.contour[0], result.contour.at(-1));
  assert.ok(result.area > 0, 'orientation is consistent');
  for (let i = 1; i < result.contour.length; i++) assert.ok(Math.hypot(result.contour[i].x - result.contour[i - 1].x, result.contour[i].y - result.contour[i - 1].y) <= 1.01, 'no boundary jumps');
  assert.ok(Math.abs(result.area - expected.area) / expected.area < tolerance, `area ${result.area} vs ${expected.area}`);
  assert.ok(Math.hypot(result.centroid.x - expected.centroid.x, result.centroid.y - expected.centroid.y) < 0.3);
  assert.equal(result.points.length, 1024);
  const smooth = polygonMetrics(result.points);
  assert.ok(Math.abs(smooth.area - expected.area) / expected.area < 0.02, 'smoothing preserves area');
  for (let i = 0; i < result.points.length; i++) assert.ok(Math.hypot(result.points[i].x - result.points[(i + 1) % 1024].x, result.points[i].y - result.points[(i + 1) % 1024].y) < 2, 'periodic samples have no seam jump');
}

test('synthetic disc produces one closed contour with analytic area and centroid', () => {
  const image = raster(180, 180, (x, y) => (x - 90) ** 2 + (y - 90) ** 2 <= 60 ** 2);
  assertContour(extractSilhouette(image.data, 180, 180), { area: Math.PI * 60 ** 2, centroid: { x: 90, y: 90 } });
});
test('square has a closed ordered boundary, including shapes touching the frame', () => {
  const image = raster(120, 100, (x, y) => x >= 0 && x < 70 && y >= 20 && y < 90);
  assertContour(extractSilhouette(image.data, 120, 100), image);
});
test('rasterised original knight preserves raster area and centroid without jumps', () => {
  const polygon = generatePreset('knight');
  const image = raster(200, 270, (x, y) => {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const a = polygon[i], b = polygon[j];
      if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  });
  assertContour(extractSilhouette(image.data, 200, 270), image);
});
test('alpha controls transparent images regardless of hidden RGB values', () => {
  const image = raster(70, 70, (x, y) => (x - 35) ** 2 + (y - 35) ** 2 < 20 ** 2, { alpha: true });
  const result = extractSilhouette(image.data, 70, 70);
  assert.equal(result.source, 'alpha'); assertContour(result, image);
});
test('Otsu auto-inverts a light central object and manual invert reverses the mask', () => {
  const image = raster(50, 50, (x, y) => x > 12 && x < 38 && y > 12 && y < 38, { light: true });
  const normal = foregroundMask(image.data, 50, 50), inverse = foregroundMask(image.data, 50, 50, { invert: true });
  assert.equal(normal.inverted, true);
  assert.equal(normal.mask.reduce((a, b) => a + b, 0), image.area);
  assert.ok(normal.mask.every((v, i) => v !== inverse.mask[i]));
});
test('largest 8-connected component wins, holes fill and diagonal saddles stay connected', () => {
  const mask = new Uint8Array(100);
  for (let y = 2; y <= 6; y++) for (let x = 2; x <= 6; x++) mask[y * 10 + x] = 1;
  mask[44] = 0; mask[0] = 1; mask[77] = 1;
  const result = fillHoles(largestComponent(mask, 10, 10), 10, 10);
  assert.equal(result.reduce((a, b) => a + b, 0), 26); assert.equal(result[0], 0); assert.equal(result[44], 1);
  const contour = marchingSquares(result, 10, 10);
  assert.deepEqual(contour[0], contour.at(-1));
  assert.ok(polygonMetrics(contour).area > 25);
  assert.equal(marchingSquares(Uint8Array.from([1, 0, 0, 1]), 2, 2).length, 9);
});
test('empty alpha image gives a useful error instead of an invented contour', () => {
  assert.throws(() => extractSilhouette(new Uint8ClampedArray(400), 10, 10), /No silhouette/);
});

test('faint alpha silhouettes use the alpha distribution instead of disappearing below 50% opacity', () => {
  const image = raster(70, 70, (x, y) => (x - 35) ** 2 + (y - 35) ** 2 < 20 ** 2, { alpha: true });
  for (let i = 3; i < image.data.length; i += 4) if (image.data[i]) image.data[i] = 80;
  assertContour(extractSilhouette(image.data, 70, 70), image);
});
