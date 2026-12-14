import { describe, expect, it } from 'vitest';
import { buildMatchupDexPayload } from '../matchup-payload';
import { stabPairKey } from '../matchup-types';

describe('buildMatchupDexPayload', () => {
  it('types, details and matches up a league line that is not in the Gen 9 dex', () => {
    const payload = buildMatchupDexPayload(['Togepi', 'Machop', 'Pawmi']);
    expect(payload.typeInfo.Togepi?.types).toEqual(['Fairy']);
    expect(payload.typeInfo.Machop?.types).toEqual(['Fighting']);
    expect(payload.speciesDetails.Togepi).toMatchObject({ baseStats: { hp: 35, atk: 20, def: 65 }, abilities: ['Hustle', 'Serene Grace', 'Super Luck'] });
    expect(payload.stabMultipliers[stabPairKey('Togepi', 'Machop')]).toBe(2);
    expect(payload.stabMultipliers[stabPairKey('Machop', 'Togepi')]).toBe(0.5);
    expect(payload.stabMultipliers[stabPairKey('Pawmi', 'Togepi')]).toBe(1);
  });

  it('keeps the Gen 9 typing of a species that is in both dexes', () => {
    const payload = buildMatchupDexPayload(['Clefairy']);
    expect(payload.typeInfo.Clefairy?.types).toEqual(['Fairy']);
  });

  it('leaves an unknown name out instead of inventing a type', () => {
    const payload = buildMatchupDexPayload(['Nonexistentmon', 'Pawmi']);
    expect(Object.keys(payload.typeInfo)).toEqual(['Pawmi']);
  });
});
