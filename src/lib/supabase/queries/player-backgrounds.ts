import { supabase } from '../client';
import { backgroundPreferenceSchema, type BackgroundPreference } from '@/lib/backgrounds/preference';

/**
 * `player_backgrounds` (docs/backgrounds.md): one row per player, service-role only. Callers pass the player id from a
 * live `require*` guard, never from a request body.
 */

const COLUMNS = 'kind, native_art, source, species, figure_count, arrangement, effects';

/**
 * The stored preference, or null when the player has none (the default applies). A row the schema refuses cannot be
 * written through the API, so one is reported as an error instead of being coerced. Query errors rethrow.
 */
export async function getPlayerBackground(playerId: string): Promise<BackgroundPreference | null> {
  const { data, error } = await supabase.from('player_backgrounds').select(COLUMNS).eq('player_id', playerId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const parsed = backgroundPreferenceSchema.safeParse({
    kind: data.kind,
    nativeArt: data.native_art,
    source: data.source,
    species: data.species,
    figureCount: data.figure_count,
    arrangement: data.arrangement,
    effects: data.effects,
  });
  if (!parsed.success) throw new Error(`[player-backgrounds] player_backgrounds holds an invalid row for ${playerId}`);
  return parsed.data;
}

/** Creates or replaces the player's preference. */
export async function upsertPlayerBackground(playerId: string, value: BackgroundPreference): Promise<void> {
  const { error } = await supabase.from('player_backgrounds').upsert(
    {
      player_id: playerId,
      kind: value.kind,
      native_art: value.nativeArt,
      source: value.source,
      species: value.species,
      figure_count: value.figureCount,
      arrangement: value.arrangement,
      effects: value.effects,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'player_id' },
  );
  if (error) throw error;
}
