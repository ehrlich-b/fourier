// ============================================================
// Path ordering: turn unordered edge contours into one continuous closed path
// ============================================================
import { dist2, resampleContour } from './resample.js';

// Order a list of contours into a single flattened path of {x,y} points.
//
// Steps (matching the page pipeline):
//  1. Drop contours shorter than 8 points
//  2. Thin dense pixel runs to ~2px spacing (keeps the shape, softens steps)
//  3. Greedy nearest-endpoint ordering, starting from the longest contour
//  4. 2-opt local search on the contour ordering
//  5. Flatten to a single point array
export function orderContours(contours) {
  // Filter short contours and resample
  let sig = contours.filter(c => c.length >= 8);
  sig = sig.map(c => resampleContour(c, 2));

  if (sig.length === 0) return [];

  // Order contours: greedy nearest endpoint, start with longest
  const used = new Uint8Array(sig.length);
  const orderedContours = [];
  let startIdx = 0;
  for (let i = 1; i < sig.length; i++)
    if (sig[i].length > sig[startIdx].length) startIdx = i;
  used[startIdx] = 1;
  orderedContours.push(sig[startIdx]);

  for (let i = 1; i < sig.length; i++) {
    const tipC = orderedContours[orderedContours.length-1];
    const tip = tipC[tipC.length-1];
    let bestD = Infinity, bestJ = -1, bestFlip = false;
    for (let j = 0; j < sig.length; j++) {
      if (used[j]) continue;
      const c = sig[j];
      const d1 = dist2(tip, c[0]);
      const d2 = dist2(tip, c[c.length-1]);
      if (d1 < bestD) { bestD = d1; bestJ = j; bestFlip = false; }
      if (d2 < bestD) { bestD = d2; bestJ = j; bestFlip = true; }
    }
    used[bestJ] = 1;
    orderedContours.push(bestFlip ? sig[bestJ].slice().reverse() : sig[bestJ]);
  }

  // 2-opt on contour ordering to minimize connection distances
  for (let pass = 0; pass < 5; pass++) {
    let improved = false;
    for (let i = 0; i < orderedContours.length - 1; i++) {
      for (let j = i + 2; j < orderedContours.length; j++) {
        const oc = orderedContours;
        const oldCost = Math.sqrt(dist2(oc[i][oc[i].length-1], oc[i+1][0]))
          + (j < oc.length-1 ? Math.sqrt(dist2(oc[j][oc[j].length-1], oc[j+1][0])) : 0);
        const newCost = Math.sqrt(dist2(oc[i][oc[i].length-1], oc[j][oc[j].length-1]))
          + (j < oc.length-1 ? Math.sqrt(dist2(oc[i+1][0], oc[j+1][0])) : 0);
        if (newCost < oldCost - 0.5) {
          const seg = oc.splice(i+1, j-i);
          seg.reverse();
          for (let k = 0; k < seg.length; k++) seg[k] = seg[k].slice().reverse();
          oc.splice(i+1, 0, ...seg);
          improved = true;
        }
      }
    }
    if (!improved) break;
  }

  // Flatten to single path
  const finalPath = [];
  for (const c of orderedContours) for (const p of c) finalPath.push(p);
  return finalPath;
}
