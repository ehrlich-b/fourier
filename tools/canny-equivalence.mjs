// Behavior-equivalence check for the edge pipeline: run the ORIGINAL
// extractEdgePoints (from git HEAD) in a vm with stubbed DOM and compare its
// output to the composition of the new src/ modules (canny + pathorder +
// resample) used by the rewritten index.html.
import { execSync } from 'node:child_process';
import vm from 'node:vm';
import { cannyEdgeMap, traceContours, mergeContours, grayFromImageData } from '../src/canny.js';
import { orderContours } from '../src/pathorder.js';

const originalHtml = execSync('git show HEAD:index.html', { encoding: 'utf8' });
const scriptBody = originalHtml.match(/<script>([\s\S]*?)<\/script>/)[1];

function slurpFunction(fname) {
  const re = new RegExp(`(function ${fname}\\s*\\([\\s\\S]*?\\n})`, 'm');
  const m = scriptBody.match(re);
  if (!m) throw new Error('slurp failed: ' + fname);
  return m[1];
}

// --- synthetic input: generate RGBA directly so both sides get identical bytes
function clamp(v) { return Math.max(0, Math.min(255, v)); }
function makeRGBA(w, h) {
  const data = new Uint8ClampedArray(w * h * 4);
  const cx = w / 2, cy = h / 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // a soft-edged square + a soft-edged circle
      const dsq = Math.max(Math.abs(x - cx), Math.abs(y - cy)) - 20;
      const dcr = Math.sqrt((x - 40) ** 2 + (y - 40) ** 2) - 14;
      let v = 235;
      if (Math.abs(dsq) < 3) v = 235 - 40 * (0.5 + dsq / 3 * 0.5);
      if (dsq < 0 && Math.sqrt((x - cx) ** 2 + (y - cy) ** 2) < 55) v = 235;
      const r1 = Math.abs(dcr) < 3 ? 235 - 40 * (0.5 + dcr / 3 * 0.5) : 235;
      const blendCircle = Math.sqrt((x-cx)**2+(y-cy)**2) < 40 ? r1 : v;
      const val = clamp(blendCircle);
      const idx = (y * w + x) * 4;
      data[idx] = val; data[idx+1] = val; data[idx+2] = val; data[idx+3] = 255;
    }
  }
  return data;
}

const W = 200, H = 200;
const rgba = makeRGBA(W, H);

function makeGray(rgba, w, h) {
  const g = new Float32Array(w * h);
  for (let i = 0; i < g.length; i++) g[i] = 0.299*rgba[i*4] + 0.587*rgba[i*4+1] + 0.114*rgba[i*4+2];
  return g;
}

// --- ORIGINAL side ---
const img = { width: W, height: H };
const ctx = {
  OffscreenCanvas: class {
    constructor(w, h) { this.w = w; this.h = h; }
    getContext() {
      return {
        drawImage() {},
        getImageData(x, y, w, h) {
          return { data: Uint8ClampedArray.from(rgba.slice(0, w * h * 4)) };
        }
      };
    }
  },
  window: { innerWidth: 1000, innerHeight: 900 },
  Math, Uint8Array, Uint8ClampedArray, Float32Array, ArrayBuffer, console,
};
vm.createContext(ctx);
vm.runInContext(slurpFunction('extractEdgePoints'), ctx);
vm.runInContext(slurpFunction('dist2'), ctx);
const originalPoints = ctx.extractEdgePoints(img);

// --- NEW side (composition used by rewritten index.html) ---
const gray = makeGray(rgba, W, H);
const edge = cannyEdgeMap(gray, W, H);
const rawPath = orderContours(mergeContours(traceContours(edge, W, H)));
const cx = 500, cy = 450; // window.innerWidth/2 etc
const drawScale = Math.min(1000, 900) * 0.7 / Math.max(W, H);
const ox = cx - (W * drawScale) / 2;
const oy = cy - (H * drawScale) / 2;
const newPoints = rawPath.map(p => ({ x: ox + p.x * drawScale, y: oy + p.y * drawScale }));

let errs = 0;
if (originalPoints.length !== newPoints.length) {
  console.error(`LENGTH MISMATCH: original ${originalPoints.length}, new ${newPoints.length}`);
  errs++;
} else {
  for (let i = 0; i < originalPoints.length; i++) {
    const d = Math.max(Math.abs(originalPoints[i].x - newPoints[i].x),
                       Math.abs(originalPoints[i].y - newPoints[i].y));
    if (d > 1e-6) {
      if (errs < 10) console.error(`point ${i}: orig (${originalPoints[i].x},${originalPoints[i].y}) vs new (${newPoints[i].x},${newPoints[i].y})`);
      errs++;
    }
  }
  console.log(`points compared: ${originalPoints.length}`);
}
if (errs === 0) {
  console.log('CANNY EQUIVALENCE OK: extractEdgePoints matches canny+pathorder composition exactly.');
} else {
  console.error(`CANNY EQUIVALENCE FAILED: ${errs} diffs`);
  process.exit(1);
}
