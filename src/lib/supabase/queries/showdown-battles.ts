import 'server-only';

import { supabase } from '../client';
import { readBoundedPages } from '../read-bounded-pages';
import { toShowdownId } from '@/lib/showdown/assertion';
import { requireOpenPhaseRouteMode } from '@/lib/league-phase/route-mode';
import type { Json, Tables } from '@/types/database';
import {
  showdownBattleMachine,
  type ShowdownBattleStatus,
} from '@/lib/showdown/battle-state';

export type ShowdownBattleRow = Tables<'showdown_battles'>;

export interface ShowdownBattleSummary {
  battle_id: string;
  format_id: string;
  p1_userid: string;
  p2_userid: string;
  winner_userid: string | null;
  ended_at: string;
  received_at: string;
  updated_at: string;
  status: ShowdownBattleStatus;
  match_id: string | null;
  game_id: string | null;
  phase_match_id: string | null;
  phase_game_id: string | null;
  error_code: string | null;
  error_detail: string | null;
  payload_meta: Json;
}

const SUMMARY_COLUMNS =
  'battle_id, format_id, p1_userid, p2_userid, winner_userid, ended_at, received_at, updated_at, status, match_id, game_id, phase_match_id, phase_game_id, error_code, error_detail, payload_meta';

const PG_UNIQUE_VIOLATION = '23505';

export async function getShowdownBattleById(battleId: string): Promise<ShowdownBattleRow | null> {
  const { data, error } = await supabase
    .from('showdown_battles')
    .select('*')
    .eq('battle_id', battleId)
    .maybeSingle();

  if (error) throw error;
  return data;
}

/** What the public replay log needs of a battle: its log, its players and whether it is a recorded game. */
export type ShowdownBattleReplaySource = Pick<
  ShowdownBattleRow,
  'battle_id' | 'format_id' | 'p1_userid' | 'p2_userid' | 'ended_at' | 'status' | 'game_id' | 'phase_game_id' | 'raw_log'
>;

const REPLAY_SOURCE_COLUMNS = 'battle_id, format_id, p1_userid, p2_userid, ended_at, status, game_id, phase_game_id, raw_log';

export async function getShowdownBattleReplaySource(battleId: string): Promise<ShowdownBattleReplaySource | null> {
  const { data, error } = await supabase
    .from('showdown_battles')
    .select(REPLAY_SOURCE_COLUMNS)
    .eq('battle_id', battleId)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export interface InsertShowdownBattleInput {
  battle_id: string;
  format_id: string;
  p1_userid: string;
  p2_userid: string;
  winner_userid: string | null;
  ended_at: string;
  raw_log: string;
  payload_meta?: Json;
}

/**
 * Atomic idempotent insert into `showdown_battles` in initial state `received`.
 * Returns `{ inserted: false, existing }` when `battle_id` was already delivered.
 */
export async function insertShowdownBattleReceived(
  input: InsertShowdownBattleInput,
): Promise<{ inserted: true; row: ShowdownBattleRow } | { inserted: false; existing: ShowdownBattleRow }> {
  const { data, error } = await supabase
    .from('showdown_battles')
    .insert({
      battle_id: input.battle_id,
      format_id: input.format_id,
      p1_userid: input.p1_userid,
      p2_userid: input.p2_userid,
      winner_userid: input.winner_userid,
      ended_at: input.ended_at,
      raw_log: input.raw_log,
      payload_meta: input.payload_meta ?? {},
      status: 'received',
    })
    .select('*')
    .single();

  if (!error) {
    return { inserted: true, row: data };
  }

  if (error.code === PG_UNIQUE_VIOLATION) {
    const existing = await getShowdownBattleById(input.battle_id);
    if (existing) return { inserted: false, existing };
  }

  throw error;
}

export interface ShowdownBattleTransitionPatch {
  match_id?: string | null;
  game_id?: string | null;
  phase_match_id?: string | null;
  phase_game_id?: string | null;
  error_code?: string | null;
  error_detail?: string | null;
  payload_meta?: Json;
}

/**
 * State-machine-guarded status update on `showdown_battles`.
 * Validates transition via `showdownBattleMachine.assertTransition` and guards the UPDATE
 * with `.eq('status', from)` so concurrent transitions can never clobber one another.
 */
export async function transitionShowdownBattleStatus(
  battleId: string,
  from: ShowdownBattleStatus,
  to: ShowdownBattleStatus,
  actor: 'system' | 'admin',
  patch: ShowdownBattleTransitionPatch = {},
): Promise<ShowdownBattleRow | null> {
  showdownBattleMachine.assertTransition(from, to, actor);

  const { data, error } = await supabase
    .from('showdown_battles')
    .update({
      ...patch,
      status: to,
      updated_at: new Date().toISOString(),
    })
    .eq('battle_id', battleId)
    .eq('status', from)
    .select('*')
    .maybeSingle();

  if (error) throw error;
  return data;
}

export interface ListShowdownBattlesOptions {
  statuses?: readonly ShowdownBattleStatus[];
  limit?: number;
  offset?: number;
}

/** Paged admin inbox listing (omits `raw_log` so list responses stay compact). */
export async function listShowdownBattles(
  opts: ListShowdownBattlesOptions = {},
): Promise<{ rows: ShowdownBattleSummary[]; total: number }> {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 100);
  const offset = Math.max(opts.offset ?? 0, 0);

  let query = supabase
    .from('showdown_battles')
    .select(SUMMARY_COLUMNS, { count: 'exact' })
    .order('received_at', { ascending: false })
    .order('battle_id', { ascending: true });

  if (opts.statuses && opts.statuses.length > 0) {
    query = query.in('status', [...opts.statuses]);
  }

  const { data, count, error } = await query.range(offset, offset + limit - 1);
  if (error) throw error;

  return {
    rows: (data ?? []) as unknown as ShowdownBattleSummary[],
    total: count ?? 0,
  };
}

export interface ActiveShowdownPlayerMatch {
  id: string;
  name: string;
  ps_username: string;
}

/**
 * Resolve Showdown userids (`toShowdownId`) against active non-guest players.
 * Returns a map of userid -> all matching active players (length > 1 signals a
 * `ps_username` collision that ingest must refuse as `ambiguous`).
 */
export async function findActivePlayersByShowdownUserids(
  userids: readonly string[],
): Promise<Map<string, ActiveShowdownPlayerMatch[]>> {
  const wanted = new Set(userids.map((id) => toShowdownId(id)).filter((id) => id.length > 0));
  const result = new Map<string, ActiveShowdownPlayerMatch[]>();
  for (const id of wanted) result.set(id, []);
  if (wanted.size === 0) return result;

  const { rows } = await readBoundedPages<{ id: string; name: string; ps_username: string | null }>(
    (from, to) =>
      supabase
        .from('players')
        .select('id, name, ps_username')
        .eq('status', 'active')
        .eq('is_guest', false)
        .not('ps_username', 'is', null)
        .order('id', { ascending: true })
        .range(from, to),
    { label: 'findActivePlayersByShowdownUserids' },
  );

  for (const row of rows) {
    if (!row.ps_username) continue;
    const key = toShowdownId(row.ps_username);
    const bucket = result.get(key);
    if (!bucket) continue;
    bucket.push({ id: row.id, name: row.name, ps_username: row.ps_username });
  }

  return result;
}

export type ShowdownCandidateMatch =
  | {
      kind: 'match';
      matchId: string;
      tournamentId: string;
      seasonId: string | null;
      player1Id: string;
      player2Id: string;
    }
  | {
      kind: 'phase';
      matchId: string;
      phaseId: string;
      seasonId: string;
      player1Id: string;
      player2Id: string;
    };

const OPEN_MATCH_STATUSES = ['scheduled', 'in_progress'] as const;

/**
 * Which competitions a battle's format points at: the live stages of one league that play the season format's version
 * (a season format), or every live pin of a version (a ruleset format).
 */
export type ShowdownBattleScope =
  | { seasonId: string; rulesetVersionId: string }
  | { seasonId?: undefined; rulesetVersionId: string };

/**
 * Find all open (`scheduled` | `in_progress`) matches between `playerAId` and `playerBId` in a live
 * (non-completed, non-archived) competition of `scope`. A season format looks only at the live stages of its league
 * whose own pin, or the season pin when the stage has none, is the format's version. A ruleset format looks at every
 * competition pinning the version itself or through its season. Respects `requireOpenPhaseRouteMode()` so league matches are
 * never double-matched between `matches` and `league_phase_matches`.
 */
export async function findOpenMatchesForShowdownBattle(params: {
  playerAId: string;
  playerBId: string;
  scope: ShowdownBattleScope;
}): Promise<ShowdownCandidateMatch[]> {
  const { playerAId, playerBId, scope } = params;
  const inScope = (seasonId: string | null, stagePin: string | null, seasonPin: string | null | undefined): boolean =>
    scope.seasonId !== undefined
      ? seasonId === scope.seasonId && (stagePin ?? seasonPin) === scope.rulesetVersionId
      : stagePin === scope.rulesetVersionId || seasonPin === scope.rulesetVersionId;
  const routeMode = await requireOpenPhaseRouteMode();

  const [liveSeasons, liveTournaments, livePhases] = await Promise.all([
    readBoundedPages<{ id: string; ruleset_id: string | null }>(
      (from, to) =>
        supabase
          .from('seasons')
          .select('id, ruleset_id')
          .neq('status', 'completed')
          .eq('archived', false)
          .order('id', { ascending: true })
          .range(from, to),
      { label: 'findOpenMatchesForShowdownBattle:seasons' },
    ),
    readBoundedPages<{ id: string; season_id: string | null; ruleset_id: string | null }>(
      (from, to) =>
        supabase
          .from('tournaments')
          .select('id, season_id, ruleset_id')
          .neq('status', 'completed')
          .eq('archived', false)
          .order('id', { ascending: true })
          .range(from, to),
      { label: 'findOpenMatchesForShowdownBattle:tournaments' },
    ),
    routeMode === 'phase'
      ? readBoundedPages<{ id: string; season_id: string; ruleset_id: string | null }>(
          (from, to) =>
            supabase
              .from('league_phases')
              .select('id, season_id, ruleset_id')
              .neq('status', 'completed')
              .eq('archived', false)
              .eq('legacy', false)
              .order('id', { ascending: true })
              .range(from, to),
          { label: 'findOpenMatchesForShowdownBattle:league_phases' },
        )
      : Promise.resolve({ rows: [] as Array<{ id: string; season_id: string; ruleset_id: string | null }>, truncated: false }),
  ]);

  const liveSeasonById = new Map(liveSeasons.rows.map((s) => [s.id, s]));

  // Tournaments matching the pinned version (either directly or via their live season).
  // In phase mode, league-owned tournaments are superseded by league_phases so only standalone
  // tournaments (season_id === null) are matched in `matches`.
  const matchingTournaments = new Map<string, { seasonId: string | null }>();
  for (const t of liveTournaments.rows) {
    if (routeMode === 'phase' && t.season_id !== null) continue;
    const season = t.season_id ? liveSeasonById.get(t.season_id) : undefined;
    if (t.season_id && !season) continue; // season completed or archived
    if (inScope(t.season_id, t.ruleset_id, season?.ruleset_id)) {
      matchingTournaments.set(t.id, { seasonId: t.season_id });
    }
  }

  const matchingPhases = new Map<string, { seasonId: string }>();
  for (const p of livePhases.rows) {
    const season = liveSeasonById.get(p.season_id);
    if (!season) continue;
    if (inScope(p.season_id, p.ruleset_id, season.ruleset_id)) {
      matchingPhases.set(p.id, { seasonId: p.season_id });
    }
  }

  const pairFilter = `and(player_1_id.eq.${playerAId},player_2_id.eq.${playerBId}),and(player_1_id.eq.${playerBId},player_2_id.eq.${playerAId})`;
  const candidates: ShowdownCandidateMatch[] = [];

  if (matchingTournaments.size > 0) {
    const { data, error } = await supabase
      .from('matches')
      .select('id, tournament_id, player_1_id, player_2_id')
      .in('tournament_id', [...matchingTournaments.keys()])
      .in('status', [...OPEN_MATCH_STATUSES])
      .or(pairFilter);
    if (error) throw error;
    for (const row of data ?? []) {
      const meta = matchingTournaments.get(row.tournament_id);
      if (!meta || !row.player_1_id || !row.player_2_id) continue;
      candidates.push({
        kind: 'match',
        matchId: row.id,
        tournamentId: row.tournament_id,
        seasonId: meta.seasonId,
        player1Id: row.player_1_id,
        player2Id: row.player_2_id,
      });
    }
  }

  if (matchingPhases.size > 0) {
    const { data, error } = await supabase
      .from('phase_matches')
      .select('id, phase_id, player_1_id, player_2_id')
      .in('phase_id', [...matchingPhases.keys()])
      .in('status', [...OPEN_MATCH_STATUSES])
      .or(pairFilter);
    if (error) throw error;
    for (const row of data ?? []) {
      const meta = matchingPhases.get(row.phase_id);
      if (!meta || !row.player_1_id || !row.player_2_id) continue;
      candidates.push({
        kind: 'phase',
        matchId: row.id,
        phaseId: row.phase_id,
        seasonId: meta.seasonId,
        player1Id: row.player_1_id,
        player2Id: row.player_2_id,
      });
    }
  }

  return candidates;
}

/**
 * The game already recorded in this match from the battle log with this replay hash, or null.
 * Lets ingest link a battle whose game committed before a later step failed, instead of retrying the insert.
 */
export async function findRecordedShowdownGame(
  kind: 'match' | 'phase',
  matchId: string,
  replayHash: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from(kind === 'phase' ? 'phase_games' : 'games')
    .select('id')
    .eq('replay_hash', replayHash)
    .eq('match_id', matchId)
    .maybeSingle();

  if (error) throw error;
  return data?.id ?? null;
}
