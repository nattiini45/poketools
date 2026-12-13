/**
 * player_ratings and player_streaks are one projection over the standalone `matches` and the native `phase_matches`.
 * In phase mode the legacy rating storage replays `matches` alone, so a rebuild through it overwrites each player's
 * counters, rating and peak with their standalone matches only (the league deletes of 2026-11-28 reset three players
 * that way). These tests pin that every default rebuild entry point picks the mixed storage in phase mode and keeps the
 * legacy storage in legacy mode.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  mode: 'legacy' as 'legacy' | 'phase',
  legacyRebuild: vi.fn(async (ids: string[]) => ids.map((playerId) => ({ playerId, changed: false, unratedMatchIds: [] }))),
  mixedEntity: {
    rebuildAfterTournamentDelete: vi.fn(async () => ({ scope: 'tournament' })),
    rebuildAfterPhaseDelete: vi.fn(),
    rebuildAfterSeasonDelete: vi.fn(async () => ({ scope: 'season' })),
    rebuildAfterSeasonRestore: vi.fn(async () => ({ scope: 'season_restore' })),
  },
  mixedEntityFactory: vi.fn(),
  mixedTestLeague: {
    rebuildRatingsSettled: vi.fn(async () => ({ rebuiltPlayerIds: ['p1'], passes: 1, settled: true, unratedMatches: 0 })),
    rebuildRatingsAfterTestFlagChange: vi.fn(async () => ({ seasonId: 's1', isTestSeason: true, playerIds: ['p1'] })),
  },
  mixedReconciler: {
    reconcileSeasonDerivedData: vi.fn(async () => ({ seasonId: 's1' })),
    reconcileAllSeasons: vi.fn(async () => [{ seasonId: 's1' }]),
  },
  mixedReconcilerFactory: vi.fn(),
  mixedStreaks: {
    reconcileStreaks: vi.fn(async () => ({ seasonId: null })),
  },
  mixedStreaksFactory: vi.fn(),
  expirePhaseReads: vi.fn(),
}));

// The stored mode decides, not the READ_PHASE_STORAGE_STATE route switch: every case below runs with the switch off.
vi.mock('@/lib/supabase/queries/phase-storage', () => ({
  readPhaseStorageMode: vi.fn(async () => h.mode),
}));
vi.mock('@/lib/league-phase/entity-rebuild', () => ({
  createMixedEntityDeleteRebuilder: (onPhaseApplied: unknown) => {
    h.mixedEntityFactory(onPhaseApplied);
    return h.mixedEntity;
  },
}));
vi.mock('@/lib/league-phase/test-league-rating-rebuild', () => ({
  createMixedTestLeagueRatingRebuilder: () => h.mixedTestLeague,
}));
vi.mock('@/lib/league-phase/reconciliation', () => ({
  createMixedSeasonReconciler: (onPhaseRebuilt: unknown) => {
    h.mixedReconcilerFactory(onPhaseRebuilt);
    return h.mixedReconciler;
  },
  createMixedStreaksReconciler: () => {
    h.mixedStreaksFactory();
    return h.mixedStreaks;
  },
}));
vi.mock('@/lib/rating/updateRatings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rating/updateRatings')>()),
  rebuildRatingsForPlayers: h.legacyRebuild,
  loadAndComputeRatingCurve: vi.fn(),
  planRatingRebuild: vi.fn(async () => ({ order: [], addedPlayerIds: [], healedGaps: [] })),
}));
vi.mock('@/lib/revalidation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/revalidation')>()),
  expirePhaseReads: h.expirePhaseReads,
  expireRatingReads: vi.fn(),
}));
vi.mock('@/lib/supabase/queries/aggregates', () => ({ clearAggregatesForScope: vi.fn(async () => ({ aggregatesDeleted: 0, playerAggregatesDeleted: 0 })) }));
vi.mock('@/lib/match/aggregate-rebuild', () => ({
  rebuildAggregatesForScope: vi.fn(async () => ({ gamesProcessed: 0, aggregatesDeleted: 0, playerAggregatesDeleted: 0 })),
  drainPendingAggregateJobs: vi.fn(async () => ({ processed: 0, failed: 0, statsAfter: { pending: 0, processing: 0 } })),
}));
vi.mock('@/lib/match/aggregate-queue', () => ({
  countFailedIncrementJobsForSeason: vi.fn(async () => 0),
  requeueFailedIncrementJobsForSeason: vi.fn(async () => 0),
}));
vi.mock('@/lib/supabase/queries/seasons', () => ({
  getSeasonById: vi.fn(async () => null),
  getSeasonParticipants: vi.fn(async () => []),
  listAllSeasonIds: vi.fn(async () => []),
}));
vi.mock('@/lib/supabase/queries/ratings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/supabase/queries/ratings')>()),
  listSeasonCompletedMatchPlayerIds: vi.fn(async () => ['p1', 'p2']),
  loadRatingScope: vi.fn(async () => ({ testSeasonTournamentIds: new Set<string>() })),
}));
vi.mock('@/lib/gamification/streaks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/gamification/streaks')>()),
  recomputeStreaks: vi.fn(async () => undefined),
}));

import {
  rebuildAfterSeasonDelete,
  rebuildAfterSeasonRestore,
  rebuildAfterTournamentDelete,
} from '@/lib/reconcile/entity-delete-rebuild';
import { rebuildRatingsAfterTestFlagChange, rebuildRatingsSettled } from '@/lib/rating/test-league-rebuild';
import { reconcileAllSeasons, reconcileSeasonDerivedData } from '@/lib/reconcile/reconcile-season';
import { reconcileStreaks } from '@/lib/reconcile/reconcile-streaks';
import { recomputeStreaks } from '@/lib/gamification/streaks';

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('READ_PHASE_STORAGE_STATE', 'false');
  h.mode = 'legacy';
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('in phase mode every default rating rebuild replays both match streams', () => {
  beforeEach(() => {
    h.mode = 'phase';
  });

  it('rebuilds a deleted league through the mixed storage, never the legacy one', async () => {
    const input = { seasonId: 's1', playerIds: ['p1', 'p2'], phaseIds: ['ph1'] };
    await expect(rebuildAfterSeasonDelete(input)).resolves.toEqual({ scope: 'season' });
    expect(h.mixedEntity.rebuildAfterSeasonDelete).toHaveBeenCalledWith(input);
    expect(h.legacyRebuild).not.toHaveBeenCalled();
  });

  it('rebuilds a restored league through the mixed storage', async () => {
    await expect(rebuildAfterSeasonRestore({ seasonId: 's1', playerIds: ['p1'] })).resolves.toEqual({ scope: 'season_restore' });
    expect(h.mixedEntity.rebuildAfterSeasonRestore).toHaveBeenCalledWith({ seasonId: 's1', playerIds: ['p1'] });
    expect(h.legacyRebuild).not.toHaveBeenCalled();
  });

  it('rebuilds a deleted standalone tournament through the mixed storage', async () => {
    const input = { tournamentId: 't1', seasonId: null, playerIds: ['p1'] };
    await expect(rebuildAfterTournamentDelete(input)).resolves.toEqual({ scope: 'tournament' });
    expect(h.mixedEntity.rebuildAfterTournamentDelete).toHaveBeenCalledWith(input);
    expect(h.legacyRebuild).not.toHaveBeenCalled();
  });

  it('expires the phase reads the mixed aggregate rebuild touched', async () => {
    await rebuildAfterSeasonDelete({ seasonId: 's1', playerIds: [], phaseIds: [] });
    const onPhaseApplied = h.mixedEntityFactory.mock.calls[0][0] as (owner: { kind: 'phase'; phase_id: string; season_id: string }) => Promise<void>;
    await onPhaseApplied({ kind: 'phase', phase_id: 'ph1', season_id: 's1' });
    expect(h.expirePhaseReads).toHaveBeenCalledWith('ph1', 's1');
  });

  it('rebuilds after a test-league flag change and a settle request through the mixed storage', async () => {
    await rebuildRatingsAfterTestFlagChange('s1', true);
    expect(h.mixedTestLeague.rebuildRatingsAfterTestFlagChange).toHaveBeenCalledWith('s1', true);
    await rebuildRatingsSettled(['p1']);
    expect(h.mixedTestLeague.rebuildRatingsSettled).toHaveBeenCalledWith(['p1']);
    expect(h.legacyRebuild).not.toHaveBeenCalled();
  });

  it('reconciles one league and every league through the mixed storage', async () => {
    await reconcileSeasonDerivedData('s1', { repair: true });
    expect(h.mixedReconciler.reconcileSeasonDerivedData).toHaveBeenCalledWith('s1', { repair: true });
    await reconcileAllSeasons({ repair: true });
    expect(h.mixedReconciler.reconcileAllSeasons).toHaveBeenCalledWith({ repair: true });
    const onPhaseRebuilt = h.mixedReconcilerFactory.mock.calls[0][0] as (owner: { kind: 'phase'; phase_id: string; season_id: string }) => Promise<void>;
    await onPhaseRebuilt({ kind: 'phase', phase_id: 'ph1', season_id: 's1' });
    expect(h.expirePhaseReads).toHaveBeenCalledWith('ph1', 's1');
    expect(h.legacyRebuild).not.toHaveBeenCalled();
  });

  it('reconciles streaks alone through the mixed streak storage', async () => {
    await reconcileStreaks({ repair: true });
    expect(h.mixedStreaks.reconcileStreaks).toHaveBeenCalledWith({ repair: true });
    expect(recomputeStreaks).not.toHaveBeenCalled();
  });
});

describe('in legacy mode the rebuilds keep the legacy storage', () => {
  it('rebuilds a deleted league with the legacy rating rebuild', async () => {
    await rebuildAfterSeasonDelete({ seasonId: 's1', playerIds: ['p1', 'p2'], phaseIds: [] });
    expect(h.legacyRebuild).toHaveBeenCalledWith(['p1', 'p2']);
    expect(h.mixedEntityFactory).not.toHaveBeenCalled();
  });

  it('rebuilds after a test-league flag change with the legacy rating rebuild', async () => {
    await rebuildRatingsAfterTestFlagChange('s1', true);
    expect(h.legacyRebuild).toHaveBeenCalledWith(['p1', 'p2']);
    expect(h.mixedTestLeague.rebuildRatingsAfterTestFlagChange).not.toHaveBeenCalled();
  });

  it('reconciles with the legacy storage', async () => {
    await reconcileAllSeasons({ repair: false });
    expect(h.mixedReconcilerFactory).not.toHaveBeenCalled();
  });

  it('reconciles streaks alone with the legacy streak storage', async () => {
    await reconcileStreaks({ repair: true });
    expect(h.mixedStreaksFactory).not.toHaveBeenCalled();
  });
});
