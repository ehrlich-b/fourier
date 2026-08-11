// ============================================================
// Edge detection (Canny-lite)
// ============================================================
import { dist2 } from './resample.js';

// Grayscale from RGBA bytes (ImageData.data): 0.299 R + 0.587 G + 0.114 B
export function grayFromImageData(data) {
  const n = data.length / 4;
  const gray = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    gray[i] = 0.299 * data[i*4] + 0.587 * data[i*4+1] + 0.114 * data[i*4+2];
  }
  return gray;
}

// Full Canny pipeline on a grayscale image: Gaussian blur, Sobel gradients,
// non-maximum suppression, percentile double-threshold + hysteresis.
// Returns a Uint8Array edge map of 0 (no edge), 1 (weak), 2 (strong).
export function cannyEdgeMap(gray, w, h) {
  // Gaussian blur 5x5 (sigma ~1.4)
  const blurred = new Float32Array(w * h);
  const k5 = [2,4,5,4,2, 4,9,12,9,4, 5,12,15,12,5, 4,9,12,9,4, 2,4,5,4,2];
  for (let y = 2; y < h-2; y++) {
    for (let x = 2; x < w-2; x++) {
      let sum = 0;
      for (let ky = -2; ky <= 2; ky++) {
        for (let kx = -2; kx <= 2; kx++) {
          sum += gray[(y+ky)*w + (x+kx)] * k5[(ky+2)*5 + (kx+2)];
        }
      }
      blurred[y*w+x] = sum / 159;
    }
  }

  // Sobel gradients
  const gx = new Float32Array(w * h);
  const gy = new Float32Array(w * h);
  const mag = new Float32Array(w * h);
  const dir = new Float32Array(w * h);
  for (let y = 1; y < h-1; y++) {
    for (let x = 1; x < w-1; x++) {
      const idx = y*w+x;
      gx[idx] = -blurred[(y-1)*w+x-1] + blurred[(y-1)*w+x+1]
               -2*blurred[y*w+x-1] + 2*blurred[y*w+x+1]
               -blurred[(y+1)*w+x-1] + blurred[(y+1)*w+x+1];
      gy[idx] = -blurred[(y-1)*w+x-1] -2*blurred[(y-1)*w+x]  -blurred[(y-1)*w+x+1]
               +blurred[(y+1)*w+x-1] +2*blurred[(y+1)*w+x]  +blurred[(y+1)*w+x+1];
      mag[idx] = Math.sqrt(gx[idx]*gx[idx] + gy[idx]*gy[idx]);
      dir[idx] = Math.atan2(gy[idx], gx[idx]);
    }
  }

  // Non-maximum suppression
  const nms = new Float32Array(w * h);
  for (let y = 1; y < h-1; y++) {
    for (let x = 1; x < w-1; x++) {
      const idx = y*w+x;
      let angle = dir[idx] * 180 / Math.PI;
      if (angle < 0) angle += 180;
      let n1 = 0, n2 = 0;
      if (angle < 22.5 || angle >= 157.5) { n1 = mag[y*w+x+1]; n2 = mag[y*w+x-1]; }
      else if (angle < 67.5) { n1 = mag[(y-1)*w+x+1]; n2 = mag[(y+1)*w+x-1]; }
      else if (angle < 112.5) { n1 = mag[(y-1)*w+x]; n2 = mag[(y+1)*w+x]; }
      else { n1 = mag[(y-1)*w+x-1]; n2 = mag[(y+1)*w+x+1]; }
      nms[idx] = (mag[idx] >= n1 && mag[idx] >= n2) ? mag[idx] : 0;
    }
  }

  // Double threshold + hysteresis
  // Percentile-based thresholds for consistent results across image types
  const nonZeroMags = [];
  for (let i = 0; i < nms.length; i++) if (nms[i] > 0) nonZeroMags.push(nms[i]);
  nonZeroMags.sort((a, b) => a - b);
  const highT = nonZeroMags.length > 0 ? nonZeroMags[Math.floor(nonZeroMags.length * 0.80)] : 1;
  const lowT = highT * 0.4;

  const edge = new Uint8Array(w * h);
  // Strong edges
  for (let i = 0; i < w*h; i++) {
    if (nms[i] >= highT) edge[i] = 2;
    else if (nms[i] >= lowT) edge[i] = 1;
  }
  // Hysteresis: promote weak edges connected to strong
  let changed = true;
  while (changed) {
    changed = false;
    for (let y = 1; y < h-1; y++) {
      for (let x = 1; x < w-1; x++) {
        if (edge[y*w+x] !== 1) continue;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (edge[(y+dy)*w+x+dx] === 2) {
              edge[y*w+x] = 2;
              changed = true;
              dy = 2; break;
            }
          }
        }
      }
    }
  }

  return edge;
}

// Trace contours from a strong-edge map, following connected edge pixels via
// 8-connectivity. Returns an array of contours; each contour is an array of
// {x, y} pixel coordinates.
export function traceContours(edge, w, h) {
  const visited = new Uint8Array(w * h);
  const contours = [];
  const dx8 = [-1, 0, 1, 1, 1, 0, -1, -1];
  const dy8 = [-1, -1, -1, 0, 1, 1, 1, 0];

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (edge[y*w+x] !== 2 || visited[y*w+x]) continue;
      const contour = [];
      let cx = x, cy = y;
      while (true) {
        visited[cy * w + cx] = 1;
        contour.push({ x: cx, y: cy });
        let found = false;
        for (let d = 0; d < 8; d++) {
          const nx = cx + dx8[d], ny = cy + dy8[d];
          if (nx >= 0 && nx < w && ny >= 0 && ny < h &&
              edge[ny*w+nx] === 2 && !visited[ny*w+nx]) {
            cx = nx; cy = ny; found = true; break;
          }
        }
        if (!found) break;
      }
      if (contour.length >= 2) contours.push(contour);
    }
  }
  return contours;
}

// Merge nearby contour endpoints so fragmentary edge runs become one contour.
export function mergeContours(contours) {
  const MERGE_R2 = 36; // 6px radius
  let merged = contours.map(c => c.slice());
  let didMerge = true;
  while (didMerge) {
    didMerge = false;
    for (let i = 0; i < merged.length; i++) {
      if (!merged[i]) continue;
      const ci = merged[i];
      for (let j = i + 1; j < merged.length; j++) {
        if (!merged[j]) continue;
        const cj = merged[j];
        const pairs = [
          [ci[ci.length-1], cj[0], () => ci.concat(cj)],
          [ci[ci.length-1], cj[cj.length-1], () => ci.concat(cj.slice().reverse())],
          [ci[0], cj[cj.length-1], () => cj.concat(ci)],
          [ci[0], cj[0], () => cj.slice().reverse().concat(ci)],
        ];
        for (const [a, b, merge] of pairs) {
          if (dist2(a, b) <= MERGE_R2) {
            merged[i] = merge(); merged[j] = null; didMerge = true; break;
          }
        }
        if (!merged[j]) break;
      }
    }
    merged = merged.filter(Boolean);
  }
  return merged;
}
