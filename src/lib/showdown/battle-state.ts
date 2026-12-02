import { defineMachine } from '@/lib/state-machine/machine';

/**
 * Ingest lifecycle of a self-hosted Pokémon Showdown battle webhook (`showdown_battles.status`).
 *
 * Every delivery lands in `received` (idempotent on `battle_id` PK) and transitions once
 * to `recorded` (linked to a match/game), `unmatched` (no open match found), `ambiguous`
 * (multiple open matches or colliding `ps_username`), `roster_violation` (a team broke a
 * draft/EPB roster check), or `failed` (parse/pipeline error). An admin can `retry` any
 * non-recorded terminal outcome back to `received`, or directly `assign` an unresolved battle
 * to a specific match (`recorded`).
 *
 * Client-safe: the admin Showdown battle inbox derives row actions from `transitionsFrom`.
 */
export const SHOWDOWN_BATTLE_STATUSES = [
  'received',
  'recorded',
  'unmatched',
  'ambiguous',
  'roster_violation',
  'failed',
] as const;

export type ShowdownBattleStatus = (typeof SHOWDOWN_BATTLE_STATUSES)[number];

export const showdownBattleMachine = defineMachine({
  id: 'showdown.battle',
  title: 'Showdown battle ingest status',
  storage: 'showdown_battles.status (CHECK received | recorded | unmatched | ambiguous | roster_violation | failed), match_id, game_id, phase_match_id, phase_game_id, error_code',
  summary:
    'Tracks each battle webhook delivered from the self-hosted Pokémon Showdown server by its unique battle_id. A newly delivered battle starts in received and resolves into recorded, unmatched, ambiguous, roster_violation, or failed. Admins can retry unresolved or failed battles back to received (re-running auto-matching) or explicitly assign an unresolved battle to a target match (recorded).',
  doc: 'docs/showdown.md',
  states: SHOWDOWN_BATTLE_STATUSES,
  initial: ['received'],
  terminal: ['recorded'],
  actors: ['system', 'admin'],
  transitions: [
    {
      event: 'record',
      from: ['received'],
      to: 'recorded',
      actors: ['system', 'admin'],
      writers: ['src/lib/showdown/ingest.ts', 'src/lib/supabase/queries/showdown-battles.ts'],
      note: 'Battle matched a single open match, passed roster validation, and wrote a game through recordGameResult.',
    },
    {
      event: 'mark_unmatched',
      from: ['received'],
      to: 'unmatched',
      actors: ['system'],
      writers: ['src/lib/showdown/ingest.ts', 'src/lib/supabase/queries/showdown-battles.ts'],
      note: 'No open match found for the two players and pinned ruleset version.',
    },
    {
      event: 'mark_ambiguous',
      from: ['received'],
      to: 'ambiguous',
      actors: ['system'],
      writers: ['src/lib/showdown/ingest.ts', 'src/lib/supabase/queries/showdown-battles.ts'],
      note: 'Multiple open candidate matches or duplicate ps_username match; stored for admin review without guessing.',
    },
    {
      event: 'mark_roster_violation',
      from: ['received'],
      to: 'roster_violation',
      actors: ['system'],
      writers: ['src/lib/showdown/ingest.ts', 'src/lib/supabase/queries/showdown-battles.ts'],
      note: 'A team contained species outside the player draft/EPB roster; game not recorded until an admin decides.',
    },
    {
      event: 'mark_failed',
      from: ['received'],
      to: 'failed',
      actors: ['system'],
      writers: ['src/lib/showdown/ingest.ts', 'src/lib/supabase/queries/showdown-battles.ts'],
      note: 'Log parsing or downstream pipeline threw an error; raw_log is kept so an admin can retry.',
    },
    {
      event: 'retry',
      from: ['unmatched', 'ambiguous', 'roster_violation', 'failed'],
      to: 'received',
      actors: ['admin'],
      writers: [
        'src/app/api/admin/showdown/battles/[battleId]/retry/route.ts',
        'src/lib/supabase/queries/showdown-battles.ts',
      ],
      note: 'Resets an unresolved or failed battle back to received so ingest re-evaluates it.',
    },
    {
      event: 'assign',
      from: ['unmatched', 'ambiguous', 'roster_violation'],
      to: 'recorded',
      actors: ['admin'],
      writers: [
        'src/app/api/admin/showdown/battles/[battleId]/assign/route.ts',
        'src/lib/supabase/queries/showdown-battles.ts',
      ],
      note: 'Admin assigns an unresolved battle to a specific match (with optional roster override) and records the game.',
    },
  ],
});
