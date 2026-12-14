/**
 * Signatures count line-up appearances, stored as two sets (docs/gamification.md, "Signature Engine").
 *
 * A game counts for a Pokémon when it was in the player's line-up (one `battle_stats` row per team member), whether it
 * switched in or not. The pack's supplementary line-up appearances go into a second stored set,
 * `player_signatures.supplemented_signatures`, which viewers who include supplementary records see; NULL when the pack
 * has none for the player.
 *
 * Opt-in local-stack suite (`npm run test:db`, or `LOCAL_SIGNATURES_LINE_UP=1`); either storage mode. The pack
 * provider is a stand-in (`vi.mock`); the database, the aggregates and the stored sets are real. Every name is made up.
 */
import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { assertLoopbackUrl, localStackOptIn, requireLocalKey } from '@/test/local-stack';
import { deleteLocalRuleset, insertLocalRuleset } from '@/test/local-rulesets';
import type { Database, Json } from '@/types/database';
import type { SignaturePokemon } from '@/types/signature';

vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }));

const supplement = vi.hoisted(() => ({ rows: null as { pokemonName: string; appearances: number }[] | null }));
vi.mock('@/lib/pack-extensions/signature-providers', () => ({
  loadSignatureSupplement: vi.fn(async () => supplement.rows),
  listSignatureSupplementPlayers: vi.fn(async () => []),
}));

const optedIn = localStackOptIn('LOCAL_SIGNATURES_LINE_UP');

/** Games of the fixture; Ferrothorn is in every line-up but switches in only in the first three. */
const GAMES = 12;
const SWITCHED_IN = 3;

describe.skipIf(!optedIn)('signatures count line-up appearances, live and supplemented', () => {
  const [trainer, rival] = [randomUUID(), randomUUID()];
  const ruleset = randomUUID();
  const cup = randomUUID();
  let client: SupabaseClient<Database>;

  async function stored(playerId: string): Promise<{ signatures: SignaturePokemon[]; supplemented: SignaturePokemon[] | null }> {
    const { data, error } = await client.from('player_signatures')
      .select('signatures, supplemented_signatures').eq('player_id', playerId).single();
    expect(error).toBeNull();
    return {
      signatures: data?.signatures as unknown as SignaturePokemon[],
      supplemented: data?.supplemented_signatures as unknown as SignaturePokemon[] | null,
    };
  }

  beforeAll(async () => {
    assertLoopbackUrl(process.env.NEXT_PUBLIC_SUPABASE_URL, 'NEXT_PUBLIC_SUPABASE_URL');
    client = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, requireLocalKey('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
    expect((await insertLocalRuleset(client, { id: ruleset, name: 'Line-up fixture' })).error).toBeNull();
    expect((await client.from('players').insert([trainer, rival].map((id, index) => ({ id, name: `Line-up fixture ${index}`, is_guest: true })))).error).toBeNull();
    expect((await client.from('tournaments').insert({ id: cup, name: 'Line-up fixture cup', bracket_type: 'round_robin', ruleset_id: ruleset })).error).toBeNull();
    for (let index = 0; index < GAMES; index++) {
      const round = randomUUID();
      const match = randomUUID();
      const game = randomUUID();
      expect((await client.from('rounds').insert({ id: round, tournament_id: cup, name: `Round ${index + 1}`, round_number: index + 1, best_of: 1 })).error).toBeNull();
      expect((await client.from('matches').insert({ id: match, tournament_id: cup, round_id: round, player_1_id: trainer, player_2_id: rival, winner_id: trainer, status: 'completed' })).error).toBeNull();
      expect((await client.from('games').insert({ id: game, match_id: match, game_number: 1, winner_id: trainer, source: 'ps_replay', parsed: true })).error).toBeNull();
      expect((await client.from('battle_stats').insert([
        { game_id: game, player_id: trainer, pokemon_name: 'Ferrothorn', was_brought: index < SWITCHED_IN, kos_dealt: 0, match_won: true },
        { game_id: game, player_id: rival, pokemon_name: 'Corviknight', was_brought: true, kos_dealt: 1, match_won: false },
      ])).error).toBeNull();
    }
    const { rebuildAggregatesForScope } = await import('@/lib/match/aggregate-rebuild');
    await rebuildAggregatesForScope('all_time', null);
  }, 180_000);

  afterAll(async () => {
    if (!client) return;
    await client.from('tournaments').delete().eq('id', cup);
    await client.from('player_aggregates').delete().in('player_id', [trainer, rival]);
    await client.from('players').delete().in('id', [trainer, rival]);
    await deleteLocalRuleset(client, ruleset);
  }, 120_000);

  it('a Pokémon in every line-up holds a slot although it switched in only three times', async () => {
    const { data } = await client.from('player_aggregates').select('total_appearances, total_brought')
      .eq('scope_type', 'all_time').is('scope_id', null).eq('player_id', trainer).eq('pokemon_name', 'Ferrothorn').single();
    expect(data).toEqual({ total_appearances: GAMES, total_brought: SWITCHED_IN });

    const { updateSignatures } = await import('@/lib/gamification/signatures');
    supplement.rows = null;
    await updateSignatures(trainer);

    const sets = await stored(trainer);
    expect(sets.signatures).toEqual([expect.objectContaining({ pokemon_name: 'Ferrothorn', slot_number: 1, games_played: GAMES })]);
    expect(sets.supplemented).toBeNull();
  }, 60_000);

  it('stores the supplementary appearances in the second set only', async () => {
    const { updateSignatures } = await import('@/lib/gamification/signatures');
    supplement.rows = [{ pokemonName: 'Ferrothorn', appearances: 5 }, { pokemonName: 'Garchomp', appearances: 16 }];
    await updateSignatures(trainer);

    const sets = await stored(trainer);
    expect(sets.signatures).toEqual([expect.objectContaining({ pokemon_name: 'Ferrothorn', games_played: GAMES })]);
    expect(sets.supplemented).toEqual([
      expect.objectContaining({ pokemon_name: 'Ferrothorn', slot_number: 1, games_played: GAMES + 5 }),
      expect.objectContaining({ pokemon_name: 'Garchomp', slot_number: 2, games_played: 16, win_rate: 0, total_kos: 0 }),
    ]);

    supplement.rows = [];
    await updateSignatures(trainer);
    expect((await stored(trainer)).supplemented).toBeNull();
  }, 60_000);

  it('the column holds an array or NULL, nothing else', async () => {
    const { error } = await client.from('player_signatures')
      .update({ supplemented_signatures: { slot: 1 } as unknown as Json }).eq('player_id', trainer);
    expect(error?.code).toBe('23514');
  });
});
