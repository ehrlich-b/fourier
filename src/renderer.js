import { computeRealChain } from './realseries.js';
import { computeEpicycles } from './dft.js';
const TAU = Math.PI * 2;
export const PALETTE = Object.freeze({ background: '#0a111b', fill: '#263340', outline: '#577080', curve: '#ffc079', x: '#89d8c2', y: '#7fb7f4', text: '#ecf0f5', muted: '#8a9ba9' });

export function sceneGeometry(scene, prepared) {
  const b = scene.series.bounds;
  if (prepared.mode === 'complex') {
    const radius = scene.coefficients.slice(0, prepared.N).reduce((sum, c) => sum + c.amp, 0);
    return { xOrigin: null, yOrigin: null, minX: Math.min(b.minX, scene.center.x - radius), maxX: Math.max(b.maxX, scene.center.x + radius),
      minY: Math.min(b.minY, scene.center.y - radius), maxY: Math.max(b.maxY, scene.center.y + radius) };
  }
  const sx = prepared.xArms.reduce((sum, arm) => sum + arm.amp, 0);
  const sy = prepared.yArms.reduce((sum, arm) => sum + arm.amp, 0);
  const gap = Math.max(10, b.diagonal * 0.045);
  const xOrigin = { x: scene.series.x.a0, y: b.minY - gap - sx };
  const yOrigin = { x: b.minX - gap - sy, y: scene.series.y.a0 };
  return { xOrigin, yOrigin, minX: Math.min(b.minX, xOrigin.x - sx, yOrigin.x - sy),
    maxX: Math.max(b.maxX, xOrigin.x + sx, yOrigin.x + sy),
    minY: Math.min(b.minY, xOrigin.y - sx, yOrigin.y - sy), maxY: Math.max(b.maxY, xOrigin.y + sx, yOrigin.y + sy) };
}

export function fitScene(scene, prepared, width, height, zoom = 1) {
  const geometry = sceneGeometry(scene, prepared);
  const unit = height / 750;
  const pad = Math.max(16 * unit, Math.min(width, height) * 0.035);
  const header = Math.max(96 * unit, Math.min(width * 0.18, height * 0.19));
  const footer = Math.max(26 * unit, height * 0.035);
  const availableW = Math.max(1, width - 2 * pad), availableH = Math.max(1, height - header - footer);
  const scale = Math.min(availableW / Math.max(1, geometry.maxX - geometry.minX), availableH / Math.max(1, geometry.maxY - geometry.minY)) * zoom;
  const tx = width / 2 - scale * (geometry.minX + geometry.maxX) / 2;
  const ty = header + availableH / 2 - scale * (geometry.minY + geometry.maxY) / 2;
  return { ...geometry, unit, pad, header, footer, scale, tx, ty };
}

function path(ctx, points, count = points.length, close = false) {
  if (!count) return;
  ctx.beginPath(); ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < count; i++) ctx.lineTo(points[i].x, points[i].y);
  if (close) ctx.closePath();
}

function drawChain(ctx, circles, color, scale, opacity, unit) {
  // One circle stroke and one arm stroke per chain, even with 200 arms.
  ctx.beginPath();
  for (const c of circles) {
    ctx.moveTo(c.cx + c.r, c.cy); ctx.arc(c.cx, c.cy, c.r, 0, TAU);
  }
  ctx.strokeStyle = color; ctx.globalAlpha = opacity; ctx.lineWidth = 0.8 * unit / scale; ctx.stroke();
  ctx.beginPath();
  for (const c of circles) { ctx.moveTo(c.cx, c.cy); ctx.lineTo(c.x, c.y); }
  ctx.globalAlpha = 0.95; ctx.lineWidth = 1.25 * unit / scale; ctx.stroke(); ctx.globalAlpha = 1;
}

function drawSpectrum(ctx, width, height, scene, prepared) {
  const unit = height / 750;
  const w = Math.min(190 * unit, width * 0.34), h = 65 * unit, x = 14 * unit, y = height - h - 32 * unit;
  ctx.fillStyle = 'rgba(10,17,27,0.92)'; ctx.fillRect(x - 5 * unit, y - 5 * unit, w + 10 * unit, h + 12 * unit);
  const terms = prepared.mode === 'real' ? prepared.xArms.map((arm, i) => ({ amp: Math.hypot(arm.amp, prepared.yArms.find(t => t.k === arm.k)?.amp || 0), k: arm.k })) :
    scene.coefficients.slice(0, prepared.N).map(c => ({ amp: c.amp, k: c.freq }));
  terms.sort((a, b) => a.k - b.k);
  const largest = Math.max(0.001, ...terms.map(t => t.amp)), bar = w / Math.max(1, terms.length);
  ctx.fillStyle = PALETTE.y;
  terms.forEach((term, i) => { const bh = (h - 14 * unit) * term.amp / largest; ctx.fillRect(x + i * bar, y + h - bh, Math.max(0.5 * unit, bar - unit), bh); });
  ctx.fillStyle = PALETTE.muted; ctx.font = `${10 * unit}px monospace`; ctx.fillText('amplitude / frequency', x, y + 6 * unit);
}

// Complete, deterministic frame composition: dimensions and state are inputs;
// no DOM, capture API or clock is consulted. Paint every backing pixel first.
export function renderScene(ctx, width, height, scene, prepared, playback, { zoom = 1, opacity = 0.22, overlay = false, spectrum = false, fade = 50, name = 'FOURIER', pixelRatio = 1 } = {}) {
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'copy'; ctx.filter = 'none'; ctx.shadowBlur = 0; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0;
  ctx.fillStyle = PALETTE.background; ctx.fillRect(0, 0, Math.round(width * pixelRatio), Math.round(height * pixelRatio));
  ctx.globalCompositeOperation = 'source-over'; ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  const layout = fitScene(scene, prepared, width, height, zoom);
  const { unit } = layout;
  const font = Math.max(26 * unit, Math.min(width * 0.075, layout.header * 0.39));
  ctx.textAlign = 'center'; ctx.fillStyle = PALETTE.text; ctx.font = `600 ${font}px monospace`;
  ctx.fillText(`N = ${prepared.N}`, width / 2, font + 18 * unit);
  ctx.fillStyle = PALETTE.curve; ctx.font = `${Math.max(13 * unit, font * 0.38)}px monospace`;
  ctx.fillText(`error = ${prepared.error.toFixed(2)}%`, width / 2, font * 1.45 + 24 * unit);
  ctx.textAlign = 'left';
  const { scale, tx, ty } = layout;
  ctx.save(); ctx.translate(tx, ty); ctx.scale(scale, scale);
  path(ctx, scene.target, scene.target.length, true); ctx.fillStyle = PALETTE.fill; ctx.fill('evenodd');
  if (overlay) { ctx.strokeStyle = PALETTE.outline; ctx.lineWidth = unit / scale; ctx.stroke(); }

  let tipX, tipY;
  if (prepared.mode === 'real') {
    const x = computeRealChain(scene.series.x, playback.time, prepared.N, layout.xOrigin, 0, prepared.order, prepared.xArms);
    const y = computeRealChain(scene.series.y, playback.time, prepared.N, layout.yOrigin, Math.PI / 2, prepared.order, prepared.yArms);
    drawChain(ctx, x.circles, PALETTE.x, scale, opacity, unit); drawChain(ctx, y.circles, PALETTE.y, scale, opacity, unit);
    tipX = x.tipX; tipY = y.tipY;
    ctx.beginPath(); ctx.moveTo(x.tipX, x.tipY); ctx.lineTo(tipX, tipY); ctx.moveTo(y.tipX, y.tipY); ctx.lineTo(tipX, tipY);
    ctx.setLineDash([4 * unit / scale, 5 * unit / scale]); ctx.strokeStyle = '#c0cfda'; ctx.lineWidth = unit / scale; ctx.globalAlpha = 0.65;
    ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
    for (const [tip, color] of [[x, PALETTE.x], [y, PALETTE.y]]) {
      ctx.beginPath(); ctx.arc(tip.tipX, tip.tipY, 2.5 * unit / scale, 0, TAU); ctx.fillStyle = color; ctx.fill();
    }
    ctx.font = `${12 * unit / scale}px monospace`; ctx.fillStyle = PALETTE.x;
    ctx.fillText('x(t)', layout.xOrigin.x - 12 * unit / scale, layout.xOrigin.y - 8 * unit / scale);
    ctx.fillStyle = PALETTE.y; ctx.fillText('y(t)', layout.yOrigin.x - 12 * unit / scale, layout.yOrigin.y - 8 * unit / scale);
  } else {
    const chain = computeEpicycles(scene.coefficients, playback.time, prepared.N, scene.center.x, scene.center.y);
    drawChain(ctx, chain.circles, PALETTE.y, scale, opacity, unit); tipX = chain.tipX; tipY = chain.tipY;
  }

  // The curve is prepared once when N changes. Tracing reveals cached samples
  // at the elapsed phase, so fast playback cannot skip contour detail.
  const count = playback.completed ? prepared.curve.length : Math.max(1, Math.floor(playback.time * prepared.curve.length) + 1);
  ctx.strokeStyle = PALETTE.curve; ctx.lineWidth = 2.8 * unit / scale; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  path(ctx, prepared.curve, count, playback.completed); ctx.globalAlpha = 1; ctx.stroke();
  if (fade > 0 && playback.completed && playback.time < 1) {
    // A small luminous segment follows the pen without erasing the full lap.
    const end = Math.floor(playback.time * prepared.curve.length), start = Math.max(0, end - Math.ceil(prepared.curve.length * 0.04));
    path(ctx, prepared.curve.slice(start, end + 1)); ctx.strokeStyle = '#ffe2b9'; ctx.lineWidth = 3.8 * unit / scale;
    ctx.shadowColor = PALETTE.curve; ctx.shadowBlur = 6 * unit * pixelRatio;
    ctx.globalAlpha = fade / 100; ctx.stroke(); ctx.globalAlpha = 1; ctx.shadowBlur = 0;
  }
  ctx.beginPath(); ctx.arc(tipX, tipY, 3 * unit / scale, 0, TAU); ctx.fillStyle = '#fff0d9'; ctx.fill();
  ctx.restore();
  if (spectrum) drawSpectrum(ctx, width, height, scene, prepared);
  ctx.fillStyle = PALETTE.muted; ctx.font = `${Math.max(10 * unit, Math.min(16 * unit, width * 0.018))}px monospace`;
  ctx.textAlign = 'center';
  ctx.fillText(`${name}  ·  ${prepared.mode === 'real' ? 'two real series' : 'complex series'}  ·  ${playback.playback === 'ramp' ? 'one lap per N' : 'one closed outline'}`, width / 2, height - 13 * unit);
  ctx.restore();
  return { tipX, tipY, layout };
}
