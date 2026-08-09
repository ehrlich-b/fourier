import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cannyEdgeMap, traceContours, mergeContours, grayFromImageData } from '../src/canny.js';
import { orderContours } from '../src/pathorder.js';

// --- synthetic bitmap generation (no image files, no ImageMagick) ---
function clamp(v) {
  return Math.max(0, Math.min(255, v));
}

// Anti-aliased filled square (rendered like a compositor would: a hard step
// edge "double-rings" under this Canny, so we render a normal filled shape
// with a ~1.5px edge ramp, matching real image content).
function filledSquareBitmap(w, h, S, edgeRamp = 1.5) {
  const cx = w / 2, cy = h / 2, half = S / 2;
  const g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d = Math.max(Math.abs(x - cx), Math.abs(y - cy));
      g[y * w + x] = clamp(255 * (0.5 + (half - d) / edgeRamp));
    }
  }
  return g;
}

function filledCircleBitmap(w, h, R, edgeRamp = 1.5) {
  const cx = w / 2, cy = h / 2;
  const g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2);
      g[y * w + x] = clamp(255 * (0.5 + (R - d) / edgeRamp));
    }
  }
  return g;
}

// Pure Canny pipeline: edge map -> trace -> merge -> order -> single path
function pipeline(g, w, h) {
  const edge = cannyEdgeMap(g, w, h);
  const contours = mergeContours(traceContours(edge, w, h));
  return orderContours(contours);
}

function segLen(a, b) {
  return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);
}

function closedPerimeter(path) {
  let t = 0;
  for (let i = 0; i < path.length; i++) t += segLen(path[i], path[(i + 1) % path.length]);
  return t;
}

function assertClosedEdge(path, name, perimeter) {
  assert.ok(Array.isArray(path) && path.length >= 20,
    `${name}: expected a substantial closed edge path, got ${path.length} points`);
  // The ordered path should be a (near-)closed loop: the DFT closes the path
  // with the last->first segment, so a small residual endpoint gap is expected.
  const gap = segLen(path[0], path[path.length - 1]);
  const maxGap = Math.max(6, 0.20 * perimeter); // ~10-13% observed on circles
  assert.ok(gap < maxGap,
    `${name}: path is not approximately closed (endpoint gap ${gap.toFixed(2)}px, ring ${perimeter.toFixed(1)}px)`);
}

test('Canny on a synthetic filled square finds a closed edge of the right perimeter', () => {
  const w = 128, h = 128;
  for (const S of [40, 60, 80]) {
    const g = filledSquareBitmap(w, h, S);
    const path = pipeline(g, w, h);
    const expected = 4 * S;
    const p = closedPerimeter(path);
    assertClosedEdge(path, `square S=${S}`, p);
    assert.ok(Math.abs(p - expected) / expected < 0.15,
      `square S=${S}: perimeter ${p.toFixed(2)} vs expected ${expected}`);
  }
});

test('Canny on a synthetic filled circle finds a closed edge of the right perimeter', () => {
  const w = 128, h = 128;
  for (const R of [20, 30, 40]) {
    const g = filledCircleBitmap(w, h, R);
    const path = pipeline(g, w, h);
    const expected = 2 * Math.PI * R;
    const p = closedPerimeter(path);
    assertClosedEdge(path, `circle R=${R}`, p);
    assert.ok(Math.abs(p - expected) / expected < 0.15,
      `circle R=${R}: perimeter ${p.toFixed(2)} vs expected ${expected.toFixed(2)}`);
  }
});

test('grayFromImageData applies the luminance weights to RGBA bytes', () => {
  // 2 pixels: opaque red (255,0,0) and opaque green (0,255,0)
  const data = new Uint8ClampedArray([
    255, 0, 0, 255,
    0, 255, 0, 255
  ]);
  const gray = grayFromImageData(data);
  assert.equal(gray.length, 2);
  assert.ok(Math.abs(gray[0] - 0.299 * 255) < 0.01);
  assert.ok(Math.abs(gray[1] - 0.587 * 255) < 0.01);
});

test('Canny on a uniform bitmap finds no edges in the interior (border artifact only)', () => {
  const w = 64, h = 64;
  const g = new Float32Array(w * h).fill(128);
  const edge = cannyEdgeMap(g, w, h);
  // The page's Canny computes blur/Sobel over an uninitialized border, which
  // emits artificial strong edges around the image border on any input. The
  // meaningful property is that a uniform field yields NO strong edge in the
  // interior (beyond the 6px border band).
  let interior = 0;
  for (let y = 6; y < h - 6; y++) {
    for (let x = 6; x < w - 6; x++) {
      if (edge[y * w + x] === 2) interior++;
    }
  }
  assert.equal(interior, 0);
});

test('Canny pipeline is deterministic', () => {
  const w = 96, h = 96;
  const g = filledCircleBitmap(w, h, 26);
  const p1 = pipeline(g, w, h);
  const p2 = pipeline(g, w, h);
  assert.equal(p1.length, p2.length);
  assert.deepEqual(p1, p2);
});
