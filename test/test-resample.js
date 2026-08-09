import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resamplePath, resampleContour, dist2 } from '../src/resample.js';

function segLen(a, b) {
  return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);
}

// Given a point known to lie on the closed loop (open polyline + closing
// chord last->first), return its arc-length position measured from points[0].
// This is an independent re-derivation of the arc-length parameterization,
// used to check that resamplePath places points at uniform arc positions.
function arcPosition(poly, p) {
  const lens = [0];
  for (let i = 1; i < poly.length; i++) lens.push(lens[i - 1] + segLen(poly[i], poly[i - 1]));
  const totalLen = lens[lens.length - 1];
  const closeLen = segLen(poly[poly.length - 1], poly[0]);
  const totalClosed = totalLen + closeLen;

  const onSeg = (a, b) => {
    const da = segLen(a, p), db = segLen(p, b), dab = segLen(a, b);
    return Math.abs((da + db) - dab) < 1e-9 * Math.max(1, dab);
  };

  for (let i = 1; i < poly.length; i++) {
    if (onSeg(poly[i - 1], poly[i])) return lens[i - 1] + segLen(poly[i - 1], p);
  }
  if (onSeg(poly[poly.length - 1], poly[0])) {
    return totalLen + segLen(poly[poly.length - 1], p);
  }
  return -1;
}

function closedLen(poly) {
  let t = 0;
  for (let i = 0; i < poly.length; i++) t += segLen(poly[i], poly[(i + 1) % poly.length]);
  return t;
}

test('resamplePath places points at uniform arc-length positions (closed square)', () => {
  const square = [
    { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }
  ];
  const total = closedLen(square); // 400
  for (const n of [4, 64, 101]) {
    const out = resamplePath(square, n);
    assert.equal(out.length, n);
    for (let i = 0; i < n; i++) {
      const s = arcPosition(square, out[i]);
      const expected = (i / n) * total;
      assert.ok(s >= 0, `could not locate point ${i} on polyline`);
      assert.ok(
        Math.abs(s - expected) < 1e-9,
        `point ${i} at arc ${s}, expected ${expected}`
      );
    }
  }
});

test('resamplePath places points at uniform arc-length positions (irregular polyline)', () => {
  const poly = [
    { x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 30 }, { x: 10, y: 30 },
    { x: 10, y: 10 }, { x: 100, y: 10 }, { x: 100, y: 70 }
  ];
  const total = closedLen(poly);
  for (const n of [3, 7, 50, 101]) {
    const out = resamplePath(poly, n);
    assert.equal(out.length, n);
    for (let i = 0; i < n; i++) {
      const s = arcPosition(poly, out[i]);
      const expected = (i / n) * total;
      assert.ok(s >= 0, `could not locate point ${i} on polyline`);
      assert.ok(
        Math.abs(s - expected) < 1e-9,
        `point ${i} at arc ${s}, expected ${expected}`
      );
    }
  }
});

test('consecutive resampled points are L/n apart along straight runs', () => {
  // L-shaped unit-speed polyline (60 horizontal + 60 vertical unit segments).
  // The diagonal closing chord does not overlap the open path, so arc positions
  // are unambiguous. Where a sample pair falls strictly inside one unit segment,
  // the straight distance must equal the uniform step L/n exactly.
  const poly = [];
  for (let i = 0; i <= 59; i++) poly.push({ x: i, y: 0 });
  for (let i = 1; i <= 59; i++) poly.push({ x: 59, y: i });
  const total = closedLen(poly);
  const n = 997;
  const out = resamplePath(poly, n);
  const step = total / n;
  let checked = 0;
  for (let i = 0; i < n; i++) {
    const a = out[i], b = out[(i + 1) % n];
    const sa = arcPosition(poly, a), sb = arcPosition(poly, b);
    if (sa < 0 || sb < 0) continue;
    const nearVertex = (s) => Math.abs(s - Math.round(s)) < 1e-9;
    // distinct unit segments OR either near a vertex -> may straddle a corner
    if (Math.floor(sa) !== Math.floor(sb)) continue;
    if (nearVertex(sa) || nearVertex(sb)) continue;
    assert.ok(Math.abs(segLen(a, b) - step) < 1e-9,
      `pair ${i}: segLen ${segLen(a,b)} vs step ${step} (arcs ${sa},${sb})`);
    checked++;
  }
  assert.ok(checked > 0, 'expected at least one straight-run sample pair');
});

test('resamplePath with <2 points returns the input unchanged', () => {
  const one = [{ x: 5, y: 5 }];
  const oneOut = resamplePath(one, 10);
  assert.equal(oneOut, one);
  const empty = [];
  const emptyOut = resamplePath(empty, 10);
  assert.equal(emptyOut, empty);
});

test('resamplePath on an already-closed path (last == first) still works', () => {
  const closed = [
    { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 0, y: 0 }
  ];
  const out = resamplePath(closed, 20);
  assert.equal(out.length, 20);
  for (let i = 0; i < 20; i++) {
    const s = arcPosition(closed, out[i]);
    const expected = (i / 20) * closedLen(closed);
    assert.ok(Math.abs(s - expected) < 1e-9);
  }
});

test('resamplePath on a degenerate zero-length path returns first n points', () => {
  const degenerate = [{ x: 3, y: 3 }, { x: 3, y: 3 }, { x: 3, y: 3 }];
  const out = resamplePath(degenerate, 2);
  assert.equal(out.length, 2);
  assert.deepEqual(out, [degenerate[0], degenerate[1]]);
});

test('resampleContour keeps endpoints and spaces points at min spacing', () => {
  const dense = [];
  for (let i = 0; i < 20; i++) dense.push({ x: i, y: 0 });
  const out = resampleContour(dense, 2);
  assert.ok(out.length >= 2);
  assert.deepEqual(out[0], dense[0]);
  assert.deepEqual(out[out.length - 1], dense[dense.length - 1]);
  // every segment except the final partial one is >= spacing
  for (let i = 1; i < out.length - 1; i++) {
    assert.ok(segLen(out[i], out[i - 1]) >= 2 - 1e-9);
  }
  // distinguishing check: it must not be empty and must not just be endpoints
  assert.ok(out.length > 2, 'spacing resampler should keep interior points');
});

test('dist2 works as squared euclidean distance', () => {
  assert.equal(dist2({ x: 0, y: 0 }, { x: 3, y: 4 }), 25);
});
