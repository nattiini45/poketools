// eslint-disable-next-line no-restricted-imports -- a test, never bundled: it checks the client-safe name map against the dex
import { Dex } from '@pkmn/dex';
import { describe, expect, it } from 'vitest';
import { IRREGULAR_ENGLISH_SPECIES } from '../english-names';

const capitalised = (id: string): string => id.charAt(0).toUpperCase() + id.slice(1);

/** What the object must hold: every non-CAP species (including cosmetic formes) whose canonical name is not the capitalised id. */
function expected(): Record<string, string> {
  const out: Record<string, string> = {};
  const add = (species: ReturnType<typeof Dex.species.get>) => {
    if (!species.exists || species.isNonstandard === 'CAP' || species.isNonstandard === 'Custom') return;
    if (species.name !== capitalised(species.id)) out[species.id] = species.name;
  };
  for (const species of Dex.species.all()) {
    add(species);
    for (const cosmetic of species.cosmeticFormes ?? []) {
      add(Dex.species.get(cosmetic));
    }
  }
  return out;
}

describe('IRREGULAR_ENGLISH_SPECIES', () => {
  it('matches the @pkmn/dex species list (including cosmetic formes) exactly (regenerate it when this fails)', () => {
    expect(IRREGULAR_ENGLISH_SPECIES).toEqual(expected());
  });

  it('holds the names the capitalised id gets wrong', () => {
    expect(IRREGULAR_ENGLISH_SPECIES.mrmime).toBe('Mr. Mime');
    expect(IRREGULAR_ENGLISH_SPECIES.hooh).toBe('Ho-Oh');
    expect(IRREGULAR_ENGLISH_SPECIES.nidoranf).toBe('Nidoran-F');
    expect(IRREGULAR_ENGLISH_SPECIES.ursalunabloodmoon).toBe('Ursaluna-Bloodmoon');
    expect(IRREGULAR_ENGLISH_SPECIES.sawsbuckwinter).toBe('Sawsbuck-Winter');
  });
});
