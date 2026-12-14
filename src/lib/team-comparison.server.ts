import 'server-only';

import { unstable_cache } from 'next/cache';
import { publicTags } from '@/lib/revalidation';
import { getComparisonPicks, getComparisonRegisteredRoster, getComparisonTrackers, getSharedComparisonLeagues } from '@/lib/supabase/queries/team-comparison';
import { comparisonPokemon, mostRecentSharedLeague, superEffectiveStabs, type ComparisonLeague, type SeasonRosterComparison, type TeamComparisonData } from '@/lib/team-comparison';

export function sharedComparisonLeagues(mine: string, theirs: string): Promise<ComparisonLeague[]> {
  return unstable_cache(() => getSharedComparisonLeagues(mine, theirs), ['comparison-leagues-v1', mine, theirs], {
    tags: [publicTags.seasons], revalidate: 30,
  })();
}

type RosterLeague = Pick<ComparisonLeague, 'id' | 'format_type'>;

/** The league-level roster: EPB trackers at their current forms, else the draft picks (empty before the draft). */
function leagueRosterSpecies(league: RosterLeague, playerId: string): Promise<string[]> {
  if (league.format_type === 'evolution_point_buy') {
    return unstable_cache(() => getComparisonTrackers(league.id, playerId), ['comparison-trackers-v1', league.id, playerId], {
      tags: [publicTags.season(league.id)], revalidate: 30,
    })();
  }
  return unstable_cache(() => getComparisonPicks(league.id, playerId), ['comparison-picks-v1', league.id, playerId], {
    tags: [publicTags.season(league.id)], revalidate: 30,
  })();
}

async function roster(league: ComparisonLeague, playerId: string, viewerId: string) {
  const species = await leagueRosterSpecies(league, playerId);
  if (league.format_type === 'evolution_point_buy' || species.length > 0) return { hidden: false, pokemon: comparisonPokemon(species) };
  const registered = await getComparisonRegisteredRoster(league.id, playerId, viewerId);
  return { hidden: registered.hidden, pokemon: comparisonPokemon(registered.species) };
}

/**
 * Both seats of a match, for any viewer: league-level rosters only (EPB trackers or draft picks), never a registered
 * team, so nothing a team-visibility rule hides can be read through it. Every read is the cached one the draft's
 * comparison uses.
 */
export async function loadSeasonRosterComparison(league: RosterLeague, firstId: string, secondId: string): Promise<SeasonRosterComparison> {
  const [firstSpecies, secondSpecies] = await Promise.all([leagueRosterSpecies(league, firstId), leagueRosterSpecies(league, secondId)]);
  const first = comparisonPokemon(firstSpecies);
  const second = comparisonPokemon(secondSpecies);
  return {
    first: { hidden: false, pokemon: first },
    second: { hidden: false, pokemon: second },
    firstHits: superEffectiveStabs(first, second),
    secondHits: superEffectiveStabs(second, first),
  };
}

export async function loadTeamComparison(viewerId: string, opponentId: string, requestedLeagueId?: string): Promise<TeamComparisonData> {
  const leagues = await sharedComparisonLeagues(viewerId, opponentId);
  const league = requestedLeagueId ? leagues.find((entry) => entry.id === requestedLeagueId) : mostRecentSharedLeague(leagues);
  if (!league) return { leagues, leagueId: null, mine: { hidden: false, pokemon: [] }, theirs: { hidden: false, pokemon: [] }, myHits: [], theirHits: [] };
  const [mine, theirs] = await Promise.all([roster(league, viewerId, viewerId), roster(league, opponentId, viewerId)]);
  return {
    leagues, leagueId: league.id, mine, theirs,
    myHits: superEffectiveStabs(mine.pokemon, theirs.pokemon),
    theirHits: superEffectiveStabs(theirs.pokemon, mine.pokemon),
  };
}
