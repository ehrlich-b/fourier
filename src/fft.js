// ============================================================
// FFT (radix-2 + Bluestein for arbitrary n)
// ============================================================

// Convention matches src/dft.js: forward transform with a negative
// exponent, X_k = sum_n z_n * exp(-2*pi*i*k*n/N), un-normalized (no /N).

function isPow2(n) {
  return n > 0 && (n & (n - 1)) === 0;
}

function nextPow2(n) {
  let m = 1;
  while (m < n) m <<= 1;
  return m;
}

function bitReverseAll(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let tmp = re[i]; re[i] = re[j]; re[j] = tmp;
      tmp = im[i]; im[i] = im[j]; im[j] = tmp;
    }
  }
}

// In-place radix-2 Cooley-Tukey FFT. Requires a power-of-two length.
// Twiddles are computed directly per butterfly (no angle accumulation) for
// accuracy at large n.
export function fftRadix2(re, im) {
  const n = re.length;
  if (n !== im.length) throw new Error('fftRadix2: length mismatch');
  if (n <= 1) return;
  if (!isPow2(n)) throw new Error('fftRadix2: length must be a power of two');

  bitReverseAll(re, im);

  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const step = (-2 * Math.PI) / len; // negative exponent -> forward
    for (let i = 0; i < n; i += len) {
      for (let j = 0; j < half; j++) {
        const a = step * j;
        const wRe = Math.cos(a);
        const wIm = Math.sin(a);
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
      }
    }
  }
}

// Un-normalized inverse companion used internally by Bluestein:
// ifft = (1/N) * conj(forward(conj(x))) with the radix-2 forward transform.
function ifftRadix2(re, im) {
  const n = re.length;
  for (let i = 0; i < n; i++) im[i] = -im[i];
  fftRadix2(re, im);
  for (let i = 0; i < n; i++) im[i] = -im[i];
  const inv = 1 / n;
  for (let i = 0; i < n; i++) { re[i] *= inv; im[i] *= inv; }
}

// Bluestein's chirp-z algorithm for arbitrary (non-power-of-two) n.
// Falls back to the radix-2 path for power-of-two lengths.
// In place: overwrites re/im with the un-normalized FFT.
export function fftBluestein(re, im) {
  const n = re.length;
  if (n !== im.length) throw new Error('fftBluestein: length mismatch');
  if (n <= 1) return;
  if (isPow2(n)) { fftRadix2(re, im); return; }

  // convolution length M >= 2n-1 (power of two)
  const m = nextPow2(2 * n - 1);

  const are = new Array(m).fill(0);
  const aim = new Array(m).fill(0);
  const bre = new Array(m).fill(0);
  const bim = new Array(m).fill(0);

  // a_n = x_n * e^(-2*pi*i*n^2/(2N))
  // b_m = e^(+2*pi*i*m^2/(2N)), m in [-(N-1), N-1]; b is even -> b_(-k) == b_k
  for (let k = 0; k < n; k++) {
    const tn = (-2 * Math.PI * k * k) / (2 * n);
    const crn = Math.cos(tn);
    const cin = Math.sin(tn);
    are[k] = re[k] * crn - im[k] * cin;
    aim[k] = re[k] * cin + im[k] * crn;

    const tp = (2 * Math.PI * k * k) / (2 * n);
    const crp = Math.cos(tp);
    const cip = Math.sin(tp);
    bre[k] = crp;
    bim[k] = cip;
    if (k > 0) { bre[m - k] = crp; bim[m - k] = cip; }
  }

  // X_k = e^(-2*pi*i*k^2/(2N)) * (a (x) b)_k, convolution via cyclic FFT
  fftRadix2(are, aim);
  fftRadix2(bre, bim);
  for (let k = 0; k < m; k++) {
    const pra = are[k] * bre[k] - aim[k] * bim[k];
    const pia = are[k] * bim[k] + aim[k] * bre[k];
    are[k] = pra;
    aim[k] = pia;
  }
  ifftRadix2(are, aim);

  for (let k = 0; k < n; k++) {
    const t = (-2 * Math.PI * k * k) / (2 * n);
    const cr = Math.cos(t);
    const ci = Math.sin(t);
    re[k] = are[k] * cr - aim[k] * ci;
    im[k] = are[k] * ci + aim[k] * cr;
  }
}

// Dispatcher: in-place FFT for any length. Radix-2 for powers of two,
// Bluestein otherwise. Returns the (mutated) { re, im } arrays.
export function fftComplex(re, im) {
  if (re.length !== im.length) throw new Error('fftComplex: length mismatch');
  if (re.length <= 1) return { re, im };
  if (isPow2(re.length)) fftRadix2(re, im);
  else fftBluestein(re, im);
  return { re, im };
}
