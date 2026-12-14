import { createAutoConfirmRunner, type AutoConfirmStorage } from '@/lib/match/auto-confirm';
import { resolveRatingStorageMode } from '@/lib/rating/storage-mode';
import { phaseMatchMachine } from './phase-match-state';
import {
  getPhaseMatchById,
  listPhaseMatchesNeedingFinalize,
  listPhaseMatchesReadyForAutoConfirm,
  updatePhaseMatchStatus,
} from '@/lib/supabase/queries/phase-matches';
import type { PhaseMatchWithPlayers } from '@/types/league-phase-match';

type PhaseFinalizer = Pick<AutoConfirmStorage<PhaseMatchWithPlayers>,
  'finalizeMatchCompletion' | 'healMatchFinalization' | 'findMatchesNeedingAdmin'>;

export function createPhaseAutoConfirmRunner(finalizer: PhaseFinalizer) {
  return createAutoConfirmRunner<PhaseMatchWithPlayers>({
    ...finalizer,
    resolveStorageMode: () => resolveRatingStorageMode(),
    machine: phaseMatchMachine,
    resourceType: 'phase_match',
    auditOwner: (match) => ({ phase_id: match.phase_id }),
    getMatchById: (...args) => getPhaseMatchById(...args),
    listMatchesNeedingFinalize: (...args) => listPhaseMatchesNeedingFinalize(...args),
    listMatchesReadyForAutoConfirm: (...args) => listPhaseMatchesReadyForAutoConfirm(...args),
    updateMatchStatus: (...args) => updatePhaseMatchStatus(...args),
  });
}
