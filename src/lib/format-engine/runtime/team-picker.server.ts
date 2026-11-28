import 'server-only';

import { listSpeciesForFormat, type FormatSpeciesListItem } from '@/lib/pkmn/species-list';
import { getSeasonKitHead } from '@/lib/supabase/queries/format-engine';
import { getPhaseMatchById } from '@/lib/supabase/queries/phase-matches';
import { getPhaseRoundById, getRoundsByPhase } from '@/lib/supabase/queries/phase-rounds';
import { getMatchById } from '@/lib/supabase/queries/matches';
import { getRoundById } from '@/lib/supabase/queries/rounds';
import { getSeasonById } from '@/lib/supabase/queries/seasons';
import type { Ruleset } from '@/types/ruleset';
import { calendarRoundAt } from './calendar';
import { loadKitContext, phaseById, type KitPhaseInfo } from './load';
import { teamPoolSpecies, teamSpeciesAllowed } from './team';
import { currentPhaseRound, resolveTeamMembers } from './team-server';

interface TeamPickerInput {
  seasonId: string;
  phaseId: string;
  playerId: string | null;
  includeHoldings?: boolean;
  ruleset: Ruleset | null;
  native: boolean;
  matchId?: string | null;
}

async function pickerRound(input: TeamPickerInput, phase: KitPhaseInfo): Promise<number | null> {
  if (input.matchId) {
    if (input.native) {
      const match = await getPhaseMatchById(input.matchId);
      return match?.phase_id === phase.id
        ? (await getPhaseRoundById(match.round_id, phase.id))?.round_number ?? null : null;
    }
    const match = await getMatchById(input.matchId);
    return match?.tournament_id === phase.id ? (await getRoundById(match.round_id))?.round_number ?? null : null;
  }

  if (!input.native) return currentPhaseRound(phase.id);
  const rounds = await getRoundsByPhase(phase.id);
  const latest = rounds.reduce((max, round) => Math.max(max, round.round_number), 1);
  if (latest === 1 || phase.stage.calendar === undefined) return latest;
  const [season, head] = await Promise.all([getSeasonById(input.seasonId), getSeasonKitHead(input.seasonId)]);
  const calendar = calendarRoundAt(phase.stage.calendar, {
    seasonStart: season?.start_date ?? null,
    shiftSeconds: head?.clockShiftSeconds ?? 0,
  }, new Date());
  return calendar === null ? latest : Math.min(latest, calendar);
}

/** An authenticated player's picker for the pinned stage and ruleset. Null leaves non-kit pickers on their normal path. */
export async function loadTeamPickerSpecies(input: TeamPickerInput): Promise<FormatSpeciesListItem[] | null> {
  const { seasonId, playerId, ruleset } = input;
  const ctx = await loadKitContext(seasonId);
  if (ctx === null) return null;
  const phase = phaseById(ctx, input.phaseId);
  if (!phase || playerId === null || !phase.members.includes(playerId) || ruleset === null) return [];
  const round = await pickerRound(input, phase);
  if (round === null) return [];

  const national = ruleset.rules.universe === 'national';
  const rule = ruleset.rules.pokemon;
  const listed = new Set(rule.ids);
  const allowedRawIds = rule.mode === 'allow' ? listed : undefined;
  // A site admin can correct another player's team without learning their private gifts from the picker.
  const state = input.includeHoldings === false
    ? { ...ctx.state, items: ctx.state.items.filter((item) => item.player_id !== playerId) }
    : ctx.state;
  const pool = teamPoolSpecies({ ...ctx, state, playerId });
  const hasPools = (ctx.def.domains?.length ?? 0) > 0 || pool.size > 0;
  const ids = hasPools ? [...pool] : allowedRawIds === undefined ? undefined : [...allowedRawIds];
  const allowed = teamSpeciesAllowed({ ...ctx, state, playerId, round, constraints: phase.stage.constraints ?? [] });
  return listSpeciesForFormat(ruleset.gen, ruleset.base_format, { national, ids, allowedRawIds }).filter((species) => {
    if (listed.has(species.id) !== (rule.mode === 'allow')) return false;
    const [member] = resolveTeamMembers([{ species: species.name }], ruleset.gen, national);
    return allowed(member);
  });
}
