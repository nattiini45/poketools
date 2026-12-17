import { describe, expect, it } from 'vitest';
import {
  ARRANGEMENTS,
  BackgroundSpecError,
  composeBackground,
  DEFAULT_ARRANGEMENT,
  DEFAULT_EFFECTS,
  EFFECTS,
  headCentres,
  INKS,
  layoutFigures,
  MAX_FIGURES,
  measureSpread,
  measureVisibility,
  surfaceFamily,
  type BackgroundSpec,
  type Effect,
  type HalftoneSpec,
  type Placement,
  type Surface,
} from '../engine';
import { settleHeads } from '../engine/settle';
import { CREAM, NIGHT, spreadProblems, SURFACES, team } from './fixtures';

/** A head counts as visible when at least this share of it is on screen, uncovered and in front. */
const VISIBLE = 0.6;

function halftone(n: number, arrangement: HalftoneSpec['arrangement'], ink: HalftoneSpec['ink'], effects: readonly Effect[] = []): HalftoneSpec {
  return { kind: 'halftone', figures: team(n), arrangement, effects, ink, paper: ink === 'light' ? CREAM : NIGHT };
}

function counts(arrangement: string): number[] {
  return arrangement === 'single' ? [1] : [1, 2, 3, 4, 5, 6];
}

describe('every figure stays visible', () => {
  for (const [name, surface] of Object.entries(SURFACES)) {
    for (const arrangement of ARRANGEMENTS) {
      for (const ink of INKS) {
        it(`${name} · ${arrangement} · ${ink} ink, 1 to 6 Pokémon`, () => {
          for (const n of counts(arrangement)) {
            const result = composeBackground(halftone(n, arrangement, ink), surface, { trackOwner: true });
            expect(result.frames.map((f) => f.placement.figure).sort()).toEqual(Array.from({ length: n }, (_, i) => i));
            for (const v of measureVisibility(result, surface)) {
              expect({ n, figure: v.figure, onCanvas: v.onCanvas >= 0.99 }).toEqual({ n, figure: v.figure, onCanvas: true });
              expect({ n, figure: v.figure, head: v.head >= VISIBLE }).toEqual({ n, figure: v.figure, head: true });
            }
          }
        });
      }
    }
  }

  it('single draws only the first Pokémon of the team', () => {
    const result = composeBackground(halftone(4, 'single', 'light'), SURFACES.profileDesktop);
    expect(result.frames.map((f) => f.placement.figure)).toEqual([0]);
  });
});

describe('measureVisibility', () => {
  const surface: Surface = { width: 400, height: 300, dpr: 1, zone: { x: 0, y: 0, w: 400, h: 300 } };

  it('counts a head under a covered rect as seen through the plate, not in the open', () => {
    const covered: Surface = { ...surface, covered: [{ x: 0, y: 0, w: 400, h: 300 }] };
    const [v] = measureVisibility(composeBackground(halftone(1, 'single', 'light'), covered, { trackOwner: true }), covered);
    expect(v.onCanvas).toBeGreaterThan(0.99);
    expect(v.head).toBeGreaterThan(0.99);
    expect(v.open).toBe(0);
  });

  it('reports a head another figure owns as hidden', () => {
    const result = composeBackground(halftone(2, 'poster', 'light'), surface, { trackOwner: true });
    expect(measureVisibility(result, surface).every((v) => v.head > 0.9)).toBe(true);
    const back = result.frames[0].placement.figure;
    const front = result.frames[1].placement.figure;
    result.raster.owner!.fill(front + 1);
    expect(measureVisibility(result, surface).find((v) => v.figure === back)!.head).toBe(0);
  });

  it('needs trackOwner', () => {
    const result = composeBackground(halftone(1, 'single', 'light'), surface);
    expect(() => measureVisibility(result, surface)).toThrow(/trackOwner/);
  });
});

describe('settleHeads', () => {
  const surface: Surface = { width: 400, height: 300, dpr: 1, zone: { x: 0, y: 0, w: 400, h: 300 }, covered: [{ x: 0, y: 0, w: 200, h: 300 }] };
  const [figure] = team(1);
  const plates = [figure.plate, figure.plate];
  const base: Placement = { figure: 1, anchor: 'head', x: -80, y: -60, height: 200, maxWidth: 400, rotation: 0, fade: 0, layer: 0, ring: true };

  it('moves an off-screen head the least distance onto the surface, a see-through plate included', () => {
    const [p] = settleHeads([base], plates, surface);
    const r = 200 * 0.16;
    expect(p.x).toBeGreaterThanOrEqual(r - 0.5);
    expect(p.x).toBeLessThan(200);
    expect(p.y).toBeGreaterThanOrEqual(r - 0.5);
  });

  it('leaves a head under a covered rect where the layout put it, so plates do not herd heads into the gaps', () => {
    const under = { ...base, x: 100, y: 150 };
    expect(settleHeads([under], plates, surface)[0]).toBe(under);
  });

  it('moves the lead off a plate into the nearest open span that holds its head', () => {
    const [p] = settleHeads([{ ...base, figure: 0, layer: 10, x: 150, y: 150 }], plates, surface);
    expect(p.x).toBeCloseTo(200 + 200 * 0.16, 1);
    expect(p.y).toBe(150);
  });

  it('leaves the lead under a plate when no open span is wide enough', () => {
    const narrow: Surface = { ...surface, covered: [{ x: 0, y: 0, w: 380, h: 300 }] };
    const lead = { ...base, figure: 0, layer: 10, x: 150, y: 150 };
    expect(settleHeads([lead], plates, narrow)[0]).toBe(lead);
  });

  it('leaves a head that is already visible where the layout put it', () => {
    const ok = { ...base, x: 300, y: 150 };
    expect(settleHeads([ok], plates, surface)[0]).toBe(ok);
  });

  it('moves a card with its figure', () => {
    const card = [{ x: -100, y: -100 }, { x: 0, y: -100 }, { x: 0, y: 0 }, { x: -100, y: 0 }] as const;
    const [p] = settleHeads([{ ...base, card }], plates, surface);
    expect(p.card![0].x - card[0].x).toBeCloseTo(p.x - base.x, 6);
    expect(p.card![2].y - card[2].y).toBeCloseTo(p.y - base.y, 6);
  });

  it('keeps a head wider than a phone margin on screen at the edge it came from', () => {
    const phone: Surface = { width: 390, height: 800, dpr: 1, zone: { x: 0, y: 0, w: 390, h: 800 }, covered: [{ x: 60, y: 0, w: 270, h: 800 }], fit: 'edges' };
    const [p] = settleHeads([{ ...base, x: -60, y: 400, height: 500 }], plates, phone);
    expect(p.x).toBeCloseTo(500 * 0.16, 1);
  });
});

describe('figures spread over the whole surface', () => {
  for (const [name, surface] of Object.entries(SURFACES)) {
    for (const arrangement of ARRANGEMENTS.filter((a) => a !== 'single')) {
      it(`${name} · ${arrangement}, 3 to 6 Pokémon`, () => {
        const family = surfaceFamily(surface);
        for (let n = 3; n <= MAX_FIGURES; n++) {
          const spread = measureSpread(headCentres(composeBackground(halftone(n, arrangement, 'light'), surface), surface), surface.zone);
          expect({ n, problems: spreadProblems(spread, family) }).toEqual({ n, problems: [] });
        }
      });
    }
  }

  it('flags heads piled into one spot', () => {
    const zone = SURFACES.profileHeader.zone;
    const cluster = [0.48, 0.52, 0.56, 0.6].map((u, i) => ({ x: zone.w * u, y: zone.h * (0.3 + i * 0.1) }));
    const spread = measureSpread(cluster, zone);
    expect(spread.columns).toBe(1);
    expect(spreadProblems(spread, 'landscape')).toHaveLength(2);
    expect(spreadProblems(measureSpread([{ x: 40, y: 100 }, { x: 40, y: 600 }], SURFACES.showdownPhone.zone), 'edges')).toEqual(['heads on one side only']);
    expect(spreadProblems(measureSpread([{ x: 400, y: 100 }, { x: 500, y: 200 }], SURFACES.showdownDesktop.zone), 'portrait')).toEqual(['heads in one half only']);
  });
});

describe('effects', () => {
  const surface: Surface = { width: 360, height: 220, dpr: 1, zone: { x: 0, y: 0, w: 360, h: 220 } };
  const bytes = (effects: readonly Effect[], ink: HalftoneSpec['ink'] = 'light') => composeBackground(halftone(3, 'peek', ink, effects), surface).raster.data;
  const subsets: Effect[][] = Array.from({ length: 1 << EFFECTS.length }, (_, m) => EFFECTS.filter((_, i) => m & (1 << i)));

  it('each effect switches on and off on its own, in every combination and both inks', () => {
    for (const ink of INKS) {
      const seen = new Map<string, Uint8ClampedArray>();
      for (const set of subsets) seen.set(set.join(','), bytes(set, ink));
      for (const set of subsets) {
        for (const e of EFFECTS) {
          if (set.includes(e)) continue;
          const withE = EFFECTS.filter((x) => set.includes(x) || x === e);
          expect({ ink, set, e, same: Buffer.from(seen.get(set.join(','))!).equals(Buffer.from(seen.get(withE.join(','))!)) }).toEqual({ ink, set, e, same: false });
        }
      }
    }
  });

  it('is deterministic and ignores the order effects are listed in', () => {
    expect(Buffer.from(bytes(['rings', 'rays', 'offset'])).equals(Buffer.from(bytes(['offset', 'rays', 'rings'])))).toBe(true);
    expect(Buffer.from(bytes(['focus'])).equals(Buffer.from(bytes(['focus'])))).toBe(true);
  });

  it('light and dark ink differ', () => {
    expect(Buffer.from(bytes([], 'light')).equals(Buffer.from(bytes([], 'dark')))).toBe(false);
  });

  it('defaults to C (edge peeks) with rings', () => {
    expect(DEFAULT_ARRANGEMENT).toBe('peek');
    expect(DEFAULT_EFFECTS).toEqual(['rings']);
  });
});

describe('signature pattern', () => {
  const surface = SURFACES.profileDesktop;

  it('shows every signature, 1 to 6, in both inks', () => {
    for (const ink of INKS) {
      for (let n = 1; n <= MAX_FIGURES; n++) {
        const spec: BackgroundSpec = { kind: 'pattern', figures: team(n), ink, paper: ink === 'light' ? CREAM : NIGHT };
        const owners = new Set(composeBackground(spec, surface, { trackOwner: true }).raster.owner);
        for (let k = 1; k <= n; k++) expect({ ink, n, k, shown: owners.has(k) }).toEqual({ ink, n, k, shown: true });
      }
    }
  });

  it('draws nothing without signatures, so the ground stays cream', () => {
    const spec: BackgroundSpec = { kind: 'pattern', figures: [], ink: 'light', paper: CREAM };
    expect(composeBackground(spec, surface).raster.data.every((v) => v === 0)).toBe(true);
  });
});

describe('surfaces', () => {
  it('classifies portrait, landscape and edge surfaces', () => {
    expect(surfaceFamily(SURFACES.showdownDesktop)).toBe('portrait');
    expect(surfaceFamily(SURFACES.showdownPhone)).toBe('edges');
    expect(surfaceFamily(SURFACES.profileDesktop)).toBe('landscape');
    expect(surfaceFamily(SURFACES.profileBand)).toBe('landscape');
  });

  it('sizes the raster by the device pixel ratio and clips to the clip rect', () => {
    const s = SURFACES.showdownDesktop;
    const { raster } = composeBackground(halftone(3, 'peek', 'light', ['rays']), s);
    expect([raster.width, raster.height]).toEqual([1440, 900]);
    for (let y = 0; y < raster.height; y += 7) for (let x = 640; x < raster.width; x += 11) expect(raster.data[(y * raster.width + x) * 4 + 3]).toBe(0);
    const phone = composeBackground(halftone(1, 'single', 'dark'), SURFACES.showdownPhone).raster;
    expect([phone.width, phone.height]).toEqual([780, 1688]);
  });

  it('lays out figures back to front', () => {
    for (const arrangement of ARRANGEMENTS) {
      const layers = layoutFigures(arrangement, 6, SURFACES.profileDesktop).map((p) => p.layer);
      expect(layers).toEqual([...layers].sort((a, b) => a - b));
    }
  });
});

describe('spec errors', () => {
  const s = SURFACES.profileBand;
  it.each([
    ['too many Pokémon', halftone(1, 'peek', 'light'), { figures: team(6).concat(team(1)) }],
    ['no Pokémon', halftone(1, 'peek', 'light'), { figures: [] }],
    ['an unknown effect', halftone(1, 'peek', 'light'), { effects: ['sparkle' as Effect] }],
  ])('rejects %s', (_label, spec, patch) => {
    expect(() => composeBackground({ ...spec, ...patch } as HalftoneSpec, s)).toThrow(BackgroundSpecError);
  });

  it('rejects an empty surface', () => {
    expect(() => composeBackground(halftone(1, 'peek', 'light'), { ...s, width: 0 })).toThrow(BackgroundSpecError);
    expect(() => composeBackground(halftone(1, 'peek', 'light'), { ...s, zone: { x: 0, y: 0, w: 0, h: 10 } })).toThrow(BackgroundSpecError);
  });
});
