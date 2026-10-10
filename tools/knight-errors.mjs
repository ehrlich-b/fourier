import { generatePreset } from '../src/presets.js';
import { computeRealSeries, realSeriesError, rmsErrorPercent } from '../src/realseries.js';
import { computeDFT, computeEpicycles, dftCentroid } from '../src/dft.js';
const points = generatePreset('knight'), real = computeRealSeries(points);
const complex = computeDFT(points), center = dftCentroid(points);
console.log('Knight: 1024 arc-length samples; RMS / target bounding-box diagonal (%).');
console.log('N\tReal (N harmonics/axis)\tComplex (N arms by amplitude)');
for (const N of [1, 2, 3, 5, 10, 20, 50]) {
  const reconstruction = points.map((_, i) => {
    const p = computeEpicycles(complex, i / points.length, N, center.x, center.y);
    return { x: p.tipX, y: p.tipY };
  });
  console.log(`${N}\t${realSeriesError(real, N).toFixed(4)}\t\t\t${rmsErrorPercent(points, reconstruction).toFixed(4)}`);
}
