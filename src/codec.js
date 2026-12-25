// ============================================================
// URL hash: encode/decode coefficients
// ============================================================

// Binary encoding: for each coefficient, pack freq (zigzag varint),
// amplitude (float16, 2 bytes), phase (uint16 mapped to [0, 2pi), 2 bytes)
// Then deflate and base64url encode.

function zigzagEncode(n) { return (n << 1) ^ (n >> 31); }
function zigzagDecode(n) { return (n >>> 1) ^ -(n & 1); }

function writeVarint(bytes, val) {
  val = val >>> 0;
  while (val > 0x7f) { bytes.push((val & 0x7f) | 0x80); val >>>= 7; }
  bytes.push(val & 0x7f);
}

function readVarint(bytes, offset) {
  let val = 0;
  for (let shift = 0; shift <= 28; shift += 7) {
    if (offset.pos >= bytes.length) throw new Error('Invalid share link: truncated frequency');
    const b = bytes[offset.pos++];
    if (shift === 28 && (b & 0xf0)) throw new Error('Invalid share link: frequency overflow');
    val |= (b & 0x7f) << shift;
    if (!(b & 0x80)) return val;
  }
  throw new Error('Invalid share link: malformed frequency');
}

// Float16 encode/decode (IEEE 754 half precision)
function toFloat16(val) {
  const buf = new ArrayBuffer(4);
  new Float32Array(buf)[0] = val;
  const f32 = new Uint32Array(buf)[0];
  const sign = (f32 >> 16) & 0x8000;
  const exp = ((f32 >> 23) & 0xff) - 127 + 15;
  const frac = (f32 >> 13) & 0x3ff;
  if (exp <= 0) return sign; // underflow to zero
  if (exp >= 31) return sign | 0x7c00; // overflow to inf
  return sign | (exp << 10) | frac;
}

function fromFloat16(h) {
  const sign = (h & 0x8000) >> 15;
  const exp = (h & 0x7c00) >> 10;
  const frac = h & 0x03ff;
  if (exp === 0) return (sign ? -1 : 1) * (frac / 1024) * Math.pow(2, -14);
  if (exp === 31) return frac ? NaN : (sign ? -Infinity : Infinity);
  return (sign ? -1 : 1) * Math.pow(2, exp - 15) * (1 + frac / 1024);
}

// Base64url encode/decode
function base64urlEncode(uint8) {
  let s = '';
  for (let i = 0; i < uint8.length; i++) s += String.fromCharCode(uint8[i]);
  const b64 = (typeof btoa === 'function')
    ? btoa(s)
    : Buffer.from(s, 'binary').toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64urlDecode(str) {
  if (typeof str !== 'string' || !/^[A-Za-z0-9_-]+$/.test(str) || str.length > 200000 || str.length % 4 === 1) throw new Error('Invalid share link: invalid encoding');
  str = str.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  const bin = (typeof atob === 'function')
    ? atob(str)
    : Buffer.from(str, 'base64').toString('binary');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

// The page uses the global `pako` (loaded from CDN). In node (tests) the
// compressor is injected via setCompressor(). Both produce a zlib-wrapped
// deflate stream, so the two backends interoperate.
let deflateFn = null;
let inflateFn = null;

export function setCompressor(deflate, inflate) {
  deflateFn = deflate;
  inflateFn = inflate;
}

function getDeflate() {
  if (deflateFn) return deflateFn;
  const p = (typeof globalThis !== 'undefined') ? globalThis.pako : undefined;
  if (p && typeof p.deflate === 'function') return (b) => p.deflate(b);
  throw new Error('codec: no deflate backend; call setCompressor() or load pako');
}

function getInflate() {
  if (inflateFn) return inflateFn;
  const p = (typeof globalThis !== 'undefined') ? globalThis.pako : undefined;
  if (p && typeof p.inflate === 'function') return (b) => p.inflate(b);
  throw new Error('codec: no inflate backend; call setCompressor() or load pako');
}

export function encodeCoefficients(coeffs) {
  const bytes = [];
  for (const c of coeffs) {
    writeVarint(bytes, zigzagEncode(c.freq));
    const a16 = toFloat16(c.amp);
    bytes.push(a16 & 0xff, (a16 >> 8) & 0xff);
    const p16 = Math.round(((c.phase % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI)) / (2 * Math.PI) * 65535);
    bytes.push(p16 & 0xff, (p16 >> 8) & 0xff);
  }
  const compressed = getDeflate()(new Uint8Array(bytes));
  return base64urlEncode(compressed);
}

export function decodeCoefficients(str) {
  try {
    const compressed = base64urlDecode(str);
    const bytes = getInflate()(compressed);
    if (bytes.length > 100000) throw new Error('Too many coefficients');
    const coeffs = [];
    const offset = { pos: 0 };
    while (offset.pos < bytes.length) {
      const freq = zigzagDecode(readVarint(bytes, offset));
      if (offset.pos + 4 > bytes.length) throw new Error('Truncated coefficient');
      const a16 = bytes[offset.pos] | (bytes[offset.pos + 1] << 8);
      offset.pos += 2;
      const p16 = bytes[offset.pos] | (bytes[offset.pos + 1] << 8);
      offset.pos += 2;
      const amp = fromFloat16(a16), phase = (p16 / 65535) * 2 * Math.PI;
      if (!Number.isFinite(amp)) throw new Error('Non-finite coefficient');
      coeffs.push({ freq, amp, phase, re: amp * Math.cos(phase), im: amp * Math.sin(phase) });
    }
    return coeffs;
  } catch (error) {
    throw new Error(`Invalid share link: ${error.message.replace(/^Invalid share link: /, '')}`);
  }
}

// v2 stores the full real target series, plus the chosen display state. Keeping
// all harmonics preserves the silhouette, error denominator and ramp on reload.
// v1's untagged float16 complex payload and #h= links remain readable.

function validateScene(scene) {
  const { series, mode, playback, order, N, speed, fade, opacity } = scene;
  if (!['real', 'complex'].includes(mode) || !['fixed', 'ramp'].includes(playback) ||
      !['frequency', 'amplitude'].includes(order)) throw new Error('Invalid display mode');
  if (!series || !Number.isInteger(series.M) || series.M < 3 || series.M > 4096 ||
      series.K !== Math.floor(series.M / 2)) throw new Error('Invalid sample count');
  if (!Number.isInteger(N) || N < 1 || N > (mode === 'real' ? series.K : series.M) ||
      !Number.isFinite(speed) || speed < 0.05 || speed > 10 ||
      !Number.isFinite(fade) || fade < 0 || fade > 100 ||
      !Number.isFinite(opacity) || opacity < 0 || opacity > 1) throw new Error('Invalid display settings');
  const bounds = series.bounds;
  if (!bounds || ![bounds.minX, bounds.minY, bounds.maxX, bounds.maxY].every(Number.isFinite) ||
      bounds.minX > bounds.maxX || bounds.minY > bounds.maxY) throw new Error('Invalid target bounds');
  for (const axis of [series.x, series.y]) {
    if (!axis || !Number.isFinite(axis.a0) || axis.terms.length !== series.K) throw new Error('Invalid coordinate series');
    for (let i = 0; i < axis.terms.length; i++) {
      const term = axis.terms[i];
      if (term.k !== i + 1 || !Number.isFinite(term.a) || !Number.isFinite(term.b)) throw new Error('Invalid harmonic');
    }
  }
  return scene;
}

export function encodeScene({ series, mode = 'real', playback = 'fixed', order = 'frequency', N = 10, speed = 0.2, fade = 50, opacity = 0.22 }) {
  validateScene({ series, mode, playback, order, N, speed, fade, opacity });
  const axis = coordinate => [coordinate.a0, ...coordinate.terms.flatMap(term => [term.a, term.b])];
  const payload = { v: 2, M: series.M, b: [series.bounds.minX, series.bounds.minY, series.bounds.maxX, series.bounds.maxY],
    x: axis(series.x), y: axis(series.y), mode, playback, order, N, speed, fade, opacity };
  return 'v2.' + base64urlEncode(getDeflate()(new TextEncoder().encode(JSON.stringify(payload))));
}

export function decodeScene(str) {
  try {
    if (!str.startsWith('v2.')) {
      if (/^v\d+\./.test(str) && !str.startsWith('v1.')) throw new Error('Unsupported codec version');
      return { version: 1, mode: 'complex', coefficients: decodeCoefficients(str.replace(/^v1\./, '')) };
    }
    const bytes = getInflate()(base64urlDecode(str.slice(3)));
    if (bytes.length > 500000) throw new Error('Payload too large');
    const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!payload || payload.v !== 2 || !Number.isInteger(payload.M) || payload.M < 3 || payload.M > 4096) throw new Error('Invalid v2 payload');
    const K = Math.floor(payload.M / 2);
    const coordinate = values => {
      if (!Array.isArray(values) || values.length !== 1 + K * 2 || !values.every(Number.isFinite)) throw new Error('Invalid coordinate coefficients');
      return { a0: values[0], terms: Array.from({ length: K }, (_, i) => {
        const k = i + 1, a = values[1 + i * 2], b = values[2 + i * 2], nyquist = payload.M % 2 === 0 && k === payload.M / 2;
        if (nyquist && b !== 0) throw new Error('Invalid Nyquist sine coefficient');
        return { k, a, b, amp: Math.hypot(a, b), phase: Math.atan2(-b, a), nyquist };
      }) };
    };
    if (!Array.isArray(payload.b) || payload.b.length !== 4) throw new Error('Invalid bounds');
    const [minX, minY, maxX, maxY] = payload.b;
    const series = { M: payload.M, K, bounds: { minX, minY, maxX, maxY, diagonal: Math.hypot(maxX - minX, maxY - minY) }, x: coordinate(payload.x), y: coordinate(payload.y) };
    return { version: 2, ...validateScene({ series, mode: payload.mode, playback: payload.playback, order: payload.order, N: payload.N, speed: payload.speed, fade: payload.fade, opacity: payload.opacity }) };
  } catch (error) {
    throw new Error(`Invalid share link: ${error.message.replace(/^Invalid share link: /, '')}`);
  }
}

export function decodeHumanCoefficients(str) {
  if (typeof str !== 'string' || !str || str.length > 100000) throw new Error('Invalid share link: empty or oversized coefficient list');
  return str.split(',').map(part => {
    const fields = part.split(':');
    if (fields.length !== 3 || fields.some(field => !field.trim())) throw new Error('Invalid share link: expected frequency:amplitude:phase');
    const [freq, amp, phase] = fields.map(Number);
    if (!Number.isInteger(freq) || Math.abs(freq) > 2147483647 || !Number.isFinite(amp) || !Number.isFinite(phase)) throw new Error('Invalid share link: invalid coefficient');
    return { freq, amp, phase, re: amp * Math.cos(phase), im: amp * Math.sin(phase) };
  });
}
