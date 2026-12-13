/**
 * The 2026-11-28 counter reset, replayed on a disposable phase-mode stack (docs/rating.md, "Storage mode").
 *
 * A player with league-phase history (`phase_matches`) and standalone history (`matches`) has one player_ratings row
 * over both. The rebuilds after a league delete or restore, a standalone tournament delete, a test-league flag change
 * and a reconcile repair used to replay through the legacy storage, which reads `matches` alone: the league delete
 * reset the player to his standalone matches (counters, rating and peak). Each caller below must leave the record
 * exactly as a replay of both streams wrote it, and the legacy replay itself must refuse.
 *
 * Opt-in local-stack suite (`npm run test:db`, phase pass; or `LOCAL_RATING_STORAGE_MODE=1`). Needs a stack in phase
 * mode; never change a shared or hosted stack for it.
 */
import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { assertLoopbackUrl, localStackOptIn, requireLocalKey } from '@/test/local-stack';
import { deleteLocalRuleset, insertLocalRuleset } from '@/test/local-rulesets';
import type { Database } from '@/types/database';

vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }));

const optedIn = localStackOptIn('LOCAL_RATING_STORAGE_MODE');

type RatingRecord = { player_id: string; rating: number; peak_rating: number; wins: number; losses: number; draws: number };

describe.skipIf(!optedIn)('rating rebuilds keep both match streams in phase mode (the 2026-11-28 reset)', () => {
  const [owner, rival, other, guest, admin] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const rated = [owner, rival, other];
  const ruleset = randomUUID();
  const kept = { season: randomUUID(), phase: randomUUID() };
  const standalone = { tournament: randomUUID() };
  const seasons: string[] = [kept.season];
  const tournaments: string[] = [standalone.tournament];
  let client: SupabaseClient<Database>;
  let baseline: RatingRecord[];

  async function records(): Promise<RatingRecord[]> {
    const { data, error } = await client.from('player_ratings').select('player_id, rating, peak_rating, wins, losses, draws').in('player_id', rated).order('player_id');
    expect(error).toBeNull();
    return (data ?? []).map((row) => ({ ...row, rating: Number(row.rating), peak_rating: Number(row.peak_rating) }));
  }

  /** wins + losses + draws of each row equals that player's history rows in both tables. */
  async function expectCountersMatchHistory() {
    for (const row of await records()) {
      const [legacy, phase] = await Promise.all([
        client.from('rating_history').select('id', { count: 'exact', head: true }).eq('player_id', row.player_id),
        client.from('phase_rating_history').select('id', { count: 'exact', head: true }).eq('player_id', row.player_id),
      ]);
      expect(row.wins + row.losses + row.draws).toBe((legacy.count ?? 0) + (phase.count ?? 0));
    }
  }

  async function phaseLeague(name: string, isTest: boolean, roster: string[]) {
    const league = { season: randomUUID(), phase: randomUUID(), round: randomUUID() };
    expect((await client.from('seasons').insert({ id: league.season, name, format_type: 'singles', ruleset_id: ruleset, is_test_season: isTest })).error).toBeNull();
    seasons.push(league.season);
    expect((await client.from('league_phases').insert({ id: league.phase, season_id: league.season, name: `${name} phase`, bracket_type: 'round_robin', ruleset_id: ruleset })).error).toBeNull();
    expect((await client.from('phase_rounds').insert({ id: league.round, phase_id: league.phase, name: 'Round 1', round_number: 1, best_of: 3 })).error).toBeNull();
    expect((await client.from('season_participants').insert(roster.map((player_id) => ({ season_id: league.season, player_id })))).error).toBeNull();
    return league;
  }

  beforeAll(async () => {
    assertLoopbackUrl(process.env.NEXT_PUBLIC_SUPABASE_URL, 'NEXT_PUBLIC_SUPABASE_URL');
    process.env.READ_PHASE_STORAGE_STATE = 'true';
    client = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, requireLocalKey('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
    expect((await client.from('phase_storage_state').select('mode').single()).data?.mode).toBe('phase');
    expect((await insertLocalRuleset(client, { id: ruleset, name: 'Storage mode fixture' })).error).toBeNull();
    expect((await client.from('players').insert([owner, rival, other, guest, admin].map((id, index) => ({ id, name: `Storage mode fixture ${index}`, is_guest: true })))).error).toBeNull();

    expect((await client.from('tournaments').insert({ id: standalone.tournament, name: 'Storage mode cup', bracket_type: 'round_robin', ruleset_id: ruleset })).error).toBeNull();
    expect((await client.from('seasons').insert({ id: kept.season, name: 'Storage mode league', format_type: 'singles', ruleset_id: ruleset })).error).toBeNull();
    expect((await client.from('league_phases').insert({ id: kept.phase, season_id: kept.season, name: 'Storage mode phase', bracket_type: 'round_robin', ruleset_id: ruleset })).error).toBeNull();
    expect((await client.from('season_participants').insert(rated.map((player_id) => ({ season_id: kept.season, player_id })))).error).toBeNull();

    const completed = (p1: string, p2: string, winner: string, day: number) => ({
      player_1_id: p1, player_2_id: p2, winner_id: winner, status: 'completed' as const,
      created_at: `2026-01-${String(day).padStart(2, '0')}T10:00:00Z`, date_played: `2026-01-${String(day).padStart(2, '0')}T12:00:00Z`,
    });
    const phaseRows = [
      completed(owner, rival, owner, 3), completed(owner, other, owner, 5), completed(rival, owner, rival, 9),
      completed(owner, other, owner, 12), completed(rival, other, other, 14), completed(owner, rival, owner, 20),
    ].map((row) => ({ ...row, id: randomUUID(), phase_id: kept.phase, round_id: randomUUID() }));
    expect((await client.from('phase_rounds').insert(phaseRows.map((row, index) => ({ id: row.round_id, phase_id: kept.phase, name: `Round ${index + 1}`, round_number: index + 1, best_of: 3 })))).error).toBeNull();
    expect((await client.from('phase_matches').insert(phaseRows)).error).toBeNull();
    const standaloneRows = [completed(owner, rival, rival, 25), completed(owner, other, other, 27)]
      .map((row) => ({ ...row, id: randomUUID(), tournament_id: standalone.tournament, round_id: randomUUID() }));
    expect((await client.from('rounds').insert(standaloneRows.map((row, index) => ({ id: row.round_id, tournament_id: standalone.tournament, name: `Round ${index + 1}`, round_number: index + 1, best_of: 3 })))).error).toBeNull();
    expect((await client.from('matches').insert(standaloneRows)).error).toBeNull();

    // Rate both streams the way the app does in phase mode, then settle them: the stored rows are a replay of both.
    const { createMixedTestLeagueRatingRebuilder } = await import('@/lib/league-phase/test-league-rating-rebuild');
    const settled = await createMixedTestLeagueRatingRebuilder().rebuildRatingsSettled(rated);
    expect(settled.settled).toBe(true);
    baseline = await records();
    const ownerRow = baseline.find((row) => row.player_id === owner)!;
    expect(ownerRow.wins + ownerRow.losses + ownerRow.draws).toBe(7);
    expect(ownerRow.peak_rating).toBeGreaterThan(1500);
    await expectCountersMatchHistory();
  }, 120_000);

  afterAll(async () => {
    if (!client) return;
    await client.from('league_trash').delete().in('season_id', seasons);
    await client.from('league_phases').delete().in('season_id', seasons);
    await client.from('seasons').delete().in('id', seasons);
    await client.from('tournaments').delete().in('id', tournaments);
    await client.from('players').delete().in('id', [owner, rival, other, guest, admin]);
    await deleteLocalRuleset(client, ruleset);
  }, 120_000);

  it('a deleted test league leaves its players every counter, the rating and the peak (league delete rebuild)', async () => {
    const doomed = await phaseLeague('Storage mode test league', true, [owner, other, guest]);
    const { trashLeague, finishLeagueDeleteRebuild } = await import('@/lib/league-trash/service');
    const trashed = await trashLeague(doomed.season, admin);
    expect(trashed.player_ids).toEqual(expect.arrayContaining([owner, other, guest]));
    const outcome = await finishLeagueDeleteRebuild({ trashId: trashed.trash_id, seasonId: doomed.season, playerIds: trashed.player_ids, phaseIds: trashed.phase_ids });
    expect(outcome.warning).toBeNull();
    expect(await records()).toEqual(baseline);
    await expectCountersMatchHistory();

    // ... and so does restoring it.
    const { restoreLeague, finishLeagueRestoreRebuild } = await import('@/lib/league-trash/service');
    const restored = await restoreLeague(trashed.trash_id);
    const restoreOutcome = await finishLeagueRestoreRebuild({ seasonId: restored.season_id, playerIds: restored.player_ids });
    expect(restoreOutcome.warning).toBeNull();
    expect(await records()).toEqual(baseline);
  }, 120_000);

  it('a deleted standalone tournament leaves the league history in the record (tournament delete rebuild)', async () => {
    const empty = randomUUID();
    expect((await client.from('tournaments').insert({ id: empty, name: 'Storage mode empty cup', bracket_type: 'round_robin', ruleset_id: ruleset })).error).toBeNull();
    expect((await client.from('tournaments').delete().eq('id', empty)).error).toBeNull();
    const { rebuildAfterTournamentDelete } = await import('@/lib/reconcile/entity-delete-rebuild');
    await rebuildAfterTournamentDelete({ tournamentId: empty, seasonId: null, playerIds: [owner] });
    expect(await records()).toEqual(baseline);
  }, 120_000);

  it('a reconcile repair of the league reports no mismatch and changes nothing', async () => {
    const { reconcileSeasonDerivedData } = await import('@/lib/reconcile/reconcile-season');
    const dryRun = await reconcileSeasonDerivedData(kept.season, { repair: false });
    expect(dryRun.ratings.mismatches).toEqual([]);
    await reconcileSeasonDerivedData(kept.season, { repair: true });
    expect(await records()).toEqual(baseline);
  }, 120_000);

  it('a test-league flag takes the league phase matches out of the record and back in', async () => {
    const { rebuildRatingsAfterTestFlagChange } = await import('@/lib/rating/test-league-rebuild');
    expect((await client.from('seasons').update({ is_test_season: true }).eq('id', kept.season)).error).toBeNull();
    await rebuildRatingsAfterTestFlagChange(kept.season, true);
    const flagged = (await records()).find((row) => row.player_id === owner)!;
    expect([flagged.wins, flagged.losses, flagged.draws]).toEqual([0, 2, 0]);
    expect((await client.from('seasons').update({ is_test_season: false }).eq('id', kept.season)).error).toBeNull();
    await rebuildRatingsAfterTestFlagChange(kept.season, false);
    expect(await records()).toEqual(baseline);
  }, 120_000);

  it('with the READ_PHASE_STORAGE_STATE route switch off, a league delete rebuild and a streaks repair still keep both streams', async () => {
    const streaks = async () => {
      const { data, error } = await client.from('player_streaks')
        .select('player_id, current_win_streak, best_win_streak, current_loss_streak, best_loss_streak, last_match_id')
        .in('player_id', rated).order('player_id');
      expect(error).toBeNull();
      return data ?? [];
    };
    const { reconcileStreaks } = await import('@/lib/reconcile/reconcile-streaks');
    process.env.READ_PHASE_STORAGE_STATE = 'true';
    await reconcileStreaks({ seasonId: kept.season, repair: true });
    const streakBaseline = await streaks();
    expect(streakBaseline.find((row) => row.player_id === owner)?.best_win_streak).toBeGreaterThan(1);
    process.env.READ_PHASE_STORAGE_STATE = 'false';
    try {
      const { rebuildAfterSeasonDelete } = await import('@/lib/reconcile/entity-delete-rebuild');
      await rebuildAfterSeasonDelete({ seasonId: randomUUID(), playerIds: [owner, other], phaseIds: [] });
      expect(await records()).toEqual(baseline);
      await reconcileStreaks({ seasonId: kept.season, repair: true });
      expect(await streaks()).toEqual(streakBaseline);
      await expectCountersMatchHistory();
    } finally {
      process.env.READ_PHASE_STORAGE_STATE = 'true';
    }
  }, 120_000);

  it('the legacy replay refuses in phase mode and writes nothing', async () => {
    const { rebuildRatingsForPlayers } = await import('@/lib/rating/updateRatings');
    await expect(rebuildRatingsForPlayers([owner])).rejects.toMatchObject({ code: 'legacy_rating_replay_refused' });
    expect(await records()).toEqual(baseline);
  }, 120_000);
});
