import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {
  encodeCoefficients,
  decodeCoefficients,
  setCompressor
} from '../src/codec.js';

// The page compresses with the global `pako` (CDN). node has no pako, so we
// inject node's zlib, which produces the same zlib-wrapped deflate format.
setCompressor((b) => zlib.deflateSync(b), (b) => zlib.inflateSync(b));

let seed = 0xc0ffee;
function rnd() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}
function randInt(min, max) {
  return Math.floor(rnd() * (max - min + 1)) + min;
}

// Generate a frequency that is exactly storable (integer).
function randFreq() {
  const kind = randInt(0, 3);
  if (kind === 0) return 0;
  if (kind === 1) return randInt(-8, 8);                     // single-byte varint
  if (kind === 2) return randInt(-30000, 30000);             // multi-byte varint
  return (rnd() < 0.5 ? -1 : 1) * randInt(1 << 20, 1 << 28); // very large
}

// Generate an amplitude exactly representable in float16: sign * (1+k/1024)*2^e
// with k in [0,1023] and e in [-14,15] (upper normal range, exact floats).
function randAmp() {
  const sign = rnd() < 0.5 ? 1 : -1;
  const k = randInt(0, 1023);
  const e = randInt(-14, 15);
  return sign * (1 + k / 1024) * Math.pow(2, e);
}

// Generate a phase exactly as the codec will quantize it (uint16 grid).
function randPhase() {
  return (randInt(0, 65535) / 65535) * 2 * Math.PI;
}

function randomCoef() {
  const amp = randAmp();
  const phase = randPhase();
  return { freq: randFreq(), amp, phase, re: amp * Math.cos(phase), im: amp * Math.sin(phase) };
}

function randomSet() {
  const n = randInt(0, 25);
  const set = [];
  for (let i = 0; i < n; i++) set.push(randomCoef());
  return set;
}

test('codec round-trips 1000 random coefficient sets exactly', () => {
  for (let iter = 0; iter < 1000; iter++) {
    const set = randomSet();
    const str = encodeCoefficients(set);
    assert.equal(typeof str, 'string');
    assert.ok(str.length > 0);

    const decoded = decodeCoefficients(str);
    assert.equal(decoded.length, set.length, `iteration ${iter}`);

    for (let i = 0; i < set.length; i++) {
      const s = set[i], d = decoded[i];
      assert.equal(d.freq, s.freq, `iter ${iter} coef ${i} freq`);
      assert.equal(d.amp, s.amp, `iter ${iter} coef ${i} amp`);
      assert.equal(d.phase, s.phase, `iter ${iter} coef ${i} phase`);
      assert.ok(Math.abs(d.re - d.amp * Math.cos(d.phase)) < 1e-15, `iter ${iter} coef ${i} re`);
      assert.ok(Math.abs(d.im - d.amp * Math.sin(d.phase)) < 1e-15, `iter ${iter} coef ${i} im`);
    }

    // encode(decoded) must be byte-for-byte identical: decode is a fixed point
    assert.equal(encodeCoefficients(decoded), str, `iter ${iter} re-encode stable`);
  }
});

test('codec handles arbitrary (non-quantized) coefficients with the expected lossiness', () => {
  for (let iter = 0; iter < 50; iter++) {
    const set = [];
    const n = randInt(1, 20);
    for (let i = 0; i < n; i++) {
      set.push({
        freq: randInt(-1000, 1000),
        amp: (rnd() - 0.5) * 1000,
        phase: (rnd() - 0.5) * 8 * Math.PI, // can be negative or > 2pi
        re: 0, im: 0
      });
    }
    const str = encodeCoefficients(set);
    const decoded = decodeCoefficients(str);
    assert.equal(decoded.length, n);
    for (let i = 0; i < n; i++) {
      // frequency is lossless
      assert.equal(decoded[i].freq, set[i].freq);
      // amplitude: float16 has 11 bits of significand -> <= 2^-11 relative error
      const ref = set[i].amp;
      const relErr = Math.abs((decoded[i].amp - ref) / Math.max(Math.abs(ref), 1e-30));
      assert.ok(relErr <= Math.pow(2, -10), `iter ${iter} coef ${i} amp relErr ${relErr}`);
      // phase: uint16 quantization -> <= half a step plus wrap to [0, 2pi)
      assert.ok(decoded[i].phase >= 0 && decoded[i].phase < 2 * Math.PI);
    }
    // and still a fixed point of encode
    assert.equal(encodeCoefficients(decoded), str, `iter ${iter}`);
  }
});

test('codec round-trips an empty coefficient set', () => {
  const str = encodeCoefficients([]);
  assert.equal(typeof str, 'string');
  assert.equal(decodeCoefficients(str).length, 0);
});

test('codec round-trips extreme values', () => {
  const extreme = [
    { freq: 0, amp: 0, phase: 0, re: 0, im: 0 },
    { freq: -1, amp: -0.5, phase: Math.PI, re: 0.5, im: 0 },
    { freq: 1, amp: 6.103515625e-5, phase: 0, re: 1, im: 0 },   // 2^-14 subnormal-adjacent
    { freq: 2147483647, amp: 65504, phase: 2 * Math.PI - 1e-9, re: 65504, im: 0 },
    { freq: -2147483647, amp: 0.000244140625, phase: Math.PI / 3, re: 1, im: 1 }
  ];
  const str = encodeCoefficients(extreme);
  const decoded = decodeCoefficients(str);
  assert.equal(decoded.length, extreme.length);
  for (let i = 0; i < extreme.length; i++) {
    assert.equal(decoded[i].freq, extreme[i].freq);
    assert.equal(decoded[i].amp, extreme[i].amp);
  }
});

test('codec differentiates distinct coefficient sets', () => {
  const a = [{ freq: 1, amp: 2, phase: 0, re: 2, im: 0 }];
  const b = [{ freq: 1, amp: 3, phase: 0, re: 3, im: 0 }];
  assert.notEqual(encodeCoefficients(a), encodeCoefficients(b));
});
