import 'server-only';

import {
  SHOWDOWN_WEBHOOK_MAX_BODY_BYTES,
  showdownBattleWebhookSchema,
  type ShowdownBattleWebhookPayload,
} from '@/lib/showdown/webhook-schema';
import { bindReplay, ReplayEngineTieError, ReplayWinnerUnknownError } from '@/lib/pkmn/replay-binding';
import { ReplayUnparseableError } from '@/lib/pkmn/replay-reference';
import { DuplicateReplayError, recordGameResult } from '@/lib/pkmn/game-pipeline';
import { ReplayAlreadyRecordedError } from '@/lib/supabase/queries/games';
import { emitMatchResultEffects } from '@/lib/match/result-effects';
import { recordAdminPhaseReplay } from '@/lib/league-phase/admin-replay';
import type { PhaseAggregateOwner } from '@/lib/league-phase/phase-aggregate-storage';
import { toShowdownId } from '@/lib/showdown/assertion';
import { showdownReplayViewerUrl } from '@/lib/showdown/replay-link';
import { showdownBattleMachine, type ShowdownBattleStatus } from '@/lib/showdown/battle-state';
import { resolveShowdownFormat, showdownFormatVersionToken } from '@/lib/showdown/formats';
import {
  listLiveShowdownFormatSources,
  type LiveShowdownFormatSources,
} from '@/lib/supabase/queries/ruleset-definitions';
import {
  findActivePlayersByShowdownUserids,
  findOpenMatchesForShowdownBattle,
  findRecordedShowdownGame,
  insertShowdownBattleReceived,
  transitionShowdownBattleStatus,
  type ShowdownBattleRow,
  type ShowdownCandidateMatch,
} from '@/lib/supabase/queries/showdown-battles';
import { getSeasonById } from '@/lib/supabase/queries/seasons';
import { isEvolutionPointBuy } from '@/lib/season/format-utils';
import {
  loadEpbSeasonState,
  ownedSpeciesFromBases,
  ownedSpeciesFromTrackers,
} from '@/lib/draft/epb-team-validation';
import { getInitialPoolForPlayer } from '@/lib/draft/player-pool';
import { getPicksByPlayer } from '@/lib/supabase/queries/drafts';
import { logAuditEvent } from '@/lib/audit/log';
import { logger } from '@/lib/logger';
import { UserFacingError } from '@/lib/api/user-facing-error';
import type { Json } from '@/types/database';

export { SHOWDOWN_WEBHOOK_MAX_BODY_BYTES, showdownBattleWebhookSchema, type ShowdownBattleWebhookPayload };

export interface ShowdownBattleIngestResult {
  battleId: string;
  status: ShowdownBattleStatus;
  duplicate: boolean;
  matchId: string | null;
  gameId: string | null;
  errorCode: string | null;
  errorDetail: string | null;
}

/** A delivery ingest drops without storing it (a battle in a league's pool format). */
export interface ShowdownBattleIgnoredResult {
  battleId: string;
  ignored: 'pool_format';
}

export interface RosterViolationEntry {
  playerId: string;
  species: string;
}

function toIngestResult(row: ShowdownBattleRow, duplicate: boolean): ShowdownBattleIngestResult {
  return {
    battleId: row.battle_id,
    status: row.status as ShowdownBattleStatus,
    duplicate,
    matchId: row.match_id ?? row.phase_match_id,
    gameId: row.game_id ?? row.phase_game_id,
    errorCode: row.error_code,
    errorDetail: row.error_detail,
  };
}

/**
 * Load the owned Pokémon species for a player in a season, mirroring `loadRoster` in
 * `src/lib/team/check.server.ts`. Returns `undefined` when no draft roster applies.
 */
async function loadOwnedSpeciesForSeason(
  seasonId: string,
  playerId: string,
  isEpb: boolean,
): Promise<string[] | undefined> {
  const epb = isEpb ? await loadEpbSeasonState(seasonId, playerId) : null;
  if (epb && epb.trackers.length > 0) {
    return ownedSpeciesFromTrackers(epb.trackers, epb.lines);
  }
  const pool = await getInitialPoolForPlayer(seasonId, playerId);
  if (!pool) return undefined;
  const picks = await getPicksByPlayer(pool.id, playerId);
  const names = picks.map((p) => p.pokemon_name);
  return epb ? ownedSpeciesFromBases(names, epb.lines) : names;
}

/**
 * Verify every revealed species for both sides against their drafted / EPB roster in `seasonId`.
 * Returns an empty list when no roster rule applies or all species are owned.
 */
export async function checkShowdownBattleRosters(params: {
  seasonId: string | null;
  sides: ReadonlyArray<{ playerId: string; species: readonly string[] }>;
}): Promise<RosterViolationEntry[]> {
  if (!params.seasonId) return [];
  const season = await getSeasonById(params.seasonId);
  if (!season) return [];

  const isEpb = isEvolutionPointBuy(season.format_type);
  const violations: RosterViolationEntry[] = [];

  for (const side of params.sides) {
    const owned = await loadOwnedSpeciesForSeason(params.seasonId, side.playerId, isEpb);
    if (owned === undefined) continue;
    const ownedIds = new Set(owned.map((s) => toShowdownId(s)));
    const seenInvalid = new Set<string>();
    for (const species of side.species) {
      const id = toShowdownId(species);
      if (!id || ownedIds.has(id) || seenInvalid.has(id)) continue;
      seenInvalid.add(id);
      violations.push({ playerId: side.playerId, species });
    }
  }

  return violations;
}

/**
 * The game's `replay_url`: the replay viewer on our Showdown host (it reads the stored log through
 * `GET /api/showdown/battles/[battleId]/log`). Without a configured host it keeps the internal
 * `showdown://<battleId>` reference, which `replayLinkHref` renders as the viewer once a host is set,
 * and as no link until then. Each battle keeps a distinct URL, so the per-match duplicate check holds.
 */
function replayUrlForBattle(battleId: string): string {
  return showdownReplayViewerUrl(battleId) ?? `showdown://${battleId}`;
}

function safeDetailMessage(err: unknown): string {
  if (err instanceof UserFacingError) return err.message.slice(0, 300);
  if (err instanceof Error && err.name) return err.name.slice(0, 120);
  return 'unexpected_error';
}

/**
 * Evaluate a `showdown_battles` row currently in state `received`:
 * parse log -> match format -> resolve players -> locate single open match ->
 * check draft/EPB rosters -> record through `recordGameResult` / `recordAdminPhaseReplay`.
 */
export async function evaluateShowdownBattle(
  row: ShowdownBattleRow,
  sources?: LiveShowdownFormatSources,
): Promise<ShowdownBattleIngestResult> {
  try {
    return await evaluateReceivedBattle(row, sources);
  } catch (err) {
    logger.error('showdown/ingest', 'Showdown battle evaluation threw; parking it as failed for admin retry', {
      battleId: row.battle_id,
      error: err,
    });
    try {
      await transitionShowdownBattleStatus(row.battle_id, 'received', 'failed', 'system', {
        error_code: 'evaluation_error',
        error_detail: safeDetailMessage(err),
      });
    } catch (parkErr) {
      logger.error('showdown/ingest', 'could not park a Showdown battle as failed', {
        battleId: row.battle_id,
        error: parkErr,
      });
    }
    throw err;
  }
}

/** A `received` row older than this is treated as abandoned (the evaluating invocation died) and resumed. */
export const SHOWDOWN_RECEIVED_LEASE_MS = 10 * 60 * 1000;

async function evaluateReceivedBattle(
  row: ShowdownBattleRow,
  sources: LiveShowdownFormatSources | undefined,
): Promise<ShowdownBattleIngestResult> {
  const finish = async (
    to: Exclude<ShowdownBattleStatus, 'received'>,
    patch: {
      match_id?: string | null;
      game_id?: string | null;
      phase_match_id?: string | null;
      phase_game_id?: string | null;
      error_code?: string | null;
      error_detail?: string | null;
      payload_meta?: Json;
    },
  ): Promise<ShowdownBattleIngestResult> => {
    const updated = await transitionShowdownBattleStatus(row.battle_id, 'received', to, 'system', patch);
    const finalRow = updated ?? { ...row, status: to, ...patch };
    logAuditEvent({
      actor_id: null,
      actor_name: 'showdown-webhook',
      action: 'showdown.battle_ingest',
      resource_type: 'showdown_battle',
      resource_id: row.battle_id,
      metadata: {
        status: finalRow.status,
        format_id: row.format_id,
        match_id: finalRow.match_id ?? finalRow.phase_match_id,
        game_id: finalRow.game_id ?? finalRow.phase_game_id,
        error_code: finalRow.error_code,
      },
    });
    return toIngestResult(finalRow, false);
  };

  // 1. Parse and bind the battle log once.
  let bound;
  try {
    bound = bindReplay(replayUrlForBattle(row.battle_id), row.raw_log);
  } catch (err) {
    logger.warn('showdown/ingest', 'battle log unparseable', { battleId: row.battle_id, error: err });
    return finish('failed', {
      error_code: err instanceof ReplayUnparseableError ? 'replay_unparseable' : 'parse_error',
      error_detail: safeDetailMessage(err),
    });
  }

  if (bound.parsed.tie) {
    return finish('failed', {
      error_code: 'replay_engine_tie',
      error_detail: 'Battle ended in a tie; admin review required.',
    });
  }
  if (bound.parsed.players.length !== 2 || !bound.parsed.winner_ps_username) {
    return finish('failed', {
      error_code: 'replay_winner_unknown',
      error_detail: 'Could not determine two sides and a winner from the battle log.',
    });
  }

  // 2. Match formatId -> a live league's season format, or a ruleset format of a standalone tournament.
  const normalizedFormatId = toShowdownId(row.format_id);
  const format = resolveShowdownFormat(normalizedFormatId, sources ?? (await listLiveShowdownFormatSources()));
  if (format.kind === 'unknown') {
    return finish('unmatched', {
      error_code: 'format_not_pinned',
      error_detail: `No live league or tournament pins format ${normalizedFormatId}.`,
    });
  }
  if (format.kind === 'ambiguous') {
    return finish('ambiguous', {
      error_code: 'format_ambiguous',
      error_detail: `Several live competitions claim format ${normalizedFormatId}.`,
    });
  }
  if (format.kind === 'pool') {
    return finish('unmatched', {
      error_code: 'format_pool',
      error_detail: `Format ${normalizedFormatId} is a league's test pool format; its battles never count.`,
    });
  }

  // A format keeps its name when its pin changes, so only the version token the bridge recorded at battle start says
  // which ruleset version the battle was played under. Without one (an older bridge, or a battle already running when
  // the bridge was deployed) that is unknown, and a token from another version means the server had not synced the new
  // pin yet: neither is ever matched against the current pin; both wait in the admin inbox.
  const formatVersion = storedFormatVersion(row.payload_meta);
  if (formatVersion === null) {
    logger.warn('showdown/ingest', 'battle carries no format version token; parked for admin review', {
      battleId: row.battle_id,
      formatId: normalizedFormatId,
    });
    return finish('unmatched', {
      error_code: 'format_version_missing',
      error_detail: `The battle in format ${normalizedFormatId} carries no format version, so its ruleset version is unknown.`,
    });
  }
  if (formatVersion !== showdownFormatVersionToken(format.versionId)) {
    return finish('unmatched', {
      error_code: 'format_version_stale',
      error_detail: `Format ${normalizedFormatId} pins another ruleset version than when this battle started.`,
    });
  }

  // 3. Resolve p1 & p2 Showdown userids -> active PokéTools players (refusing collisions).
  const p1Userid = toShowdownId(row.p1_userid);
  const p2Userid = toShowdownId(row.p2_userid);
  if (!p1Userid || !p2Userid || p1Userid === p2Userid) {
    return finish('failed', {
      error_code: 'same_player_both_sides',
      error_detail: 'Both battle sides resolved to the same Showdown userid.',
    });
  }

  const playersByUserid = await findActivePlayersByShowdownUserids([p1Userid, p2Userid]);
  const p1Matches = playersByUserid.get(p1Userid) ?? [];
  const p2Matches = playersByUserid.get(p2Userid) ?? [];

  if (p1Matches.length > 1 || p2Matches.length > 1) {
    return finish('ambiguous', {
      error_code: 'ps_username_collision',
      error_detail: 'One or both Showdown usernames match multiple active PokéTools players.',
    });
  }
  if (p1Matches.length === 0 || p2Matches.length === 0) {
    return finish('unmatched', {
      error_code: 'player_not_found',
      error_detail: 'One or both Showdown players are not linked to an active PokéTools account.',
    });
  }

  const p1Player = p1Matches[0];
  const p2Player = p2Matches[0];
  if (p1Player.id === p2Player.id) {
    return finish('failed', {
      error_code: 'same_player_both_sides',
      error_detail: 'Both battle sides resolved to the same player.',
    });
  }

  // Align parsed replay sides [0, 1] with the resolved player IDs.
  const side0Userid = toShowdownId(bound.parsed.players[0].ps_username);
  const side1Userid = toShowdownId(bound.parsed.players[1].ps_username);
  let sidePlayerIds: [string, string];
  if (side0Userid === p1Userid && side1Userid === p2Userid) {
    sidePlayerIds = [p1Player.id, p2Player.id];
  } else if (side0Userid === p2Userid && side1Userid === p1Userid) {
    sidePlayerIds = [p2Player.id, p1Player.id];
  } else {
    return finish('failed', {
      error_code: 'replay_players_mismatch',
      error_detail: 'Parsed replay side names did not match webhook p1/p2 userids.',
    });
  }

  const winnerUserid = toShowdownId(bound.parsed.winner_ps_username);
  const winnerPlayerId =
    winnerUserid === side0Userid
      ? sidePlayerIds[0]
      : winnerUserid === side1Userid
        ? sidePlayerIds[1]
        : null;
  if (!winnerPlayerId) {
    return finish('failed', {
      error_code: 'replay_winner_unknown',
      error_detail: 'Replay winner did not match either side.',
    });
  }

  // 4. Find open candidate matches for this player pair and pinned ruleset version.
  const candidates = await findOpenMatchesForShowdownBattle({
    playerAId: p1Player.id,
    playerBId: p2Player.id,
    scope:
      format.kind === 'season'
        ? { seasonId: format.seasonId, rulesetVersionId: format.versionId }
        : { rulesetVersionId: format.versionId },
  });

  if (candidates.length === 0) {
    return finish('unmatched', {
      error_code: 'no_open_match',
      error_detail: 'No open match found between these players for this format.',
    });
  }

  if (candidates.length > 1) {
    return finish('ambiguous', {
      error_code: 'multiple_open_matches',
      error_detail: `${candidates.length} open matches exist for these players under this format.`,
      payload_meta: mergeMeta(row.payload_meta, {
        candidateMatches: candidates.map((c) => ({ kind: c.kind, matchId: c.matchId })),
      }),
    });
  }

  const candidate = candidates[0];

  // 5. Draft / EPB roster check (when the match belongs to a season).
  const violations = await checkShowdownBattleRosters({
    seasonId: candidate.seasonId,
    sides: [
      { playerId: sidePlayerIds[0], species: bound.parsed.players[0].pokemon.map((p) => p.pokemon_name) },
      { playerId: sidePlayerIds[1], species: bound.parsed.players[1].pokemon.map((p) => p.pokemon_name) },
    ],
  });

  if (violations.length > 0) {
    const summary = violations.map((v) => v.species).slice(0, 6).join(', ');
    return finish('roster_violation', {
      error_code: 'roster_violation',
      error_detail: `Unowned species fielded: ${summary}`,
      payload_meta: mergeMeta(row.payload_meta, {
        candidateMatch: { kind: candidate.kind, matchId: candidate.matchId },
        violations: violations.map((v) => ({ playerId: v.playerId, species: v.species })),
      }),
    });
  }

  // 6. Record the game through the standard pipeline (submitted + 24h auto-confirm).
  try {
    const recorded = await recordCandidateGame({
      candidate,
      bound,
      sidePlayerIds,
      submitterId: winnerPlayerId,
      isAdmin: false,
    });

    return finish('recorded', {
      match_id: candidate.kind === 'match' ? candidate.matchId : null,
      game_id: candidate.kind === 'match' ? recorded.gameId : null,
      phase_match_id: candidate.kind === 'phase' ? candidate.matchId : null,
      phase_game_id: candidate.kind === 'phase' ? recorded.gameId : null,
      error_code: null,
      error_detail: null,
    });
  } catch (err) {
    const errorCode =
      err instanceof ReplayAlreadyRecordedError || err instanceof DuplicateReplayError
        ? 'replay_already_recorded'
        : err instanceof ReplayEngineTieError
          ? 'replay_engine_tie'
          : err instanceof ReplayWinnerUnknownError
            ? 'replay_winner_unknown'
            : 'pipeline_error';
    const committedGameId = await findRecordedShowdownGame(candidate.kind, candidate.matchId, bound.hash).catch(
      (lookupErr: unknown) => {
        logger.error('showdown/ingest', 'could not look up a committed game after a pipeline error', {
          battleId: row.battle_id,
          error: lookupErr,
        });
        return null;
      },
    );
    if (committedGameId) {
      logger.warn('showdown/ingest', 'pipeline error after the game committed; linking the committed game', {
        battleId: row.battle_id,
        matchId: candidate.matchId,
        gameId: committedGameId,
        error: err,
      });
      return finish('recorded', {
        match_id: candidate.kind === 'match' ? candidate.matchId : null,
        game_id: candidate.kind === 'match' ? committedGameId : null,
        phase_match_id: candidate.kind === 'phase' ? candidate.matchId : null,
        phase_game_id: candidate.kind === 'phase' ? committedGameId : null,
        error_code: null,
        error_detail: null,
      });
    }
    logger.error('showdown/ingest', 'failed to record Showdown battle into match pipeline', {
      battleId: row.battle_id,
      matchId: candidate.matchId,
      errorCode,
      error: err,
    });
    return finish('failed', {
      error_code: errorCode,
      error_detail: safeDetailMessage(err),
    });
  }
}

async function recordCandidateGame(params: {
  candidate: ShowdownCandidateMatch;
  bound: ReturnType<typeof bindReplay>;
  sidePlayerIds: readonly [string, string];
  submitterId: string;
  isAdmin: boolean;
}): Promise<{ gameId: string }> {
  const { candidate, bound, sidePlayerIds, submitterId, isAdmin } = params;

  if (candidate.kind === 'phase') {
    const owner: PhaseAggregateOwner = {
      kind: 'phase',
      phase_id: candidate.phaseId,
      season_id: candidate.seasonId,
    };
    const recorded = await recordAdminPhaseReplay(owner, {
      match_id: candidate.matchId,
      submitter_id: submitterId,
      is_admin: isAdmin,
      source: 'ps_replay',
      replay: bound,
      side_player_ids: sidePlayerIds,
    });
    return { gameId: recorded.game_id };
  }

  const recorded = await recordGameResult({
    match_id: candidate.matchId,
    submitter_id: submitterId,
    is_admin: isAdmin,
    source: 'ps_replay',
    replay: bound,
    side_player_ids: sidePlayerIds,
  });

  // No external replay.pokemonshowdown.com link — PokéTools stored log viewer only.
  // The game is committed: an effect failure (Discord, revalidation) must not turn it into a failed ingest.
  try {
    await emitMatchResultEffects(candidate.matchId, {
      boReached: recorded.bo_reached,
      requestCookie: null,
    });
  } catch (effectErr) {
    logger.error('showdown/ingest', 'match result effects failed after the Showdown game was recorded', {
      matchId: candidate.matchId,
      gameId: recorded.game_id,
      error: effectErr,
    });
  }

  return { gameId: recorded.game_id };
}

/** The format version token stored with a delivery (`payload_meta.format_version`), or null when it carried none. */
function storedFormatVersion(meta: Json): string | null {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
  const token = meta.format_version;
  return typeof token === 'string' && token !== '' ? token : null;
}

function mergeMeta(existing: Json, extra: Record<string, Json>): Json {
  if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
    return { ...existing, ...extra };
  }
  return extra;
}

/**
 * Entry point for `POST /api/showdown/battle-result`. A battle in a league's pool format is for testing: it is
 * acknowledged and dropped (never stored, counted or shown in the admin inbox). Every other battle goes to
 * `ingestShowdownBattle`.
 */
export async function ingestShowdownDelivery(
  payload: ShowdownBattleWebhookPayload,
): Promise<ShowdownBattleIngestResult | ShowdownBattleIgnoredResult> {
  const sources = await listLiveShowdownFormatSources();
  if (resolveShowdownFormat(payload.formatId, sources).kind === 'pool') {
    logger.info('showdown/ingest', 'ignored a battle in a pool format', {
      battleId: payload.battleId,
      formatId: toShowdownId(payload.formatId),
    });
    return { battleId: payload.battleId, ignored: 'pool_format' };
  }
  return ingestShowdownBattle(payload, sources);
}

/**
 * Atomically deduplicates on `battle_id`, then evaluates and records the battle.
 */
export async function ingestShowdownBattle(
  payload: ShowdownBattleWebhookPayload,
  formatSources?: LiveShowdownFormatSources,
): Promise<ShowdownBattleIngestResult> {
  const p1Userid = toShowdownId(payload.p1);
  const p2Userid = toShowdownId(payload.p2);
  const winnerUserid = payload.winner ? toShowdownId(payload.winner) || null : null;

  const insertResult = await insertShowdownBattleReceived({
    battle_id: payload.battleId,
    format_id: toShowdownId(payload.formatId),
    p1_userid: p1Userid,
    p2_userid: p2Userid,
    winner_userid: winnerUserid,
    ended_at: new Date(Date.parse(payload.endedAt)).toISOString(),
    raw_log: payload.log,
    payload_meta: {
      rated: payload.rated,
      challenge: payload.challenge,
      ...(payload.formatVersion ? { format_version: payload.formatVersion } : {}),
    },
  });

  if (!insertResult.inserted) {
    const existing = insertResult.existing;
    const receivedAt = Date.parse(existing.received_at);
    if (existing.status === 'received' && Number.isFinite(receivedAt) && Date.now() - receivedAt > SHOWDOWN_RECEIVED_LEASE_MS) {
      logger.warn('showdown/ingest', 'resuming a Showdown battle left in received past its lease', {
        battleId: existing.battle_id,
      });
      return evaluateShowdownBattle(existing, formatSources);
    }
    if (existing.status === 'received') {
      // Not acknowledged: the sender keeps retrying until the lease expires and a delivery resumes the evaluation.
      throw new UserFacingError('This Showdown battle is still being recorded. Retry later.', {
        code: 'showdown_battle_in_progress',
        status: 503,
      });
    }
    return toIngestResult(existing, true);
  }

  return evaluateShowdownBattle(insertResult.row, formatSources);
}

export interface AssignShowdownBattleInput {
  battle: ShowdownBattleRow;
  candidate: ShowdownCandidateMatch;
  /** Optional explicit `[p1SidePlayerId, p2SidePlayerId]` override when replay names differ from participants. */
  sidePlayerIds?: readonly [string, string];
  overrideRoster?: boolean;
  actor: { playerId: string; name: string };
}

/**
 * Admin action: explicitly assign an unresolved (`unmatched` | `ambiguous` | `roster_violation`)
 * Showdown battle to a specific open match and record the game through the pipeline.
 */
export async function assignShowdownBattleToMatch(
  input: AssignShowdownBattleInput,
): Promise<ShowdownBattleIngestResult> {
  const { battle, candidate, actor } = input;
  const fromStatus = battle.status as ShowdownBattleStatus;
  if (!showdownBattleMachine.can(fromStatus, 'recorded', 'admin')) {
    throw new UserFacingError('Showdown battle cannot transition from its current state.', {
      code: 'showdown_battle_invalid_state',
      status: 409,
    });
  }

  const bound = bindReplay(replayUrlForBattle(battle.battle_id), battle.raw_log);

  let sidePlayerIds: readonly [string, string];
  if (input.sidePlayerIds) {
    sidePlayerIds = input.sidePlayerIds;
  } else {
    const resolved = await findActivePlayersByShowdownUserids([
      bound.parsed.players[0]?.ps_username ?? '',
      bound.parsed.players[1]?.ps_username ?? '',
    ]);
    const s0 = resolved.get(toShowdownId(bound.parsed.players[0]?.ps_username ?? '')) ?? [];
    const s1 = resolved.get(toShowdownId(bound.parsed.players[1]?.ps_username ?? '')) ?? [];
    const participants = new Set([candidate.player1Id, candidate.player2Id]);
    const p0 = s0.find((p) => participants.has(p.id));
    const p1 = s1.find((p) => participants.has(p.id) && p.id !== p0?.id);
    if (!p0 || !p1) {
      throw new UserFacingError('Invalid match assignment for this Showdown battle.', {
        code: 'showdown_battle_assign_invalid',
        status: 400,
      });
    }
    sidePlayerIds = [p0.id, p1.id];
  }

  if (!input.overrideRoster && candidate.seasonId) {
    const violations = await checkShowdownBattleRosters({
      seasonId: candidate.seasonId,
      sides: [
        { playerId: sidePlayerIds[0], species: bound.parsed.players[0]?.pokemon.map((p) => p.pokemon_name) ?? [] },
        { playerId: sidePlayerIds[1], species: bound.parsed.players[1]?.pokemon.map((p) => p.pokemon_name) ?? [] },
      ],
    });
    if (violations.length > 0) {
      throw new UserFacingError(
        `Unowned species fielded: ${violations.map((v) => v.species).slice(0, 6).join(', ')}. Pass overrideRoster to record anyway.`,
        { code: 'showdown_battle_assign_invalid', status: 400 },
      );
    }
  }

  let recorded: { gameId: string };
  try {
    recorded = await recordCandidateGame({
      candidate,
      bound,
      sidePlayerIds,
      submitterId: actor.playerId,
      isAdmin: true,
    });
  } catch (err) {
    if (!(err instanceof ReplayAlreadyRecordedError || err instanceof DuplicateReplayError)) throw err;
    const committedGameId = await findRecordedShowdownGame(candidate.kind, candidate.matchId, bound.hash);
    if (!committedGameId) throw err;
    logger.warn('showdown/ingest', 'assign links the game this battle already recorded in the target match', {
      battleId: battle.battle_id,
      matchId: candidate.matchId,
      gameId: committedGameId,
    });
    recorded = { gameId: committedGameId };
  }

  const updated = await transitionShowdownBattleStatus(battle.battle_id, fromStatus, 'recorded', 'admin', {
    match_id: candidate.kind === 'match' ? candidate.matchId : null,
    game_id: candidate.kind === 'match' ? recorded.gameId : null,
    phase_match_id: candidate.kind === 'phase' ? candidate.matchId : null,
    phase_game_id: candidate.kind === 'phase' ? recorded.gameId : null,
    error_code: null,
    error_detail: null,
    payload_meta: mergeMeta(battle.payload_meta, {
      assignedBy: actor.playerId,
      overrideRoster: Boolean(input.overrideRoster),
    }),
  });

  if (!updated) {
    throw new UserFacingError('Showdown battle cannot transition from its current state.', {
      code: 'showdown_battle_invalid_state',
      status: 409,
    });
  }

  logAuditEvent({
    actor_id: actor.playerId,
    actor_name: actor.name,
    action: 'showdown.battle_assign',
    resource_type: 'showdown_battle',
    resource_id: battle.battle_id,
    metadata: {
      match_id: candidate.matchId,
      game_id: recorded.gameId,
      kind: candidate.kind,
      override_roster: Boolean(input.overrideRoster),
    },
  });

  return toIngestResult(updated, false);
}
