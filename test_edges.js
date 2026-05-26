#!/usr/bin/env node
// Test edge detection + path ordering + DFT simulation pipeline
// Usage: node test_edges.js <image_path> [max_dim]

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const imgPath = process.argv[2] || path.join(process.env.HOME, 'Downloads/agree.png');
const MAX_DIM = parseInt(process.argv[3]) || 600;

// ---- Image loading via ImageMagick ----
console.log(`Loading ${imgPath}, max ${MAX_DIM}px...`);
const infoStr = execSync(`magick identify -format "%w %h" "${imgPath}"`).toString().trim();
const [origW, origH] = infoStr.split(' ').map(Number);
const scale = Math.min(MAX_DIM / origW, MAX_DIM / origH, 1);
const w = Math.round(origW * scale);
const h = Math.round(origH * scale);
console.log(`  ${origW}x${origH} -> ${w}x${h}`);

const rawBuf = execSync(`magick "${imgPath}" -resize ${w}x${h}! -colorspace Gray -depth 8 gray:-`);
const gray = new Float32Array(w * h);
for (let i = 0; i < w * h; i++) gray[i] = rawBuf[i];

// ---- Gaussian blur 5x5 (sigma ~1.4) ----
const blurred = new Float32Array(w * h);
const k5 = [2,4,5,4,2, 4,9,12,9,4, 5,12,15,12,5, 4,9,12,9,4, 2,4,5,4,2];
for (let y = 2; y < h-2; y++) {
  for (let x = 2; x < w-2; x++) {
    let sum = 0;
    for (let ky = -2; ky <= 2; ky++)
      for (let kx = -2; kx <= 2; kx++)
        sum += gray[(y+ky)*w + (x+kx)] * k5[(ky+2)*5 + (kx+2)];
    blurred[y*w+x] = sum / 159;
  }
}

// ---- Sobel gradients ----
const mag = new Float32Array(w * h);
const dir = new Float32Array(w * h);
for (let y = 1; y < h-1; y++) {
  for (let x = 1; x < w-1; x++) {
    const idx = y*w+x;
    const gx = -blurred[(y-1)*w+x-1] + blurred[(y-1)*w+x+1]
             -2*blurred[y*w+x-1] + 2*blurred[y*w+x+1]
             -blurred[(y+1)*w+x-1] + blurred[(y+1)*w+x+1];
    const gy = -blurred[(y-1)*w+x-1] -2*blurred[(y-1)*w+x] -blurred[(y-1)*w+x+1]
             +blurred[(y+1)*w+x-1] +2*blurred[(y+1)*w+x] +blurred[(y+1)*w+x+1];
    mag[idx] = Math.sqrt(gx*gx + gy*gy);
    dir[idx] = Math.atan2(gy, gx);
  }
}

// ---- Non-maximum suppression ----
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

// ---- Hysteresis thresholding ----
const nonZeroMags = [];
for (let i = 0; i < nms.length; i++) if (nms[i] > 0) nonZeroMags.push(nms[i]);
nonZeroMags.sort((a, b) => a - b);
const highT = nonZeroMags.length > 0 ? nonZeroMags[Math.floor(nonZeroMags.length * 0.80)] : 1;
const lowT = highT * 0.4;

const edge = new Uint8Array(w * h);
for (let i = 0; i < w*h; i++) {
  if (nms[i] >= highT) edge[i] = 2;
  else if (nms[i] >= lowT) edge[i] = 1;
}
let changed = true;
while (changed) {
  changed = false;
  for (let y = 1; y < h-1; y++) {
    for (let x = 1; x < w-1; x++) {
      if (edge[y*w+x] !== 1) continue;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (edge[(y+dy)*w+x+dx] === 2) {
            edge[y*w+x] = 2; changed = true; dy = 2; break;
          }
        }
      }
    }
  }
}

let edgeCount = 0;
for (let i = 0; i < w*h; i++) if (edge[i] === 2) edgeCount++;
console.log(`  Edge pixels: ${edgeCount}`);

// ---- Trace contours ----
const visited = new Uint8Array(w * h);
const contours = [];
const dx8 = [-1, 0, 1, 1, 1, 0, -1, -1];
const dy8 = [-1, -1, -1, 0, 1, 1, 1, 0];

function traceContour(sx, sy) {
  const contour = [];
  let cx = sx, cy = sy;
  while (true) {
    visited[cy * w + cx] = 1;
    contour.push({ x: cx, y: cy });
    let found = false;
    for (let d = 0; d < 8; d++) {
      const nx = cx + dx8[d], ny = cy + dy8[d];
      if (nx >= 0 && nx < w && ny >= 0 && ny < h &&
          edge[ny * w + nx] === 2 && !visited[ny * w + nx]) {
        cx = nx; cy = ny; found = true; break;
      }
    }
    if (!found) break;
  }
  return contour;
}

for (let y = 0; y < h; y++)
  for (let x = 0; x < w; x++)
    if (edge[y*w+x] === 2 && !visited[y*w+x]) {
      const c = traceContour(x, y);
      if (c.length >= 2) contours.push(c);
    }

console.log(`  Raw contours: ${contours.length}`);

// ---- Merge nearby contour endpoints ----
const MERGE_RADIUS = 6;
const MERGE_R2 = MERGE_RADIUS * MERGE_RADIUS;
function dist2(a, b) { return (a.x-b.x)**2 + (a.y-b.y)**2; }

let merged = contours.map(c => c.slice());
let didMerge = true, mergeRounds = 0;
while (didMerge && mergeRounds < 20) {
  didMerge = false; mergeRounds++;
  for (let i = 0; i < merged.length; i++) {
    if (!merged[i]) continue;
    const ci = merged[i];
    for (let j = i + 1; j < merged.length; j++) {
      if (!merged[j]) continue;
      const cj = merged[j];
      const pairs = [
        [ci[ci.length-1], cj[0], () => { merged[i] = ci.concat(cj); }],
        [ci[ci.length-1], cj[cj.length-1], () => { merged[i] = ci.concat(cj.slice().reverse()); }],
        [ci[0], cj[cj.length-1], () => { merged[i] = cj.concat(ci); }],
        [ci[0], cj[0], () => { merged[i] = cj.slice().reverse().concat(ci); }],
      ];
      for (const [a, b, merge] of pairs) {
        if (dist2(a, b) <= MERGE_R2) {
          merge(); merged[j] = null; didMerge = true; break;
        }
      }
      if (!merged[j]) break;
    }
  }
  merged = merged.filter(Boolean);
}
console.log(`  After merging: ${merged.length} contours`);

// ---- Filter + resample ----
const MIN_LEN = 8;
let sigContours = merged.filter(c => c.length >= MIN_LEN);
console.log(`  Significant (>=${MIN_LEN}): ${sigContours.length}`);

function resampleContour(contour, spacing) {
  if (contour.length <= 2) return contour;
  const result = [contour[0]];
  let acc = 0;
  for (let i = 1; i < contour.length; i++) {
    acc += Math.sqrt(dist2(contour[i], contour[i-1]));
    if (acc >= spacing) { result.push(contour[i]); acc = 0; }
  }
  const last = contour[contour.length - 1];
  if (result[result.length-1] !== last) result.push(last);
  return result;
}

sigContours = sigContours.map(c => resampleContour(c, 2));

// ---- Order contours: greedy nearest endpoint, start with longest ----
const used = new Uint8Array(sigContours.length);
const orderedContours = [];
let startIdx = 0;
for (let i = 1; i < sigContours.length; i++)
  if (sigContours[i].length > sigContours[startIdx].length) startIdx = i;
used[startIdx] = 1;
orderedContours.push(sigContours[startIdx]);

for (let i = 1; i < sigContours.length; i++) {
  const tipPt = orderedContours[orderedContours.length-1];
  const tip = tipPt[tipPt.length-1];
  let bestD = Infinity, bestJ = -1, bestFlip = false;
  for (let j = 0; j < sigContours.length; j++) {
    if (used[j]) continue;
    const c = sigContours[j];
    const d1 = dist2(tip, c[0]);
    const d2 = dist2(tip, c[c.length-1]);
    if (d1 < bestD) { bestD = d1; bestJ = j; bestFlip = false; }
    if (d2 < bestD) { bestD = d2; bestJ = j; bestFlip = true; }
  }
  used[bestJ] = 1;
  orderedContours.push(bestFlip ? sigContours[bestJ].slice().reverse() : sigContours[bestJ]);
}

// ---- 2-opt on contour ordering ----
function connDist(arr, i, j) {
  if (i < 0 || j >= arr.length) return 0;
  return Math.sqrt(dist2(arr[i][arr[i].length-1], arr[j][0]));
}

let oc = orderedContours.slice();
const initDist = (() => { let t=0; for(let i=0;i<oc.length-1;i++) t+=connDist(oc,i,i+1); return t; })();

for (let pass = 0; pass < 5; pass++) {
  let improved = false;
  for (let i = 0; i < oc.length - 1; i++) {
    for (let j = i + 2; j < oc.length; j++) {
      const oldCost = connDist(oc,i,i+1) + (j<oc.length-1 ? connDist(oc,j,j+1) : 0);
      const newCost = Math.sqrt(dist2(oc[i][oc[i].length-1], oc[j][oc[j].length-1]))
                    + (j<oc.length-1 ? Math.sqrt(dist2(oc[i+1][0], oc[j+1][0])) : 0);
      if (newCost < oldCost - 0.5) {
        const seg = oc.splice(i+1, j-i);
        seg.reverse();
        for (let k = 0; k < seg.length; k++) seg[k] = seg[k].slice().reverse();
        oc.splice(i+1, 0, ...seg);
        improved = true;
      }
    }
  }
  if (!improved) break;
}

const finalDist = (() => { let t=0; for(let i=0;i<oc.length-1;i++) t+=connDist(oc,i,i+1); return t; })();
console.log(`  Connection dist: ${initDist.toFixed(0)} -> ${finalDist.toFixed(0)}`);

// Flatten
const rawPath = [];
for (const c of oc) for (const p of c) rawPath.push(p);
console.log(`  Path points: ${rawPath.length}`);

// ---- Smooth path (running average, preserves contour shapes but softens jumps) ----
function smoothPath(pts, radius) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    let sx = 0, sy = 0, n = 0;
    for (let j = Math.max(0, i-radius); j <= Math.min(pts.length-1, i+radius); j++) {
      sx += pts[j].x; sy += pts[j].y; n++;
    }
    out.push({ x: sx/n, y: sy/n });
  }
  return out;
}

const smoothed = smoothPath(rawPath, 1); // light smoothing

// ---- DFT + reconstruct at various circle counts ----
function resamplePath(points, n) {
  const lens = [0];
  for (let i = 1; i < points.length; i++) {
    lens.push(lens[i-1] + Math.sqrt(dist2(points[i], points[i-1])));
  }
  const totalLen = lens[lens.length - 1];
  if (totalLen === 0) return points.slice(0, n);
  const closeDist = Math.sqrt(dist2(points[0], points[points.length-1]));
  const totalClosed = totalLen + closeDist;
  const result = [];
  for (let i = 0; i < n; i++) {
    const target = (i / n) * totalClosed;
    if (target <= totalLen) {
      let j = 1;
      while (j < lens.length - 1 && lens[j] < target) j++;
      const seg = lens[j] - lens[j-1];
      const t = seg > 0 ? (target - lens[j-1]) / seg : 0;
      result.push({
        x: points[j-1].x + t * (points[j].x - points[j-1].x),
        y: points[j-1].y + t * (points[j].y - points[j-1].y)
      });
    } else {
      const t = (target - totalLen) / closeDist;
      result.push({
        x: points[points.length-1].x + t * (points[0].x - points[points.length-1].x),
        y: points[points.length-1].y + t * (points[0].y - points[points.length-1].y)
      });
    }
  }
  return result;
}

function computeDFT(points) {
  const N = points.length;
  let cx = 0, cy = 0;
  for (const p of points) { cx += p.x; cy += p.y; }
  cx /= N; cy /= N;
  const result = [];
  for (let k = 0; k < N; k++) {
    let re = 0, im = 0;
    for (let n = 0; n < N; n++) {
      const angle = (2 * Math.PI * k * n) / N;
      re += (points[n].x - cx) * Math.cos(angle) + (points[n].y - cy) * Math.sin(angle);
      im += (points[n].y - cy) * Math.cos(angle) - (points[n].x - cx) * Math.sin(angle);
    }
    re /= N; im /= N;
    const amp = Math.sqrt(re*re + im*im);
    const phase = Math.atan2(im, re);
    let freq = k === 0 ? 0 : (k <= N/2 ? k : k - N);
    result.push({ freq, amp, phase, re, im });
  }
  result.sort((a, b) => b.amp - a.amp);
  return result;
}

function synthesize(coeffs, nCircles, nPoints, cx, cy) {
  const pts = [];
  const n = Math.min(nCircles, coeffs.length);
  for (let i = 0; i < nPoints; i++) {
    const t = i / nPoints;
    let x = 0, y = 0;
    for (let j = 0; j < n; j++) {
      const c = coeffs[j];
      const angle = 2 * Math.PI * c.freq * t + c.phase;
      x += c.amp * Math.cos(angle);
      y += c.amp * Math.sin(angle);
    }
    pts.push({ x: x + cx, y: y + cy });
  }
  return pts;
}

// Resample to 2048 points and compute DFT
console.log('\n  Computing DFT (2048 points)...');
const dftInput = resamplePath(smoothed, 2048);
let cx = 0, cy = 0;
for (const p of dftInput) { cx += p.x; cy += p.y; }
cx /= dftInput.length; cy /= dftInput.length;

const coeffs = computeDFT(dftInput);
console.log(`  Total coefficients: ${coeffs.length}`);

// Test reconstructions at various circle counts
const testCounts = [100, 200, 400, 800, 1500];
console.log('  Reconstruction tests:');

// ---- Output multi-panel SVG ----
const pad = 10;
const panelW = w + pad * 2;
const panelH = h + pad * 2;
const cols = 3;
const rows = 2;
const svgW = panelW * cols;
const svgH = panelH * rows;

let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}">\n`;
svg += `<rect width="100%" height="100%" fill="#0a0a0a"/>\n`;

function drawPath(pts, ox, oy, color, opacity, label) {
  if (pts.length < 2) return '';
  let s = '';
  let d = `M${pts[0].x+pad+ox},${pts[0].y+pad+oy}`;
  for (let i = 1; i < pts.length; i++)
    d += `L${pts[i].x+pad+ox},${pts[i].y+pad+oy}`;
  s += `<path d="${d}" fill="none" stroke="${color}" stroke-width="0.7" opacity="${opacity}"/>\n`;
  if (label) {
    s += `<text x="${ox+pad+4}" y="${oy+pad+14}" fill="#888" font-family="monospace" font-size="12">${label}</text>\n`;
  }
  return s;
}

// Panel 0: raw edge path (no smoothing)
svg += drawPath(rawPath, 0, 0, '#4a9eff', 0.9, `edges (${rawPath.length} pts)`);

// Panels 1-5: DFT reconstructions at various circle counts
for (let t = 0; t < testCounts.length; t++) {
  const nC = testCounts[t];
  const recon = synthesize(coeffs, nC, 2048, cx, cy);
  const col = (t + 1) % cols;
  const row = Math.floor((t + 1) / cols);
  svg += drawPath(recon, col * panelW, row * panelH, '#4a9eff', 0.9, `${nC} circles`);

  // Compute error: average distance from recon points to nearest edge point
  let totalErr = 0;
  const step = Math.max(1, Math.floor(recon.length / 200));
  for (let i = 0; i < recon.length; i += step) {
    let minD = Infinity;
    for (let j = 0; j < rawPath.length; j += 4) {
      const d = dist2(recon[i], rawPath[j]);
      if (d < minD) minD = d;
    }
    totalErr += Math.sqrt(minD);
  }
  const avgErr = totalErr / Math.ceil(recon.length / step);
  console.log(`    ${nC} circles: avg error ${avgErr.toFixed(2)}px`);
}

svg += `</svg>\n`;

const outBase = path.basename(imgPath).replace(/\.[^.]+$/, '');
const outSvg = `/tmp/${outBase}_panel.svg`;
fs.writeFileSync(outSvg, svg);

try {
  execSync(`magick -density 144 "${outSvg}" /tmp/${outBase}_panel.png`);
  console.log(`\nOutput: /tmp/${outBase}_panel.png`);
} catch {
  console.log(`\nSVG: ${outSvg}`);
}
