import { mix } from './color';
import { drawHalftoneFigure, resolveFrame } from './figure';
import { SKEW } from './layout';
import type { Raster } from './raster';
import type { PatternSpec, Placement, Surface } from './types';

/**
 * The quiet signature pattern: slanted tiles in each Pokémon's muted colour, each with a small,
 * faded halftone figure. Every signature appears; the tiles cycle through them row by row.
 */
export function drawPattern(raster: Raster, spec: PatternSpec, surface: Surface): void {
  const n = spec.figures.length;
  if (n === 0) return;
  const dpr = surface.dpr;
  const tileW = Math.min(240, Math.max(140, surface.width / 4.5));
  const tileH = tileW * 1.2;
  const gap = tileW * 0.06;
  const cols = Math.ceil(surface.width / tileW) + 2;
  const rows = Math.ceil(surface.height / tileH) + 1;
  for (let r = 0; r < rows; r++) {
    for (let c = -1; c < cols; c++) {
      const k = (((r * cols + c + r * 2) % n) + n) % n;
      const fig = spec.figures[k];
      const x = c * tileW + (r % 2) * (tileW / 2) - SKEW * tileH * 0.5;
      const y = r * tileH;
      const h = tileH - gap;
      const w = tileW - gap;
      const quad = [
        { x: (x + SKEW * h) * dpr, y: y * dpr },
        { x: (x + w + SKEW * h) * dpr, y: y * dpr },
        { x: (x + w) * dpr, y: (y + h) * dpr },
        { x: x * dpr, y: (y + h) * dpr },
      ];
      const tone = spec.ink === 'dark' ? mix(fig.color, spec.paper, 0.72) : mix(fig.color, spec.paper, 0.7);
      raster.fillPolygon(quad, tone, spec.ink === 'dark' ? 0.55 : 0.6);
      const placement: Placement = {
        figure: k,
        anchor: 'foot',
        x: x + w / 2 + SKEW * h * 0.3,
        y: y + h * 0.94,
        height: h * 0.78,
        maxWidth: w * 0.92,
        rotation: 0,
        fade: 0.3,
        layer: 0,
        ring: false,
      };
      drawHalftoneFigure(raster, resolveFrame(placement, fig.plate, dpr), { ink: spec.ink, paper: spec.paper, dpr, alpha: 0.7, owner: k + 1 });
    }
  }
}
