import 'server-only';

import { Dex } from '@pkmn/dex';
import type { SignaturePokemon } from '@/types/signature';

const NON_STANDARD = new Set(['CAP', 'Custom', 'LGPE', 'Pokestar']);

/**
 * The canonical `@pkmn` id of a species a player may put in a background, or null for a name the Dex does not know
 * (or a made-up CAP or Pokéstar entry). Any real species is allowed: a figure without a plate is the client's to skip.
 */
export function backgroundSpeciesId(name: string): string | null {
  const s = Dex.species.get(name);
  if (!s.exists || s.num <= 0 || (s.isNonstandard && NON_STANDARD.has(s.isNonstandard))) return null;
  return s.id;
}

/** The Dex name of each species id, for the chooser's chips; ids the Dex does not know are left out. */
export function backgroundSpeciesNames(ids: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const id of ids) {
    const s = Dex.species.get(id);
    if (s.exists) out[s.id] = s.name;
  }
  return out;
}

/** A player's signature species as ids, in slot order; names the Dex does not know are dropped. */
export function signatureSpeciesIds(signatures: readonly SignaturePokemon[]): string[] {
  const out: string[] = [];
  for (const s of [...signatures].sort((a, b) => a.slot_number - b.slot_number)) {
    const id = backgroundSpeciesId(s.pokemon_name);
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}
