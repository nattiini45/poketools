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

/** Clamps a head centre so its disc of radius `r` stays in [lo, hi] (centred when the span is narrower). */
function clampInto(v: number, lo: number, hi: number, r: number): number {
  if (hi - lo > 2 * r) return Math.min(hi - r, Math.max(lo + r, v));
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

/**
 * The least move that puts the head disc on screen, inside the bounds. Covered rects are the host's
 * see-through plates: a head may sit under one, so they do not push heads into the gaps between
 * them (pushing them did: on the profile header every head piled into the one free gap).
 */
function onScreen(p: Placement, plate: Plate, b: Bounds): Placement {
  const f: FigureFrame = resolveFrame(p, plate, b.dpr);
  const hx = f.head.x / b.dpr;
  const hy = f.head.y / b.dpr;
  const r = (f.h / b.dpr) * HEAD_RADIUS;
  const R = b.rect;
  return shift(p, clampInto(hx, R.x, R.x + R.w, r) - hx, clampInto(hy, R.y, R.y + R.h, r) - hy);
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

/** Layouts draw the large lead on this layer. */
const LEAD_LAYER = 10;

/**
 * The lead (figure 0, drawn large in front: single, A and C; B's cards are equals) is the Pokémon the background is
 * about, so it keeps its head in the open: it
 * moves sideways the least distance into a free span at its head's height that holds the whole disc.
 * Where no span is that wide (a phone card covered almost edge to edge), it stays under the plate.
 */
function leadIntoOpen(p: Placement, plate: Plate, b: Bounds): Placement {
  if (p.figure !== 0 || p.layer < LEAD_LAYER || !b.covered.length) return p;
  const f = resolveFrame(p, plate, b.dpr);
  const hx = f.head.x / b.dpr;
  const r = (f.h / b.dpr) * HEAD_RADIUS;
  const spans = freeIntervals(b.rect, f.head.y / b.dpr, b.covered).filter(([lo, hi]) => hi - lo > 2 * r);
  if (!spans.length || spans.some(([lo, hi]) => hx >= lo + r && hx <= hi - r)) return p;
  const dist = (s: [number, number]) => Math.abs(clampInto(hx, s[0], s[1], r) - hx);
  const best = spans.reduce((x, y) => (dist(y) < dist(x) ? y : x));
  return shift(p, clampInto(hx, best[0], best[1], r) - hx, 0);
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

/** Share of a head under the host's covered plates (seen through them, not hidden). */
function coveredShare(f: FigureFrame, covered: readonly Rect[], dpr: number): number {
  const pts = headSamples(f);
  if (!pts.length || !covered.length) return 0;
  let n = 0;
  for (const s of pts) {
    const x = s.x / dpr;
    const y = s.y / dpr;
    if (covered.some((c) => x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h)) n++;
  }
  return n / pts.length;
}

/** Among spots where a head shows equally well, the one more in the open wins by this weight. */
const COVERED_WEIGHT = 0.1;

/** A head hidden by less than this share is left where its layout put it. */
const HIDDEN_OK = 0.2;

/**
 * Places every head where it can be seen. Layouts spread the figures over the whole zone, but plates
 * differ in where the head sits (a tail, wide arms, a long neck), so two passes follow the layout:
 * 1. each figure moves the least distance that puts its head disc on screen: inside the zone and
 *    the clip. A head may stay under a covered rect (the host's see-through plates), so the layout's
 *    spread survives; only the lead moves off the plates into the nearest open span that holds it;
 * 2. from the front back, a figure whose head the figures in front of it hide moves sideways (or
 *    up) to the nearest spot where it shows, still on screen, preferring open ground to a plate.
 * A card (arrangement B) moves with its figure. `placements` are in draw order.
 */
export function settleHeads(placements: readonly Placement[], plates: readonly Plate[], surface: Surface): Placement[] {
  const dpr = surface.dpr;
  const b: Bounds = {
    rect: intersect(surface.zone, intersect(surface.clip ?? { x: 0, y: 0, w: surface.width, h: surface.height }, { x: 0, y: 0, w: surface.width, h: surface.height })),
    covered: surface.covered ?? [],
    dpr,
  };
  const out = placements.map((p) => leadIntoOpen(onScreen(p, plates[p.figure], b), plates[p.figure], b));
  const frames = out.map((p) => resolveFrame(p, plates[p.figure], dpr));
  for (let k = out.length - 2; k >= 0; k--) {
    const front = frames.slice(k + 1);
    const plate = plates[out[k].figure];
    const hidden = hiddenShare(frames[k], front, dpr);
    if (hidden <= HIDDEN_OK) continue;
    let best = { p: out[k], f: frames[k], score: hidden + COVERED_WEIGHT * coveredShare(frames[k], b.covered, dpr) };
    const r = (frames[k].h / dpr) * HEAD_RADIUS;
    for (let step = 1; step <= 12 && best.score > HIDDEN_OK; step++) {
      for (const [ux, uy] of [[1, 0], [-1, 0], [0, -1], [0.7, -0.7], [-0.7, -0.7]]) {
        const p = onScreen(shift(out[k], ux * step * r, uy * step * r), plate, b);
        const f = resolveFrame(p, plate, dpr);
        const score = hiddenShare(f, front, dpr) + COVERED_WEIGHT * coveredShare(f, b.covered, dpr) + step * 0.004;
        if (score < best.score) best = { p, f, score };
      }
    }
    out[k] = best.p;
    frames[k] = best.f;
  }
  return out;
}
