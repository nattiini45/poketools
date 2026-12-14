/**
 * The cron pass of the format engine: for every running kit league whose stages declare a calendar it fires the time
 * marks that are due and applies the deadline policies whose instant has passed. Server only.
 *
 * Everything the pass does is idempotent, so a run that overlaps another or stops half way loses nothing: a mark is an
 * event keyed `time:<stage>:<mark>` (marks are unique per stage only), a lock event of a policy has its own mark (`deadline:<stage>:<index>`), a check has a
 * dedupe key, a forfeit is a compare-and-set on the status the match was read in, and a random pick is made only for a
 * player without a submission. A league that fails is logged with its original error and the pass goes on with the next.
 *
 * Fairness and time: a run handles at most `FORMAT_CRON_LEAGUE_LIMIT` leagues and stops starting new ones after
 * `FORMAT_CRON_BUDGET_MS` of wall-clock time (the route's `maxDuration` is 300 s). The leagues are taken in a window that
 * moves on with the clock (`cronWindowStart`: consecutive runs take consecutive windows of the sorted league list), so
 * with more leagues than one run handles every league is reached within a few runs instead of the last ones never.
 * Inside a window the order rotates too (`cronOrderOffset`), so the shared backfill budget and the time budget do not
 * always favour the same leagues.
 * Each pass also fires the `action_locked` events a lost cascade or a manual lock left behind (`fireLockedActionEvents`),
 * for every running kit league, calendar or not, backfills `match_completed` for finalized matches whose event never
 * fired (a bounded sweep: `FORMAT_CRON_BACKFILL_LIMIT` per run, `FORMAT_CRON_BACKFILL_PER_LEAGUE` per league), and retries
 * the reverts that never applied (`healPendingReverts`, bounded the same way): a match that left `completed` (reset,
 * reopened, a game deleted or edited) whose current `match_completed` key is still the fired one, because the
 * `onMatchReverted` call of that moment failed and only reported it. Its grants and points would stand for a result that
 * no longer exists. The heal also visits the completed and archived kit leagues (`listKitIdleSeasonIds`), where an admin can
 * still reopen a match, in a window of `FORMAT_CRON_IDLE_LEAGUE_LIMIT` leagues per run that moves on with the clock, after the
 * running leagues and within the same budgets and time budget. There the state-derived repairs of a running league run too
 * (the lost `action_locked` events, the `match_completed` and `round_end` backfills), because a league completed or archived
 * with one of them pending would keep it for ever; the calendar (marks, deadline policies, forfeits) never runs for them. The
 * limits of the repair: a match that was completed again before the retry finds the old key fired,
 * so its new completion applied nothing and the old effects stand (an admin sees the failed revert in the logs only), and the
 * team audit and expression checks of that new completion meet the closed rows of the old generation and open nothing;
 * a match row that has been deleted cannot be reverted from here (the sweep reads matches).
 *
 * Completed rounds whose `round_end` never fired (the hook of the completion failed or was deferred) are fired by a bounded
 * sweep too (`backfillRoundEnds`: `FORMAT_CRON_ROUND_END_LIMIT` per run, `FORMAT_CRON_ROUND_END_PER_LEAGUE` per league), after
 * the match backfill, in running leagues only.
 *
 * Policies (`Stage.calendar.deadlines`):
 * - `match` / `team` on a round past its policy instant, for each match still `scheduled` or `in_progress`:
 *   `forfeit` settles it when exactly one side has no registered team (the match-linked row, else the planned one;
 *   the other side wins), else, and for
 *   `admin_review`, a `deadline_missed` check is opened for an admin.
 * - `action`: `auto_lock` locks the action, `admin_review` opens a check per player who has not submitted, and
 *   `seeded_random_pick` submits a pick drawn from the season seed for each of them (a check when none is valid). These
 *   also run for an `upcoming` phase (an action window before round 1); the other policies wait for an active phase.
 */
import 'server-only';

import { logAuditEvent } from '@/lib/audit/log';
import { logger } from '@/lib/logger';
import {
  discardStagedAdminOutcome,
  finalizeMatchCompletion,
  stageAdminOutcome,
  type StagedAdminOutcome,
} from '@/lib/match/finalize';
import { StagedOutcomeBlockedError } from '@/lib/match/staged-outcome';
import { expireSeasonReads, revalidateMatchPages } from '@/lib/revalidation';
import {
  listFinalizedMatches,
  listKitCronPhases,
  listKitIdleSeasonIds,
  listKitSeasonIds,
  listUncompletedMatches,
  type KitCronPhase,
} from '@/lib/supabase/queries/format-cron';
import { getSeasonKitHead } from '@/lib/supabase/queries/format-engine';
import { completeFormatForfeit, FormatActionAlreadySubmittedError, FormatRuntimeError, openFormatCheck } from '@/lib/supabase/queries/format-runtime';
import { getMatchById, getMatchesByTournament } from '@/lib/supabase/queries/matches';
import { getTournamentById } from '@/lib/supabase/queries/tournaments';
import { getRoundsByTournament, listRoundStatusesByTournamentIds } from '@/lib/supabase/queries/rounds';
import { listTeamsByTournament } from '@/lib/supabase/queries/teams';
import { validateTransition } from '@/lib/tournament/match-state';
import type { CalendarMark, DeadlinePolicy, Stage, StageCalendar } from '@/lib/format-kit/types';
import type { MatchWithPlayers } from '@/types/match';
import type { FinalizationMatch, FinalizeMatchCompletionInput, FinalizeMatchCompletionResult } from '@/lib/match/finalization-core';
import { resolveRatingStorageMode, type RatingStorageMode } from '@/lib/rating/storage-mode';
import type { AuditRetry } from './team-audit-server';
import type { HookReport } from './stale';
import type { FinalizedMatchRow } from '@/lib/supabase/queries/format-cron';
import { NOTIFICATION_RETENTION_DAYS } from '../notifications/types';
import { purgeFormatNotifications } from '@/lib/supabase/queries/format-notifications';
import { expireChallenges } from '../challenge-server';
import { submitAction } from './actions-server';
import { actionFlagKey, findAction } from './actions';
import { actionPolicyAt, dueMarks, markAt, roundPolicyAt, type CalendarClock } from './calendar';
import {
  planActionCheck,
  planMatchPolicy,
  policyLockMark,
  type DeadlineCheckPlan,
  type ForfeitPlan,
} from './deadline-policy';
import { awaitsCompletionEffects, currentCompletionKeyOf, eventKey, unfiredRoundEnds } from './events';
import { fireEvent, fireLockedActionEvents } from './fire';
import { isFormatContextStale, isStaleOnly, newHookReport } from './stale';
import { onMatchCompleted, onRoundCompleted, revertMatchCompletion } from './hooks';
import { loadFreshKitContext, phaseById, rosterOf, type KitContext, type KitPhaseInfo } from './load';
import { completePhaseAtStageEnd } from './phase-complete';
import { planRandomPicks } from './random-pick';
import { own } from './types';

const TAG = 'format-engine/cron';

/** Leagues handled by one run; the rest wait for the next. */
export const FORMAT_CRON_LEAGUE_LIMIT = 100;

/** Wall-clock time after which a run starts no further league (the route allows 300 s). */
export const FORMAT_CRON_BUDGET_MS = 240_000;

/** `match_completed` events one run backfills (see `backfillMatchCompleted`); the rest wait for the next. */
export const FORMAT_CRON_BACKFILL_LIMIT = 25;

/**
 * The share of that budget one league may take. A league whose backfill keeps failing cannot take the whole budget; with
 * several of them the rotation of the league order (`cronOrderOffset`) lets every league reach the front in turn.
 */
export const FORMAT_CRON_BACKFILL_PER_LEAGUE = 10;

/** Pending reverts one run retries; the rest wait for the next. */
export const FORMAT_CRON_REVERT_LIMIT = 25;

/** The share of that budget one league may take (a revert that keeps failing cannot take the run). */
export const FORMAT_CRON_REVERT_PER_LEAGUE = 10;

/** Matches per league and run whose completion key is checked for a pending revert; the window moves on per slot. */
export const FORMAT_CRON_REVERT_SCAN_LIMIT = 500;

/** Completed or archived leagues whose pending reverts one run checks (each costs a context load); the window moves on per slot. */
export const FORMAT_CRON_IDLE_LEAGUE_LIMIT = 10;

/** `round_end` events one run fires for completed rounds that have none (see `backfillRoundEnds`); the rest wait for the next. */
export const FORMAT_CRON_ROUND_END_LIMIT = 25;

/** The share of that budget one league may take (a round whose hook keeps failing cannot take the run). */
export const FORMAT_CRON_ROUND_END_PER_LEAGUE = 10;

/** The runs are 15 minutes apart (vercel.json); the window moves on once per slot of that length. */
const CRON_SLOT_MS = 15 * 60_000;

/**
 * Where in the sorted league list this run starts: slot n takes the window [n * limit, (n + 1) * limit), wrapping around, so
 * consecutive runs cover the list one window after the other.
 */
export function cronWindowStart(now: Date, leagues: number, limit: number = FORMAT_CRON_LEAGUE_LIMIT): number {
  if (leagues <= limit) return 0;
  const slot = Math.floor(now.getTime() / CRON_SLOT_MS);
  return (slot * limit) % leagues;
}

/**
 * Where in the window of a run the leagues are started: slot n starts at league n of the window, wrapping around. The
 * backfill budget is shared by the whole run, so a fixed order would let the first leagues with failing hooks drain it
 * every run; the rotation gives each league its turn at the front.
 */
export function cronOrderOffset(now: Date, windowSize: number): number {
  if (windowSize <= 1) return 0;
  return Math.floor(now.getTime() / CRON_SLOT_MS) % windowSize;
}

export interface FormatCronOptions {
  /** Wall-clock budget in ms; default `FORMAT_CRON_BUDGET_MS`. */
  budgetMs?: number;
  /** Wall clock in ms, for tests; default `Date.now`. */
  clock?: () => number;
}

export interface FormatCronSummary {
  leagues: number;
  /** Leagues the run left for the next one (over `FORMAT_CRON_LEAGUE_LIMIT`, or past the time budget). */
  deferred: number;
  marks: number;
  forfeits: number;
  checks: number;
  locks: number;
  picks: number;
  /** `match_completed` events fired for finalized matches that had none. */
  completions_backfilled: number;
  challenges_expired: number;
  /** In-app notifications older than `NOTIFICATION_RETENTION_DAYS`, deleted by this pass. */
  notifications_purged: number;
  /** Leagues (or the challenge sweep) that threw; each was logged. */
  failures: number;
}

export interface CronFinalizedMatch extends Omit<FinalizedMatchRow, 'tournament_id'> { phase_id: string }
export interface CronPendingMatch { id: string; phase_id: string; status: string }
export interface CronRound { id: string; phase_id: string; round_number: number; status: string }

export interface FormatCronPort<M extends FinalizationMatch> {
  load: typeof loadFreshKitContext;
  fireEvent: typeof fireEvent;
  fireLockedActionEvents: typeof fireLockedActionEvents;
  calendarPhases: typeof listKitCronPhases;
  runningSeasons: typeof listKitSeasonIds;
  idleSeasons: typeof listKitIdleSeasonIds;
  finalized(ids: readonly string[]): Promise<CronFinalizedMatch[]>;
  uncompleted(phaseIds: readonly string[], matchIds: readonly string[]): Promise<CronPendingMatch[]>;
  roundStatuses(ids: readonly string[]): Promise<CronRound[]>;
  phase(id: string): Promise<{ status: string } | null>;
  rounds(id: string): Promise<{ id: string; round_number: number; deadline: string | null }[]>;
  matches(id: string): Promise<M[]>;
  match(id: string): Promise<M | null>;
  ownerId(match: M): string;
  teams(id: string): Promise<{ player_id: string; match_id: string | null }[]>;
  submitAction: typeof submitAction;
  completeForfeit: typeof completeFormatForfeit;
  stageAdminOutcome: typeof stageAdminOutcome;
  discardStagedAdminOutcome: typeof discardStagedAdminOutcome;
  /** The rating storage mode, read before a forfeit's first write: finalize never reads it after the status flip. */
  resolveStorageMode(): Promise<RatingStorageMode>;
  finalize(input: FinalizeMatchCompletionInput<M> & { storageMode: RatingStorageMode }): Promise<FinalizeMatchCompletionResult>;
  revalidate(ownerId: string, matchId: string): Promise<void>;
  auditForfeit(match: M, status: 'scheduled' | 'in_progress', plan: ForfeitPlan, stage: string): void;
  completed(ctx: KitContext, match: CronFinalizedMatch, retry: AuditRetry, report: HookReport): Promise<boolean>;
  reverted(ctx: KitContext, match: CronPendingMatch, report: HookReport): Promise<boolean>;
  roundCompleted(ctx: KitContext, round: CronRound, report: HookReport): Promise<boolean>;
  completeStage: typeof completePhaseAtStageEnd;
  expireChallenges: typeof expireChallenges;
  purgeNotifications: typeof purgeFormatNotifications;
}

export function currentlyCompletedMatchIds(firedKeys: readonly string[]): string[] {
  const keyOf = currentCompletionKeyOf(firedKeys);
  const ids = new Set<string>();
  for (const key of firedKeys) {
    const found = /^match_completed:([^:]+)(?::\d+)?$/.exec(key);
    if (found !== null && keyOf(found[1]) === key) ids.add(found[1]);
  }
  return [...ids].sort();
}


export function createFormatCronPass<M extends FinalizationMatch>(port: FormatCronPort<M>) {
  function emptySummary(): FormatCronSummary {
    return { leagues: 0, deferred: 0, marks: 0, forfeits: 0, checks: 0, locks: 0, picks: 0, completions_backfilled: 0, challenges_expired: 0, notifications_purged: 0, failures: 0 };
  }

  interface PhaseJob {
    cron: KitCronPhase;
    phase: KitPhaseInfo;
    calendar: StageCalendar;
    clock: CalendarClock;
    /**
     * The revision of the context the job's phase and calendar were read from. A mark or a policy is decided from that
     * calendar, so it is fired only through a context of the same revision: after a format replace the next pass plans it
     * again (a mark that is not due in the new calendar must not burn its `time:` key there).
     */
    revision: number;
  }

  /** Opens a deadline check under the revision of the context the policy was decided from (a stale one opens nothing). */
  async function openCheck(seasonId: string, plan: DeadlineCheckPlan, summary: FormatCronSummary, revision: number): Promise<void> {
    const id = await openFormatCheck({
      seasonId,
      source: plan.source,
      ruleId: plan.rule_id,
      dedupeKey: plan.dedupe_key,
      subject: plan.subject,
      revision,
    });
    if (id !== null) {
      summary.checks += 1;
      expireSeasonReads(seasonId);
    }
  }

  /** One due calendar mark that has not fired. The context is reloaded after a fire; null when the league has no format any more. */
  async function fireMark(job: PhaseJob, current: KitContext, mark: CalendarMark, summary: FormatCronSummary): Promise<KitContext | null> {
    const event = { event: 'time' as const, stage: job.phase.stage.key, mark: mark.key };
    if (current.state.firedEventKeys.includes(eventKey(event))) return current;
    // Decided from `job.calendar` and `current`, written through `current`: the database refuses it (format_context_stale)
    // when the format moved after `current` was loaded, instead of re-reading a context that may belong to another format.
    const result = await port.fireEvent(current.seasonId, event, null, { context: current });
    if (result === null || !result.fired) return current;
    summary.marks += 1;
    for (const issue of result.issues) logger.warn(TAG, 'event effect skipped', { seasonId: current.seasonId, mark: mark.key, ...issue });
    return port.load(current.seasonId);
  }

  /**
   * The players an action is for: those on the roster of the league, with a link of its relation when the action is `via`
   * one. A giver who is no longer in the league keeps their link but is no actor (`actorAccess`): nothing is drawn or
   * reviewed for them, what they already gave stays, and the recipient they leave is the admin's to handle.
   */
  function actionActors(ctx: KitContext, via: string | undefined): string[] {
    const roster = rosterOf(ctx);
    if (via === undefined) return roster;
    const members = new Set(roster);
    return [...new Set(ctx.state.links.filter((link) => link.relation === via && members.has(link.from)).map((link) => link.from))].sort();
  }

  async function applyActionPolicy(
    job: PhaseJob,
    ctx: KitContext,
    policy: DeadlinePolicy,
    index: number,
    now: Date,
    summary: FormatCronSummary,
  ): Promise<void> {
    const actionId = policy.action;
    const rule = actionId === undefined ? null : findAction(ctx.def, actionId);
    if (actionId === undefined || rule === null) return;
    const at = actionPolicyAt(job.calendar, policy, rule, job.clock);
    if (at === null || at.getTime() > now.getTime()) return;
    const stage = job.phase.stage.key;
    const seasonId = ctx.seasonId;

    if (policy.on_miss === 'auto_lock') {
      const mark = policyLockMark(stage, index);
      if (own(ctx.state.flags, actionFlagKey(actionId)) === 'locked') return;
      if (ctx.state.firedEventKeys.includes(eventKey({ event: 'time', stage, mark }))) return;
      const result = await port.fireEvent(seasonId, { event: 'time', stage, mark }, null, { context: ctx, ops: [{ op: 'lock_action', action: actionId }] });
      if (result?.fired) summary.locks += 1;
      return;
    }

    const submitted = new Set(
      ctx.state.submissions.filter((s) => s.action === actionId && s.status !== 'draft').map((s) => s.actor),
    );
    const known = new Set(ctx.state.checks.map((check) => check.dedupe_key));
    const waiting = actionActors(ctx, rule.via).filter((player) => !submitted.has(player));

    for (const player of waiting) {
      const reviewPlan = planActionCheck(stage, index, actionId, player);
      if (known.has(reviewPlan.dedupe_key)) continue;
      if (policy.on_miss === 'admin_review') {
        await openCheck(seasonId, reviewPlan, summary, ctx.revision);
        continue;
      }
      // A pick is drawn against the state as it is after the picks made before it (exclusive items taken meanwhile).
      const fresh = await port.load(seasonId);
      if (fresh === null) return;
      // The policy (deadline, on_miss) belongs to the format this pass read: a draw against any other format would apply the
      // old deadline to the new action. The next pass decides again against the format then attached.
      if (fresh.revision !== job.revision) {
        logger.warn(TAG, 'random picks stopped, the format changed since the pass read its calendar; the next pass retries', { seasonId, action: actionId });
        return;
      }
      // The player may have submitted since the pass started (a pick before the close is legal with a negative offset): a
      // draw must never replace a choice the player made, so a player who now has a non-draft submission is left alone.
      if (fresh.state.submissions.some((s) => s.action === actionId && s.actor === player && s.status !== 'draft')) continue;
      const picks = planRandomPicks(fresh.def, actionId, player, fresh.state, rosterOf(fresh), fresh.seed);
      if (picks === null) {
        await openCheck(seasonId, planActionCheck(stage, index, actionId, player, 'no_valid_pick'), summary, job.revision);
        continue;
      }
      // The draw was validated as the system (planRandomPicks), so the submit must be too: a domain visible to admins only
      // has no pickable entries for a player. `onlyIfUnsubmitted` closes the window the check above leaves: the database
      // refuses to overwrite a pick the player submitted after that read (under the action's lock), and the player is
      // then left alone like one who was seen submitted: no count, no audit entry, no check. A pick that was submitted AND
      // locked (`lock: 'on_submit'`) or an action locked meanwhile answers `action_locked` instead (the function checks the
      // lock first): the same case, the choice stands or the action is closed, so the loop goes on with the other players.
      // `expectedRevision` is the format the policy and the draw belong to: `submitAction` validates and writes under that one
      // or refuses, so a draw never lands in a format an admin replaced or amended meanwhile (`format_context_stale`, retried
      // by the next pass).
      let written: Awaited<ReturnType<typeof submitAction>>;
      try {
        written = await port.submitAction({ seasonId, actionId, actorId: player, picks, audience: 'system', onlyIfUnsubmitted: true, expectedRevision: job.revision });
      } catch (error) {
        if (error instanceof FormatActionAlreadySubmittedError) continue;
        if (error instanceof FormatRuntimeError && error.code === 'action_locked') continue;
        // The format changed (attached again, amended, switched) or a concurrent grant took the last free unit or the exclusive
        // item the draw picked, between the draw and the write: the draw was made for a state that no longer exists. The
        // player is still waiting, so the next pass draws again against the new one; nothing is counted or audited now.
        if (
          error instanceof FormatRuntimeError &&
          (error.code === 'format_context_stale' || error.code === 'format_season_closed' || error.code === 'resource_capacity_reached' || error.code === 'resource_item_taken')
        ) {
          logger.warn(TAG, 'random pick skipped, the format or the holding changed meanwhile', { seasonId, action: actionId, code: error.code });
          continue;
        }
        throw error;
      }
      if (written.ok) {
        summary.picks += 1;
        // A pick the cron drew is indistinguishable from the player's own in the submission row, so it is recorded here. Like
        // the player's own submit, it names no giver when a relation still hides them (every site admin reads this log).
        const { giverHidden } = written;
        logAuditEvent({
          actor_id: null,
          actor_name: 'System',
          action: 'season.format.action.auto_pick',
          resource_type: 'season',
          resource_id: seasonId,
          metadata: {
            via: 'seeded_random_pick',
            action_id: actionId,
            pick_count: picks.length,
            ...(giverHidden ? { giver_hidden: true } : { player_id: player }),
          },
        });
        continue;
      }
      logger.warn(TAG, 'random pick refused', { seasonId, action: actionId, issues: written.issues.map((issue) => issue.code) });
      await openCheck(seasonId, planActionCheck(stage, index, actionId, player, written.issues[0]?.code ?? 'pick_refused'), summary, job.revision);
    }
  }

  /**
   * The status write did not complete the match: the outcome staged before it describes a forfeit that never happened. It
   * stays when its status is unknown (`current` null: the write may have committed). A match completed by now was
   * completed by another writer: an admin result rewrote the row, a player's confirmation (no admin intent) kept our
   * forfeit row; `staged` identifies our own row so exactly that one goes (and the played row takes its place). Without a
   * handle a completed match's row is left alone. Best effort, logged.
   */
  async function unstageForfeit(
    matchId: string,
    current: { status: string } | null,
    staged: StagedAdminOutcome | null
  ): Promise<void> {
    if (current === null || (current.status === 'completed' && staged === null)) return;
    try {
      await port.discardStagedAdminOutcome(matchId, staged);
    } catch (error) {
      logger.error(TAG, 'could not remove the staged outcome of a forfeit that did not complete', { matchId, error });
    }
  }

  /**
   * The forfeit of one match: the loser is the side without a team, the winner the other. The status write is a
   * compare-and-set on the status and the players the match was read with, so a result or a re-pairing that landed
   * meanwhile wins.
   */
  async function applyForfeit(
    job: PhaseJob,
    plan: ForfeitPlan,
    match: M,
    status: 'scheduled' | 'in_progress',
    summary: FormatCronSummary,
  ): Promise<void> {
    const transition = validateTransition(status, 'completed', {
      actor_id: 'system',
      is_admin: true,
      winner_id: plan.winnerId,
      player_1_id: match.player_1_id,
      player_2_id: match.player_2_id,
    });
    if (!transition.valid) {
      logger.warn(TAG, 'forfeit transition refused', { matchId: match.id, error: transition.error });
      return;
    }
    // The forfeit is decided from the context the pass loaded. The status write below decides that for good, in one
    // transaction; this read only spares a league that already left the kit (or whose format was replaced or amended) the
    // staging of an outcome that would be taken back at once. The next pass decides again.
    const head = await getSeasonKitHead(job.cron.season_id);
    if (head === null || head.engine !== 'kit' || head.revision !== job.revision) {
      logger.warn(TAG, 'a deadline forfeit is not applied, the league left the kit engine or its format changed since the pass read it; the next pass retries', {
        matchId: match.id,
        seasonId: job.cron.season_id,
      });
      return;
    }
    // The system's outcome row goes in BEFORE the status flip: a completed match must never lack the forfeit (the heal
    // would write a played row for it). A failed write leaves the match as it was; the next pass retries it.
    const adminOutcome = { kind: 'forfeit' as const, reason: plan.reason, setBy: null };
    // The storage mode is read before the first write, so finalize never reads it after the status flip (docs/rating.md,
    // "Storage mode"). A failed read applies nothing; the next pass retries.
    let storageMode: RatingStorageMode;
    try {
      storageMode = await port.resolveStorageMode();
    } catch (error) {
      summary.failures += 1;
      logger.error(TAG, 'could not read the rating storage mode; the forfeit is not applied', { matchId: match.id, error });
      return;
    }
    let staged: StagedAdminOutcome | null;
    try {
      staged = (await port.stageAdminOutcome(match.id, adminOutcome)) ?? null;
    } catch (error) {
      if (error instanceof StagedOutcomeBlockedError) {
        // A replay-tie disputed the match since it was read: its unresolved row is the dispute's, no forfeit happens.
        logger.info(TAG, 'the match was disputed meanwhile; no forfeit', { matchId: match.id });
        return;
      }
      summary.failures += 1;
      logger.error(TAG, 'could not write the forfeit outcome; the match stays as it is', { matchId: match.id, error });
      return;
    }
    let applied: boolean;
    try {
      applied = await port.completeForfeit({
        seasonId: job.cron.season_id,
        matchId: match.id,
        expectedStatus: status,
        player1Id: match.player_1_id,
        player2Id: match.player_2_id,
        winnerId: plan.winnerId,
        revision: job.revision,
      });
    } catch (error) {
      // The database refused it under the league's locks (the format changed, the league left the kit or it closed): nothing was
      // written, so the staged row goes whatever the match's status is now. A stale format is for the next pass to decide
      // (runPhase: not a failure); a closed league takes no forfeit at all.
      const closed = error instanceof FormatRuntimeError && error.code === 'format_season_closed';
      if (closed || isFormatContextStale(error)) {
        await unstageForfeit(match.id, await port.match(match.id).catch(() => null), staged);
        if (closed) {
          logger.info(TAG, 'no deadline forfeit, the league closed since the pass read it', { matchId: match.id });
          return;
        }
        throw error;
      }
      // The write threw, so it may have committed: a completed match may be this pass's own, whose row stays.
      const current = await port.match(match.id).catch(() => null);
      await unstageForfeit(match.id, current, current?.status === 'completed' ? null : staged);
      throw error;
    }
    if (!applied) {
      // The compare-and-set missed: a result or a re-pairing landed meanwhile and owns the row; the forfeit never happened.
      await unstageForfeit(match.id, await port.match(match.id).catch(() => null), staged);
      return;
    }
    // The status is committed: a cache expiry that throws (its tournament read failed) must not skip the finalize below, which
    // the auto-confirm heal cannot repair once the ratings are missing.
    try {
      await port.revalidate(port.ownerId(match), match.id);
    } catch (error) {
      logger.error(TAG, 'could not expire the pages of a forfeited match; the finalize goes on', { matchId: match.id, error });
    }
    port.auditForfeit(match, status, plan, job.phase.stage.key);
    const finalize = await port.finalize({
      match: { ...match, winner_id: plan.winnerId, status: 'completed' },
      winnerId: plan.winnerId,
      previousStatus: status,
      adminOutcome,
      storageMode,
    });
    if (!finalize.finalized || (finalize.failed_steps ?? []).length > 0) {
      logger.error(TAG, 'finalize of a deadline forfeit is incomplete; the auto-confirm heal retries it', {
        matchId: match.id,
        reason: finalize.reason ?? null,
        steps: finalize.failed_steps ?? [],
      });
    }
    summary.forfeits += 1;
  }

  async function applyRoundPolicy(
    job: PhaseJob,
    ctx: KitContext,
    policy: DeadlinePolicy,
    index: number,
    now: Date,
    summary: FormatCronSummary,
  ): Promise<void> {
    const rounds = await port.rounds(job.phase.id);
    const due = rounds.filter((round) => {
      const at = roundPolicyAt(job.calendar, policy, round.round_number, job.clock, round.deadline);
      return at !== null && at.getTime() <= now.getTime();
    });
    if (due.length === 0) return;

    const [matches, teams] = await Promise.all([port.matches(job.phase.id), port.teams(job.phase.id)]);
    const stage = job.phase.stage.key;
    const known = new Set(ctx.state.checks.map((check) => check.dedupe_key));
    for (const round of due) {
      for (const match of matches) {
        if (match.round_id !== round.id || (match.status !== 'scheduled' && match.status !== 'in_progress')) continue;
        // The team a player brings to a match is the row linked to it, else their planned row (no match): the rule of
        // `getPlayerTeamForMatch`, which the team audit, the broadcast and the cast use. Rows linked to other matches do not count.
        const teamed = new Set(teams.filter((team) => team.match_id === match.id || team.match_id === null).map((team) => team.player_id));
        if (policy.applies === 'team' && teamed.has(match.player_1_id) && teamed.has(match.player_2_id)) continue;
        const plan = planMatchPolicy({
          stage,
          policyIndex: index,
          policy,
          round: round.round_number,
          match: { id: match.id, player_1_id: match.player_1_id, player_2_id: match.player_2_id },
          teamed,
        });
        if (plan.kind === 'check') {
          if (!known.has(plan.check.dedupe_key)) await openCheck(ctx.seasonId, plan.check, summary, ctx.revision);
        } else {
          await applyForfeit(job, plan.forfeit, match, match.status, summary);
        }
      }
    }
  }

  /** How much a pass has changed so far: the context only needs a reload when this moved (or a policy threw). */
  const appliedCount = (summary: FormatCronSummary): number => summary.marks + summary.forfeits + summary.checks + summary.locks + summary.picks;

  type PassStep = { kind: 'mark'; mark: CalendarMark } | { kind: 'policy'; index: number };

  /**
   * What one pass does, in order. The due marks and the due action policies run by their own time, so a pass that runs late
   * does what passes on time would have done: a closing mark locks its action, and a seeded pick due before that mark (the
   * compiler requires it to be) has to land first. Round, match and team policies follow; they need
   * rounds, so they wait until the phase is active, while an action window can sit before round 1 in a phase that stays
   * `upcoming` until it has a round (a gift phase). The index stays the policy's position in the whole list: it is part of
   * every check and lock key.
   */
  function passSteps(job: PhaseJob, ctx: KitContext, now: Date): PassStep[] {
    const timed: { at: number; step: PassStep }[] = dueMarks(job.calendar, job.clock, now).flatMap((mark) => {
      const at = markAt(job.calendar, mark, job.clock);
      return at === null ? [] : [{ at: at.getTime(), step: { kind: 'mark' as const, mark } }];
    });
    job.calendar.deadlines.forEach((policy, index) => {
      if (policy.applies !== 'action' || policy.action === undefined) return;
      const rule = findAction(ctx.def, policy.action);
      const at = rule === null ? null : actionPolicyAt(job.calendar, policy, rule, job.clock);
      if (at !== null && at.getTime() <= now.getTime()) timed.push({ at: at.getTime(), step: { kind: 'policy', index } });
    });
    // The sort is stable: marks keep the order `dueMarks` gave them, policies their position in the list.
    const ordered = timed.sort((x, y) => x.at - y.at).map((entry) => entry.step);
    if (job.cron.status !== 'active') return ordered;
    const rest = job.calendar.deadlines.flatMap((policy, index): PassStep[] => (policy.applies === 'action' ? [] : [{ kind: 'policy', index }]));
    return [...ordered, ...rest];
  }

  async function runPhase(job: PhaseJob, ctx: KitContext, now: Date, summary: FormatCronSummary): Promise<KitContext> {
    let current = ctx;
    const stage = job.phase.stage.key;
    for (const step of passSteps(job, ctx, now)) {
      if (current.revision !== job.revision) {
        logger.warn(TAG, 'marks and deadline policies are not applied, the format changed since the pass read its calendar; the next pass retries', {
          seasonId: current.seasonId,
          stage,
        });
        break;
      }
      if (step.kind === 'mark') {
        const reloaded = await fireMark(job, current, step.mark, summary);
        if (reloaded === null) break;
        current = reloaded;
        continue;
      }
      const { index } = step;
      const policy = job.calendar.deadlines[index];
      const before = appliedCount(summary);
      let failed = false;
      try {
        if (policy.applies === 'action') await applyActionPolicy(job, current, policy, index, now, summary);
        else await applyRoundPolicy(job, current, policy, index, now, summary);
      } catch (error) {
        failed = true;
        if (isFormatContextStale(error)) {
          // The format changed after this pass loaded it (a check was opened under the old revision): nothing was written,
          // the next pass decides the policy again against the current format. Not a failure.
          logger.warn(TAG, 'deadline policy skipped, the format changed meanwhile; the next pass retries it', {
            seasonId: current.seasonId,
            stage,
            policy: index,
          });
        } else {
          summary.failures += 1;
          logger.error(TAG, 'deadline policy failed', { seasonId: current.seasonId, stage, policy: index, error });
        }
      }
      // The next step reads the state this one may have changed; a policy that applied nothing changed nothing.
      if (!failed && appliedCount(summary) === before) continue;
      const reloaded = await port.load(current.seasonId);
      if (reloaded !== null) current = reloaded;
    }
    return current;
  }

  /** Matches a pass may still backfill, reverts it may still retry and round ends it may still fire; shared by every league of the pass. */
  interface BackfillBudget {
    left: number;
    reverts: number;
    roundEnds: number;
  }

  /**
   * A stage that ran on the kit (`stage_start` fired) with every phase completed and no `stage_end`: its reaction failed right
   * after the status flip, and its immediate retries too. The advance it held (`advanceAfterStageEnd`) has no other trigger.
   * `completePhaseAtStageEnd` repeats only the reaction and the held advance on a completed phase. A stage is left alone while
   * a completed match still owes its effects (the event would be planned without them, and its key is used once), and one that
   * never started on the kit (finished before a switch of the engine) has nothing to repair. Returns whether anything applied.
   */
  async function retryFailedStageEnds(ctx: KitContext, summary: FormatCronSummary): Promise<boolean> {
    const fired = new Set(ctx.state.firedEventKeys);
    const keyOf = currentCompletionKeyOf(ctx.state.firedEventKeys);
    const stages = [...new Set(ctx.phases.map((phase) => phase.stage.key))].filter(
      (stage) => fired.has(eventKey({ event: 'stage_start', stage })) && !fired.has(eventKey({ event: 'stage_end', stage })),
    );
    let applied = false;
    for (const stage of stages) {
      const phases = ctx.phases.filter((phase) => phase.stage.key === stage);
      const rows = await Promise.all(phases.map((phase) => port.phase(phase.id)));
      if (rows.some((row) => row === null || row.status !== 'completed')) continue;
      const matches = (await Promise.all(phases.map((phase) => port.matches(phase.id)))).flat();
      if (matches.some((match) => awaitsCompletionEffects(match, fired, keyOf))) continue;
      const outcome = await port.completeStage(phases[phases.length - 1].id, `cron_retry:${stage}`, []);
      if (outcome !== 'reaction_failed') {
        applied = true;
        continue;
      }
      // A format changed during the pass answers the same as a real failure, and the next pass applies it cleanly.
      const head = await getSeasonKitHead(ctx.seasonId);
      if (head?.revision !== ctx.revision) {
        logger.warn(TAG, 'the stage end is retried next pass, the format changed meanwhile', { seasonId: ctx.seasonId, stage });
      } else {
        summary.failures += 1;
        logger.error(TAG, 'the reaction to a completed stage failed again; the next pass retries it', { seasonId: ctx.seasonId, stage });
      }
    }
    return applied;
  }

  /**
   * The finalized matches of a league's phases whose `match_completed` event never fired: the hook ran while the league
   * was not (yet) on the kit engine, or its failure was only logged. `onMatchCompleted` is idempotent by event key, so a
   * match swept twice applies once. At most `FORMAT_CRON_BACKFILL_PER_LEAGUE` matches per league and what is left of the
   * run's budget are handled, oldest finish first (`listFinalizedMatches`). A match whose hook fails stays missing and is
   * tried again by the next run, except for its team audit: once the event fired the match is no longer missing, so the
   * audit's transient failure is retried once right away and then reported as an `audit_unavailable` check (the heal never
   * sees a finalized match). If even opening that check fails (the check RPC is down for both calls), nothing retries the
   * audit: the run counts a failure and logs it, and an admin has to look at the match. Returns whether anything fired (the
   * context is stale then).
   */
  async function backfillMatchCompleted(ctx: KitContext, budget: BackfillBudget, summary: FormatCronSummary): Promise<boolean> {
    if (budget.left <= 0 || ctx.phases.length === 0) return false;
    const finalized = await port.finalized(ctx.phases.map((phase) => phase.id));
    const fired = new Set(ctx.state.firedEventKeys);
    const keyOf = currentCompletionKeyOf(ctx.state.firedEventKeys);
    const missing = finalized.filter((match) => !fired.has(keyOf(match.id))).slice(0, Math.min(budget.left, FORMAT_CRON_BACKFILL_PER_LEAGUE));
    let applied = false;
    for (const match of missing) {
      budget.left -= 1;
      // A league on the kit engine is a custom league (`isKitCandidate`).
      // The hook is idempotent by key, so the second call repeats only what failed.
      // A hook refused only because the format changed meanwhile (`format_context_stale`) is not retried at once and not a failure:
      // it wrote nothing and used no key, so the next run backfills the match against the current format.
      const report = newHookReport();
      const ok =
        (await port.completed(ctx, match, 'always', report)) ||
        (!isStaleOnly(report) && (await port.completed(ctx, match, 'never', report)));
      if (ok) {
        summary.completions_backfilled += 1;
        applied = true;
      } else if (isStaleOnly(report)) {
        logger.warn(TAG, 'match_completed backfill skipped, the format changed meanwhile; it is tried again next run', { seasonId: ctx.seasonId, matchId: match.id });
      } else {
        summary.failures += 1;
        // A hook that failed before its event key was logged is tried again by the next run; one that failed after it (a team
        // audit whose check could not even be opened) is no longer missing, so this log is the only trace of it.
        logger.error(TAG, 'match_completed backfill failed; it is tried again next run only while its event has not fired', { seasonId: ctx.seasonId, matchId: match.id });
      }
    }
    return applied;
  }

  /**
   * The completed rounds of a league whose `round_end` event never fired: the hook of the completion
   * (`PATCH rounds/[rid]`, `onRoundCompleted`) failed, was refused because the format changed meanwhile, or was deferred behind
   * a `match_completed` that had not fired (the match backfill above runs first in the pass, so a deferral is usually settled
   * by the time this sweep looks). `unfiredRoundEnds` picks one round per (stage, round number), earliest first; at most
   * `FORMAT_CRON_ROUND_END_PER_LEAGUE` rounds per league and what is left of the run's budget are handled. The hook is
   * idempotent by key and runs the stage's `end_when` after the event, so a repeat applies nothing twice. A round the hook
   * still defers is not a failure and is looked at again next run. Returns whether anything was handled (the context is
   * stale then).
   */
  async function backfillRoundEnds(ctx: KitContext, budget: BackfillBudget, summary: FormatCronSummary): Promise<boolean> {
    if (budget.roundEnds <= 0 || ctx.phases.length === 0) return false;
    const rounds = await port.roundStatuses(ctx.phases.map((phase) => phase.id));
    const stageOfPhase = new Map(ctx.phases.map((phase) => [phase.id, phase.stage.key]));
    const missing = unfiredRoundEnds(stageOfPhase, rounds, ctx.state.firedEventKeys, (round) => round.phase_id).slice(0, Math.min(budget.roundEnds, FORMAT_CRON_ROUND_END_PER_LEAGUE));
    let applied = false;
    for (const round of missing) {
      budget.roundEnds -= 1;
      // A league on the kit engine is a custom league (`isKitCandidate`).
      const report = newHookReport();
      const ok = await port.roundCompleted(ctx, round, report);
      if (ok) {
        applied = true;
        logger.info(TAG, 'a pending round_end was fired', { seasonId: ctx.seasonId, roundId: round.id });
      } else if (isStaleOnly(report)) {
        logger.warn(TAG, 'round_end backfill skipped, the format changed meanwhile; it is tried again next run', { seasonId: ctx.seasonId, roundId: round.id });
      } else if (report.failed) {
        summary.failures += 1;
        logger.error(TAG, 'round_end backfill failed; it is tried again next run while its event has not fired', { seasonId: ctx.seasonId, roundId: round.id });
      } else {
        logger.info(TAG, 'round_end still deferred behind a match_completed; it is tried again next run', { seasonId: ctx.seasonId, roundId: round.id });
      }
    }
    return applied;
  }

  /**
   * The matches whose current `match_completed` key (`currentCompletionKeyOf`) has fired: a completion that no revert has taken
   * back. Sorted by id so the scan window is stable between runs.
   */

  /**
   * Retries the reverts that never applied. A match whose current `match_completed` key is fired while the match is not
   * completed is one whose `match_reverted` event is missing (a successful revert advances the generation, so the key it
   * reverted is no longer the current one). `revertMatchCompletion` is idempotent per key, so a call that overlaps the
   * original one, or repeats, applies nothing twice; each match is read again right before it, so one completed again in
   * the meantime is left alone. The scan covers `FORMAT_CRON_REVERT_SCAN_LIMIT` matches per league and run in a window
   * that moves on per slot, and at most `FORMAT_CRON_REVERT_PER_LEAGUE` reverts per league and what is left of the run's
   * budget are made. With `scanAll` (a completed or archived league) every candidate is scanned instead: such a league is
   * visited only every few slots, so its slot parity is fixed and a slot-keyed window could land on the same offset at every
   * visit and never reach part of a large league; the scan is a chunked indexed read and the window of idle leagues is small. A failed revert counts a failure and is tried again by the next run. Returns whether anything was
   * reverted (the context is stale then).
   */
  async function healPendingReverts(
    ctx: KitContext,
    now: Date,
    budget: BackfillBudget,
    summary: FormatCronSummary,
    scanAll: boolean = false,
  ): Promise<boolean> {
    if (budget.reverts <= 0 || ctx.phases.length === 0) return false;
    const candidates = currentlyCompletedMatchIds(ctx.state.firedEventKeys);
    if (candidates.length === 0) return false;
    const start = scanAll ? 0 : cronWindowStart(now, candidates.length, FORMAT_CRON_REVERT_SCAN_LIMIT);
    const rotated = [...candidates.slice(start), ...candidates.slice(0, start)];
    const scanned = scanAll ? rotated : rotated.slice(0, FORMAT_CRON_REVERT_SCAN_LIMIT);
    const pending = (await port.uncompleted(ctx.phases.map((phase) => phase.id), scanned)).slice(
      0,
      Math.min(budget.reverts, FORMAT_CRON_REVERT_PER_LEAGUE),
    );
    let applied = false;
    for (const row of pending) {
      budget.reverts -= 1;
      const current = await port.match(row.id).catch(() => null);
      // Gone, or completed again since the read: the revert of the old completion is no longer this pass's to make.
      if (current === null || current.status === 'completed') continue;
      const report = newHookReport();
      if (await port.reverted(ctx, row, report)) {
        applied = true;
        logger.info(TAG, 'a pending match_reverted was applied', { seasonId: ctx.seasonId, matchId: row.id });
      } else if (isStaleOnly(report)) {
        // The format changed after this pass loaded it: nothing was written, the next run retries. Not a failure.
        logger.warn(TAG, 'match_reverted retry skipped, the format changed meanwhile; it is tried again next run', { seasonId: ctx.seasonId, matchId: row.id });
      } else {
        summary.failures += 1;
        logger.error(TAG, 'match_reverted retry failed; it is tried again next run', { seasonId: ctx.seasonId, matchId: row.id });
      }
    }
    return applied;
  }

  /**
   * The repairs that read the league's state, not its calendar, in the order that lets each use what the one before settled: the
   * `action_locked` events a lost cascade or a manual lock left, the pending reverts, the `match_completed` backfill and the
   * `round_end` backfill (a round deferred behind a missing `match_completed` is ready by then). The context is reloaded after
   * a step that changed something; null when the league left the kit meanwhile.
   */
  async function repairLeague(ctx: KitContext, now: Date, summary: FormatCronSummary, budget: BackfillBudget, scanAll: boolean): Promise<KitContext | null> {
    let current = ctx;
    const steps: Array<() => Promise<boolean>> = [
      async () => (await port.fireLockedActionEvents(ctx.seasonId, null, { context: current })).length > 0,
      () => healPendingReverts(current, now, budget, summary, scanAll),
      () => backfillMatchCompleted(current, budget, summary),
      () => backfillRoundEnds(current, budget, summary),
      () => retryFailedStageEnds(current, summary),
    ];
    for (const step of steps) {
      if (!(await step())) continue;
      const reloaded = await port.load(ctx.seasonId);
      if (reloaded === null) return null;
      current = reloaded;
    }
    return current;
  }

  /**
   * A completed or archived league: the state-derived repairs only (`repairLeague`, the revert heal over every candidate). A
   * match reopened after the season closed whose revert failed, or a `round_end` or lock event still pending when the season
   * was completed, would otherwise keep its missing effects for ever.
   */
  async function runIdleLeague(seasonId: string, now: Date, summary: FormatCronSummary, budget: BackfillBudget): Promise<void> {
    const ctx = await port.load(seasonId);
    if (ctx === null) return;
    await repairLeague(ctx, now, summary, budget, true);
  }

  async function runLeague(
    seasonId: string,
    crons: readonly KitCronPhase[],
    now: Date,
    summary: FormatCronSummary,
    budget: BackfillBudget,
  ): Promise<void> {
    const loaded = await port.load(seasonId);
    if (loaded === null) return;
    let ctx = await repairLeague(loaded, now, summary, budget, false);
    if (ctx === null) return;
    for (const cron of crons) {
      const phase = phaseById(ctx, cron.id);
      const stage: Stage | undefined = phase?.stage;
      if (phase === undefined || stage?.calendar === undefined) continue;
      const job: PhaseJob = {
        cron,
        phase,
        calendar: stage.calendar,
        clock: { seasonStart: cron.season_start_date, shiftSeconds: cron.clock_shift_seconds },
        revision: ctx.revision,
      };
      ctx = await runPhase(job, ctx, now, summary);
    }
  }

  /**
   * One pass over the running kit leagues, plus the expiry of open challenges (which needs no calendar) and the purge of old
   * in-app notifications. Never throws: a failure is logged and counted in `failures`.
   */
  async function runPass(now: Date = new Date(), options: FormatCronOptions = {}): Promise<FormatCronSummary> {
    const summary = emptySummary();
    const clock = options.clock ?? Date.now;
    const deadline = clock() + (options.budgetMs ?? FORMAT_CRON_BUDGET_MS);
    const bySeason = new Map<string, KitCronPhase[]>();
    try {
      for (const phase of await port.calendarPhases()) bySeason.set(phase.season_id, [...(bySeason.get(phase.season_id) ?? []), phase]);
    } catch (error) {
      summary.failures += 1;
      logger.error(TAG, 'could not list the running leagues', { error });
    }
    try {
      // A league without a calendar has no phase to run, but its lost lock events and completions are repaired too.
      for (const seasonId of await port.runningSeasons()) if (!bySeason.has(seasonId)) bySeason.set(seasonId, []);
    } catch (error) {
      summary.failures += 1;
      logger.error(TAG, 'could not list the running leagues without a calendar', { error });
    }
    const backfill: BackfillBudget = { left: FORMAT_CRON_BACKFILL_LIMIT, reverts: FORMAT_CRON_REVERT_LIMIT, roundEnds: FORMAT_CRON_ROUND_END_LIMIT };

    const sorted = [...bySeason.keys()].sort();
    const start = cronWindowStart(now, sorted.length);
    const taken = [...sorted.slice(start), ...sorted.slice(0, start)].slice(0, FORMAT_CRON_LEAGUE_LIMIT);
    const offset = cronOrderOffset(now, taken.length);
    const window = [...taken.slice(offset), ...taken.slice(0, offset)];
    summary.deferred = sorted.length - window.length;
    if (summary.deferred > 0) logger.warn(TAG, 'more leagues than one run handles', { leagues: sorted.length, limit: FORMAT_CRON_LEAGUE_LIMIT, start });
    for (const [position, seasonId] of window.entries()) {
      if (clock() >= deadline) {
        summary.deferred += window.length - position;
        logger.warn(TAG, 'time budget used up; the remaining leagues wait for the next run', { handled: summary.leagues, left: window.length - position });
        break;
      }
      summary.leagues += 1;
      try {
        await runLeague(seasonId, bySeason.get(seasonId) ?? [], now, summary, backfill);
      } catch (error) {
        if (isFormatContextStale(error)) {
          // An admin replaced or amended the format after this pass loaded it: the event that was planned for the old one
          // was refused before it was logged, so the next pass plans it again against the current format. Not a failure.
          logger.warn(TAG, 'the format changed during the pass; the league is retried next pass', { seasonId });
        } else {
          summary.failures += 1;
          logger.error(TAG, 'league cron pass failed', { seasonId, error });
        }
      }
    }

    // The completed and archived leagues come last: the heal only, in a small window, while revert budget and time are left.
    let idle: string[] = [];
    try {
      const running = new Set(bySeason.keys());
      idle = (await port.idleSeasons()).filter((seasonId) => !running.has(seasonId)).sort();
    } catch (error) {
      summary.failures += 1;
      logger.error(TAG, 'could not list the completed or archived leagues', { error });
    }
    const idleStart = cronWindowStart(now, idle.length, FORMAT_CRON_IDLE_LEAGUE_LIMIT);
    const idleWindow = [...idle.slice(idleStart), ...idle.slice(0, idleStart)].slice(0, FORMAT_CRON_IDLE_LEAGUE_LIMIT);
    for (const seasonId of idleWindow) {
      if ((backfill.reverts <= 0 && backfill.left <= 0 && backfill.roundEnds <= 0) || clock() >= deadline) break;
      try {
        await runIdleLeague(seasonId, now, summary, backfill);
      } catch (error) {
        if (isFormatContextStale(error)) {
          logger.warn(TAG, 'the format changed during the pass; the league is retried next pass', { seasonId });
        } else {
          summary.failures += 1;
          logger.error(TAG, 'completed league revert heal failed', { seasonId, error });
        }
      }
    }

    try {
      summary.challenges_expired = await port.expireChallenges(null);
    } catch (error) {
      summary.failures += 1;
      logger.error(TAG, 'could not expire challenges', { error });
    }

    try {
      summary.notifications_purged = await port.purgeNotifications(new Date(now.getTime() - NOTIFICATION_RETENTION_DAYS * 86_400_000));
    } catch (error) {
      summary.failures += 1;
      logger.error(TAG, 'could not purge old notifications', { error });
    }
    return summary;
  }

  return runPass;
}

const legacyFormatCronPass = createFormatCronPass<MatchWithPlayers>({
  load: (id) => loadFreshKitContext(id),
  fireEvent: (...args) => fireEvent(...args),
  fireLockedActionEvents: (...args) => fireLockedActionEvents(...args),
  calendarPhases: () => listKitCronPhases(),
  runningSeasons: () => listKitSeasonIds(),
  idleSeasons: () => listKitIdleSeasonIds(),
  finalized: async (ids) => (await listFinalizedMatches(ids)).map(({ tournament_id, ...row }) => ({ ...row, phase_id: tournament_id })),
  uncompleted: async (ids, matches) => (await listUncompletedMatches(ids, matches)).map(({ tournament_id, ...row }) => ({ ...row, phase_id: tournament_id })),
  roundStatuses: async (ids) => (await listRoundStatusesByTournamentIds(ids)).map(({ tournament_id, ...row }) => ({ ...row, phase_id: tournament_id })),
  phase: (id) => getTournamentById(id),
  rounds: (id) => getRoundsByTournament(id),
  matches: (id) => getMatchesByTournament(id),
  match: (id) => getMatchById(id),
  ownerId: (match) => match.tournament_id,
  teams: (id) => listTeamsByTournament(id),
  submitAction: (...args) => submitAction(...args),
  completeForfeit: (input) => completeFormatForfeit(input),
  stageAdminOutcome: (...args) => stageAdminOutcome(...args),
  discardStagedAdminOutcome: (...args) => discardStagedAdminOutcome(...args),
  resolveStorageMode: () => resolveRatingStorageMode(),
  finalize: (input) => finalizeMatchCompletion(input),
  revalidate: (ownerId, matchId) => revalidateMatchPages(ownerId, matchId),
  auditForfeit: (match, status, plan, stage) => logAuditEvent({
    actor_id: null, actor_name: 'System', action: 'match.admin_result', resource_type: 'match',
    resource_id: match.id, resource_name: `${match.player_1_name} vs ${match.player_2_name}`,
    changes: { status: { before: status, after: 'completed' }, winner_id: { before: match.winner_id, after: plan.winnerId } },
    metadata: { via: 'deadline_policy', outcome: 'forfeit', tournament_id: match.tournament_id, loser_id: plan.loserId, reason: plan.reason, stage },
  }),
  completed: (ctx, match, auditRetry, report) => onMatchCompleted({
    tournament: { id: match.phase_id, season_id: ctx.seasonId, season_format_type: 'custom' },
    matchId: match.id, roundId: match.round_id, player1Id: match.player_1_id, player2Id: match.player_2_id,
    winnerId: match.winner_id, ...(match.confirmed_at != null ? { confirmedAt: match.confirmed_at } : {}), auditRetry, report,
  }),
  reverted: (_ctx, row, report) => revertMatchCompletion({ tournamentId: row.phase_id, matchId: row.id, report }),
  roundCompleted: (ctx, round, report) => onRoundCompleted({
    tournament: { id: round.phase_id, season_id: ctx.seasonId, season_format_type: 'custom' }, roundId: round.id, report,
  }),
  completeStage: (...args) => completePhaseAtStageEnd(...args),
  expireChallenges: (...args) => expireChallenges(...args),
  purgeNotifications: (...args) => purgeFormatNotifications(...args),
});

export async function runFormatCronPass(now: Date = new Date(), options: FormatCronOptions = {}): Promise<FormatCronSummary> {
  return legacyFormatCronPass(now, options);
}
