import 'server-only';
import { UserFacingError } from '@/lib/api/user-facing-error';
import { logger } from '@/lib/logger';
import { readPhaseStorageMode, type PhaseStorageMode } from '@/lib/supabase/queries/phase-storage';

/**
 * The one place a player_ratings writer picks its match storage (docs/rating.md, "Storage mode").
 *
 * player_ratings (and player_streaks) are ONE projection over two match streams: the standalone tournaments in
 * `matches` and, once the storage mode is `phase`, the league phases in `phase_matches`. The legacy rating port
 * (`legacyRatingStorage`, the default of `rebuildRatingsForPlayers`) replays `matches` alone. Run in phase mode, its
 * rebuild overwrites each player's wins, losses, draws, rating and peak with their standalone matches only: the
 * league deletes of 2026-11-28 reset three players that way. So:
 *
 * - every caller that can rebuild or write ratings resolves the mode here and takes the mixed storage
 *   (`createMixedRatingStorage`, both streams) in phase mode. `src/lib/rating/__tests__/storage-mode-callers.test.ts`
 *   fails when a module imports a legacy rating writer without resolving the mode here (or a reviewed exemption);
 * - the legacy replay itself refuses to run unless the stored mode is `legacy` (`assertLegacyRatingReplayAllowed`), so a
 *   caller that slips past the test fails loudly instead of writing partial counters;
 * - a read error never stands in for a mode, except on the forward path (`resolveForwardRatingStorageMode`, finalize and
 *   heal only), which treats a missing `phase_storage_state` as `legacy`.
 */
export type RatingStorageMode = 'legacy' | 'phase';

const PHASE_STORAGE_TABLE = /(^|["'.])phase_storage_state["']/;

/** True for the error PostgREST (`PGRST205`) or Postgres (`42P01`) returns when it cannot see the
 * `phase_storage_state` relation. `PGRST205` only says the schema cache lacks it, so this is no proof of absence. */
function isMissingPhaseStorageTable(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  return (code === 'PGRST205' || code === '42P01') && typeof message === 'string' && PHASE_STORAGE_TABLE.test(message);
}

function openMode(mode: PhaseStorageMode): RatingStorageMode {
  if (mode === 'legacy' || mode === 'phase') return mode;
  throw new UserFacingError('League phases are temporarily unavailable during maintenance.', {
    code: 'phase_storage_unavailable',
    status: 503,
  });
}

/** The storage mode a rating writer uses now: `phase` replays both streams, `legacy` the `matches` stream. Reads
 * `phase_storage_state` itself, not the `READ_PHASE_STORAGE_STATE` route switch: the projection follows where the
 * matches are stored, so a deployment with the switch off still never rewrites ratings or streaks from one stream over
 * a phase-mode database. Every read failure propagates: a caller that rebuilds or resets rows needs the stored mode,
 * and a schema-cache miss does not prove the table is absent. Throws the 503 `phase_storage_unavailable` during a
 * maintenance freeze. */
export async function resolveRatingStorageMode(): Promise<RatingStorageMode> {
  return openMode(await readPhaseStorageMode());
}

/** The mode for the forward path only: finalizing or healing one match, which applies that match on top of the stored
 * rows and resets none. Same as `resolveRatingStorageMode`, except that a read the database answers with "no
 * `phase_storage_state`" (an install that never applied the phase schema) resolves `legacy` with a warning. Every
 * other read failure propagates. Any from-scratch replay the forward path reaches (the legacy streak replay) still reads
 * the mode strictly through `assertLegacyRatingReplayAllowed`. */
export async function resolveForwardRatingStorageMode(): Promise<RatingStorageMode> {
  try {
    return openMode(await readPhaseStorageMode());
  } catch (error) {
    if (!isMissingPhaseStorageTable(error)) throw error;
    logger.warn('rating/storage-mode', 'phase_storage_state is missing; applying this match through the legacy storage', { error });
    return 'legacy';
  }
}

/** Thrown by a legacy-only rating replay when the stored storage mode is not `legacy`. Nothing was written. HTTP 409. */
export class LegacyRatingReplayRefusedError extends UserFacingError<'legacy_rating_replay_refused'> {
  readonly mode: PhaseStorageMode;

  constructor(mode: PhaseStorageMode) {
    super(
      `This rating rebuild reads only standalone tournament matches, so it refuses to run while league phases are stored separately (storage mode "${mode}"). Nothing was written.`,
      { code: 'legacy_rating_replay_refused', params: { mode }, status: 409 }
    );
    this.name = 'LegacyRatingReplayRefusedError';
    this.mode = mode;
  }
}

/**
 * Refuses the legacy rating replay unless the stored mode is `legacy`. Reads `phase_storage_state` itself, not the
 * `READ_PHASE_STORAGE_STATE` switch the routes read: a deployment with the switch off still never replays one stream
 * over a phase-mode database. Every read failure propagates, a schema-cache miss included.
 */
export async function assertLegacyRatingReplayAllowed(): Promise<void> {
  const mode = await readPhaseStorageMode();
  if (mode !== 'legacy') throw new LegacyRatingReplayRefusedError(mode);
}
