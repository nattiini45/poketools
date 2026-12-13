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
  resolveForwardRatingStorageMode,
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

describe('a read error never stands in for legacy mode before a from-scratch replay', () => {
  it.each([
    { code: 'PGRST205', message: "Could not find the table 'public.phase_storage_state' in the schema cache" },
    { code: '42P01', message: 'relation "public.phase_storage_state" does not exist' },
    { code: 'PGRST301', message: 'JWT expired' },
    new Error('fetch failed'),
  ])('refuses the rating and streak replays on %j', async (error) => {
    h.error = error;
    await expect(resolveRatingStorageMode()).rejects.toBe(error);
    await expect(assertLegacyRatingReplayAllowed()).rejects.toBe(error);
    await expect(rebuildRatingsForPlayers([PLAYER])).rejects.toBe(error);
    await expect(recomputeStreaks(PLAYER)).rejects.toBe(error);
    expect(replacePlayerRatingCurve).not.toHaveBeenCalled();
    expect(replacePlayerStreaks).not.toHaveBeenCalled();
  });
});

describe('the forward (one-match) path on an install without the phase schema', () => {
  it.each([
    { code: 'PGRST205', message: "Could not find the table 'public.phase_storage_state' in the schema cache" },
    { code: '42P01', message: 'relation "public.phase_storage_state" does not exist' },
  ])('resolves legacy when the read answers $code for phase_storage_state', async (error) => {
    h.error = error;
    await expect(resolveForwardRatingStorageMode()).resolves.toBe('legacy');
  });

  it.each([
    { code: 'PGRST205', message: "Could not find the table 'public.some_other_table' in the schema cache" },
    { code: '42P01', message: 'relation "public.some_other_table" does not exist' },
    { code: 'PGRST301', message: 'JWT expired' },
    new Error('fetch failed'),
  ])('fails closed on any other read error (%j)', async (error) => {
    h.error = error;
    await expect(resolveForwardRatingStorageMode()).rejects.toBe(error);
  });

  it.each(['legacy', 'phase'])('returns the stored mode %s when the read succeeds', async (mode) => {
    h.mode = mode;
    await expect(resolveForwardRatingStorageMode()).resolves.toBe(mode);
  });

  it.each(['frozen_legacy', 'frozen_phase'])('throws the 503 during a maintenance freeze (%s)', async (mode) => {
    h.mode = mode;
    await expect(resolveForwardRatingStorageMode()).rejects.toMatchObject({ code: 'phase_storage_unavailable', statusCode: 503 });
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
