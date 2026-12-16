import { describe, expect, it } from 'vitest';
import { backgroundPreferenceSchema, DEFAULT_PREFERENCE_SETTINGS, resolveBackground, type BackgroundPreference } from '../preference';

const halftone: BackgroundPreference = { ...DEFAULT_PREFERENCE_SETTINGS, kind: 'halftone' };
const SIGS = ['litten', 'froakie', 'rowlet', 'gible', 'shinx', 'fennekin'];

describe('resolveBackground: the default (owner decision D5)', () => {
  it('shows the signature pattern to a player with signatures', () => {
    expect(resolveBackground(null, SIGS.slice(0, 2))).toEqual({ kind: 'pattern', isDefault: true, species: ['litten', 'froakie'] });
  });

  it('keeps the cream ground (off) for a player without signatures', () => {
    expect(resolveBackground(null, [])).toEqual({ kind: 'off', isDefault: true });
  });
});

describe('resolveBackground: a stored choice', () => {
  it('off stays off, even with signatures', () => {
    expect(resolveBackground({ ...halftone, kind: 'off' }, SIGS)).toEqual({ kind: 'off', isDefault: false });
  });

  it('native shows the chosen art', () => {
    expect(resolveBackground({ ...halftone, kind: 'native', nativeArt: 'shaymin' }, SIGS)).toEqual({ kind: 'native', isDefault: false, nativeArt: 'shaymin' });
  });

  it('pattern shows every signature, 0 to 6', () => {
    expect(resolveBackground({ ...halftone, kind: 'pattern' }, SIGS)).toEqual({ kind: 'pattern', isDefault: false, species: SIGS });
    expect(resolveBackground({ ...halftone, kind: 'pattern' }, [])).toEqual({ kind: 'pattern', isDefault: false, species: [] });
  });

  it('a halftone from signatures takes the first figureCount in slot order', () => {
    expect(resolveBackground({ ...halftone, figureCount: 3, arrangement: 'cards', effects: ['rays'] }, SIGS)).toEqual({
      kind: 'halftone',
      isDefault: false,
      species: ['litten', 'froakie', 'rowlet'],
      arrangement: 'cards',
      effects: ['rays'],
    });
  });

  it('a picked halftone shows the picked Pokémon, effects in their canonical order', () => {
    const r = resolveBackground({ ...halftone, source: 'pick', species: ['mew', 'eevee'], effects: ['offset', 'rays'] }, []);
    expect(r).toEqual({ kind: 'halftone', isDefault: false, species: ['mew', 'eevee'], arrangement: 'peek', effects: ['rays', 'offset'] });
  });

  it('a halftone from signatures without any signature resolves to off', () => {
    expect(resolveBackground(halftone, [])).toEqual({ kind: 'off', isDefault: false });
  });

  it('defaults to C (edge peeks) with rings and six figures', () => {
    expect(DEFAULT_PREFERENCE_SETTINGS).toMatchObject({ arrangement: 'peek', effects: ['rings'], figureCount: 6, source: 'signatures' });
  });
});

describe('backgroundPreferenceSchema', () => {
  const ok = (v: unknown) => backgroundPreferenceSchema.safeParse(v).success;

  it('accepts every kind with valid settings', () => {
    expect(ok(halftone)).toBe(true);
    expect(ok({ ...halftone, kind: 'off' })).toBe(true);
    expect(ok({ ...halftone, kind: 'pattern' })).toBe(true);
    expect(ok({ ...halftone, kind: 'native', nativeArt: 'horizon' })).toBe(true);
    expect(ok({ ...halftone, source: 'pick', species: ['litten'], effects: [] })).toBe(true);
  });

  it.each([
    ['an unknown kind', { ...halftone, kind: 'video' }],
    ['native without art', { ...halftone, kind: 'native' }],
    ['unknown art', { ...halftone, kind: 'native', nativeArt: 'psday' }],
    ['a picked halftone without Pokémon', { ...halftone, source: 'pick', species: [] }],
    ['seven Pokémon', { ...halftone, species: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }],
    ['a duplicate Pokémon', { ...halftone, species: ['mew', 'mew'] }],
    ['a species id that is not an id', { ...halftone, species: ['Mr. Mime'] }],
    ['figureCount 0', { ...halftone, figureCount: 0 }],
    ['figureCount 7', { ...halftone, figureCount: 7 }],
    ['a fractional figureCount', { ...halftone, figureCount: 2.5 }],
    ['an unknown arrangement', { ...halftone, arrangement: 'grid' }],
    ['an unknown effect', { ...halftone, effects: ['sparkle'] }],
    ['a duplicate effect', { ...halftone, effects: ['rays', 'rays'] }],
    ['an extra field', { ...halftone, playerId: 'x' }],
    ['no body', undefined],
  ])('refuses %s', (_label, v) => {
    expect(ok(v)).toBe(false);
  });
});
