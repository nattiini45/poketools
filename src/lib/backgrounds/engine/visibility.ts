import { plateAlpha, rasterToPlate } from './figure';
import type { ComposeResult } from './compose';
import { HEAD_RADIUS } from './settle';
import type { Point, Rect, Surface } from './types';

export interface FigureVisibility {
  figure: number;
  /**
   * Share of the head (a disc around the plate focus) that ends up on screen and in front of the other
   * figures. A covered rect is a see-through plate, so a head under one counts as seen.
   */
  head: number;
  /** Share of the head that is seen in the open: as `head`, and outside every covered rect. */
  open: number;
  /** Share of the head that is inside the clip at all, ignoring other figures and covered areas. */
  onCanvas: number;
}

function inRect(r: Rect, x: number, y: number): boolean {
  return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
}

/**
 * Measures how much of each figure's head stays visible: on the raster, inside the clip and not
 * overdrawn by a later figure (`head`), and of that, outside every `covered` rect (`open`). Needs
 * `trackOwner` on compose.
 */
export function measureVisibility(result: ComposeResult, surface: Surface): FigureVisibility[] {
  const owner = result.raster.owner;
  if (!owner) throw new Error('compose with trackOwner to measure visibility');
  const dpr = surface.dpr;
  const r = result.raster;
  const covered = (surface.covered ?? []).map((c) => ({ x: c.x * dpr, y: c.y * dpr, w: c.w * dpr, h: c.h * dpr }));
  return result.frames.map((f) => {
    const radius = f.h * HEAD_RADIUS;
    const step = Math.max(1, radius / 14);
    let total = 0;
    let shown = 0;
    let open = 0;
    let inside = 0;
    for (let dy = -radius; dy <= radius; dy += step) {
      for (let dx = -radius; dx <= radius; dx += step) {
        if (dx * dx + dy * dy > radius * radius) continue;
        const x = f.head.x + dx;
        const y = f.head.y + dy;
        const q = rasterToPlate(f, x, y);
        if (plateAlpha(f.plate, q.x, q.y) < 0.5) continue;
        total++;
        if (!inRect(r.clip, x, y) || x < 0 || y < 0 || x >= r.width || y >= r.height) continue;
        inside++;
        if (owner[Math.floor(y) * r.width + Math.floor(x)] !== f.placement.figure + 1) continue;
        shown++;
        if (!covered.some((c) => inRect(c, x, y))) open++;
      }
    }
    return { figure: f.placement.figure, head: total ? shown / total : 0, open: total ? open / total : 0, onCanvas: total ? inside / total : 0 };
  });
}

export interface FigureSpread {
  /**
   * How many of the zone's three columns (left, middle, right thirds) hold a head centre. A head within
   * 4 % of the width of a column boundary counts for both columns it straddles.
   */
  columns: number;
  /** How many of the zone's two rows (top and bottom halves) hold a head centre. */
  rows: number;
  /** The widest horizontal stretch of the zone with no head centre, between two heads or a head and a side, as a share of the zone width. */
  largestGap: number;
}

const COLUMN_SLACK = 0.04;

/** Where the heads sit over the zone, to catch a layout that piles the figures into one spot. */
export function measureSpread(heads: readonly Point[], zone: Rect): FigureSpread {
  const cols = new Set<number>();
  const rows = new Set<number>();
  const xs: number[] = [];
  for (const h of heads) {
    const u = Math.min(1, Math.max(0, (h.x - zone.x) / zone.w));
    const v = Math.min(1, Math.max(0, (h.y - zone.y) / zone.h));
    for (const c of [0, 1, 2]) if (u >= c / 3 - COLUMN_SLACK && u <= (c + 1) / 3 + COLUMN_SLACK) cols.add(c);
    rows.add(Math.min(1, Math.floor(v * 2)));
    xs.push(u);
  }
  xs.sort((a, b) => a - b);
  let largestGap = xs.length ? Math.max(xs[0], 1 - xs[xs.length - 1]) : 1;
  for (let i = 1; i < xs.length; i++) largestGap = Math.max(largestGap, xs[i] - xs[i - 1]);
  return { columns: cols.size, rows: rows.size, largestGap };
}

/** The head centres of a composed background, in CSS pixels. */
export function headCentres(result: ComposeResult, surface: Surface): Point[] {
  return result.frames.map((f) => ({ x: f.head.x / surface.dpr, y: f.head.y / surface.dpr }));
}
