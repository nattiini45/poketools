import type { Point, Rect, RGB } from './types';

/**
 * A straight-alpha RGBA raster (the layout of ImageData). Every draw call blends source-over and
 * stays inside `clip`. With `trackOwner`, figure draws record which figure owns each pixel, which
 * is how visibility is measured.
 */
export class Raster {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
  readonly owner: Int16Array | null;
  clip: Rect;

  constructor(width: number, height: number, trackOwner = false) {
    this.width = Math.max(1, Math.round(width));
    this.height = Math.max(1, Math.round(height));
    this.data = new Uint8ClampedArray(this.width * this.height * 4);
    this.owner = trackOwner ? new Int16Array(this.width * this.height) : null;
    this.clip = { x: 0, y: 0, w: this.width, h: this.height };
  }

  /** Clip bounds as integer pixel ranges [x0, x1) and [y0, y1). */
  bounds(): [number, number, number, number] {
    const x0 = Math.max(0, Math.floor(this.clip.x));
    const y0 = Math.max(0, Math.floor(this.clip.y));
    const x1 = Math.min(this.width, Math.ceil(this.clip.x + this.clip.w));
    const y1 = Math.min(this.height, Math.ceil(this.clip.y + this.clip.h));
    return [x0, y0, x1, y1];
  }

  blend(x: number, y: number, c: RGB, alpha: number, owner = 0): void {
    if (alpha <= 0) return;
    const p = y * this.width + x;
    const i = p * 4;
    const d = this.data;
    const a = alpha >= 1 ? 1 : alpha;
    const da = d[i + 3] / 255;
    const oa = a + da * (1 - a);
    if (oa <= 0) return;
    const k = da * (1 - a);
    d[i] = (c[0] * a + d[i] * k) / oa;
    d[i + 1] = (c[1] * a + d[i + 1] * k) / oa;
    d[i + 2] = (c[2] * a + d[i + 2] * k) / oa;
    d[i + 3] = oa * 255;
    if (owner && this.owner && a >= 0.5) this.owner[p] = owner;
  }

  fillRect(r: Rect, c: RGB, alpha: number): void {
    const [bx0, by0, bx1, by1] = this.bounds();
    const x0 = Math.max(bx0, Math.round(r.x));
    const y0 = Math.max(by0, Math.round(r.y));
    const x1 = Math.min(bx1, Math.round(r.x + r.w));
    const y1 = Math.min(by1, Math.round(r.y + r.h));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) this.blend(x, y, c, alpha);
  }

  /** Anti-aliased disc. */
  fillCircle(cx: number, cy: number, r: number, c: RGB, alpha: number, owner = 0): void {
    if (r <= 0.05) return;
    const [bx0, by0, bx1, by1] = this.bounds();
    const x0 = Math.max(bx0, Math.floor(cx - r - 1));
    const x1 = Math.min(bx1, Math.ceil(cx + r + 1));
    const y0 = Math.max(by0, Math.floor(cy - r - 1));
    const y1 = Math.min(by1, Math.ceil(cy + r + 1));
    for (let y = y0; y < y1; y++) {
      const dy = y + 0.5 - cy;
      for (let x = x0; x < x1; x++) {
        const dx = x + 0.5 - cx;
        const cov = r + 0.5 - Math.sqrt(dx * dx + dy * dy);
        if (cov <= 0) continue;
        this.blend(x, y, c, alpha * (cov >= 1 ? 1 : cov), owner);
      }
    }
  }

  /** Scanline fill (even-odd) of a polygon; `mask` limits the fill to pixels it accepts. */
  fillPolygon(points: readonly Point[], c: RGB, alpha: number, mask?: (x: number, y: number) => boolean, owner = 0): void {
    if (points.length < 3) return;
    const [bx0, by0, bx1, by1] = this.bounds();
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of points) {
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const y0 = Math.max(by0, Math.floor(minY));
    const y1 = Math.min(by1, Math.ceil(maxY));
    const xs: number[] = [];
    for (let y = y0; y < y1; y++) {
      const sy = y + 0.5;
      xs.length = 0;
      for (let i = 0; i < points.length; i++) {
        const a = points[i];
        const b = points[(i + 1) % points.length];
        if ((a.y <= sy && b.y > sy) || (b.y <= sy && a.y > sy)) xs.push(a.x + ((sy - a.y) / (b.y - a.y)) * (b.x - a.x));
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const xa = Math.max(bx0, Math.ceil(xs[k] - 0.5));
        const xb = Math.min(bx1, Math.floor(xs[k + 1] - 0.5) + 1);
        for (let x = xa; x < xb; x++) if (!mask || mask(x + 0.5, sy)) this.blend(x, y, c, alpha, owner);
      }
    }
  }
}

/** Point-in-polygon (even-odd), for masks. */
export function insidePolygon(points: readonly Point[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i];
    const b = points[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
