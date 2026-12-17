import type { Arrangement, Family, Placement, Quad, Rect, Surface } from './types';

/** The site's slant: --skew is -10deg. */
export const SKEW = Math.tan((10 * Math.PI) / 180);

export function surfaceFamily(s: Surface): Family {
  if (s.fit === 'edges') return 'edges';
  return s.zone.w >= s.zone.h ? 'landscape' : 'portrait';
}

interface P {
  anchor?: Placement['anchor'];
  rotation?: number;
  fade?: number;
  layer?: number;
  ring?: boolean;
  maxWidth?: number;
  card?: Quad;
}

function place(figure: number, anchor: Placement['anchor'], x: number, y: number, height: number, o: P = {}): Placement {
  return {
    figure,
    anchor,
    x,
    y,
    height,
    maxWidth: o.maxWidth ?? height * 1.25,
    rotation: o.rotation ?? 0,
    fade: o.fade ?? 0,
    layer: o.layer ?? 0,
    ring: o.ring ?? true,
    card: o.card,
  };
}

function cardQuad(x: number, y: number, w: number, h: number): Quad {
  return [
    { x: x + SKEW * h, y },
    { x: x + w + SKEW * h, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
}

function onCard(i: number, x: number, y: number, w: number, h: number, figureScale: number): Placement {
  return place(i, 'foot', x + w / 2 + SKEW * h * 0.35, y + h * 0.95, h * figureScale, { card: cardQuad(x, y, w, h), layer: i, maxWidth: w * 1.15, ring: true });
}

/** A wide landscape zone is a phone header band; a squarer one is a desktop header. */
function isWide(z: Rect): boolean {
  return z.w / z.h > 1.8;
}

// ---------- single ----------
function single(Z: Rect, family: Family): Placement[] {
  if (family === 'portrait') return [place(0, 'foot', Z.x + Z.w * 0.64, Z.y + Z.h * 0.985, Z.h * 0.74, { maxWidth: Z.w * 1.9, layer: 10 })];
  if (family === 'edges') return [place(0, 'head', Z.x + Z.w * 0.9, Z.y + Z.h * 0.62, Z.h * 0.42, { rotation: -0.12, layer: 10, maxWidth: Z.w * 0.9 })];
  const h = Z.h * (isWide(Z) ? 0.96 : 1.02);
  return [place(0, 'foot', Z.x + Z.w * 0.5, Z.y + Z.h + h * 0.04, h, { layer: 10, maxWidth: Z.w * 0.9 })];
}

// ---------- A: team poster ----------
function poster(Z: Rect, n: number, family: Family): Placement[] {
  const m = n - 1;
  const out: Placement[] = [];
  let hl: number;
  let lead: { x: number; y: number };
  let path: [[number, number], [number, number]];
  let fr: [number, number];
  let zig = 0;
  if (family === 'portrait') {
    hl = Math.min(Z.h * 0.56, Z.w * 1.3);
    lead = { x: Z.x + Z.w * 0.4, y: Z.y + Z.h - 2 };
    path = m <= 2 ? [[0.9, 0.74], [0.3, 0.4]] : [[0.94, 0.68], [0.16, 0.18]];
    fr = m <= 2 ? [0.66, 0.54] : [0.5, 0.34];
    zig = m <= 2 ? 0 : 0.34;
  } else if (family === 'edges') {
    hl = Z.h * 0.4;
    lead = { x: Z.x + Z.w * 0.8, y: Z.y + Z.h + hl * 0.06 };
    path = m <= 2 ? [[0.9, 0.6], [0.12, 0.38]] : [[0.92, 0.62], [0.88, 0.2]];
    fr = m <= 2 ? [0.62, 0.55] : [0.56, 0.42];
  } else if (isWide(Z)) {
    hl = Z.h * 0.96;
    lead = { x: Z.x + Z.w * (m <= 2 ? 0.62 : 0.8), y: Z.y + Z.h + hl * 0.04 };
    // The climb starts behind the lead at the right edge, so the right third keeps a Pokémon when the lead moves.
    path = m <= 2 ? [[0.95, 0.9], [0.26, 0.8]] : [[0.96, 1.0], [0.14, 0.62]];
    fr = m <= 2 ? [0.66, 0.54] : [0.6, 0.44];
  } else {
    hl = Z.h * 1.02;
    lead = { x: Z.x + Z.w * 0.76, y: Z.y + Z.h + hl * 0.04 };
    path = m <= 2 ? [[0.48, 0.92], [0.18, 0.62]] : [[0.54, 1.0], [0.07, 0.38]];
    fr = m <= 2 ? [0.68, 0.54] : [0.56, 0.36];
  }
  for (let i = m; i >= 1; i--) {
    const t = m === 1 ? 0 : (i - 1) / (m - 1);
    let x = Z.x + Z.w * (path[0][0] + (path[1][0] - path[0][0]) * t);
    if (family === 'edges' && m > 2 && i % 2 === 0) x -= Z.w * 0.78;
    else if (zig) x += (i % 2 ? 1 : -1) * Z.w * zig * 0.5;
    const y = Z.y + Z.h * (path[0][1] + (path[1][1] - path[0][1]) * t);
    const h = hl * (fr[0] + (fr[1] - fr[0]) * t);
    out.push(place(i, 'foot', x, y, h, { fade: 0.1 + 0.36 * t, layer: 1 + (m - i), maxWidth: h * 1.2 }));
  }
  out.push(place(0, 'foot', lead.x, lead.y, hl, { layer: 10, maxWidth: family === 'portrait' ? Z.w * 1.6 : hl * 1.3 }));
  return out;
}

// ---------- B: slanted cards ----------
function cards(Z: Rect, n: number, family: Family): Placement[] {
  const out: Placement[] = [];
  if (family === 'portrait') {
    if (n <= 3) {
      const w = Z.w * 0.54;
      const h = Z.h * 0.275;
      const pos = [[0.05, 0.133], [0.37, 0.452], [0.1, 0.758]];
      for (let i = 0; i < n; i++) out.push(onCard(i, Z.x + Z.w * pos[i][0], Z.y + Z.h * pos[i][1], w, h, 1.14));
    } else {
      const w = Z.w * 0.4;
      const h = Z.h * 0.22;
      const xs = [0.03, 0.484];
      // The rows share the whole height, so four cards reach the bottom as six do.
      const pitch = 0.56 / (Math.ceil(n / 2) - 1);
      for (let i = 0; i < n; i++) {
        const c = i % 2;
        const r = Math.floor(i / 2);
        out.push(onCard(i, Z.x + Z.w * xs[c], Z.y + Z.h * (0.114 + r * pitch + c * 0.078), w, h, 1.14));
      }
    }
    return out;
  }
  if (family === 'edges') {
    const w = Z.w * (n <= 3 ? 0.333 : 0.297);
    const h = Z.h * (n <= 3 ? 0.219 : 0.184);
    const ys = n <= 3 ? [0.178, 0.491, 0.749] : [0.123, 0.258, 0.43, 0.565, 0.737, 0.823];
    for (let i = 0; i < n; i++) {
      const left = i % 2 === 0;
      out.push(onCard(i, left ? Z.x - Z.w * 0.097 : Z.x + Z.w - w + Z.w * 0.077, Z.y + Z.h * ys[i], w, h, 1.14));
    }
    return out;
  }
  const wide = isWide(Z);
  // Two rows of two would leave the middle third of a wide surface empty.
  const rows = n <= (wide ? 4 : 3) ? 1 : 2;
  const per = Math.ceil(n / rows);
  const gap = Math.max(6, Z.h * 0.043);
  const h = ((Z.h - gap * 1.9 - (rows - 1) * gap * 1.15) / rows) * (wide ? 0.94 : 0.78);
  const off = rows > 1 ? gap * 2.4 : 0;
  const w = (Z.w - gap * (per + 1) - SKEW * h - off) / per;
  for (let i = 0; i < n; i++) {
    const c = i % per;
    const r = Math.floor(i / per);
    const x = Z.x + gap + c * (w + gap) + (r ? off : 0);
    const y = Z.y + Z.h - gap * 0.7 - (rows - r) * h - (rows > 1 && r === 0 ? gap * 1.15 : 0);
    out.push(onCard(i, x, y, w, h, wide ? 1.3 : 1.14));
  }
  return out;
}

// ---------- C: edge peeks ----------
function peek(Z: Rect, n: number, family: Family): Placement[] {
  const out: Placement[] = [];
  if (family === 'portrait' || family === 'edges') {
    const edge = family === 'edges';
    // [figure, side (1 right, -1 left, 0 lead from the bottom), head y (of zone h), height (of zone h)]
    const table: [number, number, number, number][] = edge
      ? n <= 3
        ? [[0, 1, 0.66, 0.405], [1, -1, 0.34, 0.295], [2, 1, 0.24, 0.27]]
        : [[0, 1, 0.74, 0.37], [1, -1, 0.13, 0.258], [2, 1, 0.15, 0.246], [3, -1, 0.44, 0.27], [4, 1, 0.45, 0.258], [5, -1, 0.76, 0.27]]
      : n <= 3
        ? [[0, 0, 0, 0.71], [1, 1, 0.3, 0.38], [2, -1, 0.21, 0.355]]
        : [[0, 0, 0, 0.52], [1, 1, 0.08, 0.27], [2, 1, 0.33, 0.27], [3, -1, 0.14, 0.28], [4, 1, 0.58, 0.26], [5, -1, 0.42, 0.27]];
    for (const [k, side, hy, hr] of table.slice(0, n)) {
      const h = Z.h * hr;
      if (side === 0) {
        out.push(place(k, 'foot', Z.x + Z.w * 0.5, Z.y + Z.h + h * 0.36, h, { layer: 10, maxWidth: Z.w * 1.6 }));
        continue;
      }
      const inset = edge ? Z.w * 0.06 + h * 0.06 : h * 0.17;
      const x = side > 0 ? Z.x + Z.w - inset : Z.x + inset;
      out.push(place(k, 'head', x, Z.y + Z.h * hy, h, { rotation: side * -0.45, layer: k === 0 ? 10 : 5 - h / Z.h, maxWidth: h * 1.1 }));
    }
    return out;
  }
  const wide = isWide(Z);
  const H = Z.h;
  const base = wide ? 1.25 : 1.35;
  if (n <= 3) {
    const pos: [number, number, number, number][] = [[1, 0.26, base * 0.72, 0.06], [2, 0.88, base * 0.7, -0.06], [0, 0.57, base, 0]];
    for (const [k, x, hr, rot] of pos) {
      if (k >= n) continue;
      const h = H * hr;
      out.push(place(k, 'foot', Z.x + Z.w * x, Z.y + H + h * 0.42, h, { rotation: rot, layer: k === 0 ? 10 : 5, maxWidth: h * 1.0 }));
    }
    return out;
  }
  // Two tiers (round-2 lesson): small heads behind and above, big crops in front from the bottom edge.
  const fh = wide ? 1.05 : 1.0;
  const bh = wide ? 0.62 : 0.56;
  const back = n - 3;
  const backX = back === 1 ? [0.34] : back === 2 ? [0.3, 0.74] : [0.21, 0.52, 0.82];
  const backY = back === 3 ? [0.56, 0.5, 0.56] : back === 2 ? [0.54, 0.54] : [0.5];
  for (let b = 0; b < back; b++) {
    const h = H * bh;
    out.push(place(3 + b, 'foot', Z.x + Z.w * backX[b], Z.y + H * backY[b], h, { rotation: (backX[b] - 0.5) * -0.1, layer: 1, ring: false, maxWidth: h * 1.05 }));
  }
  const front: [number, number, number, number][] = [[1, 0.15, fh, 0.05], [2, 0.84, fh, -0.05], [0, 0.5, fh * 1.12, 0]];
  for (const [k, x, hr, rot] of front) {
    const h = H * hr;
    out.push(place(k, 'foot', Z.x + Z.w * x, Z.y + H + h * 0.42, h, { rotation: rot, layer: k === 0 ? 10 : 5, maxWidth: h * 1.0 }));
  }
  return out;
}

/** Places 1..6 figures for an arrangement on a surface, in draw order (back to front). */
export function layoutFigures(arrangement: Arrangement, n: number, surface: Surface): Placement[] {
  const family = surfaceFamily(surface);
  const Z = surface.zone;
  const out =
    arrangement === 'single' ? single(Z, family) : arrangement === 'poster' ? poster(Z, n, family) : arrangement === 'cards' ? cards(Z, n, family) : peek(Z, n, family);
  return out.map((p, i) => ({ p, i })).sort((a, b) => a.p.layer - b.p.layer || a.i - b.i).map((e) => e.p);
}
