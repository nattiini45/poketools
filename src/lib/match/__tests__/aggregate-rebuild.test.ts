import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/supabase/queries/aggregates', () => ({
  clearAggregatesForScope: vi.fn(),
  updateAggregatesForScope: vi.fn(),
}));

vi.mock('@/lib/supabase/queries/games', () => ({
  getBattleStatsByGame: vi.fn(),
  getNewestGameCreatedAt: vi.fn(),
  listGamesForAggregateRebuild: vi.fn(),
}));

vi.mock('@/lib/match/aggregate-queue', () => ({
  getAggregateJobStats: vi.fn(),
  listGameIdsWithLiveIncrementJobs: vi.fn(),
  processAggregateJobs: vi.fn(),
}));

vi.mock('@/lib/revalidation', () => ({
  expireSeasonReads: vi.fn(),
  revalidateMatchPages: vi.fn(async () => {}),
  revalidatePublicPath: vi.fn(),
}));

vi.mock('@/lib/rating/storage-mode', () => ({
  resolveRatingStorageMode: vi.fn(async () => 'legacy'),
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() }, serializeError: (err: unknown) => ({ message: String(err) }) }));

vi.mock('@/lib/gamification/signatures', async (importOriginal) => ({
  SignatureRecomputeError: (await importOriginal<typeof import('@/lib/gamification/signatures')>()).SignatureRecomputeError,
  recomputeAllSignatures: vi.fn(async () => 0),
}));

vi.mock('@/lib/league-phase/phase-aggregate-storage', () => ({
  getPhaseAggregateJobStats: vi.fn(),
  processPhaseAggregateJobs: vi.fn(),
  getNewestPhaseGameCreatedAt: vi.fn(),
  listPhaseGameIdsWithLiveIncrementJobs: vi.fn(),
  listPhaseGamesForAggregateRebuild: vi.fn(),
  getPhaseAggregateSeasonId: vi.fn(),
}));

vi.mock('@/lib/supabase/queries/phase-games', () => ({
  getPhaseBattleStatsByGame: vi.fn(),
}));

vi.mock('@/lib/supabase/queries/aggregate-rebuild-lock', () => ({
  claimAggregateRebuildLock: vi.fn(async () => 'holder-1'),
  heartbeatAggregateRebuildLock: vi.fn(async () => {}),
  releaseAggregateRebuildLock: vi.fn(async () => {}),
  isAggregateRebuildActive: vi.fn(async () => false),
  isAggregateRebuildFence: vi.fn((e: unknown) => (e as { code?: unknown }).code === 'PT409'),
  AggregateRebuildInProgressError: class AggregateRebuildInProgressError extends Error {
    constructor() { super('rebuild in progress'); }
  },
}));

import { drainPendingAggregateJobs, rebuildAggregatesForScope } from '../aggregate-rebuild';
import {
  clearAggregatesForScope,
  updateAggregatesForScope,
} from '@/lib/supabase/queries/aggregates';
import {
  getBattleStatsByGame,
  getNewestGameCreatedAt,
  listGamesForAggregateRebuild,
} from '@/lib/supabase/queries/games';
import { getAggregateJobStats, listGameIdsWithLiveIncrementJobs, processAggregateJobs } from '@/lib/match/aggregate-queue';
import { resolveRatingStorageMode } from '@/lib/rating/storage-mode';
import { recomputeAllSignatures, SignatureRecomputeError } from '@/lib/gamification/signatures';
import { logger } from '@/lib/logger';
import {
  getNewestPhaseGameCreatedAt,
  listPhaseGameIdsWithLiveIncrementJobs,
  listPhaseGamesForAggregateRebuild,
} from '@/lib/league-phase/phase-aggregate-storage';
import { getPhaseBattleStatsByGame } from '@/lib/supabase/queries/phase-games';
import type { ScopeGameRow } from '@/lib/supabase/queries/games';
import type { BattleStat } from '@/types/game';

const stat = (playerId: string): BattleStat => ({
  id: `bs-${playerId}`,
  game_id: 'g1',
  player_id: playerId,
  pokemon_name: 'Garchomp',
  was_brought: true,
  was_lead: false,
  kos_dealt: 2,
  was_koed: false,
  match_won: true,
  moves_used: ['Earthquake'],
  turns_active: 5,
  created_at: '2024-01-01T00:00:00Z',
});

const gameRow = (
  game_id: string,
  tournament_id: string,
  season_id: string | null,
  exclude_all_time: boolean,
  live_increment_job = false,
): ScopeGameRow => ({ game_id, tournament_id, season_id, exclude_all_time, live_increment_job });

describe('rebuildAggregatesForScope — test-data isolation', () => {
  beforeEach(() => {
    // resetAllMocks clears call data AND any mockResolvedValueOnce queues.
    vi.resetAllMocks();
    // Re-establish persistent implementations cleared by resetAllMocks.
    vi.mocked(clearAggregatesForScope).mockResolvedValue({
      aggregatesDeleted: 0,
      playerAggregatesDeleted: 0,
    });
    vi.mocked(updateAggregatesForScope).mockResolvedValue(undefined);
    vi.mocked(getBattleStatsByGame).mockResolvedValue([stat('p1')]);
    vi.mocked(listGameIdsWithLiveIncrementJobs).mockResolvedValue(new Set());
    vi.mocked(getNewestGameCreatedAt).mockResolvedValue('2026-10-19T00:00:00Z');
  });

  it('skips test games during an all_time rebuild (reads frozen exclude_all_time)', async () => {
    const normalGame = gameRow('g1', 't1', 's-real', false);
    const testGame = gameRow('g2', 't2', 's-test', true);
    vi.mocked(listGamesForAggregateRebuild)
      .mockResolvedValueOnce([normalGame, testGame])
      .mockResolvedValueOnce([]);

    const result = await rebuildAggregatesForScope('all_time', null);

    expect(result.gamesProcessed).toBe(1); // only the normal game
    expect(updateAggregatesForScope).toHaveBeenCalledTimes(1);
  });

  it('keeps local test data during a league rebuild (ignores exclude_all_time)', async () => {
    const game = gameRow('g1', 't1', 's-test', true);
    vi.mocked(listGamesForAggregateRebuild)
      .mockResolvedValueOnce([game])
      .mockResolvedValueOnce([]);

    const result = await rebuildAggregatesForScope('league', 's-test');

    expect(result.gamesProcessed).toBe(1);
    expect(updateAggregatesForScope).toHaveBeenCalledTimes(1);
  });

  it('keeps local test data during a tournament rebuild (ignores exclude_all_time)', async () => {
    const game = gameRow('g1', 't1', 's-test', true);
    vi.mocked(listGamesForAggregateRebuild)
      .mockResolvedValueOnce([game])
      .mockResolvedValueOnce([]);

    const result = await rebuildAggregatesForScope('tournament', 't1');

    expect(result.gamesProcessed).toBe(1);
    expect(updateAggregatesForScope).toHaveBeenCalledTimes(1);
  });
});
describe('rebuildAggregatesForScope — fence against the aggregate queue', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(clearAggregatesForScope).mockResolvedValue({
      aggregatesDeleted: 0,
      playerAggregatesDeleted: 0,
    });
    vi.mocked(updateAggregatesForScope).mockResolvedValue(undefined);
    vi.mocked(getBattleStatsByGame).mockResolvedValue([stat('p1')]);
    vi.mocked(getNewestGameCreatedAt).mockResolvedValue('2026-10-19T00:00:00Z');
  });

  it('leaves a game whose increment job is still pending to the queue (counted once, not twice)', async () => {
    // g-pending was recorded and its job J is still pending (marker NULL).
    // Counting it here and then letting J apply counted it twice.
    vi.mocked(listGameIdsWithLiveIncrementJobs).mockResolvedValue(new Set());
    vi.mocked(listGamesForAggregateRebuild)
      .mockResolvedValueOnce([
        gameRow('g-counted', 't1', null, false),
        gameRow('g-pending', 't1', null, false, true),
      ])
      .mockResolvedValueOnce([]);

    const result = await rebuildAggregatesForScope('tournament', 't1');

    expect(result.gamesProcessed).toBe(1);
    expect(getBattleStatsByGame).toHaveBeenCalledTimes(1);
    expect(getBattleStatsByGame).toHaveBeenCalledWith('g-counted');
  });

  it('skips a game whose job was live right after the clear, even if it applied before its page was read', async () => {
    vi.mocked(listGameIdsWithLiveIncrementJobs).mockResolvedValue(new Set(['g-applied-meanwhile']));
    vi.mocked(listGamesForAggregateRebuild)
      .mockResolvedValueOnce([gameRow('g-applied-meanwhile', 't1', null, false, false)])
      .mockResolvedValueOnce([]);

    const result = await rebuildAggregatesForScope('tournament', 't1');

    expect(result.gamesProcessed).toBe(0);
    expect(updateAggregatesForScope).not.toHaveBeenCalled();
  });

  it('reads the fence after the clear and bounds every page by it', async () => {
    const order: string[] = [];
    vi.mocked(clearAggregatesForScope).mockImplementation(async () => {
      order.push('clear');
      return { aggregatesDeleted: 0, playerAggregatesDeleted: 0 };
    });
    vi.mocked(listGameIdsWithLiveIncrementJobs).mockImplementation(async () => {
      order.push('fence');
      return new Set();
    });
    vi.mocked(listGamesForAggregateRebuild).mockResolvedValueOnce([]);

    await rebuildAggregatesForScope('league', 's1');

    expect(order).toEqual(['clear', 'fence']);
    expect(listGamesForAggregateRebuild).toHaveBeenCalledWith('league', 's1', 0, 100, '2026-10-19T00:00:00Z');
  });
});

describe('rebuildAggregatesForScope — storage mode and signatures', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(resolveRatingStorageMode).mockResolvedValue('legacy');
    vi.mocked(recomputeAllSignatures).mockResolvedValue(2);
    vi.mocked(clearAggregatesForScope).mockResolvedValue({ aggregatesDeleted: 0, playerAggregatesDeleted: 0 });
    vi.mocked(updateAggregatesForScope).mockResolvedValue(undefined);
    vi.mocked(getBattleStatsByGame).mockResolvedValue([stat('p1')]);
    vi.mocked(getPhaseBattleStatsByGame).mockResolvedValue([stat('p1')]);
    vi.mocked(getNewestGameCreatedAt).mockResolvedValue('2026-10-19T00:00:00Z');
    vi.mocked(getNewestPhaseGameCreatedAt).mockResolvedValue('2026-10-19T00:00:00Z');
    vi.mocked(listGameIdsWithLiveIncrementJobs).mockResolvedValue(new Set());
    vi.mocked(listPhaseGameIdsWithLiveIncrementJobs).mockResolvedValue(new Set());
  });

  it.each(['all_time', 'league'] as const)('a %s rebuild in phase mode counts the league-phase games as well', async (scope) => {
    vi.mocked(resolveRatingStorageMode).mockResolvedValue('phase');
    vi.mocked(listPhaseGamesForAggregateRebuild)
      .mockResolvedValueOnce([{ game_id: 'pg1', phase_id: 'ph1', season_id: 's1', exclude_all_time: false, live_increment_job: false }])
      .mockResolvedValueOnce([]);
    vi.mocked(listGamesForAggregateRebuild)
      .mockResolvedValueOnce([gameRow('g1', 't1', null, false)])
      .mockResolvedValueOnce([]);

    const result = await rebuildAggregatesForScope(scope, scope === 'league' ? 's1' : null);

    expect(result.gamesProcessed).toBe(2);
    expect(getPhaseBattleStatsByGame).toHaveBeenCalledWith('pg1');
    expect(getBattleStatsByGame).toHaveBeenCalledWith('g1');
  });

  it('a tournament rebuild never reads the storage mode (a tournament holds standalone games only)', async () => {
    vi.mocked(listGamesForAggregateRebuild).mockResolvedValueOnce([]);

    await rebuildAggregatesForScope('tournament', 't1');

    expect(resolveRatingStorageMode).not.toHaveBeenCalled();
    expect(listPhaseGamesForAggregateRebuild).not.toHaveBeenCalled();
  });

  it.each(['legacy', 'phase'] as const)('an all_time rebuild in %s mode recomputes the signatures after the recount', async (mode) => {
    vi.mocked(resolveRatingStorageMode).mockResolvedValue(mode);
    const order: string[] = [];
    vi.mocked(updateAggregatesForScope).mockImplementation(async () => { order.push('recount'); });
    vi.mocked(recomputeAllSignatures).mockImplementation(async () => { order.push('signatures'); return 2; });
    vi.mocked(listGamesForAggregateRebuild).mockResolvedValueOnce([gameRow('g1', 't1', null, false)]).mockResolvedValueOnce([]);
    vi.mocked(listPhaseGamesForAggregateRebuild).mockResolvedValue([]);

    const result = await rebuildAggregatesForScope('all_time', null);

    expect(order).toEqual(['recount', 'signatures']);
    expect(result.signaturesRecomputed).toBe(2);
  });

  it('a failed signature recompute does not fail the committed rebuild: it is logged and reported with its own code', async () => {
    vi.mocked(listGamesForAggregateRebuild).mockResolvedValueOnce([gameRow('g1', 't1', null, false)]).mockResolvedValueOnce([]);
    vi.mocked(recomputeAllSignatures).mockRejectedValue(new Error('candidate read failed'));

    const result = await rebuildAggregatesForScope('all_time', null);

    expect(result).toMatchObject({ gamesProcessed: 1, signaturesRecomputed: 0, signatureRecomputeError: 'signature_recompute_failed' });
    expect(result.signaturesFailed).toBeUndefined();
    expect(logger.error).toHaveBeenCalledWith('aggregate-rebuild', expect.any(String), expect.objectContaining({ code: 'signature_recompute_failed' }));
  });

  it('a partly failed signature recompute reports how many players were recomputed and how many failed', async () => {
    vi.mocked(listGamesForAggregateRebuild).mockResolvedValueOnce([]);
    vi.mocked(recomputeAllSignatures).mockRejectedValue(new SignatureRecomputeError(4, ['p9']));

    const result = await rebuildAggregatesForScope('all_time', null);

    expect(result).toMatchObject({ signaturesRecomputed: 4, signaturesFailed: 1, signatureRecomputeError: 'signature_recompute_failed' });
  });

  it.each([['league', 's1'], ['tournament', 't1']] as const)('a %s rebuild leaves the signatures alone', async (scope, id) => {
    vi.mocked(listGamesForAggregateRebuild).mockResolvedValue([]);

    await rebuildAggregatesForScope(scope, id);

    expect(recomputeAllSignatures).not.toHaveBeenCalled();
  });
});

describe('drainPendingAggregateJobs', () => {
  const pending = (n: number) => ({ pending: n, processing: 0, completed: 0, failed: 0, cancelled: 0 });

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(processAggregateJobs).mockResolvedValue({ processed: 1, failed: 0, reclaimed: 0 });
  });

  it('runs rounds until nothing is pending', async () => {
    vi.mocked(getAggregateJobStats)
      .mockResolvedValueOnce(pending(2)) // before round 1
      .mockResolvedValueOnce(pending(1)) // after round 1
      .mockResolvedValueOnce(pending(1)) // before round 2
      .mockResolvedValueOnce(pending(0)) // after round 2
      .mockResolvedValue(pending(0));

    const result = await drainPendingAggregateJobs({ batchSize: 1 });

    expect(processAggregateJobs).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ rounds: 2, processed: 2 });
  });

  it('starts no round once the deadline has passed and leaves the rest to the cron', async () => {
    vi.mocked(getAggregateJobStats).mockResolvedValue(pending(40));

    const result = await drainPendingAggregateJobs({ deadline: Date.now() - 1 });

    expect(processAggregateJobs).not.toHaveBeenCalled();
    expect(result).toMatchObject({ rounds: 0, statsAfter: pending(40) });
  });
});
