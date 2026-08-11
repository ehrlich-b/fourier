import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fftRadix2, fftBluestein, fftComplex } from '../src/fft.js';

// Deterministic PRNG so tests are reproducible. amp scales the signal into
// [-amp, amp]. Agreement tests run at unit amplitude; the large-n timing test
// uses a small amplitude so the absolute 1e-10 tolerance stays meaningful
// there (absolute float64 error scales with signal amplitude).
function makeSignal(n, seed, amp = 1) {
  let s = seed >>> 0;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const re = new Array(n);
  const im = new Array(n);
  for (let i = 0; i < n; i++) {
    re[i] = rnd() * 2 * amp - amp;
    im[i] = rnd() * 2 * amp - amp;
  }
  return { re, im };
}

// Local naive DFT reference. Defined here on purpose (not importing the
// production DFT) so a bug cannot hide inside a shared implementation.
// Same forward/negative-phase, un-normalized convention as src/fft.js.
// Returns a fresh {re, im}; does NOT mutate its arguments.
function naiveDft(re, im) {
  const n = re.length;
  const outRe = new Array(n).fill(0);
  const outIm = new Array(n).fill(0);
  for (let k = 0; k < n; k++) {
    let sre = 0, sim = 0;
    for (let t = 0; t < n; t++) {
      const a = (-2 * Math.PI * k * t) / n;
      sre += re[t] * Math.cos(a) - im[t] * Math.sin(a);
      sim += re[t] * Math.sin(a) + im[t] * Math.cos(a);
    }
    outRe[k] = sre;
    outIm[k] = sim;
  }
  return { re: outRe, im: outIm };
}

function maxAbsError(reA, imA, reB, imB) {
  let worst = 0;
  for (let i = 0; i < reA.length; i++) {
    const e = Math.hypot(reA[i] - reB[i], imA[i] - imB[i]);
    if (e > worst) worst = e;
  }
  return worst;
}

function assertMatches(re, im, refRe, refIm, tol, label) {
  const worst = maxAbsError(re, im, refRe, refIm);
  assert.ok(worst < tol, `${label}: max abs error ${worst} >= ${tol}`);
}

test('fft matches naive dft for power-of-two sizes 64/128/256 (< 1e-10)', () => {
  for (const n of [64, 128, 256]) {
    const z = makeSignal(n, n);
    const ref = naiveDft(z.re, z.im);
    fftComplex(z.re, z.im);
    assertMatches(z.re, z.im, ref.re, ref.im, 1e-10, `n=${n}`);
  }
});

test('fft (Bluestein) matches naive dft for odd sizes 97/251 (< 1e-10)', () => {
  for (const n of [97, 251]) {
    const z = makeSignal(n, n);
    const ref = naiveDft(z.re, z.im);
    fftComplex(z.re, z.im);
    assertMatches(z.re, z.im, ref.re, ref.im, 1e-10, `n=${n}`);
  }
});

test('fft is linear', () => {
  const n = 64;
  const a = makeSignal(n, 11);
  const b = makeSignal(n, 23);
  const aRe = a.re.slice(), aIm = a.im.slice();
  const bRe = b.re.slice(), bIm = b.im.slice();
  const sRe = new Array(n), sIm = new Array(n);
  for (let i = 0; i < n; i++) {
    sRe[i] = a.re[i] + b.re[i];
    sIm[i] = a.im[i] + b.im[i];
  }
  fftComplex(aRe, aIm);
  fftComplex(bRe, bIm);
  fftComplex(sRe, sIm);
  for (let k = 0; k < n; k++) {
    assert.ok(Math.abs(sRe[k] - aRe[k] - bRe[k]) < 1e-9, `k=${k} re`);
    assert.ok(Math.abs(sIm[k] - aIm[k] - bIm[k]) < 1e-9, `k=${k} im`);
  }
});

test('impulse gives a flat spectrum', () => {
  for (const n of [64, 97]) {
    const re = new Array(n).fill(0);
    const im = new Array(n).fill(0);
    re[0] = 1;
    fftComplex(re, im);
    for (let k = 0; k < n; k++) {
      assert.ok(Math.abs(re[k] - 1) < 1e-9, `n=${n} k=${k} re=${re[k]}`);
      assert.ok(Math.abs(im[k]) < 1e-9, `n=${n} k=${k} im=${im[k]}`);
    }
  }
});

test('complex sinusoid (positive frequency) lands in a single bin', () => {
  const n = 32, f = 3;
  const re = new Array(n), im = new Array(n);
  for (let t = 0; t < n; t++) {
    const a = (2 * Math.PI * f * t) / n;
    re[t] = Math.cos(a);
    im[t] = Math.sin(a); // e^{+2*pi*i*f*t/N}
  }
  fftComplex(re, im);
  for (let k = 0; k < n; k++) {
    const mag = Math.hypot(re[k], im[k]);
    const want = k === f ? n : 0;
    assert.ok(Math.abs(mag - want) < 1e-9, `k=${k} mag=${mag}`);
  }
});

test('complex sinusoid (negative frequency) lands in a single bin', () => {
  const n = 32, f = 3, bin = n - f;
  const re = new Array(n), im = new Array(n);
  for (let t = 0; t < n; t++) {
    const a = (2 * Math.PI * f * t) / n;
    re[t] = Math.cos(a);
    im[t] = -Math.sin(a); // e^{-2*pi*i*f*t/N}
  }
  fftComplex(re, im);
  for (let k = 0; k < n; k++) {
    const mag = Math.hypot(re[k], im[k]);
    const want = k === bin ? n : 0;
    assert.ok(Math.abs(mag - want) < 1e-9, `k=${k} mag=${mag}`);
  }
});

test('fftRadix2 and fftBluestein agree on a power-of-two size', () => {
  const z = makeSignal(64, 5);
  const ref = naiveDft(z.re, z.im);
  const r2 = { re: z.re.slice(), im: z.im.slice() };
  const bl = { re: z.re.slice(), im: z.im.slice() };
  fftRadix2(r2.re, r2.im);
  fftBluestein(bl.re, bl.im);
  assertMatches(r2.re, r2.im, ref.re, ref.im, 1e-10, 'radix2');
  assertMatches(bl.re, bl.im, ref.re, ref.im, 1e-10, 'bluestein fallback');
  assertMatches(bl.re, bl.im, r2.re, r2.im, 1e-10, 'radix2 vs bluestein');
});

test('n=4096 fft vs naive: accuracy asserted, timing logged', () => {
  const rows = [];
  for (const n of [256, 1024, 4096]) {
    const z = makeSignal(n, 7, 0.25);
    const t0 = process.hrtime.bigint();
    const ref = naiveDft(z.re, z.im); // captured and compared against
    const t1 = process.hrtime.bigint();
    const fft = { re: z.re.slice(), im: z.im.slice() };
    const t2 = process.hrtime.bigint();
    fftComplex(fft.re, fft.im);
    const t3 = process.hrtime.bigint();
    const worst = maxAbsError(fft.re, fft.im, ref.re, ref.im);
    assert.ok(worst < 1e-10, `n=${n} max abs error ${worst} >= 1e-10`);
    const naiveMs = Number(t1 - t0) / 1e6;
    const fftMs = Number(t3 - t2) / 1e6;
    const speedup = naiveMs / fftMs;
    rows.push(
      `n=${n}  naive=${naiveMs.toFixed(1)}ms  fft=${fftMs.toFixed(1)}ms  ` +
      `speedup=${Number.isFinite(speedup) ? speedup.toFixed(0) + 'x' : '-'}  maxErr=${worst.toExponential(2)}`
    );
  }
  console.log('\nFFT timing (naive vs fft):\n  ' + rows.join('\n  ') + '\n');
});
