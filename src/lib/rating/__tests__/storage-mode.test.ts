/**
 * The legacy rating replay (`rebuildRatingsForPlayers`, `matches` only) refuses to run unless the stored storage mode
 * is `legacy`: in phase mode it would overwrite each player's counters, rating and peak with their standalone matches
 * alone (docs/rating.md, "Storage mode").
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ mode: 'phase' as string, error: null as unknown }));

vi.mock('@/lib/supabase/queries/phase-storage', () => ({
  readPhaseStorageMode: vi.fn(async () => {
    if (h.error) throw h.error;
    return h.mode;
  }),
}));
vi.mock('@/lib/supabase/queries/ratings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/supabase/queries/ratings')>()),
  loadRatingScope: vi.fn(async () => ({ testSeasonTournamentIds: new Set<string>() })),
  getCompletedMatchesForRatingReplay: vi.fn(async () => []),
  getRatingHistoryByMatches: vi.fn(async () => []),
  getPlayerRating: vi.fn(async () => null),
  replacePlayerRatingCurve: vi.fn(async () => 0),
}));

vi.mock('@/lib/supabase/queries/streaks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/supabase/queries/streaks')>()),
  getPlayerStreaks: vi.fn(async () => null),
  getPlayerStatTotalsByMatch: vi.fn(async () => new Map()),
  replacePlayerStreaks: vi.fn(async () => undefined),
}));

import { rebuildRatingsForPlayer, rebuildRatingsForPlayers } from '@/lib/rating/updateRatings';
import { recomputeStreaks } from '@/lib/gamification/streaks';
import { replacePlayerStreaks } from '@/lib/supabase/queries/streaks';
import {
  assertLegacyRatingReplayAllowed,
  LegacyRatingReplayRefusedError,
  RatingStorageModeUnreadableError,
  resolveRatingStorageMode,
} from '@/lib/rating/storage-mode';
import { getCompletedMatchesForRatingReplay, replacePlayerRatingCurve } from '@/lib/supabase/queries/ratings';

const PLAYER = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  vi.clearAllMocks();
  h.error = null;
});

describe('resolveRatingStorageMode reads the stored mode, whatever READ_PHASE_STORAGE_STATE says', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(['false', ''])('returns phase for a phase-mode database with the switch %j', async (flag) => {
    vi.stubEnv('READ_PHASE_STORAGE_STATE', flag);
    h.mode = 'phase';
    await expect(resolveRatingStorageMode()).resolves.toBe('phase');
  });

  it('returns legacy for a legacy-mode database with the switch on', async () => {
    vi.stubEnv('READ_PHASE_STORAGE_STATE', 'true');
    h.mode = 'legacy';
    await expect(resolveRatingStorageMode()).resolves.toBe('legacy');
  });

  it.each(['frozen_legacy', 'frozen_phase'])('answers 503 phase_storage_unavailable in %s mode with the switch off', async (mode) => {
    vi.stubEnv('READ_PHASE_STORAGE_STATE', 'false');
    h.mode = mode;
    await expect(resolveRatingStorageMode()).rejects.toMatchObject({ code: 'phase_storage_unavailable', statusCode: 503 });
  });
});

const MISSING_TABLE = [
  { code: 'PGRST205', message: "Could not find the table 'public.phase_storage_state' in the schema cache" },
  { code: '42P01', message: 'relation "public.phase_storage_state" does not exist' },
];
const OTHER_READ_ERRORS = [
  { code: 'PGRST205', message: "Could not find the table 'public.some_other_table' in the schema cache" },
  { code: 'PGRST301', message: 'JWT expired' },
  new Error('fetch failed'),
];

describe('a failed mode read is a refusal with its own code, never a mode (the phase migrations are a prerequisite)', () => {
  it.each([
    ...MISSING_TABLE.map((error) => [error, 'phase_schema_missing'] as const),
    ...OTHER_READ_ERRORS.map((error) => [error, 'rating_storage_mode_unreadable'] as const),
  ])('refuses the resolver, the guard and both replays on %j with %s, writing nothing', async (error, code) => {
    h.error = error;
    const refusal = { name: 'RatingStorageModeUnreadableError', code, statusCode: 503, cause: error };
    await expect(resolveRatingStorageMode()).rejects.toMatchObject(refusal);
    await expect(assertLegacyRatingReplayAllowed()).rejects.toMatchObject(refusal);
    await expect(rebuildRatingsForPlayers([PLAYER])).rejects.toMatchObject(refusal);
    await expect(recomputeStreaks(PLAYER)).rejects.toMatchObject(refusal);
    expect(replacePlayerRatingCurve).not.toHaveBeenCalled();
    expect(replacePlayerStreaks).not.toHaveBeenCalled();
  });

  it('names both causes of an invisible phase_storage_state: a missing migration or a stale schema cache', async () => {
    h.error = MISSING_TABLE[0];
    const refusal: Error = await resolveRatingStorageMode().then(
      () => { throw new Error('resolved'); },
      (err: unknown) => err as Error,
    );
    expect(refusal.message).toMatch(/migration/i);
    expect(refusal.message).toMatch(/schema cache/i);
  });

  it('no function the storage-mode module exports resolves a mode from a failed read', async () => {
    const exported = Object.entries(await import('@/lib/rating/storage-mode') as Record<string, unknown>)
      .filter((entry): entry is [string, () => Promise<unknown>] => typeof entry[1] === 'function')
      .filter(([, fn]) => !(fn.prototype instanceof Error));
    expect(exported.map(([name]) => name).sort()).toEqual(['assertLegacyRatingReplayAllowed', 'resolveRatingStorageMode']);
    for (const error of [...MISSING_TABLE, ...OTHER_READ_ERRORS]) {
      h.error = error;
      for (const [name, fn] of exported) {
        await expect(fn(), `${name} on ${JSON.stringify(error)}`).rejects.toBeInstanceOf(RatingStorageModeUnreadableError);
      }
    }
  });
});

describe('the legacy rating replay outside legacy storage mode', () => {
  it.each(['phase', 'frozen_phase', 'frozen_legacy'])('refuses in %s mode before reading or writing anything', async (mode) => {
    h.mode = mode;
    const rejection = rebuildRatingsForPlayers([PLAYER]);
    await expect(rejection).rejects.toBeInstanceOf(LegacyRatingReplayRefusedError);
    await expect(rejection).rejects.toMatchObject({ code: 'legacy_rating_replay_refused', statusCode: 409, params: { mode } });
    expect(getCompletedMatchesForRatingReplay).not.toHaveBeenCalled();
    expect(replacePlayerRatingCurve).not.toHaveBeenCalled();
  });

  it.each(['phase', 'frozen_phase', 'frozen_legacy'])('refuses the legacy streak replay in %s mode before reading or writing anything', async (mode) => {
    h.mode = mode;
    await expect(recomputeStreaks(PLAYER)).rejects.toMatchObject({ code: 'legacy_rating_replay_refused', params: { mode } });
    expect(getCompletedMatchesForRatingReplay).not.toHaveBeenCalled();
    expect(replacePlayerStreaks).not.toHaveBeenCalled();
  });

  it('refuses the single-player rebuild too', async () => {
    h.mode = 'phase';
    await expect(rebuildRatingsForPlayer(PLAYER)).rejects.toBeInstanceOf(LegacyRatingReplayRefusedError);
    expect(replacePlayerRatingCurve).not.toHaveBeenCalled();
  });

  it('runs in legacy mode', async () => {
    h.mode = 'legacy';
    await expect(assertLegacyRatingReplayAllowed()).resolves.toBeUndefined();
    const [result] = await rebuildRatingsForPlayers([PLAYER]);
    expect(result).toMatchObject({ playerId: PLAYER, matchesReplayed: 0 });
    expect(replacePlayerRatingCurve).toHaveBeenCalledTimes(1);
    await recomputeStreaks(PLAYER);
    expect(replacePlayerStreaks).toHaveBeenCalledTimes(1);
  });
});
