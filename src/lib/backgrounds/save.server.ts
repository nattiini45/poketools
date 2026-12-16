import 'server-only';

import { expirePlayerBackgroundReads } from '@/lib/revalidation';
import { upsertPlayerBackground } from '@/lib/supabase/queries/player-backgrounds';
import { loadPlayerBackground, type PlayerBackgroundView } from './load.server';
import { backgroundPreferenceSchema, type BackgroundPreference } from './preference';
import { backgroundSpeciesId } from './species';

/** Larger than any valid preference (six species names and the options). */
export const BACKGROUND_BODY_MAX_BYTES = 2048;

/** Why a body was refused: the response the route sends, and what it logs. */
export interface BackgroundBodyRefusal {
  ok: false;
  status: 400 | 413;
  error: string;
  code: 'background_too_large' | 'background_invalid' | 'background_species_unknown';
  params?: Record<string, string>;
  log: string;
  detail: Record<string, unknown>;
}

/**
 * Checks a raw request body against the preference schema and the Dex. Species come back as canonical ids, without
 * duplicates. Shared by PUT /api/players/me/background and the Showdown client's PUT /api/showdown/background.
 */
export function parseBackgroundBody(raw: string): { ok: true; preference: BackgroundPreference } | BackgroundBodyRefusal {
  if (raw.length > BACKGROUND_BODY_MAX_BYTES) {
    return { ok: false, status: 413, error: 'The background settings are too large.', code: 'background_too_large', log: 'background body too large', detail: { bytes: raw.length } };
  }
  let body: unknown;
  let parseError: string | null = null;
  try {
    body = JSON.parse(raw);
  } catch (err) {
    parseError = String(err);
  }
  const parsed = backgroundPreferenceSchema.safeParse(body);
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      error: 'The background settings are invalid.',
      code: 'background_invalid',
      log: parseError ? 'background body is not JSON' : 'invalid background body',
      detail: parseError ? { error: parseError } : { issues: parsed.error.issues.map((i) => i.path.join('.')) },
    };
  }
  const species: string[] = [];
  for (const name of parsed.data.species) {
    const id = backgroundSpeciesId(name);
    if (!id) {
      return {
        ok: false,
        status: 400,
        error: `Unknown Pokémon: ${name}.`,
        code: 'background_species_unknown',
        params: { species: name },
        log: 'unknown background species',
        detail: { species: name },
      };
    }
    if (!species.includes(id)) species.push(id);
  }
  return { ok: true, preference: { ...parsed.data, species } };
}

/** Stores a checked preference, expires the player's public reads (the profile header) and returns the new view. */
export async function savePlayerBackground(playerId: string, preference: BackgroundPreference): Promise<PlayerBackgroundView> {
  await upsertPlayerBackground(playerId, preference);
  expirePlayerBackgroundReads(playerId);
  return loadPlayerBackground(playerId);
}
