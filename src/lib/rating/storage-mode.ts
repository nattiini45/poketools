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
 * - a failed read is never a mode: every caller refuses (`RatingStorageModeUnreadableError`). The phase migrations that
 *   create `phase_storage_state` are a prerequisite of this code.
 */
export type RatingStorageMode = 'legacy' | 'phase';

const PHASE_STORAGE_TABLE = /(^|["'.])phase_storage_state["']/;

/** True for the error PostgREST (`PGRST205`) or Postgres (`42P01`) returns when it cannot see `phase_storage_state`. */
function isMissingPhaseStorageTable(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  return (code === 'PGRST205' || code === '42P01') && typeof message === 'string' && PHASE_STORAGE_TABLE.test(message);
}

type UnreadableCode = 'phase_schema_missing' | 'rating_storage_mode_unreadable';

/** Thrown when the stored storage mode cannot be read. Nothing was written; the caller (finalize included) refuses
 * whole, and the finalize heal retries the match once the read works. `phase_schema_missing`: the database lacks
 * `phase_storage_state`, so the phase migrations (a prerequisite) were not applied. HTTP 503. */
export class RatingStorageModeUnreadableError extends UserFacingError<UnreadableCode> {
  constructor(cause: unknown) {
    const missing = isMissingPhaseStorageTable(cause);
    super(
      missing
        ? 'Ratings cannot be updated because the API cannot see the phase_storage_state table: either the database migrations are not applied or the API schema cache is stale. Check the migrations, then reload the schema cache. Nothing was written.'
        : 'Ratings cannot be updated right now because the rating storage mode could not be read. Nothing was written.',
      { code: missing ? 'phase_schema_missing' : 'rating_storage_mode_unreadable', status: 503 }
    );
    this.name = 'RatingStorageModeUnreadableError';
    this.cause = cause;
  }
}

async function readStoredMode(): Promise<PhaseStorageMode> {
  try {
    return await readPhaseStorageMode();
  } catch (error) {
    const refusal = new RatingStorageModeUnreadableError(error);
    logger.error('rating/storage-mode', 'storage mode read failed; refusing the rating write', { code: refusal.code, error });
    throw refusal;
  }
}

/** The storage mode a rating writer uses now: `phase` replays both streams, `legacy` the `matches` stream. Reads
 * `phase_storage_state` itself, not the `READ_PHASE_STORAGE_STATE` route switch: the projection follows where the
 * matches are stored, so a deployment with the switch off still never rewrites ratings or streaks from one stream over
 * a phase-mode database. A failed read is never a mode: it throws `RatingStorageModeUnreadableError` (503,
 * `phase_schema_missing` or `rating_storage_mode_unreadable`), since a schema-cache miss (`PGRST205`) does not prove the
 * table is absent. Throws the 503 `phase_storage_unavailable` during a maintenance freeze. */
export async function resolveRatingStorageMode(): Promise<RatingStorageMode> {
  const mode = await readStoredMode();
  if (mode === 'legacy' || mode === 'phase') return mode;
  throw new UserFacingError('League phases are temporarily unavailable during maintenance.', {
    code: 'phase_storage_unavailable',
    status: 503,
  });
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
 * over a phase-mode database. A failed read throws `RatingStorageModeUnreadableError`.
 */
export async function assertLegacyRatingReplayAllowed(): Promise<void> {
  const mode = await readStoredMode();
  if (mode !== 'legacy') throw new LegacyRatingReplayRefusedError(mode);
}
