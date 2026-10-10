# Status

- [x] Default silhouette pipeline; alpha/Otsu, auto/manual inversion, largest
  component, filled holes, ordered marching squares, smoothing and resampling.
- [x] SVG path input covering all commands; original knight, cat and clef presets;
  retain square, star, heart and infinity.
- [x] Real coordinate Fourier series, reconstruction and normalized RMS error;
  retain FFT-backed single complex chain and optional line art.
- [x] Two projected chains, faint circles, bright arms, warm closed trace, live
  N/error labels, arm ordering, Fixed and full-lap Ramp modes, DPR scaling.
- [x] Portrait MP4/WebM recording and versioned sharing with legacy compatibility.
- [x] Node numerical, contour, SVG, codec, layout, playback, recorder and UI tests;
  knight error report in `tools/knight-errors.mjs`.
- [x] Document the native ES-module architecture and manual `deploy.sh` workflow.
- [ ] Coordinator browser gate: desktop/mobile and DPR layout; 60 fps at N=200
  per real chain; upload/invert/line-art/SVG/freehand; both arm orders and modes;
  ramp completion; v1/v2 link reload; 1080×1350 MP4/WebM backgrounds, typography,
  every closed ramp step, 1.5-second hold, duration preview and playback.
