# Fourier architecture

`index.html` loads `src/app.js` directly. Everything runs in the browser as native
ES modules, with no bundler or build step. `deploy.sh` copies those static files.

## Outlines

- `silhouette.js`: alpha-derived or Otsu luminance mask, automatic background
  inversion plus a manual toggle, largest 8-connected foreground, 4-connected
  background hole filling, padded marching squares, periodic Gaussian smoothing.
  The raw boundary repeats its first point; the 1024 arc-length samples omit
  that duplicate and close periodically. Positive signed area is clockwise in
  Canvas coordinates. Diagonal saddle cases preserve foreground connectivity.
- `svgpath.js`: pure parsing and adaptive flattening of absolute/relative
  M/L/H/V/C/S/Q/T/A/Z. One continuous subpath prevents artificial jump segments;
  open paths close during arc-length sampling.
- `presets.js`: original knight, cat and clef paths, plus square, star, heart and
  infinity. `resample.js` provides uniform arc-length sampling for every input.
- Line art remains `canny.js` → `pathorder.js` → resampling. It is optional because
  disconnected image edges need jump segments and may reconstruct poorly.

## Series and animation

`realseries.js` uses `fft.js` to calculate each coordinate independently:
`a0 + Σ(a_k cos(2πkt) + b_k sin(2πkt))`. Each harmonic becomes an arm of radius
`hypot(a_k,b_k)` and phase `atan2(-b_k,a_k)`. The even-M Nyquist cosine is counted
once; its sine coefficient is zero. Full real and complex series agree at the
M target samples. `dft.js` retains the reference DFT and provides the fast FFT
complex transform used by the app.

Error is **100 × RMS sample distance / target bounding-box diagonal**. Samples
are paired by contour phase, not nearest-neighbor distance. Parseval computes
the discarded harmonic energy; the full target series and bounds are retained.
In real mode N means N harmonics per coordinate (2N arms total). In complex
mode N means N amplitude-selected complex arms. Those are different budgets.

`scene.js` normalizes inputs and caches a dense reconstruction whenever N or
arm order changes. `renderer.js` places the x chain above and the rotated y
chain left of the silhouette, with dashed projections meeting at the pen.
It batches circles and arms and reveals cached samples, so rendering needs
only O(N) trigonometry per frame. A completed lap stays as a warm closed stroke.
The pure frame composer paints the entire backing store before drawing the
scene, with text, strokes, dots and glow scaled by frame height. DPR affects
the screen backing store; layout uses CSS pixels.

`playback.js` runs Fixed N or one lap each at 1,2,3,5,8,10,15,20,30,50,100.
Ramp stops on the completed N=100 curve. `app.js` handles controls, drawing,
image loading, zoom, status, and hash changes.

## Sharing and recording

`codec.js` emits `#c=v2.<deflated-base64url>` with full real coefficients, target
bounds, display mode, N, arm order, playback, speed, glow and circle opacity.
Both display modes are regenerated from that target. A shared ramp resumes at
its N. Untagged/v1 float16 complex links and `#h=f:a:p,...` remain readable;
legacy reconstructions become their inferred target. Malformed links throw
an error that the app displays without discarding the current drawing.

`recording.js` captures a separate **1080 × 1350** canvas at 30 fps and 8 Mbps
with `captureStream` and `MediaRecorder`. H.264 MP4 is preferred when supported;
WebM is the fallback, with the download extension and label matching the format.
The canvas is fully painted before capture starts. A pure frame schedule closes
one lap at Fixed N or every Ramp N, then holds the final curve for 1.5 seconds.
Lap lengths round up to whole capture frames; the UI previews that duration.
Late animation callbacks extend capture instead of skipping closing frames,
and hiding the tab pauses capture until it is visible again. The last data chunk
is included, and tracks/object URLs are released. Export keeps its portrait
layout regardless of screen DPR, viewport, zoom or sidebar.
The API lifecycle follows the [W3C recording specification](https://www.w3.org/TR/mediastream-recording/)
and [canvas capture specification](https://www.w3.org/TR/mediacapture-fromelement/).

## Validation

`npm test` runs the old tests plus synthetic raster geometry, SVG commands,
Parseval, reconstruction agreement, codecs, layout, playback, recorder lifecycle
and headless UI interactions. `tools/knight-errors.mjs` prints both error budgets.
Node spies do not measure actual Canvas or encoder performance; the browser
gate must check 60 fps at N=200 per axis, DPR, mobile layout and exported playback.
