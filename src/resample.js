// ============================================================
// Path resampling
// ============================================================

export function dist2(a, b) {
  const dx = a.x - b.x, dy = a.y - b.y;
  return dx * dx + dy * dy;
}

// Resample a path to n points, uniform in arc length.
// The path is treated as closed: the sampling spans the total
// length including the closing segment (last -> first).
export function resamplePath(points, n) {
  if (points.length < 2) return points;

  // Compute cumulative arc length
  const lens = [0];
  for (let i = 1; i < points.length; i++) {
    const dx = points[i].x - points[i-1].x;
    const dy = points[i].y - points[i-1].y;
    lens.push(lens[i-1] + Math.sqrt(dx*dx + dy*dy));
  }
  const totalLen = lens[lens.length - 1];
  if (totalLen === 0) return points.slice(0, n);

  // Close the path: add distance from last to first
  const closeDx = points[0].x - points[points.length-1].x;
  const closeDy = points[0].y - points[points.length-1].y;
  const closeDist = Math.sqrt(closeDx*closeDx + closeDy*closeDy);
  const totalClosed = totalLen + closeDist;

  const result = [];
  for (let i = 0; i < n; i++) {
    const target = (i / n) * totalClosed;

    if (target <= totalLen) {
      // Interpolate along the original path
      let j = 1;
      while (j < lens.length - 1 && lens[j] < target) j++;
      const seg = lens[j] - lens[j-1];
      const t = seg > 0 ? (target - lens[j-1]) / seg : 0;
      result.push({
        x: points[j-1].x + t * (points[j].x - points[j-1].x),
        y: points[j-1].y + t * (points[j].y - points[j-1].y)
      });
    } else {
      // Interpolate closing segment
      const t = (target - totalLen) / closeDist;
      result.push({
        x: points[points.length-1].x + t * closeDx,
        y: points[points.length-1].y + t * closeDy
      });
    }
  }
  return result;
}

// Resample by accumulating arc length until a minimum spacing is
// reached, always keeping the last point. Used to thin out dense
// contour pixel runs before path ordering.
export function resampleContour(points, spacing) {
  if (points.length <= 2) return points;
  const result = [points[0]];
  let acc = 0;
  for (let i = 1; i < points.length; i++) {
    acc += Math.sqrt(dist2(points[i], points[i-1]));
    if (acc >= spacing) { result.push(points[i]); acc = 0; }
  }
  if (result[result.length-1] !== points[points.length-1]) result.push(points[points.length-1]);
  return result;
}
