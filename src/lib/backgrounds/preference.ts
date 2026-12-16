import { z } from 'zod';
import { ARRANGEMENTS, DEFAULT_ARRANGEMENT, DEFAULT_EFFECTS, EFFECTS, MAX_FIGURES, type Arrangement, type Effect } from './engine';

/**
 * A player's background preference (docs/backgrounds.md, "Preference"): what PUT /api/players/me/background stores
 * in `player_backgrounds`, and how a stored row (or none) resolves to what the Showdown client and the profile header
 * draw. Client-safe: no database, no Dex.
 */

export const BACKGROUND_KINDS = ['off', 'native', 'halftone', 'pattern'] as const;
export type BackgroundKind = (typeof BACKGROUND_KINDS)[number];

/** Showdown's own art, shown unedited with its credit (the client owns the files and the credit lines). */
export const NATIVE_ARTS = ['horizon', 'ocean', 'shaymin', 'charizards'] as const;
export type NativeArt = (typeof NATIVE_ARTS)[number];

/** Halftone figures: the player's signatures (in slot order) or Pokémon picked freely. */
export const HALFTONE_SOURCES = ['signatures', 'pick'] as const;
export type HalftoneSource = (typeof HALFTONE_SOURCES)[number];

export interface BackgroundPreference {
  kind: BackgroundKind;
  nativeArt: NativeArt | null;
  source: HalftoneSource;
  /** Picked species ids (`@pkmn` ids), used when `source` is `pick`. */
  species: string[];
  /** How many signatures a halftone from signatures shows. */
  figureCount: number;
  arrangement: Arrangement;
  effects: Effect[];
}

const SPECIES_ID = /^[a-z0-9]{1,40}$/;

/** The request body of PUT /api/players/me/background. Species ids are checked against the Dex by the route. */
export const backgroundPreferenceSchema = z
  .object({
    kind: z.enum(BACKGROUND_KINDS),
    nativeArt: z.enum(NATIVE_ARTS).nullable(),
    source: z.enum(HALFTONE_SOURCES),
    species: z.array(z.string().regex(SPECIES_ID)).max(MAX_FIGURES),
    figureCount: z.number().int().min(1).max(MAX_FIGURES),
    arrangement: z.enum(ARRANGEMENTS),
    effects: z.array(z.enum(EFFECTS)).max(EFFECTS.length),
  })
  .strict()
  .superRefine((p, ctx) => {
    if (new Set(p.species).size !== p.species.length) ctx.addIssue({ code: 'custom', path: ['species'], message: 'duplicate species' });
    if (new Set(p.effects).size !== p.effects.length) ctx.addIssue({ code: 'custom', path: ['effects'], message: 'duplicate effect' });
    if (p.kind === 'native' && p.nativeArt === null) ctx.addIssue({ code: 'custom', path: ['nativeArt'], message: 'native needs an art piece' });
    if (p.kind === 'halftone' && p.source === 'pick' && p.species.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['species'], message: 'a picked halftone needs at least one Pokémon' });
    }
  });

/** The settings a new chooser starts from; `kind` comes from the default below. */
export const DEFAULT_PREFERENCE_SETTINGS: Omit<BackgroundPreference, 'kind'> = {
  nativeArt: null,
  source: 'signatures',
  species: [],
  figureCount: MAX_FIGURES,
  arrangement: DEFAULT_ARRANGEMENT,
  effects: [...DEFAULT_EFFECTS],
};

/** What a surface draws. Ink is not stored: it follows the viewer's light or dark theme. */
export type ResolvedBackground =
  | { kind: 'off'; isDefault: boolean }
  | { kind: 'native'; isDefault: boolean; nativeArt: NativeArt }
  | { kind: 'halftone'; isDefault: boolean; species: string[]; arrangement: Arrangement; effects: Effect[] }
  | { kind: 'pattern'; isDefault: boolean; species: string[] };

/**
 * Resolves a stored preference against the player's signature species (ids, slot order). No stored row is the
 * default (the owner's pick): the signature pattern for a player with signatures, off for everyone else. A halftone
 * that would have no Pokémon (signatures chosen, none earned yet) draws nothing, so it resolves to off.
 */
export function resolveBackground(stored: BackgroundPreference | null, signatureSpecies: readonly string[]): ResolvedBackground {
  const signatures = signatureSpecies.slice(0, MAX_FIGURES);
  if (!stored) return signatures.length > 0 ? { kind: 'pattern', isDefault: true, species: signatures } : { kind: 'off', isDefault: true };
  switch (stored.kind) {
    case 'off':
      return { kind: 'off', isDefault: false };
    case 'native':
      return stored.nativeArt ? { kind: 'native', isDefault: false, nativeArt: stored.nativeArt } : { kind: 'off', isDefault: false };
    case 'pattern':
      return { kind: 'pattern', isDefault: false, species: signatures };
    case 'halftone': {
      const species = stored.source === 'pick' ? stored.species.slice(0, MAX_FIGURES) : signatures.slice(0, stored.figureCount);
      if (species.length === 0) return { kind: 'off', isDefault: false };
      const effects = EFFECTS.filter((e) => stored.effects.includes(e));
      return { kind: 'halftone', isDefault: false, species, arrangement: stored.arrangement, effects };
    }
  }
}
