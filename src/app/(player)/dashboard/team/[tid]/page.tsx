import { notFound, redirect } from 'next/navigation';
import AuthGuard from '@/components/shared/AuthGuard';
import TeambuilderClient from '@/components/teambuilder/TeambuilderClient';
import { getTeamById, getTeamVisibilityFacts } from '@/lib/supabase/queries/teams';
import { getPhaseMatchById } from '@/lib/supabase/queries/phase-matches';
import { getPhaseById } from '@/lib/supabase/queries/league-phases';
import { isCompletedMatchLocked } from '@/lib/team/completed-match-lock';
import { canWriteTeam, teamLockState } from '@/lib/team/team-roster-state';
import { getTournamentById } from '@/lib/supabase/queries/tournaments';
import { getRulesetById } from '@/lib/supabase/queries/rulesets';
import { getInitialPoolForPlayer } from '@/lib/draft/player-pool';
import { loadTeamPickerSpecies } from '@/lib/format-engine/runtime/team-picker.server';
import { getLiveAccess } from '@/lib/auth/helpers';
import { redirectUnregisteredPlayerToDashboard } from '@/lib/auth/redirect-to-sign-in';
import { resolveIdOnlyTeamRoute } from '@/lib/league-phase/team-route-owner';
import { isValidUuid } from '@/lib/utils/uuid';

export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ tid: string }>;
}

export default async function DashboardTeamPage({ params }: PageProps) {
  const { tid } = await params;
  // The page renders the full roster, so the owner-or-admin gate reads the
  // live player and roles (AGENTS.md: view gates use getLiveAccess, never the
  // up-to-5-minutes-stale session copy): a revoked admin loses access at once.
  const access = await getLiveAccess();
  const player = access?.player;
  if (!access) redirect('/');
  if (!player) redirectUnregisteredPlayerToDashboard();

  // A malformed id names no team (the uuid filter would fail as a 500).
  if (!isValidUuid(tid)) notFound();

  // The id's owner decides the store (a league phase team, or the legacy row): a link that worked before the
  // transfer keeps working, reading the row the transfer kept under the same id.
  const owner = await resolveIdOnlyTeamRoute(tid);
  if (owner?.kind === 'phase') {
    const team = owner.team;
    if (team.player_id !== player.playerId && !access.isSiteAdmin) redirect('/dashboard');

    const phase = await getPhaseById(team.phase_id);
    if (!phase) notFound();
    const [ruleset, draftPool, completedMatch] = await Promise.all([
      getRulesetById(phase.ruleset_id),
      // The team owner's pool: the season's, or the owner's group's in a league with groups.
      getInitialPoolForPlayer(phase.season_id, team.player_id),
      // A team registered for a completed match is final (the save answers 409 team_match_completed); a site admin
      // keeps the correction path, so the editor stays open for them.
      team.match_id && !access.isSiteAdmin
        ? getPhaseMatchById(team.match_id).then((match) => match?.status === 'completed')
        : Promise.resolve(false),
    ]);

    const lockState = teamLockState({ locked: team.locked, linkedToMatch: !!team.match_id, closure: null, matchCompleted: completedMatch });
    const editable = canWriteTeam(lockState, 'edit', access.isSiteAdmin ? 'admin' : 'owner');
    const kitSpecies = phase.season_format_type === 'custom' || phase.format_stage_key != null
      ? await loadTeamPickerSpecies({
        seasonId: phase.season_id, phaseId: phase.id, playerId: team.player_id,
        includeHoldings: team.player_id === player.playerId,
        ruleset, native: true, matchId: team.match_id,
      })
      : null;

    return (
      <AuthGuard>
        <TeambuilderClient
          tournamentId={null}
          phaseId={phase.id}
          matchId={team.match_id}
          rulesetId={ruleset?.id}
          rulesetName={ruleset?.name}
          baseFormat={ruleset?.base_format}
          gen={ruleset?.gen}
          universe={ruleset?.universe}
          kitSpecies={kitSpecies}
          seasonId={phase.season_id}
          isDraftLeague={!!draftPool}
          initialPokemon={team.pokemon}
          teamId={team.id}
          teamName={team.name}
          locked={!editable}
          lockReason={lockState === 'match_completed' ? 'completed_match' : 'tournament'}
        />
      </AuthGuard>
    );
  }

  const team = await getTeamById(tid);
  if (!team) notFound();

  // Only the owner (or a site admin) can view this page
  if (team.player_id !== player.playerId && !access.isSiteAdmin) {
    redirect('/dashboard');
  }

  const tournament = team.tournament_id ? await getTournamentById(team.tournament_id) : null;
  const [ruleset, draftPool, completedMatch] = await Promise.all([
    tournament ? getRulesetById(tournament.ruleset_id) : Promise.resolve(null),
    // The team owner's pool: the season's, or the owner's group's in a league with groups.
    tournament?.season_id ? getInitialPoolForPlayer(tournament.season_id, team.player_id) : Promise.resolve(null),
    // A team of a completed match is final for its owner (lead ruling round 5: PATCH answers 409
    // team_match_completed); a site admin keeps the correction path, so the editor stays open for them.
    team.match_id && !access.isSiteAdmin
      ? getTeamVisibilityFacts([team.id]).then((facts) => isCompletedMatchLocked(facts.get(team.id)?.match_status))
      : Promise.resolve(false),
  ]);

  // The editor opens read-only when the viewer may not edit the roster (machine team.roster). The closure is not read
  // here: the save answers it (403 with the closure code).
  const lockState = teamLockState({ locked: team.locked, linkedToMatch: !!team.match_id, closure: null, matchCompleted: completedMatch });
  const editable = canWriteTeam(lockState, 'edit', access.isSiteAdmin ? 'admin' : 'owner');
  const kitSpecies = tournament?.season_format_type === 'custom' && tournament.season_id
    ? await loadTeamPickerSpecies({
      seasonId: tournament.season_id, phaseId: tournament.id, playerId: team.player_id,
      includeHoldings: team.player_id === player.playerId,
      ruleset, native: false, matchId: team.match_id,
    })
    : null;

  return (
    <AuthGuard>
      <TeambuilderClient
        tournamentId={team.tournament_id}
        rulesetId={ruleset?.id}
        rulesetName={ruleset?.name}
        baseFormat={ruleset?.base_format}
        gen={ruleset?.gen}
        universe={ruleset?.universe}
        kitSpecies={kitSpecies}
        seasonId={tournament?.season_id ?? undefined}
        isDraftLeague={!!draftPool}
        initialPokemon={team.pokemon}
        teamId={team.id}
        teamName={team.name}
        locked={!editable}
        lockReason={lockState === 'match_completed' ? 'completed_match' : 'tournament'}
      />
    </AuthGuard>
  );
}
