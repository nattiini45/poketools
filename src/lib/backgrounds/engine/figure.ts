import { INK_DARK, luminance, mix, scale, WHITE } from './color';
import type { Raster } from './raster';
import type { FigureFrame, Ink, Placement, Plate, Point, RGB } from './types';

/** Resolves a placement (CSS px) against its plate into device pixels. */
export function resolveFrame(placement: Placement, plate: Plate, dpr: number): FigureFrame {
  const s = Math.min(placement.height / plate.height, placement.maxWidth / plate.width) * dpr;
  const w = plate.width * s;
  const h = plate.height * s;
  const ax = placement.x * dpr;
  const ay = placement.y * dpr;
  let x0: number;
  let y0: number;
  if (placement.anchor === 'foot') {
    x0 = ax - w / 2;
    y0 = ay - h;
  } else if (placement.anchor === 'head') {
    x0 = ax - plate.focus.x * s;
    y0 = ay - plate.focus.y * s;
  } else {
    x0 = ax - w / 2;
    y0 = ay - h / 2;
  }
  const cos = Math.cos(placement.rotation);
  const sin = Math.sin(placement.rotation);
  const frame: FigureFrame = { placement, plate, scale: s, x0, y0, w, h, pivot: { x: ax, y: ay }, cos, sin, head: { x: 0, y: 0 } };
  frame.head = plateToRaster(frame, plate.focus.x, plate.focus.y);
  return frame;
}

export function plateToRaster(f: FigureFrame, u: number, v: number): Point {
  const dx = f.x0 + u * f.scale - f.pivot.x;
  const dy = f.y0 + v * f.scale - f.pivot.y;
  return { x: f.pivot.x + dx * f.cos - dy * f.sin, y: f.pivot.y + dx * f.sin + dy * f.cos };
}

/** Raster pixel -> plate pixel (may fall outside the plate). */
export function rasterToPlate(f: FigureFrame, x: number, y: number): Point {
  const dx = x - f.pivot.x;
  const dy = y - f.pivot.y;
  const rx = dx * f.cos + dy * f.sin + f.pivot.x;
  const ry = -dx * f.sin + dy * f.cos + f.pivot.y;
  return { x: (rx - f.x0) / f.scale, y: (ry - f.y0) / f.scale };
}

/** Axis-aligned bounds of the rotated frame, in raster pixels. */
export function frameBounds(f: FigureFrame, pad = 0): [number, number, number, number] {
  const corners = [plateToRaster(f, 0, 0), plateToRaster(f, f.plate.width, 0), plateToRaster(f, 0, f.plate.height), plateToRaster(f, f.plate.width, f.plate.height)];
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const c of corners) {
    x0 = Math.min(x0, c.x);
    y0 = Math.min(y0, c.y);
    x1 = Math.max(x1, c.x);
    y1 = Math.max(y1, c.y);
  }
  return [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
}

/** Plate alpha (0..1) at a plate coordinate, nearest sample; 0 outside. */
export function plateAlpha(p: Plate, u: number, v: number): number {
  const x = Math.floor(u);
  const y = Math.floor(v);
  if (x < 0 || y < 0 || x >= p.width || y >= p.height) return 0;
  return p.data[(y * p.width + x) * 4 + 3] / 255;
}

function sample(p: Plate, u: number, v: number, out: [number, number, number, number]): boolean {
  const x = Math.floor(u);
  const y = Math.floor(v);
  if (x < 0 || y < 0 || x >= p.width || y >= p.height) return false;
  const i = (y * p.width + x) * 4;
  out[0] = p.data[i];
  out[1] = p.data[i + 1];
  out[2] = p.data[i + 2];
  out[3] = p.data[i + 3] / 255;
  return true;
}

/** Halftone cell size in device px: scales with the figure, within readable bounds. */
export function cellFor(heightDevice: number, dpr: number): number {
  return Math.max(2.4 * dpr, Math.min(9 * dpr, heightDevice / 78));
}

const SCREEN_ANGLE = (15 * Math.PI) / 180;

export interface FigureDrawOptions {
  ink: Ink;
  paper: RGB;
  dpr: number;
  /** Owner id recorded on the raster (figure index + 1); 0 = none. */
  owner?: number;
  /** Overall opacity (the pattern draws quiet figures). */
  alpha?: number;
  /** Offset-print plate: dots only, in this colour, shifted by `shift` device px. */
  plateTint?: RGB;
  shift?: Point;
}

/**
 * Draws one figure as a halftone: a toned base silhouette plus a dot screen at 15 degrees whose
 * dot size follows the tone. Light ink: dark dots over the figure's own colours. Dark ink: bright
 * dots over a darkened base.
 */
export function drawHalftoneFigure(r: Raster, f: FigureFrame, o: FigureDrawOptions): void {
  const plate = f.plate;
  const fade = f.placement.fade;
  const alpha = (o.alpha ?? 1) * (1 - fade * 0.35);
  const owner = o.owner ?? 0;
  const dark = o.ink === 'dark';
  const sx = o.shift?.x ?? 0;
  const sy = o.shift?.y ?? 0;
  const cell = cellFor(f.h, o.dpr);
  const [bx0, by0, bx1, by1] = r.bounds();
  const [fx0, fy0, fx1, fy1] = frameBounds(f, cell);
  const x0 = Math.max(bx0, Math.floor(fx0 + sx));
  const y0 = Math.max(by0, Math.floor(fy0 + sy));
  const x1 = Math.min(bx1, Math.ceil(fx1 + sx));
  const y1 = Math.min(by1, Math.ceil(fy1 + sy));
  if (x0 >= x1 || y0 >= y1) return;
  const px: [number, number, number, number] = [0, 0, 0, 0];

  if (!o.plateTint) {
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const q = rasterToPlate(f, x + 0.5 - sx, y + 0.5 - sy);
        if (!sample(plate, q.x, q.y, px) || px[3] < 0.5) continue;
        const c: RGB = [px[0], px[1], px[2]];
        const tone = dark ? mix(scale(c, 0.42), o.paper, fade * 0.5) : mix(c, o.paper, 0.22 + fade * 0.5);
        r.blend(x, y, tone, alpha * px[3], owner);
      }
    }
  }

  // Dot lattice anchored to the figure so it moves with it.
  const e1x = Math.cos(SCREEN_ANGLE + f.placement.rotation) * cell;
  const e1y = Math.sin(SCREEN_ANGLE + f.placement.rotation) * cell;
  const e2x = -e1y;
  const e2y = e1x;
  const ox = f.pivot.x + sx;
  const oy = f.pivot.y + sy;
  const reach = Math.hypot(x1 - x0, y1 - y0) / cell + 2;
  const ci = ((x0 + x1) / 2 - ox) * (e1x / (cell * cell)) + ((y0 + y1) / 2 - oy) * (e1y / (cell * cell));
  const cj = ((x0 + x1) / 2 - ox) * (e2x / (cell * cell)) + ((y0 + y1) / 2 - oy) * (e2y / (cell * cell));
  const i0 = Math.floor(ci - reach / 2);
  const j0 = Math.floor(cj - reach / 2);
  const i1 = Math.ceil(ci + reach / 2);
  const j1 = Math.ceil(cj + reach / 2);
  for (let i = i0; i <= i1; i++) {
    for (let j = j0; j <= j1; j++) {
      const cx = ox + i * e1x + j * e2x;
      const cy = oy + i * e1y + j * e2y;
      if (cx < x0 - cell || cx > x1 + cell || cy < y0 - cell || cy > y1 + cell) continue;
      const q = rasterToPlate(f, cx - sx, cy - sy);
      if (!sample(plate, q.x, q.y, px) || px[3] < 0.5) continue;
      const c: RGB = [px[0], px[1], px[2]];
      const l = luminance(c);
      if (o.plateTint) {
        r.fillCircle(cx, cy, cell * 0.46 * (1 - l * 0.45), o.plateTint, 0.72 * alpha);
      } else if (dark) {
        r.fillCircle(cx, cy, cell * (0.12 + 0.46 * Math.sqrt(l)), mix(c, WHITE, 0.3), alpha, owner);
      } else {
        const rad = cell * 0.54 * Math.sqrt(Math.max(0, 1 - l));
        r.fillCircle(cx, cy, rad, mix(c, INK_DARK, 0.55), alpha * 0.92, owner);
      }
    }
  }
}
