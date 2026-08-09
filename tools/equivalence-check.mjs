// Behavior-equivalence check: extract the ORIGINAL pure functions from
// git HEAD:index.html and compare their outputs to the new src/ modules.
// Silently exits 0 if equivalent; prints differences and exits 1 otherwise.
import { execSync } from 'node:child_process';
import vm from 'node:vm';
import zlib from 'node:zlib';
import * as modResample from '../src/resample.js';
import * as modDft from '../src/dft.js';
import * as modCodec from '../src/codec.js';

const originalHtml = execSync('git show HEAD:index.html', { encoding: 'utf8' });

const fnNames = [
  'resamplePath', 'computeDFT', 'computeEpicycles',
  'zigzagEncode', 'zigzagDecode', 'writeVarint', 'readVarint',
  'toFloat16', 'fromFloat16', 'base64urlEncode', 'base64urlDecode',
  'encodeCoefficients', 'decodeCoefficients',
];

// Pull each named function/const source out of the original script
const scriptBody = originalHtml.match(/<script>([\s\S]*?)<\/script>/)[1];

function slurpFunction(fname) {
  const re = new RegExp(`(function ${fname}\\s*\\([\\s\\S]*?\\n})`);
  const m = scriptBody.match(re);
  if (!m) throw new Error('slurp failed: ' + fname);
  return m[1];
}

// Provide runtime context for the original code (pako shim = node zlib, browser fns)
const ctx = {
  pako: { deflate: (b) => zlib.deflateSync(b), inflate: (b) => zlib.inflateSync(b) },
  btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
  atob: (s) => Buffer.from(s, 'base64').toString('binary'),
  Math, Float32Array, Uint8Array, Uint32Array, ArrayBuffer, console,
};
vm.createContext(ctx);
for (const f of fnNames) {
  try {
    vm.runInContext(slurpFunction(f), ctx);
  } catch (e) {
    throw new Error(`eval ${f}: ${e.message}`);
  }
}

let seed = 123456789;
function rnd() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}
function randPolyline(n) {
  const p = [];
  for (let i = 0; i < n; i++) p.push({ x: rnd() * 200 - 100, y: rnd() * 200 - 100 });
  return p;
}
function closeEnough(a, b, tol, label, errs) {
  for (let i = 0; i < a.length; i++) {
    const pa = a[i], pb = b[i];
    const d = Math.max(Math.abs(pa.x - pb.x), Math.abs(pa.y - pb.y));
    if (d > tol) { errs.push(`${label} pt ${i}: orig ${pa.x},${pa.y} vs mod ${pb.x},${pb.y} (d=${d})`); return; }
  }
}

const errs = [];

// 1. resamplePath
for (const n of [3, 17, 128, 4096]) {
  for (const len of [2, 5, 50]) {
    const poly = randPolyline(len);
    const a = ctx.resamplePath(poly, n);
    const b = modResample.resamplePath(poly, n);
    closeEnough(a, b, 1e-12, `resample len=${len} n=${n}`, errs);
  }
}

// 2. computeDFT (compare full coefficient arrays, pre-sort, and sorted order)
for (const N of [8, 32, 256]) {
  const poly = randPolyline(N);
  const a = ctx.computeDFT(poly);
  const b = modDft.computeDFT(poly);
  if (a.length !== b.length) { errs.push(`dft len ${a.length} vs ${b.length}`); continue; }
  for (let i = 0; i < a.length; i++) {
    if (a[i].freq !== b[i].freq) errs.push(`dft freq ${i}: ${a[i].freq} vs ${b[i].freq}`);
    if (Math.abs(a[i].amp - b[i].amp) > 1e-12) errs.push(`dft amp ${i}`);
    if (Math.abs(a[i].re - b[i].re) > 1e-12 || Math.abs(a[i].im - b[i].im) > 1e-12) errs.push(`dft re/im ${i}`);
  }
}

// 3. computeEpicycles (original reads module-level state: coefficients, dftCenterX/Y)
for (const N of [8, 32]) {
  const poly = randPolyline(N);
  const coeffs = ctx.computeDFT(poly);
  ctx.coefficients = coeffs;
  ctx.dftCenterX = 3.5;
  ctx.dftCenterY = -7.25;
  const b = modDft.computeEpicycles(coeffs, 0.31, N, 3.5, -7.25);
  const a = ctx.computeEpicycles(0.31, N);
  if (a.circles.length !== b.circles.length) { errs.push(`epicycle circle count N=${N}`); continue; }
  for (let i = 0; i < a.circles.length; i++) {
    const ca = a.circles[i], cb = b.circles[i];
    for (const k of ['cx', 'cy', 'r', 'x', 'y']) {
      if (Math.abs(ca[k] - cb[k]) > 1e-12) errs.push(`epicycle ${i}.${k}: ${ca[k]} vs ${cb[k]}`);
    }
  }
  if (Math.abs(a.tipX - b.tipX) > 1e-12 || Math.abs(a.tipY - b.tipY) > 1e-12) errs.push(`epicycle tip N=${N}`);
}

// 4. codec: encode/decode with same underlying deflate backend (yields same bytes)
modCodec.setCompressor((b) => zlib.deflateSync(b), (b) => zlib.inflateSync(b));
function randCoef() {
  const amp = (rnd() - 0.5) * 6000;
  const phase = (rnd() - 0.5) * 8;
  return { freq: Math.floor((rnd() - 0.5) * 2000000), amp, phase, re: 0, im: 0 };
}
for (let iter = 0; iter < 100; iter++) {
  const n = Math.floor(rnd() * 30);
  const set = [];
  for (let i = 0; i < n; i++) set.push(randCoef());
  const sOrig = ctx.encodeCoefficients(set);
  const sMod = modCodec.encodeCoefficients(set);
  if (sOrig !== sMod) errs.push(`codec encode mismatch iter ${iter}: ${sOrig} vs ${sMod}`);
  const dOrig = ctx.decodeCoefficients(sOrig);
  const dMod = modCodec.decodeCoefficients(sMod);
  if (dOrig.length !== dMod.length) { errs.push(`codec decode len ${iter}`); continue; }
  for (let i = 0; i < dOrig.length; i++) {
    if (dOrig[i].freq !== dMod[i].freq) errs.push(`codec freq ${iter}[${i}]`);
    if (Math.abs(dOrig[i].amp - dMod[i].amp) > 1e-12) errs.push(`codec amp ${iter}[${i}]`);
    if (Math.abs(dOrig[i].phase - dMod[i].phase) > 1e-12) errs.push(`codec phase ${iter}[${i}]`);
  }
}

if (errs.length === 0) {
  console.log('EQUIVALENCE OK: resample, dft, epicycles, codec all match original inline code.');
} else {
  console.error(`EQUIVALENCE FAILED with ${errs.length} diff(s):`);
  for (const e of errs.slice(0, 20)) console.error('  ' + e);
  process.exit(1);
}
