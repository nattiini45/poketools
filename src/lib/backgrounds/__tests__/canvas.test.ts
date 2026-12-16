import { afterEach, describe, expect, it, vi } from 'vitest';
import { backgroundPlatesUrl, backgroundSpec, drawsFigures, loadFigures, parseCssRgb, typeInk } from '../canvas';
import type { Plate, PlateEntry, PlateSource } from '../engine';
import type { ResolvedBackground } from '../preference';

afterEach(() => vi.unstubAllEnvs());

const plate = (w = 4, h = 6): Plate => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4), focus: { x: w / 2, y: h / 3 } });
const entry = (id: string, types: string[]): PlateEntry => ({ id, species: id, dexId: 1, form: 'regular', types, file: `${id}.webp`, width: 4, height: 6, focus: { x: 2, y: 2 } });

function source(entries: PlateEntry[], failing: string[] = []): PlateSource {
  const byId = new Map(entries.map((e) => [e.id, e]));
  return {
    kind: '3d',
    entry: (s) => byId.get(s) ?? null,
    load: (s) => (failing.includes(s) ? Promise.reject(new Error('decode failed')) : Promise.resolve(byId.has(s) ? plate() : null)),
  };
}

describe('backgroundPlatesUrl', () => {
  it('is null when unset or blank, so no surface draws a background', () => {
    vi.stubEnv('NEXT_PUBLIC_BACKGROUND_PLATES_URL', '');
    expect(backgroundPlatesUrl()).toBeNull();
    vi.stubEnv('NEXT_PUBLIC_BACKGROUND_PLATES_URL', '   ');
    expect(backgroundPlatesUrl()).toBeNull();
  });

  it('accepts a root-relative path or an https URL, without the trailing slash', () => {
    vi.stubEnv('NEXT_PUBLIC_BACKGROUND_PLATES_URL', '/models/backgrounds/');
    expect(backgroundPlatesUrl()).toBe('/models/backgrounds');
    vi.stubEnv('NEXT_PUBLIC_BACKGROUND_PLATES_URL', 'https://cdn.example.test/plates');
    expect(backgroundPlatesUrl()).toBe('https://cdn.example.test/plates');
  });

  it('refuses protocol-relative, plain http and drive paths', () => {
    for (const value of ['//cdn.example.test/plates', 'http://cdn.example.test/plates', 'C:/plates', 'models/backgrounds']) {
      vi.stubEnv('NEXT_PUBLIC_BACKGROUND_PLATES_URL', value);
      expect(backgroundPlatesUrl()).toBeNull();
    }
  });
});

describe('drawsFigures', () => {
  it('is true only for a halftone or pattern with Pokémon', () => {
    const halftone: ResolvedBackground = { kind: 'halftone', isDefault: false, species: ['litten'], arrangement: 'peek', effects: ['rings'] };
    expect(drawsFigures(halftone)).toBe(true);
    expect(drawsFigures({ kind: 'pattern', isDefault: true, species: ['litten', 'gible'] })).toBe(true);
    expect(drawsFigures({ kind: 'pattern', isDefault: false, species: [] })).toBe(false);
    expect(drawsFigures({ kind: 'native', isDefault: false, nativeArt: 'ocean' })).toBe(false);
    expect(drawsFigures({ kind: 'off', isDefault: true })).toBe(false);
    expect(drawsFigures(null)).toBe(false);
  });
});

describe('colours', () => {
  it('inks a Pokémon with its first type colour, grey for an unknown type', () => {
    expect(typeInk(['Fire', 'Flying'])).toEqual([232, 79, 48]);
    expect(typeInk(['Water'])).toEqual([54, 126, 226]);
    expect(typeInk(['Stellar'])).toEqual([150, 150, 150]);
    expect(typeInk([])).toEqual([150, 150, 150]);
  });

  it('parses computed rgb() and rgba() colours only', () => {
    expect(parseCssRgb('rgb(232, 217, 181)')).toEqual([232, 217, 181]);
    expect(parseCssRgb('rgba(42, 33, 16, 1)')).toEqual([42, 33, 16]);
    expect(parseCssRgb('rgb(42 33 16)')).toEqual([42, 33, 16]);
    expect(parseCssRgb('transparent')).toBeNull();
    expect(parseCssRgb('#E8D9B5')).toBeNull();
  });
});

describe('loadFigures', () => {
  it('keeps the order and skips species without a plate or with a failed decode', async () => {
    const src = source([entry('litten', ['Fire']), entry('gible', ['Dragon']), entry('froakie', ['Water'])], ['gible']);
    const figures = await loadFigures(src, ['froakie', 'mew', 'gible', 'litten']);
    expect(figures.map((f) => f.color)).toEqual([typeInk(['Water']), typeInk(['Fire'])]);
  });

  it('loads at most six figures', async () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    const figures = await loadFigures(source(ids.map((id) => entry(id, ['Normal']))), ids);
    expect(figures).toHaveLength(6);
  });
});

describe('backgroundSpec', () => {
  const figure = { plate: plate(), color: [10, 20, 30] as const };
  it('maps a halftone with its arrangement and effects, and a pattern', () => {
    const halftone: ResolvedBackground = { kind: 'halftone', isDefault: false, species: ['litten'], arrangement: 'cards', effects: ['rays', 'offset'] };
    expect(backgroundSpec(halftone, [figure], 'dark', [1, 2, 3])).toMatchObject({ kind: 'halftone', arrangement: 'cards', effects: ['rays', 'offset'], ink: 'dark', paper: [1, 2, 3] });
    expect(backgroundSpec({ kind: 'pattern', isDefault: true, species: ['litten'] }, [figure], 'light', [1, 2, 3])).toMatchObject({ kind: 'pattern', ink: 'light' });
  });

  it('is null without figures or for a kind the page does not draw', () => {
    expect(backgroundSpec({ kind: 'pattern', isDefault: true, species: ['litten'] }, [], 'light', [1, 2, 3])).toBeNull();
    expect(backgroundSpec({ kind: 'native', isDefault: false, nativeArt: 'horizon' }, [figure], 'light', [1, 2, 3])).toBeNull();
  });
});
