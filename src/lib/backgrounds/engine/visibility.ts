import { plateAlpha, rasterToPlate } from './figure';
import type { ComposeResult } from './compose';
import { HEAD_RADIUS } from './settle';
import type { Rect, Surface } from './types';

export interface FigureVisibility {
  figure: number;
  /** Share of the head (a disc around the plate focus) that ends up on screen, uncovered and in front. */
  head: number;
  /** Share of the head that is inside the clip at all, ignoring other figures and covered areas. */
  onCanvas: number;
}

function inRect(r: Rect, x: number, y: number): boolean {
  return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
}

/**
 * Measures how much of each figure's head stays visible: on the raster, inside the clip, outside
 * every `covered` rect, and not overdrawn by a later figure. Needs `trackOwner` on compose.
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
        if (covered.some((c) => inRect(c, x, y))) continue;
        if (owner[Math.floor(y) * r.width + Math.floor(x)] === f.placement.figure + 1) shown++;
      }
    }
    return { figure: f.placement.figure, head: total ? shown / total : 0, onCanvas: total ? inside / total : 0 };
  });
}
