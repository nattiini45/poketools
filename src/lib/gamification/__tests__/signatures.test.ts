import { describe, it, expect, vi, beforeEach } from 'vitest';

// ─── Mocks (before imports) ─────────────────────────────────────────

vi.mock('@/lib/supabase/queries/aggregates', () => ({
  getAllTimePlayerAggregates: vi.fn(),
  listAllTimePlayerIdsInLineUpAtLeast: vi.fn(),
}));

vi.mock('@/lib/pack-extensions/signature-providers', () => ({
  loadSignatureSupplement: vi.fn(),
  listSignatureSupplementPlayers: vi.fn(),
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() }, serializeError: (err: unknown) => ({ message: String(err) }) }));

vi.mock('@/lib/supabase/queries/signatures', () => ({
  getPlayerSignatures: vi.fn(),
  listPlayerIdsWithSignatures: vi.fn(),
  upsertPlayerSignatures: vi.fn(),
}));

import { recomputeAllSignatures, SignatureRecomputeError, updateSignatures } from '../signatures';
import { logger } from '@/lib/logger';
import { getAllTimePlayerAggregates, listAllTimePlayerIdsInLineUpAtLeast } from '@/lib/supabase/queries/aggregates';
import { listSignatureSupplementPlayers, loadSignatureSupplement } from '@/lib/pack-extensions/signature-providers';
import { getPlayerSignatures, listPlayerIdsWithSignatures, upsertPlayerSignatures } from '@/lib/supabase/queries/signatures';
import { SIGNATURE_THRESHOLDS } from '@/types/signature';

beforeEach(() => {
  vi.clearAllMocks();
  // The example pack: no supplementary appearances.
  vi.mocked(loadSignatureSupplement).mockResolvedValue(null);
  vi.mocked(listSignatureSupplementPlayers).mockResolvedValue([]);
});

// ─── Helpers ────────────────────────────────────────────────────────

function makeAggregate(overrides: Record<string, unknown> = {}) {
  return {
    id: 'agg-1',
    player_id: 'player-1',
    scope_type: 'tournament' as const,
    scope_id: 't1',
    pokemon_name: 'Pikachu',
    total_appearances: 15,
    total_brought: 15,
    total_led: 0,
    total_kos_dealt: 30,
    total_koed: 5,
    total_wins: 10,
    total_games: 15,
    move_counts: {},
    last_updated: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}

// ─── updateSignatures ───────────────────────────────────────────────

describe('updateSignatures', () => {
  it('returns empty signatures when no pokemon meet the minimum threshold', async () => {
    vi.mocked(getAllTimePlayerAggregates).mockResolvedValue([
      makeAggregate({ pokemon_name: 'Pikachu', total_appearances: 5 }), // Below 10
    ]);

    vi.mocked(getPlayerSignatures).mockResolvedValue(null);
    vi.mocked(upsertPlayerSignatures).mockResolvedValue({ signatures: [] } as never as never as never);

    const result = await updateSignatures('player-1');
    expect(result).toEqual([]);
    expect(upsertPlayerSignatures).toHaveBeenCalledWith('player-1', [], null);
  });

  it('assigns slot 1 when pokemon meets first threshold (10 games)', async () => {
    vi.mocked(getAllTimePlayerAggregates).mockResolvedValue([
      makeAggregate({ pokemon_name: 'Pikachu', total_wins: 8, total_games: 12, total_kos_dealt: 20, player_id: 'p1', id: 'agg-1', scope_type: 'tournament' as const, scope_id: 't1', total_appearances: 12, total_led: 0, total_koed: 0, move_counts: {}, last_updated: '2024-01-01T00:00:00Z' }),
    ]);

    vi.mocked(getPlayerSignatures).mockResolvedValue(null);
    vi.mocked(upsertPlayerSignatures).mockImplementation(
      async (_pid, sigs) => ({ signatures: sigs } as ReturnType<typeof upsertPlayerSignatures> extends Promise<infer T> ? T : never)
    );

    const result = await updateSignatures('player-1');

    expect(result).toHaveLength(1);
    expect(result[0].pokemon_name).toBe('Pikachu');
    expect(result[0].slot_number).toBe(1);
    expect(result[0].games_played).toBe(12);
    expect(result[0].total_kos).toBe(20);
    // win_rate = 8/12 = 0.6667
    expect(result[0].win_rate).toBeCloseTo(0.6667, 3);
  });

  it('assigns multiple slots based on thresholds', async () => {
    // Thresholds: slot 1 = 10, slot 2 = 15, slot 3 = 20
    // Each candidate at index N must meet SIGNATURE_THRESHOLDS[N]
    vi.mocked(getAllTimePlayerAggregates).mockResolvedValue([
      makeAggregate({ pokemon_name: 'Pikachu', total_wins: 20, total_games: 30, total_kos_dealt: 60, player_id: 'p1', id: 'agg-1', scope_type: 'tournament' as const, scope_id: 't1', total_appearances: 30, total_led: 0, total_koed: 0, move_counts: {}, last_updated: '2024-01-01T00:00:00Z' }),
      makeAggregate({ pokemon_name: 'Charizard', total_wins: 15, total_games: 25, total_kos_dealt: 40, player_id: 'p1', id: 'agg-1', scope_type: 'tournament' as const, scope_id: 't1', total_appearances: 25, total_led: 0, total_koed: 0, move_counts: {}, last_updated: '2024-01-01T00:00:00Z' }),
      makeAggregate({ pokemon_name: 'Blastoise', total_wins: 12, total_games: 22, total_kos_dealt: 30, player_id: 'p1', id: 'agg-1', scope_type: 'tournament' as const, scope_id: 't1', total_appearances: 22, total_led: 0, total_koed: 0, move_counts: {}, last_updated: '2024-01-01T00:00:00Z' }),
    ]);

    vi.mocked(getPlayerSignatures).mockResolvedValue(null);
    vi.mocked(upsertPlayerSignatures).mockImplementation(
      async (_pid, sigs) => ({ signatures: sigs } as ReturnType<typeof upsertPlayerSignatures> extends Promise<infer T> ? T : never)
    );

    const result = await updateSignatures('player-1');

    // Pikachu(30) >= slot1(10), Charizard(25) >= slot2(15), Blastoise(22) >= slot3(20)
    expect(result).toHaveLength(3);
    expect(result[0].pokemon_name).toBe('Pikachu');
    expect(result[0].slot_number).toBe(1);
    expect(result[1].pokemon_name).toBe('Charizard');
    expect(result[1].slot_number).toBe(2);
    expect(result[2].pokemon_name).toBe('Blastoise');
    expect(result[2].slot_number).toBe(3);
  });

  it('skips slots where candidate does not meet the threshold', async () => {
    // Only 1 pokemon, meets threshold 1 (10) but not threshold 2 (15)
    vi.mocked(getAllTimePlayerAggregates).mockResolvedValue([
      makeAggregate({ pokemon_name: 'Pikachu', total_appearances: 12 }),
    ]);

    vi.mocked(getPlayerSignatures).mockResolvedValue(null);
    vi.mocked(upsertPlayerSignatures).mockImplementation(
      async (_pid, sigs) => ({ signatures: sigs } as ReturnType<typeof upsertPlayerSignatures> extends Promise<infer T> ? T : never)
    );

    const result = await updateSignatures('player-1');

    expect(result).toHaveLength(1);
    expect(result[0].slot_number).toBe(1);
  });

  it('preserves unlocked_at for unchanged pokemon in existing slots', async () => {
    const existingDate = '2024-06-01T00:00:00.000Z';

    vi.mocked(getAllTimePlayerAggregates).mockResolvedValue([
      makeAggregate({ pokemon_name: 'Pikachu', total_appearances: 12 }),
    ]);

    vi.mocked(getPlayerSignatures).mockResolvedValue({
      id: 'sig-1',
      player_id: 'player-1',
      signatures: [
        {
          pokemon_name: 'Pikachu',
          games_played: 10,
          win_rate: 0.6,
          total_kos: 15,
          slot_number: 1,
          unlocked_at: existingDate,
        },
      ],
      supplemented_signatures: null,
      updated_at: '2024-06-01',
    });

    vi.mocked(upsertPlayerSignatures).mockImplementation(
      async (_pid, sigs) => ({ signatures: sigs } as ReturnType<typeof upsertPlayerSignatures> extends Promise<infer T> ? T : never)
    );

    const result = await updateSignatures('player-1');

    expect(result[0].unlocked_at).toBe(existingDate);
  });

  it('updates unlocked_at when pokemon changes in a slot', async () => {
    vi.mocked(getAllTimePlayerAggregates).mockResolvedValue([
      makeAggregate({ pokemon_name: 'Charizard', total_appearances: 20 }),
    ]);

    vi.mocked(getPlayerSignatures).mockResolvedValue({
      id: 'sig-1',
      player_id: 'player-1',
      signatures: [
        {
          pokemon_name: 'Pikachu',
          games_played: 10,
          win_rate: 0.6,
          total_kos: 15,
          slot_number: 1,
          unlocked_at: '2024-01-01T00:00:00.000Z',
        },
      ],
      supplemented_signatures: null,
      updated_at: '2024-01-01',
    });

    vi.mocked(upsertPlayerSignatures).mockImplementation(
      async (_pid, sigs) => ({ signatures: sigs } as ReturnType<typeof upsertPlayerSignatures> extends Promise<infer T> ? T : never)
    );

    const result = await updateSignatures('player-1');

    expect(result[0].pokemon_name).toBe('Charizard');
    // unlocked_at should be a new date (not the old one)
    expect(result[0].unlocked_at).not.toBe('2024-01-01T00:00:00.000Z');
  });

  it('sorts candidates by line-up appearances then win_rate', async () => {
    vi.mocked(getAllTimePlayerAggregates).mockResolvedValue([
      makeAggregate({ pokemon_name: 'Blastoise', total_appearances: 15, total_wins: 12, total_games: 15 }),
      makeAggregate({ pokemon_name: 'Pikachu', total_appearances: 15, total_wins: 5, total_games: 15 }),
      makeAggregate({ pokemon_name: 'Charizard', total_appearances: 20, total_wins: 10, total_games: 20 }),
    ]);

    vi.mocked(getPlayerSignatures).mockResolvedValue(null);
    vi.mocked(upsertPlayerSignatures).mockImplementation(
      async (_pid, sigs) => ({ signatures: sigs } as ReturnType<typeof upsertPlayerSignatures> extends Promise<infer T> ? T : never)
    );

    const result = await updateSignatures('player-1');

    // Charizard(20) first, then Blastoise(15, higher win rate) before Pikachu(15, lower win rate)
    expect(result[0].pokemon_name).toBe('Charizard');
    expect(result[1].pokemon_name).toBe('Blastoise');
  });

  it('computes win_rate as 0 when total_games is 0', async () => {
    vi.mocked(getAllTimePlayerAggregates).mockResolvedValue([
      makeAggregate({ pokemon_name: 'Pikachu', total_appearances: 10, total_wins: 0, total_games: 0 }),
    ]);

    vi.mocked(getPlayerSignatures).mockResolvedValue(null);
    vi.mocked(upsertPlayerSignatures).mockImplementation(
      async (_pid, sigs) => ({ signatures: sigs } as ReturnType<typeof upsertPlayerSignatures> extends Promise<infer T> ? T : never)
    );

    const result = await updateSignatures('player-1');

    expect(result[0].win_rate).toBe(0);
  });

  it('verifies SIGNATURE_THRESHOLDS has 6 entries', () => {
    expect(SIGNATURE_THRESHOLDS).toHaveLength(6);
    expect(SIGNATURE_THRESHOLDS[0]).toBe(10);
    expect(SIGNATURE_THRESHOLDS[5]).toBe(50);
  });
});

// ─── Line-up basis and the supplemented set ─────────────────────────

function echoUpsert() {
  vi.mocked(upsertPlayerSignatures).mockImplementation(async (playerId, signatures, supplemented) => ({
    id: 'row', player_id: playerId, signatures, supplemented_signatures: supplemented, updated_at: '2026-01-01T00:00:00Z',
  }));
}

describe('updateSignatures: line-up basis', () => {
  it('counts the games a Pokémon was in the line-up, not only the games it switched in', async () => {
    vi.mocked(getAllTimePlayerAggregates).mockResolvedValue([
      makeAggregate({ pokemon_name: 'Ferrothorn', total_appearances: 12, total_brought: 3, total_games: 12, total_wins: 6 }),
    ]);
    vi.mocked(getPlayerSignatures).mockResolvedValue(null);
    echoUpsert();

    const result = await updateSignatures('player-1');

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ pokemon_name: 'Ferrothorn', games_played: 12, slot_number: 1, win_rate: 0.5 });
  });

  it('ranks by line-up appearances, not by switch-ins', async () => {
    vi.mocked(getAllTimePlayerAggregates).mockResolvedValue([
      makeAggregate({ pokemon_name: 'Garchomp', total_appearances: 11, total_brought: 11 }),
      makeAggregate({ pokemon_name: 'Clefable', total_appearances: 18, total_brought: 2 }),
    ]);
    vi.mocked(getPlayerSignatures).mockResolvedValue(null);
    echoUpsert();

    const result = await updateSignatures('player-1');

    expect(result.map((slot) => [slot.slot_number, slot.pokemon_name, slot.games_played])).toEqual([[1, 'Clefable', 18]]);
  });
});

describe('updateSignatures: supplemented set (pack switch)', () => {
  it('stores no supplemented set when the pack has no provider: every viewer sees the live set', async () => {
    vi.mocked(getAllTimePlayerAggregates).mockResolvedValue([makeAggregate({ pokemon_name: 'Pikachu', total_appearances: 12 })]);
    vi.mocked(getPlayerSignatures).mockResolvedValue(null);
    echoUpsert();

    await updateSignatures('player-1');

    expect(loadSignatureSupplement).toHaveBeenCalledWith('player-1');
    const [, live, supplemented] = vi.mocked(upsertPlayerSignatures).mock.calls[0];
    expect(live.map((slot) => slot.pokemon_name)).toEqual(['Pikachu']);
    expect(supplemented).toBeNull();
  });

  it('stores no supplemented set when the pack has no appearances for the player', async () => {
    vi.mocked(loadSignatureSupplement).mockResolvedValue([]);
    vi.mocked(getAllTimePlayerAggregates).mockResolvedValue([makeAggregate({ pokemon_name: 'Pikachu', total_appearances: 12 })]);
    vi.mocked(getPlayerSignatures).mockResolvedValue(null);
    echoUpsert();

    await updateSignatures('player-1');

    expect(vi.mocked(upsertPlayerSignatures).mock.calls[0][2]).toBeNull();
  });

  it('adds the supplementary appearances to the live counts in the supplemented set only', async () => {
    vi.mocked(loadSignatureSupplement).mockResolvedValue([
      { pokemonName: 'Pikachu', appearances: 9 },
      { pokemonName: 'Garchomp', appearances: 16 },
    ]);
    vi.mocked(getAllTimePlayerAggregates).mockResolvedValue([
      makeAggregate({ pokemon_name: 'Pikachu', total_appearances: 8, total_games: 8, total_wins: 6, total_kos_dealt: 7 }),
    ]);
    vi.mocked(getPlayerSignatures).mockResolvedValue(null);
    echoUpsert();

    const live = await updateSignatures('player-1');

    expect(live).toEqual([]);
    const supplemented = vi.mocked(upsertPlayerSignatures).mock.calls[0][2];
    expect(supplemented?.map((slot) => [slot.slot_number, slot.pokemon_name, slot.games_played, slot.win_rate, slot.total_kos])).toEqual([
      [1, 'Pikachu', 17, 0.75, 7],
      [2, 'Garchomp', 16, 0, 0],
    ]);
  });

  it('keeps unlocked_at of a supplemented slot whose Pokémon did not change', async () => {
    const unlocked = '2026-11-01T00:00:00.000Z';
    vi.mocked(loadSignatureSupplement).mockResolvedValue([{ pokemonName: 'Garchomp', appearances: 12 }]);
    vi.mocked(getAllTimePlayerAggregates).mockResolvedValue([]);
    vi.mocked(getPlayerSignatures).mockResolvedValue({
      id: 'sig-1', player_id: 'player-1', signatures: [], updated_at: '2026-11-01',
      supplemented_signatures: [
        { pokemon_name: 'Garchomp', games_played: 11, win_rate: 0, total_kos: 0, slot_number: 1, unlocked_at: unlocked },
      ],
    });
    echoUpsert();

    await updateSignatures('player-1');

    expect(vi.mocked(upsertPlayerSignatures).mock.calls[0][2]?.[0]).toMatchObject({ games_played: 12, unlocked_at: unlocked });
  });

  it('fails the whole write when the supplement read fails (no set built from a partial read)', async () => {
    vi.mocked(loadSignatureSupplement).mockRejectedValue(new Error('archive read failed'));
    vi.mocked(getAllTimePlayerAggregates).mockResolvedValue([makeAggregate({ total_appearances: 12 })]);
    vi.mocked(getPlayerSignatures).mockResolvedValue(null);

    await expect(updateSignatures('player-1')).rejects.toThrow('archive read failed');
    expect(upsertPlayerSignatures).not.toHaveBeenCalled();
  });
});

// ─── recomputeAllSignatures ─────────────────────────────────────────

describe('recomputeAllSignatures', () => {
  it('recomputes every signature holder and every player at the first threshold, each once', async () => {
    vi.mocked(listPlayerIdsWithSignatures).mockResolvedValue(['holder', 'both']);
    vi.mocked(listAllTimePlayerIdsInLineUpAtLeast).mockResolvedValue(['both', 'newcomer']);
    vi.mocked(getAllTimePlayerAggregates).mockResolvedValue([]);
    vi.mocked(getPlayerSignatures).mockResolvedValue(null);
    vi.mocked(upsertPlayerSignatures).mockImplementation(async (playerId, signatures) => ({
      id: `row-${playerId}`, player_id: playerId, signatures, supplemented_signatures: null, updated_at: '2026-01-01T00:00:00Z',
    }));

    await expect(recomputeAllSignatures()).resolves.toBe(3);

    expect(listAllTimePlayerIdsInLineUpAtLeast).toHaveBeenCalledWith(SIGNATURE_THRESHOLDS[0]);
    expect(vi.mocked(upsertPlayerSignatures).mock.calls.map(([playerId]) => playerId)).toEqual(['holder', 'both', 'newcomer']);
  });

  it('a holder whose counts fell below the first threshold ends with no signature', async () => {
    vi.mocked(listPlayerIdsWithSignatures).mockResolvedValue(['holder']);
    vi.mocked(listAllTimePlayerIdsInLineUpAtLeast).mockResolvedValue([]);
    vi.mocked(getAllTimePlayerAggregates).mockResolvedValue([makeAggregate({ total_appearances: SIGNATURE_THRESHOLDS[0] - 1 })]);
    vi.mocked(getPlayerSignatures).mockResolvedValue(null);
    vi.mocked(upsertPlayerSignatures).mockImplementation(async (playerId, signatures) => ({
      id: 'row', player_id: playerId, signatures, supplemented_signatures: null, updated_at: '2026-01-01T00:00:00Z',
    }));

    await recomputeAllSignatures();

    expect(upsertPlayerSignatures).toHaveBeenCalledWith('holder', [], null);
  });
});

describe('recomputeAllSignatures: supplement players', () => {
  it('also visits players the pack has supplementary appearances for', async () => {
    vi.mocked(listPlayerIdsWithSignatures).mockResolvedValue(['holder']);
    vi.mocked(listAllTimePlayerIdsInLineUpAtLeast).mockResolvedValue([]);
    vi.mocked(listSignatureSupplementPlayers).mockResolvedValue(['holder', 'archive-only']);
    vi.mocked(getAllTimePlayerAggregates).mockResolvedValue([]);
    vi.mocked(getPlayerSignatures).mockResolvedValue(null);
    echoUpsert();

    await expect(recomputeAllSignatures()).resolves.toBe(2);

    expect(vi.mocked(upsertPlayerSignatures).mock.calls.map(([playerId]) => playerId)).toEqual(['holder', 'archive-only']);
  });
});

describe('recomputeAllSignatures: a failing player', () => {
  it('recomputes the remaining players, logs the failure, then reports it with the counts', async () => {
    vi.mocked(listPlayerIdsWithSignatures).mockResolvedValue(['first', 'broken', 'last']);
    vi.mocked(listAllTimePlayerIdsInLineUpAtLeast).mockResolvedValue([]);
    vi.mocked(getAllTimePlayerAggregates).mockResolvedValue([]);
    vi.mocked(getPlayerSignatures).mockResolvedValue(null);
    echoUpsert();
    vi.mocked(upsertPlayerSignatures).mockImplementationOnce(async (playerId, signatures) => ({
      id: 'row', player_id: playerId, signatures, supplemented_signatures: null, updated_at: '2026-01-01T00:00:00Z',
    })).mockRejectedValueOnce(new Error('upsert failed'));

    const error = await recomputeAllSignatures().then(() => null, (err: unknown) => err);

    expect(error).toBeInstanceOf(SignatureRecomputeError);
    expect(error).toMatchObject({ recomputed: 2, failedPlayerIds: ['broken'] });
    expect(vi.mocked(upsertPlayerSignatures).mock.calls.map(([playerId]) => playerId)).toEqual(['first', 'broken', 'last']);
    expect(logger.error).toHaveBeenCalledWith('signatures', expect.any(String), expect.objectContaining({
      code: 'signature_recompute_player_failed', playerId: 'broken',
    }));
  });
});
