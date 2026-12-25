# Fourier

Static Canvas 2D app. Native ES modules live under `src/`; `index.html` contains
markup and CSS and loads `src/app.js`. Serve the repository as-is: no framework
or build step. Node is needed only for tests and numerical tools. Pako loads
from a CDN for compressed share links; it is not needed for tracing or recording.

Images default to alpha/Otsu masks, largest connected component, filled holes,
marching squares, contour smoothing and 1024 arc-length samples. Line art keeps
the old Canny/path-order pipeline. SVG outlines and original presets use the
pure SVG parser. Freehand input closes on release.

Two real coordinate series are the default. The amplitude-sorted complex chain
remains available. Keep sample RMS error normalized by the target bounding-box
diagonal, and retain v1 and human-readable URL compatibility when changing v2.

Run `npm test` and `node tools/knight-errors.mjs`. Renderer and UI tests run in
Node with Canvas/DOM spies; real browser rendering, 60 fps and MP4/WebM playback
require browser validation. Do not replace those checks with the spies.

`scripts/release.sh` packs `index.html` and `src/` into a reproducible archive named by its commit; `scripts/deploy.sh ARCHIVE` verifies it, publishes it under `/var/www/fourier-releases` and flips the `/var/www/fourier` symlink (nginx vhost and DNS live in `~/repos/infra`). Bryan runs deployment manually;
agents must not execute production mutations. No generated build output ships.
