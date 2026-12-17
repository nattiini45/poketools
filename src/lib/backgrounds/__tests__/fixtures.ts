import type { BackgroundFigure, Family, FigureSpread, Plate, RGB, Surface } from '../engine';

/**
 * Synthetic figure plates for the engine tests. The real plates are baked from the draft-room
 * figures, which are third-party assets that never enter the repository (scripts/backgrounds/README.md),
 * so CI composes these stand-ins: a body, a head with a darker face band, and a tail or ears, in
 * the proportions of the real set (tall, wide, round, small-headed).
 */
export interface PlateShape {
  width: number;
  height: number;
  /** Head centre and radius, as fractions of the plate. */
  head: { x: number; y: number; r: number };
  body: { x: number; y: number; rx: number; ry: number };
  color: RGB;
}

export const SHAPES: Record<string, PlateShape> = {
  tall: { width: 230, height: 512, head: { x: 0.5, y: 0.17, r: 0.36 }, body: { x: 0.5, y: 0.62, rx: 0.46, ry: 0.36 }, color: [222, 96, 64] },
  wide: { width: 512, height: 290, head: { x: 0.26, y: 0.33, r: 0.2 }, body: { x: 0.58, y: 0.62, rx: 0.4, ry: 0.36 }, color: [80, 150, 224] },
  round: { width: 420, height: 400, head: { x: 0.5, y: 0.33, r: 0.27 }, body: { x: 0.5, y: 0.7, rx: 0.42, ry: 0.29 }, color: [116, 190, 84] },
  smallHead: { width: 360, height: 512, head: { x: 0.62, y: 0.1, r: 0.16 }, body: { x: 0.45, y: 0.6, rx: 0.44, ry: 0.38 }, color: [150, 110, 200] },
  lean: { width: 300, height: 480, head: { x: 0.4, y: 0.2, r: 0.3 }, body: { x: 0.55, y: 0.66, rx: 0.36, ry: 0.33 }, color: [236, 196, 70] },
  blob: { width: 480, height: 420, head: { x: 0.5, y: 0.4, r: 0.3 }, body: { x: 0.5, y: 0.66, rx: 0.48, ry: 0.32 }, color: [96, 96, 112] },
};

export const TEAM = ['tall', 'wide', 'round', 'smallHead', 'lean', 'blob'] as const;

export function makePlate(shape: PlateShape): Plate {
  const { width: w, height: h } = shape;
  const data = new Uint8ClampedArray(w * h * 4);
  const hx = shape.head.x * w;
  const hy = shape.head.y * h;
  const hr = shape.head.r * Math.min(w, h);
  const bx = shape.body.x * w;
  const by = shape.body.y * h;
  const brx = shape.body.rx * w;
  const bry = shape.body.ry * h;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const inHead = (x - hx) ** 2 + (y - hy) ** 2 <= hr * hr;
      const inBody = ((x - bx) / brx) ** 2 + ((y - by) / bry) ** 2 <= 1;
      if (!inHead && !inBody) continue;
      const i = (y * w + x) * 4;
      const shade = inHead && Math.abs(y - hy) < hr * 0.18 ? 0.35 : 0.65 + 0.35 * (1 - y / h);
      data[i] = shape.color[0] * shade;
      data[i + 1] = shape.color[1] * shade;
      data[i + 2] = shape.color[2] * shade;
      data[i + 3] = 255;
    }
  }
  return { width: w, height: h, data, focus: { x: hx, y: hy } };
}

const PLATES = new Map<string, Plate>();

export function team(n: number): BackgroundFigure[] {
  return TEAM.slice(0, n).map((name) => {
    let plate = PLATES.get(name);
    if (!plate) {
      plate = makePlate(SHAPES[name]);
      PLATES.set(name, plate);
    }
    return { plate, color: SHAPES[name].color };
  });
}

export const CREAM: RGB = [238, 227, 202];
export const NIGHT: RGB = [23, 18, 8];

/**
 * The surfaces the backgrounds ship to, measured in the look-round frames: the Showdown home room on
 * desktop and phone, the profile header on desktop and in the phone band, and the profile header as it
 * ships (the whole card, measured in the slice-5 frames, desktop 1440 px and phone 390 px wide).
 */
export const SURFACES: Record<string, Surface> = {
  showdownDesktop: {
    width: 1440,
    height: 900,
    dpr: 1,
    zone: { x: 285, y: 40, w: 343, h: 860 },
    clip: { x: 0, y: 0, w: 628, h: 900 },
    covered: [{ x: 0, y: 40, w: 285, h: 560 }],
  },
  showdownPhone: {
    width: 390,
    height: 844,
    dpr: 2,
    zone: { x: 0, y: 40, w: 390, h: 804 },
    covered: [{ x: 62, y: 40, w: 266, h: 804 }],
    fit: 'edges',
  },
  profileDesktop: { width: 1368, height: 326, dpr: 1, zone: { x: 414, y: 0, w: 513, h: 326 } },
  profileBand: { width: 352, height: 168, dpr: 2, zone: { x: 0, y: 0, w: 352, h: 168 } },
  /** The profile header as BackgroundArt composes it: the whole card, its text blocks as see-through plates. */
  profileHeader: {
    width: 1366,
    height: 326,
    dpr: 1,
    zone: { x: 0, y: 0, w: 1366, h: 326 },
    covered: [
      { x: 14, y: 14, w: 471, h: 118 },
      { x: 24, y: 142, w: 81, h: 28 },
      { x: 24, y: 190, w: 348, h: 56 },
      { x: 18, y: 260, w: 72, h: 34 },
      { x: 942, y: 16, w: 408, h: 42 },
      { x: 950, y: 66, w: 392, h: 236 },
    ],
  },
  profilePhone: {
    width: 352,
    height: 745,
    dpr: 2,
    zone: { x: 0, y: 0, w: 352, h: 745 },
    covered: [
      { x: 10, y: 10, w: 312, h: 174 },
      { x: 20, y: 194, w: 81, h: 28 },
      { x: 20, y: 242, w: 312, h: 122 },
      { x: 14, y: 378, w: 72, h: 34 },
      { x: 12, y: 439, w: 328, h: 42 },
      { x: 20, y: 489, w: 312, h: 236 },
    ],
  },
};

/**
 * The surfaces a player sees today: BackgroundArt composes the whole profile card (profileHeader,
 * profilePhone), and the Showdown client the home room. profileDesktop and profileBand are the zone
 * model of the look round, kept for the visibility checks.
 */
export const SHIPPED_SURFACES = ['showdownDesktop', 'showdownPhone', 'profileHeader', 'profilePhone'] as const;

/**
 * The owner on the slice-5 profile frame: "Too clunky. 4/6 Pokemon gathered in that one mid-right spot,
 * left and right to it is empty space." Three or more Pokémon spread over the whole surface: on a
 * landscape surface a head in each third of the width and no empty stretch wider than 45 % of it; on
 * a portrait surface (a narrow strip) heads in the top and the bottom half; at the phone edges heads
 * on both sides, top and bottom.
 */
const MAX_GAP = 0.45;

export function spreadProblems(s: FigureSpread, family: Family): string[] {
  const out: string[] = [];
  if (family === 'landscape' && s.columns < 3) out.push(`heads in ${s.columns} of 3 columns`);
  if (family === 'landscape' && s.largestGap > MAX_GAP) out.push(`an empty stretch of ${(s.largestGap * 100).toFixed(0)} % of the width`);
  if (s.rows < 2 && family !== 'landscape') out.push('heads in one half only');
  if (family === 'edges' && s.columns < 2) out.push('heads on one side only');
  return out;
}
