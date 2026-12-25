import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { setCompressor, encodeCoefficients, decodeCoefficients, encodeScene, decodeScene, decodeHumanCoefficients } from '../src/codec.js';
import { computeRealSeries, realSeriesError, reconstructReal } from '../src/realseries.js';
import { generatePreset } from '../src/presets.js';
setCompressor(b => zlib.deflateSync(b), b => zlib.inflateSync(b, { maxOutputLength: 500001 }));

test('v1 untagged and tagged links preserve old complex coefficients', () => {
  const coefficients = [{ freq: -3, amp: 2, phase: 0 }, { freq: 1, amp: 1, phase: 0 }];
  const encoded = encodeCoefficients(coefficients);
  for (const link of [encoded, 'v1.' + encoded]) {
    const decoded = decodeScene(link);
    assert.equal(decoded.version, 1); assert.equal(decoded.mode, 'complex');
    assert.deepEqual(decoded.coefficients, decodeCoefficients(encoded));
  }
});
test('v2 real and complex scenes round-trip the full target and display state exactly', () => {
  for (const mode of ['real', 'complex']) for (const playback of ['fixed', 'ramp']) {
    const scene = { series: computeRealSeries(generatePreset('knight')), mode, playback, order: 'amplitude', N: 10, speed: 0.25, fade: 37, opacity: 0.3 };
    const encoded = encodeScene(scene);
    assert.ok(encoded.startsWith('v2.'));
    const decoded = decodeScene(encoded);
    assert.deepEqual(decoded, { version: 2, ...scene });
    assert.equal(encodeScene(decoded), encoded);
    assert.equal(realSeriesError(decoded.series, 10), realSeriesError(scene.series, 10));
    assert.deepEqual(reconstructReal(decoded.series, 0.41), reconstructReal(scene.series, 0.41));
  }
});
test('malformed links, truncated v1 records and invalid v2 state report a clean error', () => {
  for (const link of ['', '%%%%', 'a', 'v3.abc', 'v2.???', 'v2.eA']) assert.throws(() => decodeScene(link), /Invalid share link/);
  const compressed = bytes => zlib.deflateSync(bytes).toString('base64url');
  for (const bytes of [[128], [0, 0], [255, 255, 255, 255, 255], [0, 0, 124, 0, 0]]) assert.throws(() => decodeScene(compressed(Uint8Array.from(bytes))), /Invalid share link/);
  for (const payload of [{ v: 3 }, { v: 2, M: 1024 }, null]) assert.throws(() => decodeScene('v2.' + compressed(Buffer.from(JSON.stringify(payload)))), /Invalid share link/);
  const series = computeRealSeries(generatePreset('square', 32));
  assert.throws(() => encodeScene({ series, N: 17 }), /settings/);
  assert.throws(() => encodeScene({ series, mode: 'bad' }), /mode/);
});
test('old human-readable links decode and reject non-finite or incomplete coefficients', () => {
  const coeffs = decodeHumanCoefficients('1:2:0,-1:3:1.5');
  assert.equal(coeffs.length, 2); assert.equal(coeffs[1].freq, -1);
  for (const str of ['', '1:2', '1::0', '1:Infinity:0', 'a:2:0', '0.5:2:0']) assert.throws(() => decodeHumanCoefficients(str), /Invalid share link/);
});
