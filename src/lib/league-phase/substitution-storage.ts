import { getPhasesBySeasonId, getPhaseParticipants, swapPhaseParticipant } from '@/lib/supabase/queries/league-phases';
import { getGroupMembershipsInPhase } from '@/lib/supabase/queries/phase-groups';
import { getScheduledMatchesForPlayerInPhase, repairScheduledPhaseMatchPairing } from '@/lib/supabase/queries/phase-matches';
import { cancelPendingPhaseMatchProposalsForMatch } from '@/lib/supabase/queries/match-proposals';
import { moveFormatSeat } from '@/lib/supabase/queries/format-substitute';
import type { NativeSubstituteAffectedMatch, SubstitutionStoragePort } from '@/lib/season/substitute';

export interface NativeSubstitutionCallbacks {
  matches: (phases: Array<{ id: string; name: string }>, playerId: string) => Promise<NativeSubstituteAffectedMatch[]>;
  cancelProposals: SubstitutionStoragePort['cancelProposals'];
  repairMatch: SubstitutionStoragePort['repairMatch'];
  moveSeat: SubstitutionStoragePort['moveSeat'];
}

export function createNativeSubstitutionStorage(callbacks: NativeSubstitutionCallbacks): Extract<SubstitutionStoragePort, { kind: 'phase' }> {
  return {
    kind: 'phase',
    stages: (seasonId) => getPhasesBySeasonId(seasonId),
    participants: (phaseId) => getPhaseParticipants(phaseId),
    memberships: (phaseId, playerIds) => getGroupMembershipsInPhase(phaseId, playerIds),
    swapEnrollment: (phaseId, outPlayerId, inPlayerId) => swapPhaseParticipant(phaseId, outPlayerId, inPlayerId),
    ...callbacks,
  };
}

async function findRepairablePhaseMatches(
  phases: Array<{ id: string; name: string }>,
  outPlayerId: string,
): Promise<NativeSubstituteAffectedMatch[]> {
  const affected: NativeSubstituteAffectedMatch[] = [];
  for (const phase of phases) {
    const matches = await getScheduledMatchesForPlayerInPhase(phase.id, outPlayerId);
    for (const match of matches) {
      if (match.status !== 'scheduled') continue;
      if (match.games.length > 0) continue;
      if (match.player_1_id !== outPlayerId && match.player_2_id !== outPlayerId) continue;
      affected.push({
        match_id: match.id,
        phase_id: match.phase_id,
        phase_name: phase.name,
        round_id: match.round_id,
        player_1_id: match.player_1_id,
        player_2_id: match.player_2_id,
        player_1_name: match.player_1_name,
        player_2_name: match.player_2_name,
      });
    }
  }
  return affected;
}

export const nativeSubstitutionStorage: Extract<SubstitutionStoragePort, { kind: 'phase' }> =
  createNativeSubstitutionStorage({
    matches: (phases, outPlayerId) => findRepairablePhaseMatches(phases, outPlayerId),
    cancelProposals: (matchId) => cancelPendingPhaseMatchProposalsForMatch(matchId),
    repairMatch: (matchId, expected, next) => repairScheduledPhaseMatchPairing(matchId, expected, next),
    moveSeat: (input) => moveFormatSeat(input),
  });
