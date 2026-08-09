// ============================================================
// DFT
// ============================================================

// Discrete Fourier transform of a complex path z_n = x_n + i*y_n.
// Returns N coefficients sorted by amplitude descending, each shaped as
// { freq, amp, phase, re, im } with freq mapped 0, 1, -1, 2, -2, ...
export function computeDFT(points) {
  const N = points.length;
  const result = [];
  // Center the path
  let cx = 0, cy = 0;
  for (const p of points) { cx += p.x; cy += p.y; }
  cx /= N; cy /= N;

  for (let k = 0; k < N; k++) {
    let re = 0, im = 0;
    for (let n = 0; n < N; n++) {
      const angle = (2 * Math.PI * k * n) / N;
      re += (points[n].x - cx) * Math.cos(angle) + (points[n].y - cy) * Math.sin(angle);
      im += (points[n].y - cy) * Math.cos(angle) - (points[n].x - cx) * Math.sin(angle);
    }
    re /= N;
    im /= N;
    const amp = Math.sqrt(re*re + im*im);
    const phase = Math.atan2(im, re);
    // Map frequency: 0, 1, -1, 2, -2, ...
    let freq;
    if (k === 0) freq = 0;
    else if (k <= N/2) freq = k;
    else freq = k - N;
    result.push({ freq, amp, phase, re, im });
  }

  // Sort by amplitude descending
  result.sort((a, b) => b.amp - a.amp);
  return result;
}

// Mean of the input points (the centroid the DFT subtracts).
export function dftCentroid(points) {
  let cx = 0, cy = 0;
  const n = points.length || 1;
  for (const p of points) { cx += p.x; cy += p.y; }
  return { x: cx / n, y: cy / n };
}

// Epicycle positions at time t (in [0,1]) for the first n coefficients.
// cx/cy is the centroid that was subtracted by the DFT, re-added here.
// Returns { circles, tipX, tipY } where each circle is
// { cx, cy, r, x, y } (center, radius, and the tip that the next circle
// attaches to).
export function computeEpicycles(coefficients, t, n, cx, cy) {
  const useN = Math.min(n, coefficients.length);
  const circles = [];
  let x = 0, y = 0;

  for (let i = 0; i < useN; i++) {
    const c = coefficients[i];
    const angle = 2 * Math.PI * c.freq * t + c.phase;
    const px = x, py = y;
    x += c.amp * Math.cos(angle);
    y += c.amp * Math.sin(angle);
    circles.push({
      cx: px + cx, cy: py + cy,
      r: c.amp,
      x: x + cx, y: y + cy
    });
  }

  return { circles, tipX: x + cx, tipY: y + cy };
}
