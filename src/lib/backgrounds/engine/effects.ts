import { INK_DARK, mix } from './color';
import { insidePolygon, type Raster } from './raster';
import type { Ink, Point, Quad, RGB } from './types';

/** Ink of an effect drawn in a figure's colour. */
export function effectColor(color: RGB, ink: Ink, paper: RGB): RGB {
  return ink === 'dark' ? mix(color, paper, 0.4) : mix(color, paper, 0.12);
}

/**
 * A hexagonal dot field around (cx, cy). `strength` maps (t = distance / R, angle, distance) to a
 * dot size of 0..1 of the cell.
 */
export function dotField(r: Raster, cx: number, cy: number, R: number, cell: number, color: RGB, alpha: number, strength: (t: number, angle: number, dist: number) => number): void {
  const [bx0, by0, bx1, by1] = r.bounds();
  const ys = Math.max(by0, cy - R);
  const ye = Math.min(by1, cy + R);
  const rowH = cell * 0.866;
  const row0 = Math.floor((ys - (cy - R)) / rowH);
  for (let row = row0; ; row++) {
    const y = cy - R + row * rowH;
    if (y > ye) break;
    const xs = Math.max(bx0, cx - R) - cell;
    const offset = (row % 2) * (cell / 2);
    const start = cx - R + offset + Math.ceil((xs - (cx - R + offset)) / cell) * cell;
    const xe = Math.min(bx1, cx + R);
    for (let x = start; x <= xe; x += cell) {
      const dx = x - cx;
      const dy = y - cy;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d > R) continue;
      const s = strength(d / R, Math.atan2(dy, dx), d);
      if (s <= 0.02) continue;
      r.fillCircle(x, y, cell * 0.5 * Math.min(1, s), color, alpha);
    }
  }
}

/** Halftone ray burst behind a figure. */
export function drawRays(r: Raster, center: Point, R: number, color: RGB, ink: Ink, paper: RGB, dpr: number, count = 16): void {
  const c = effectColor(color, ink, paper);
  dotField(r, center.x, center.y, R, 7.5 * dpr, c, ink === 'dark' ? 0.55 : 0.6, (t, a) => {
    const f = (((a / (2 * Math.PI)) * count + 0.25) % 1 + 1) % 1;
    const band = f < 0.5 ? Math.sin((f / 0.5) * Math.PI) : 0;
    return band * (0.35 + 0.75 * (1 - t)) * Math.min(1, t * 6);
  });
}

/** Seeded PRNG (mulberry32) so effects are stable across renders. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Manga focus lines converging on a point, leaving a clear circle of `inner` around it. */
export function drawFocusLines(r: Raster, center: Point, inner: number, outer: number, color: RGB, ink: Ink, paper: RGB, dpr: number, seed = 7): void {
  const rnd = seeded(seed);
  const c = ink === 'dark' ? mix(color, paper, 0.35) : mix(color, INK_DARK, 0.35);
  const n = 72;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + (rnd() - 0.5) * 0.06;
    const rin = inner * (0.95 + rnd() * 0.55);
    const hw = (1.2 + rnd() * 3.6) * dpr * (outer / (600 * dpr) + 0.6);
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    const tip = { x: center.x + dx * rin, y: center.y + dy * rin };
    const far = { x: center.x + dx * outer, y: center.y + dy * outer };
    r.fillPolygon([tip, { x: far.x - dy * hw, y: far.y + dx * hw }, { x: far.x + dy * hw, y: far.y - dx * hw }], c, ink === 'dark' ? 0.6 : 0.55);
  }
}

/** Concentric halftone rings around a head. */
export function drawRings(r: Raster, center: Point, R: number, color: RGB, ink: Ink, paper: RGB, dpr: number): void {
  const ringW = R / 5;
  dotField(r, center.x, center.y, R, 6.5 * dpr, effectColor(color, ink, paper), ink === 'dark' ? 0.7 : 0.72, (t, _a, d) => {
    const f = (d / ringW) % 1;
    const band = f < 0.42 ? Math.sin((f / 0.42) * Math.PI) : 0;
    return band * Math.pow(1 - t, 0.6) * 1.1 * Math.min(1, t * 5);
  });
}

const ACCENT: Record<Ink, RGB> = { light: [207, 104, 20], dark: [240, 180, 70] };

/**
 * Arrangement B: a slanted card in the figure's colour with halftone speed lines and an accent foot.
 * The card is opaque, so it records `owner`: a card in front hides what it covers.
 */
export function drawCard(r: Raster, quad: Quad, color: RGB, ink: Ink, paper: RGB, dpr: number, seed: number, owner = 0): void {
  const fill = ink === 'dark' ? mix(color, [0, 0, 0], 0.55) : mix(color, paper, 0.62);
  r.fillPolygon(quad, fill, 0.95, undefined, owner);
  const rnd = seeded(seed);
  const [tl, tr, br, bl] = quad;
  const h = bl.y - tl.y;
  const mask = (x: number, y: number) => insidePolygon(quad, x, y);
  const line = ink === 'dark' ? mix(color, [255, 255, 255], 0.35) : mix(color, INK_DARK, 0.15);
  const n = 16;
  for (let i = 0; i < n; i++) {
    const y = tl.y + h * (0.06 + 0.88 * rnd());
    const th = (0.8 + rnd() * 2.4) * dpr;
    const start = bl.x + (tr.x - bl.x) * (0.15 + rnd() * 0.5);
    const end = Math.max(tr.x, br.x) + 4 * dpr;
    const lift = (end - start) * Math.tan((10 * Math.PI) / 180) * 0.4;
    r.fillPolygon([{ x: start, y }, { x: end, y: y - lift }, { x: end, y: y - lift + th }, { x: start, y: y + th }], line, ink === 'dark' ? 0.35 : 0.5, mask);
  }
  const bar = Math.max(3 * dpr, h * 0.025);
  const k = bar / h;
  const barTop = { l: { x: bl.x + (tl.x - bl.x) * k, y: bl.y - bar }, r: { x: br.x + (tr.x - br.x) * k, y: br.y - bar } };
  r.fillPolygon([barTop.l, barTop.r, br, bl], ACCENT[ink], 1);
}
