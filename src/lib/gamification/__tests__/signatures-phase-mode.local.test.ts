/**
 * Signatures in storage mode `phase` (docs/gamification.md, "Signature Engine").
 *
 * Signatures read the all_time player aggregates, which count a player's league-phase games (`phase_games`) and
 * standalone games (`games`) together. Two gaps let league games drop out of them:
 *
 * - an all_time rebuild through the standalone-only path (`rebuildAggregatesForScope`, what the admin route
 *   `POST /api/admin/aggregates` runs) cleared all_time and replayed `games` alone;
 * - no rebuild recomputed `player_signatures`, so a rebuild left every player's signatures as they were until that
 *   player's next completed match.
 *
 * Opt-in local-stack suite (`npm run test:db`, phase pass; or `LOCAL_SIGNATURES_PHASE_MODE=1`). Needs a stack in
 * phase mode; never change a shared or hosted stack for it. Every name is made up.
 */
import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { assertLoopbackUrl, localStackOptIn, requireLocalKey } from '@/test/local-stack';
import { deleteLocalRuleset, insertLocalRuleset } from '@/test/local-rulesets';
import type { Database } from '@/types/database';
import type { SignaturePokemon } from '@/types/signature';

vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }));

const optedIn = localStackOptIn('LOCAL_SIGNATURES_PHASE_MODE');

const LEAGUE_GAMES = 8;
const STANDALONE_GAMES = 2;

describe.skipIf(!optedIn)('signatures count league-phase games in phase mode', () => {
  const [trainer, rival] = [randomUUID(), randomUUID()];
  const ruleset = randomUUID();
  const league = { season: randomUUID(), phase: randomUUID() };
  const cup = randomUUID();
  let client: SupabaseClient<Database>;

  async function allTimeBrought(playerId: string, pokemon: string): Promise<number | null> {
    const { data, error } = await client.from('player_aggregates').select('total_brought')
      .eq('scope_type', 'all_time').is('scope_id', null).eq('player_id', playerId).eq('pokemon_name', pokemon).maybeSingle();
    expect(error).toBeNull();
    return data?.total_brought ?? null;
  }

  async function signatures(playerId: string): Promise<SignaturePokemon[]> {
    const { data, error } = await client.from('player_signatures').select('signatures').eq('player_id', playerId).maybeSingle();
    expect(error).toBeNull();
    return (data?.signatures ?? []) as unknown as SignaturePokemon[];
  }

  const stat = (gameId: string, playerId: string, pokemon: string, won: boolean) => ({
    game_id: gameId, player_id: playerId, pokemon_name: pokemon, was_brought: true, kos_dealt: 1, match_won: won,
  });

  beforeAll(async () => {
    assertLoopbackUrl(process.env.NEXT_PUBLIC_SUPABASE_URL, 'NEXT_PUBLIC_SUPABASE_URL');
    process.env.READ_PHASE_STORAGE_STATE = 'true';
    client = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, requireLocalKey('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
    expect((await client.from('phase_storage_state').select('mode').single()).data?.mode).toBe('phase');
    expect((await insertLocalRuleset(client, { id: ruleset, name: 'Signature fixture' })).error).toBeNull();
    expect((await client.from('players').insert([trainer, rival].map((id, index) => ({ id, name: `Signature fixture ${index}`, is_guest: true })))).error).toBeNull();

    expect((await client.from('seasons').insert({ id: league.season, name: 'Signature fixture league', format_type: 'singles', ruleset_id: ruleset })).error).toBeNull();
    expect((await client.from('league_phases').insert({ id: league.phase, season_id: league.season, name: 'Signature fixture phase', bracket_type: 'round_robin', ruleset_id: ruleset })).error).toBeNull();
    expect((await client.from('season_participants').insert([trainer, rival].map((player_id) => ({ season_id: league.season, player_id })))).error).toBeNull();
    expect((await client.from('tournaments').insert({ id: cup, name: 'Signature fixture cup', bracket_type: 'round_robin', ruleset_id: ruleset })).error).toBeNull();

    // League phase: one completed match per round, one game each, the trainer brings Garchomp every time.
    for (let index = 0; index < LEAGUE_GAMES; index++) {
      const round = randomUUID();
      const match = randomUUID();
      const game = randomUUID();
      expect((await client.from('phase_rounds').insert({ id: round, phase_id: league.phase, name: `Round ${index + 1}`, round_number: index + 1, best_of: 1 })).error).toBeNull();
      expect((await client.from('phase_matches').insert({ id: match, phase_id: league.phase, round_id: round, player_1_id: trainer, player_2_id: rival, winner_id: trainer, status: 'completed' })).error).toBeNull();
      expect((await client.from('phase_games').insert({ id: game, match_id: match, game_number: 1, winner_id: trainer, source: 'ps_replay', parsed: true })).error).toBeNull();
      expect((await client.from('phase_battle_stats').insert([stat(game, trainer, 'Garchomp', true), stat(game, rival, 'Corviknight', false)])).error).toBeNull();
    }
    // Standalone tournament: the same Pokémon in two more games.
    for (let index = 0; index < STANDALONE_GAMES; index++) {
      const round = randomUUID();
      const match = randomUUID();
      const game = randomUUID();
      expect((await client.from('rounds').insert({ id: round, tournament_id: cup, name: `Round ${index + 1}`, round_number: index + 1, best_of: 1 })).error).toBeNull();
      expect((await client.from('matches').insert({ id: match, tournament_id: cup, round_id: round, player_1_id: trainer, player_2_id: rival, winner_id: trainer, status: 'completed' })).error).toBeNull();
      expect((await client.from('games').insert({ id: game, match_id: match, game_number: 1, winner_id: trainer, source: 'ps_replay', parsed: true })).error).toBeNull();
      expect((await client.from('battle_stats').insert([stat(game, trainer, 'Garchomp', true), stat(game, rival, 'Corviknight', false)])).error).toBeNull();
    }
  }, 120_000);

  afterAll(async () => {
    if (!client) return;
    await client.from('league_phases').delete().eq('season_id', league.season);
    await client.from('seasons').delete().eq('id', league.season);
    await client.from('tournaments').delete().eq('id', cup);
    await client.from('player_aggregates').delete().in('player_id', [trainer, rival]);
    await client.from('players').delete().in('id', [trainer, rival]);
    await deleteLocalRuleset(client, ruleset);
  }, 120_000);

  it('an admin all_time rebuild counts the league-phase games and recomputes the signatures', async () => {
    const { rebuildAggregatesForScope } = await import('@/lib/match/aggregate-rebuild');
    await rebuildAggregatesForScope('all_time', null);

    expect(await allTimeBrought(trainer, 'Garchomp')).toBe(LEAGUE_GAMES + STANDALONE_GAMES);
    expect(await signatures(trainer)).toEqual([
      expect.objectContaining({ pokemon_name: 'Garchomp', slot_number: 1, games_played: LEAGUE_GAMES + STANDALONE_GAMES }),
    ]);
    expect(await signatures(rival)).toEqual([
      expect.objectContaining({ pokemon_name: 'Corviknight', slot_number: 1, games_played: LEAGUE_GAMES + STANDALONE_GAMES }),
    ]);
  }, 120_000);

  it('a league delete rebuild leaves every signature matching the rebuilt all_time counts', async () => {
    const stale: SignaturePokemon = {
      pokemon_name: 'Garchomp', games_played: 99, win_rate: 1, total_kos: 99, slot_number: 1, unlocked_at: '2026-01-01T00:00:00.000Z',
    };
    expect((await client.from('player_signatures').upsert({ player_id: trainer, signatures: [stale] as unknown as Database['public']['Tables']['player_signatures']['Insert']['signatures'] }, { onConflict: 'player_id' })).error).toBeNull();

    const { rebuildAfterSeasonDelete } = await import('@/lib/reconcile/entity-delete-rebuild');
    await rebuildAfterSeasonDelete({ seasonId: randomUUID(), playerIds: [], phaseIds: [] });

    expect(await allTimeBrought(trainer, 'Garchomp')).toBe(LEAGUE_GAMES + STANDALONE_GAMES);
    expect(await signatures(trainer)).toEqual([
      expect.objectContaining({ pokemon_name: 'Garchomp', games_played: LEAGUE_GAMES + STANDALONE_GAMES, unlocked_at: stale.unlocked_at }),
    ]);
  }, 120_000);
});
