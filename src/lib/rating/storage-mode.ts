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
 *   caller that slips past the test fails loudly instead of writing partial counters.
 */
export type RatingStorageMode = 'legacy' | 'phase';

const PHASE_STORAGE_TABLE = /(^|["'.])phase_storage_state["']/;

/** True only for the error PostgREST (`PGRST205`) or Postgres (`42P01`) returns when the `phase_storage_state`
 * relation itself does not exist. */
function isMissingPhaseStorageTable(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  return (code === 'PGRST205' || code === '42P01') && typeof message === 'string' && PHASE_STORAGE_TABLE.test(message);
}

/** The stored mode, or `legacy` on an install that never applied the phase schema: without `phase_storage_state` there
 * is no `phase_matches` stream either, so the `matches` stream is the whole projection. A phase-mode database always
 * has the table, so this never lets a one-stream replay run over phase data. Every other read failure propagates. */
async function readStoredMode(): Promise<PhaseStorageMode> {
  try {
    return await readPhaseStorageMode();
  } catch (error) {
    if (!isMissingPhaseStorageTable(error)) throw error;
    logger.warn('rating/storage-mode', 'phase_storage_state is missing; using the legacy match storage', { error });
    return 'legacy';
  }
}

/** The storage mode a rating writer uses now: `phase` replays both streams, `legacy` the `matches` stream. Reads
 * `phase_storage_state` itself, not the `READ_PHASE_STORAGE_STATE` route switch: the projection follows where the
 * matches are stored, so a deployment with the switch off still never rewrites ratings or streaks from one stream over
 * a phase-mode database. An install without the phase schema (no `phase_storage_state` table) resolves `legacy`.
 * Throws the 503 `phase_storage_unavailable` during a maintenance freeze. */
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
 * over a phase-mode database. An install without the phase schema (no `phase_storage_state` table) counts as `legacy`.
 */
export async function assertLegacyRatingReplayAllowed(): Promise<void> {
  const mode = await readStoredMode();
  if (mode !== 'legacy') throw new LegacyRatingReplayRefusedError(mode);
}
