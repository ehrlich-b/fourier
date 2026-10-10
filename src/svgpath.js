// Standalone SVG path flattening: no DOM, libraries, or borrowed shape data.
import { resamplePath } from './resample.js';
const TAU = 2 * Math.PI;
const same = (a, b) => a.x === b.x && a.y === b.y;
const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function flattenCubic(a, b, c, d, tolerance, out, depth = 0) {
  // Control-polygon excess catches collinear curves which double back too.
  if (depth >= 16 || distance(a, b) + distance(b, c) + distance(c, d) - distance(a, d) <= tolerance) {
    out.push(d); return;
  }
  const ab = midpoint(a, b), bc = midpoint(b, c), cd = midpoint(c, d);
  const abc = midpoint(ab, bc), bcd = midpoint(bc, cd), center = midpoint(abc, bcd);
  flattenCubic(a, ab, abc, center, tolerance / 2, out, depth + 1);
  flattenCubic(center, bcd, cd, d, tolerance / 2, out, depth + 1);
}

function flattenArc(start, end, rx, ry, degrees, large, sweep, tolerance, out) {
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (same(start, end)) return;
  if (!rx || !ry) { out.push(end); return; }
  const phi = degrees * Math.PI / 180, cp = Math.cos(phi), sp = Math.sin(phi);
  const dx = (start.x - end.x) / 2, dy = (start.y - end.y) / 2;
  const xp = cp * dx + sp * dy, yp = -sp * dx + cp * dy;
  const correction = xp * xp / (rx * rx) + yp * yp / (ry * ry);
  if (correction > 1) { rx *= Math.sqrt(correction); ry *= Math.sqrt(correction); }
  const numerator = Math.max(0, rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp);
  const denominator = rx * rx * yp * yp + ry * ry * xp * xp;
  const factor = (large === sweep ? -1 : 1) * Math.sqrt(numerator / denominator);
  const cxp = factor * rx * yp / ry, cyp = -factor * ry * xp / rx;
  const cx = cp * cxp - sp * cyp + (start.x + end.x) / 2;
  const cy = sp * cxp + cp * cyp + (start.y + end.y) / 2;
  const ux = (xp - cxp) / rx, uy = (yp - cyp) / ry;
  const vx = (-xp - cxp) / rx, vy = (-yp - cyp) / ry;
  const theta = Math.atan2(uy, ux);
  let delta = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  if (!sweep && delta > 0) delta -= TAU;
  if (sweep && delta < 0) delta += TAU;
  const step = 2 * Math.acos(Math.max(-1, Math.min(1, 1 - tolerance / Math.max(rx, ry))));
  const count = Math.min(8192, Math.max(2, Math.ceil(Math.abs(delta) / Math.max(step, 0.001))));
  for (let i = 1; i < count; i++) {
    const angle = theta + delta * i / count, x = rx * Math.cos(angle), y = ry * Math.sin(angle);
    out.push({ x: cx + cp * x - sp * y, y: cy + sp * x + cp * y });
  }
  out.push(end);
}

export function parseSVGPath(d, { tolerance = 0.15 } = {}) {
  if (typeof d !== 'string' || !d.trim() || d.length > 1000000 || !(tolerance > 0)) throw new Error('Invalid SVG path');
  const tokens = [];
  const pattern = /[MLHVCSQTAZmlhvcsqtaz]|[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][-+]?\d+)?/y;
  let position = 0;
  while (position < d.length) {
    if (/[\s,]/.test(d[position])) { position++; continue; }
    pattern.lastIndex = position;
    const match = pattern.exec(d);
    if (!match) throw new Error(`Invalid SVG path at character ${position}`);
    tokens.push(match[0]); position = pattern.lastIndex;
  }
  let index = 0, command = null, previous = '', current = { x: 0, y: 0 }, start = null;
  let cubicControl = null, quadraticControl = null;
  const points = [];
  const isCommand = token => /^[a-z]$/i.test(token || '');
  const number = () => {
    if (index >= tokens.length || isCommand(tokens[index])) throw new Error('Missing SVG path coordinate');
    const value = Number(tokens[index++]);
    if (!Number.isFinite(value) || Math.abs(value) > 1e9) throw new Error('Invalid SVG path coordinate');
    return value;
  };
  const flag = () => {
    const token = tokens[index];
    if (!token || !/^[01]/.test(token)) throw new Error('SVG arc flags must be 0 or 1');
    const value = Number(token[0]);
    if (token.length === 1) index++; else tokens[index] = token.slice(1);
    return value;
  };
  while (index < tokens.length) {
    if (isCommand(tokens[index])) command = tokens[index++];
    if (!command) throw new Error('SVG path must start with M');
    const type = command.toUpperCase(), relative = command !== type;
    if (!start && type !== 'M') throw new Error('SVG path must start with M');
    const origin = current;
    const point = () => ({ x: number() + (relative ? origin.x : 0), y: number() + (relative ? origin.y : 0) });
    let end;
    if (type === 'Z') {
      if (!same(current, start)) points.push({ ...start });
      current = { ...start }; command = null;
    } else if (type === 'M') {
      end = point();
      if (start) throw new Error('Use one continuous SVG outline; multiple subpaths would create jumps');
      start = end; points.push(end); current = end;
      command = relative ? 'l' : 'L';
    } else if (type === 'L' || type === 'H' || type === 'V') {
      end = type === 'L' ? point() : type === 'H' ? { x: number() + (relative ? origin.x : 0), y: origin.y } :
        { x: origin.x, y: number() + (relative ? origin.y : 0) };
      points.push(end); current = end;
    } else if (type === 'C' || type === 'S') {
      const b = type === 'C' ? point() : previous === 'C' || previous === 'S' ?
        { x: 2 * origin.x - cubicControl.x, y: 2 * origin.y - cubicControl.y } : origin;
      const c = point(); end = point();
      flattenCubic(origin, b, c, end, tolerance, points);
      cubicControl = c; current = end;
    } else if (type === 'Q' || type === 'T') {
      const b = type === 'Q' ? point() : previous === 'Q' || previous === 'T' ?
        { x: 2 * origin.x - quadraticControl.x, y: 2 * origin.y - quadraticControl.y } : origin;
      end = point();
      flattenCubic(origin, { x: origin.x + (b.x - origin.x) * 2 / 3, y: origin.y + (b.y - origin.y) * 2 / 3 },
        { x: end.x + (b.x - end.x) * 2 / 3, y: end.y + (b.y - end.y) * 2 / 3 }, end, tolerance, points);
      quadraticControl = b; current = end;
    } else if (type === 'A') {
      const rx = number(), ry = number(), rotation = number(), large = flag(), sweep = flag(); end = point();
      flattenArc(origin, end, rx, ry, rotation, large, sweep, tolerance, points); current = end;
    }
    if (type !== 'C' && type !== 'S') cubicControl = null;
    if (type !== 'Q' && type !== 'T') quadraticControl = null;
    previous = type;
  }
  if (points.length < 2) throw new Error('SVG outline needs at least two points');
  return points;
}

export function sampleSVGPath(d, samples = 1024, options) {
  if (!Number.isInteger(samples) || samples < 3) throw new Error('At least three samples are required');
  return resamplePath(parseSVGPath(d, options), samples);
}
