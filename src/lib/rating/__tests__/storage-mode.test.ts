/**
 * The legacy rating replay (`rebuildRatingsForPlayers`, `matches` only) refuses to run unless the stored storage mode
 * is `legacy`: in phase mode it would overwrite each player's counters, rating and peak with their standalone matches
 * alone (docs/rating.md, "Storage mode").
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ mode: 'phase' as string }));

vi.mock('@/lib/supabase/queries/phase-storage', () => ({
  readPhaseStorageMode: vi.fn(async () => h.mode),
}));
vi.mock('@/lib/supabase/queries/ratings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/supabase/queries/ratings')>()),
  loadRatingScope: vi.fn(async () => ({ testSeasonTournamentIds: new Set<string>() })),
  getCompletedMatchesForRatingReplay: vi.fn(async () => []),
  getRatingHistoryByMatches: vi.fn(async () => []),
  getPlayerRating: vi.fn(async () => null),
  replacePlayerRatingCurve: vi.fn(async () => 0),
}));

import { rebuildRatingsForPlayer, rebuildRatingsForPlayers } from '@/lib/rating/updateRatings';
import { assertLegacyRatingReplayAllowed, LegacyRatingReplayRefusedError } from '@/lib/rating/storage-mode';
import { getCompletedMatchesForRatingReplay, replacePlayerRatingCurve } from '@/lib/supabase/queries/ratings';

const PLAYER = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  vi.clearAllMocks();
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
  });
});
