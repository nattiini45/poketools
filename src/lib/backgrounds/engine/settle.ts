import { plateAlpha, rasterToPlate, resolveFrame } from './figure';
import { insidePolygon } from './raster';
import type { FigureFrame, Placement, Plate, Point, Rect, Surface } from './types';

/** Radius of the head disc that must stay on screen, as a share of the figure's drawn height. */
export const HEAD_RADIUS = 0.16;

function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return { x, y, w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x), h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y) };
}

/** Free x intervals of `row` at height `y`, after removing the covered rects that span it. */
function freeIntervals(row: Rect, y: number, covered: readonly Rect[]): [number, number][] {
  let spans: [number, number][] = [[row.x, row.x + row.w]];
  for (const c of covered) {
    if (y < c.y || y >= c.y + c.h) continue;
    const next: [number, number][] = [];
    for (const [a, b] of spans) {
      if (c.x + c.w <= a || c.x >= b) next.push([a, b]);
      else {
        if (c.x > a) next.push([a, c.x]);
        if (c.x + c.w < b) next.push([c.x + c.w, b]);
      }
    }
    spans = next;
  }
  return spans;
}

/**
 * Clamps a head centre so its disc of radius `r` stays in [lo, hi]. A span narrower than the disc
 * (a phone margin beside the panels) holds the disc against the screen edge it touches, so the
 * part that does not fit lies under the panel rather than off screen.
 */
function clampInto(v: number, lo: number, hi: number, r: number, edgeLo = false, edgeHi = false): number {
  if (hi - lo > 2 * r) return Math.min(hi - r, Math.max(lo + r, v));
  if (edgeLo && !edgeHi) return lo + r;
  if (edgeHi && !edgeLo) return hi - r;
  return (lo + hi) / 2;
}

function shift(p: Placement, dx: number, dy: number): Placement {
  if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return p;
  return {
    ...p,
    x: p.x + dx,
    y: p.y + dy,
    card: p.card ? (p.card.map((q) => ({ x: q.x + dx, y: q.y + dy })) as unknown as Placement['card']) : undefined,
  };
}

interface Bounds {
  rect: Rect;
  covered: readonly Rect[];
  dpr: number;
}

/** The least move that puts the head disc on screen: inside the bounds and off every covered rect. */
function onScreen(p: Placement, plate: Plate, b: Bounds): Placement {
  const f: FigureFrame = resolveFrame(p, plate, b.dpr);
  const hx = f.head.x / b.dpr;
  const hy = f.head.y / b.dpr;
  const r = (f.h / b.dpr) * HEAD_RADIUS;
  const R = b.rect;
  const y = clampInto(hy, R.y, R.y + R.h, r);
  const spans = freeIntervals(R, y, b.covered);
  let x = hx;
  if (spans.length) {
    const dist = (s: [number, number]) => (hx < s[0] ? s[0] - hx : hx > s[1] ? hx - s[1] : 0) - (s[1] - s[0]) * 1e-6;
    const best = spans.reduce((a, c) => (dist(c) < dist(a) ? c : a));
    x = clampInto(hx, best[0], best[1], r, best[0] <= R.x, best[1] >= R.x + R.w);
  }
  return shift(p, x - hx, y - hy);
}

/** Sample points (device px) of the head disc that the figure's own plate covers. */
function headSamples(f: FigureFrame): Point[] {
  const radius = f.h * HEAD_RADIUS;
  const step = Math.max(1, radius / 6);
  const out: Point[] = [];
  for (let dy = -radius; dy <= radius; dy += step) {
    for (let dx = -radius; dx <= radius; dx += step) {
      if (dx * dx + dy * dy > radius * radius) continue;
      const x = f.head.x + dx;
      const y = f.head.y + dy;
      const q = rasterToPlate(f, x, y);
      if (plateAlpha(f.plate, q.x, q.y) >= 0.5) out.push({ x, y });
    }
  }
  return out;
}

/** Share of a head that the figures (and cards) drawn after it hide. */
function hiddenShare(f: FigureFrame, front: readonly FigureFrame[], dpr: number): number {
  const pts = headSamples(f);
  if (!pts.length || !front.length) return 0;
  let hidden = 0;
  for (const s of pts) {
    for (const g of front) {
      const q = rasterToPlate(g, s.x, s.y);
      const card = g.placement.card;
      if (plateAlpha(g.plate, q.x, q.y) >= 0.5 || (card && insidePolygon(card, s.x / dpr, s.y / dpr))) {
        hidden++;
        break;
      }
    }
  }
  return hidden / pts.length;
}

/** A head hidden by less than this share is left where its layout put it. */
const HIDDEN_OK = 0.2;

/**
 * Places every head where it can be seen. Layouts place figures by the zone alone, but plates differ
 * in where the head sits (a tail, wide arms, a long neck), so two passes follow the layout:
 * 1. each figure moves the least distance that puts its head disc on screen: inside the zone and
 *    the clip, and off every covered rect;
 * 2. from the front back, a figure whose head the figures in front of it hide moves sideways (or
 *    up) to the nearest spot where it shows, still on screen.
 * A card (arrangement B) moves with its figure. `placements` are in draw order.
 */
export function settleHeads(placements: readonly Placement[], plates: readonly Plate[], surface: Surface): Placement[] {
  const dpr = surface.dpr;
  const b: Bounds = {
    rect: intersect(surface.zone, intersect(surface.clip ?? { x: 0, y: 0, w: surface.width, h: surface.height }, { x: 0, y: 0, w: surface.width, h: surface.height })),
    covered: surface.covered ?? [],
    dpr,
  };
  const out = placements.map((p) => onScreen(p, plates[p.figure], b));
  const frames = out.map((p) => resolveFrame(p, plates[p.figure], dpr));
  for (let k = out.length - 2; k >= 0; k--) {
    const front = frames.slice(k + 1);
    const plate = plates[out[k].figure];
    let best = { p: out[k], f: frames[k], score: hiddenShare(frames[k], front, dpr) };
    if (best.score <= HIDDEN_OK) continue;
    const r = (frames[k].h / dpr) * HEAD_RADIUS;
    for (let step = 1; step <= 12 && best.score > HIDDEN_OK; step++) {
      for (const [ux, uy] of [[1, 0], [-1, 0], [0, -1], [0.7, -0.7], [-0.7, -0.7]]) {
        const p = onScreen(shift(out[k], ux * step * r, uy * step * r), plate, b);
        const f = resolveFrame(p, plate, dpr);
        const score = hiddenShare(f, front, dpr) + step * 0.004;
        if (score < best.score) best = { p, f, score };
      }
    }
    out[k] = best.p;
    frames[k] = best.f;
  }
  return out;
}
