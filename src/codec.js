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
  let val = 0, shift = 0, b;
  do {
    b = bytes[offset.pos++];
    val |= (b & 0x7f) << shift;
    shift += 7;
  } while (b & 0x80);
  return val;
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
  const compressed = base64urlDecode(str);
  const bytes = getInflate()(compressed);
  const coeffs = [];
  const offset = { pos: 0 };
  while (offset.pos < bytes.length) {
    const freq = zigzagDecode(readVarint(bytes, offset));
    if (offset.pos + 4 > bytes.length) break;
    const a16 = bytes[offset.pos] | (bytes[offset.pos + 1] << 8);
    offset.pos += 2;
    const p16 = bytes[offset.pos] | (bytes[offset.pos + 1] << 8);
    offset.pos += 2;
    const amp = fromFloat16(a16);
    const phase = (p16 / 65535) * 2 * Math.PI;
    coeffs.push({
      freq, amp, phase,
      re: amp * Math.cos(phase),
      im: amp * Math.sin(phase)
    });
  }
  return coeffs;
}
