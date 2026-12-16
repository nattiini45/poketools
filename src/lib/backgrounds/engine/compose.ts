import { complement, mix } from './color';
import { drawCard, drawFocusLines, drawRays, drawRings } from './effects';
import { drawHalftoneFigure, resolveFrame } from './figure';
import { layoutFigures, surfaceFamily } from './layout';
import { drawPattern } from './pattern';
import { settleHeads } from './settle';
import { Raster } from './raster';
import { EFFECTS, MAX_FIGURES, type BackgroundSpec, type Family, type FigureFrame, type HalftoneSpec, type Surface } from './types';

export interface ComposeOptions {
  /** Record which figure owns each pixel (for `measureVisibility`). */
  trackOwner?: boolean;
}

export interface ComposeResult {
  raster: Raster;
  frames: FigureFrame[];
  family: Family;
}

export class BackgroundSpecError extends Error {}

function assertSurface(s: Surface): void {
  if (!(s.width > 0 && s.height > 0 && s.dpr > 0)) throw new BackgroundSpecError('surface needs a positive size and dpr');
  if (!(s.zone.w > 0 && s.zone.h > 0)) throw new BackgroundSpecError('surface zone must not be empty');
}

/**
 * Composes a background into a transparent RGBA raster of `width * dpr` by `height * dpr`. The
 * host paints its own ground (cream or dark) under it.
 */
export function composeBackground(spec: BackgroundSpec, surface: Surface, options: ComposeOptions = {}): ComposeResult {
  assertSurface(surface);
  const dpr = surface.dpr;
  const raster = new Raster(surface.width * dpr, surface.height * dpr, options.trackOwner);
  const clip = surface.clip ?? { x: 0, y: 0, w: surface.width, h: surface.height };
  raster.clip = { x: clip.x * dpr, y: clip.y * dpr, w: clip.w * dpr, h: clip.h * dpr };
  const family = surfaceFamily(surface);
  if (spec.figures.length > MAX_FIGURES) throw new BackgroundSpecError(`at most ${MAX_FIGURES} figures`);
  if (spec.kind === 'pattern') {
    drawPattern(raster, spec, surface);
    return { raster, frames: [], family };
  }
  return { raster, frames: drawHalftone(raster, spec, surface), family };
}

function drawHalftone(raster: Raster, spec: HalftoneSpec, surface: Surface): FigureFrame[] {
  const n = spec.figures.length;
  if (n < 1) throw new BackgroundSpecError('the halftone background needs at least one figure');
  for (const e of spec.effects) if (!EFFECTS.includes(e)) throw new BackgroundSpecError(`unknown effect ${String(e)}`);
  const dpr = surface.dpr;
  const effects = new Set(spec.effects);
  const laid = layoutFigures(spec.arrangement, spec.arrangement === 'single' ? 1 : n, surface);
  const placements = settleHeads(laid, spec.figures.map((f) => f.plate), surface);
  const frames = placements.map((p) => resolveFrame(p, spec.figures[p.figure].plate, dpr));
  const lead = frames.find((f) => f.placement.figure === 0) ?? frames[frames.length - 1];
  const leadColor = spec.figures[lead.placement.figure].color;
  const c = raster.clip;
  const reach = Math.hypot(c.w, c.h);

  if (effects.has('rays')) drawRays(raster, lead.head, reach, leadColor, spec.ink, spec.paper, dpr);
  if (effects.has('focus')) drawFocusLines(raster, lead.head, Math.max(lead.h, lead.w) * 0.42, reach * 1.1, leadColor, spec.ink, spec.paper, dpr);

  for (const f of frames) {
    const i = f.placement.figure;
    const color = spec.figures[i].color;
    if (f.placement.card) {
      const q = f.placement.card.map((p) => ({ x: p.x * dpr, y: p.y * dpr })) as unknown as typeof f.placement.card;
      drawCard(raster, q, color, spec.ink, spec.paper, dpr, 101 + i * 17, i + 1);
    }
    if (effects.has('rings') && f.placement.ring) drawRings(raster, f.head, Math.max(f.w, f.h) * (i === 0 ? 0.62 : 0.55), color, spec.ink, spec.paper, dpr);
    if (effects.has('offset')) {
      const k = Math.max(6, (f.h / dpr) * 0.03) * dpr;
      const tint = spec.ink === 'dark' ? complement(color) : mix(complement(color), [0, 0, 0], 0.1);
      drawHalftoneFigure(raster, f, { ink: spec.ink, paper: spec.paper, dpr, plateTint: tint, shift: { x: k, y: k * 0.62 } });
    }
    drawHalftoneFigure(raster, f, { ink: spec.ink, paper: spec.paper, dpr, owner: i + 1 });
  }
  return frames;
}
