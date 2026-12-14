import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import PageContainer from '@/components/ui/PageContainer';
import ScopeSelector from '@/components/shared/ScopeSelector';
import InsightsTabs from '@/components/insights/InsightsTabs';
import {
  parseScopeFromSearchParams,
  parseInsightsTab,
  scopeAggregateKey,
  insightsLeagueOptions,
} from '@/lib/insights/scope';
import { publicReads } from '@/lib/cache/public-reads';
import { phasePublicReads } from '@/lib/cache/phase-public-reads';
import { getPhaseRouteMode } from '@/lib/league-phase/route-mode';
import { phaseStatsHref } from '@/lib/league-phase/paths';
import { findNativePhaseAliasOwner } from '@/lib/supabase/queries/phase-route-owners';
import { withoutHiddenIds, withoutHiddenPlayers } from '@/lib/players/hidden-players';
import { loadSupplement, packExtensions, signaturesIncludeSupplement } from '@/lib/pack-extensions';
import { selectSignatureSet } from '@/lib/gamification/signature-sets';
import type { SupplementaryKillRowView } from '@/components/supplementary/SupplementaryKillRanking';
import {
  aggregatesToUsageRows,
  metaUsageToUsageRows,
  DEFAULT_GLOBAL_META_FORMAT,
} from '@/lib/stats/usage-rows';
import { buildKillRanking } from '@/lib/stats/kill-ranking';
import { combinePokemonUsage, type CombinedPokemonUsageRow } from '@/lib/stats/combined-statistics';
import { historicalCompetitionOptions, readHistoricalUsage } from '@/lib/stats/historical-statistics';
import { buildStandingsRowsFromMatchRecords, rankingForPhase } from '@/lib/stats/standings-rows';
import { groupStageIds, groupStageRanking } from '@/lib/tournament/league-placings';
import {
  formatScoresByes,
  groupRoundsByStage,
  scoringByeRecords,
  scoringByeRecordsForStages,
} from '@/lib/tournament/byes';
import { epbStandingsContext, type SeasonStandingsContext } from '@/lib/tournament/season-standings';
import { isEvolutionPointBuy, isLeagueDoubles } from '@/lib/season/format-utils';
import { getT } from '@/i18n/server';
import { insightsMessages } from '@/i18n/messages/insights';

// Public reads are shared; the viewer's inclusion preference is applied outside their caches.

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

type InsightsScope = ReturnType<typeof parseScopeFromSearchParams>;

/**
 * The standings context of an Evolution Point Buy league (evolution points, stored order) or a kit league (its kit
 * data), from the league's cached reads (30 s, season-tagged); undefined for every other league.
 */
async function leagueRanking(seasonId: string, formatType: string, native = false): Promise<SeasonStandingsContext | undefined> {
  if (formatType === 'custom') {
    const kit = await (native ? phasePublicReads.seasonKitStandings(seasonId) : publicReads.seasonKitStandings(seasonId));
    return kit ? { formatType, kit } : undefined;
  }
  if (!isEvolutionPointBuy(formatType)) return undefined;
  const [evolutionPoints, formatRules] = await Promise.all([
    publicReads.seasonEvolutionPoints(seasonId),
    publicReads.seasonFormatRules(seasonId),
  ]);
  return epbStandingsContext(formatType, evolutionPoints, formatRules?.tiebreaker_order);
}

/** The scope-specific rows (everything but the usage table). */
interface ScopeRows {
  /** The scope's name; null for the global scope, which the page titles in the viewer's language. */
  title: string | null;
  isDoubles: boolean;
  participants: { id: string; name: string }[];
  tournamentId: string | null;
  standings: ReturnType<typeof buildStandingsRowsFromMatchRecords>;
  killRanking: ReturnType<typeof buildKillRanking>;
}

/**
 * Scope-specific reads, all from the public read cache. A tournament scope
 * reads its row, then its participants (public fields only), completed
 * records and the narrow battle_stats in one wave. A league scope reads the
 * season row, the PUBLIC participant rows, the stages' battle_stats and their
 * completed records in one wave (the entries are shared with the league and
 * tournament pages). Null when the scope's tournament or league does not
 * exist. Only ids and names leave this function for the client tabs.
 */
async function loadScopeRows(scope: InsightsScope, native: boolean): Promise<ScopeRows | null> {
  if (scope.type === 'archive') {
    const competition = (await historicalCompetitionOptions()).find((option) => option.id === scope.id);
    return competition ? {
      title: competition.name, isDoubles: false, participants: [], tournamentId: null, standings: [], killRanking: [],
    } : null;
  }
  if (scope.type === 'tournament') {
    const tournament = await publicReads.tournament(scope.id);
    if (!tournament || (native && tournament.season_id !== null)) {
      return null;
    }
    const [parts, records, battleStats] = await Promise.all([
      publicReads.tournamentParticipants(scope.id),
      publicReads.tournamentMatchRecords(scope.id),
      publicReads.tournamentBattleStats(scope.id),
    ]);
    // A Swiss tournament's table scores the byes stored on its rounds, except a stage of an Evolution Point Buy
    // league (its tables never score a bye, here or in the league scope): that one reads no rounds.
    const byes =
      tournament.bracket_type === 'swiss' && formatScoresByes(tournament.season_format_type)
        ? scoringByeRecords(tournament.bracket_type, await publicReads.tournamentRounds(scope.id))
        : [];
    // A stage of an Evolution Point Buy or kit league ranks like the league's tables, from the league's cached
    // entries. Any other tournament reads nothing more.
    const ranking =
      tournament.season_id && tournament.season_format_type
        ? await leagueRanking(tournament.season_id, tournament.season_format_type)
        : undefined;
    return {
      title: tournament.name,
      isDoubles: tournament.is_doubles,
      participants: parts.map((p) => ({ id: p.id, name: p.name })),
      tournamentId: scope.id,
      killRanking: buildKillRanking(battleStats),
      standings: buildStandingsRowsFromMatchRecords(
        parts.map((p) => ({
          id: p.id,
          name: p.name,
          avatar_url: p.avatar_url,
          gym_type: null,
        })),
        records,
        byes,
        rankingForPhase(ranking, scope.id),
        tournament,
      ),
    };
  }

  if (scope.type === 'league') {
    const stageRead = native ? phasePublicReads.bySeasonIds([scope.id.toLowerCase()]).then((bySeason) => bySeason[scope.id.toLowerCase()] ?? [])
      : publicReads.seasonStages(scope.id);
    const [season, parts, battleStats, matchRecords, stages] = await Promise.all([
      publicReads.season(scope.id),
      publicReads.seasonParticipants(scope.id),
      native ? phasePublicReads.seasonBattleStats(scope.id) : publicReads.seasonBattleStats(scope.id),
      native ? stageRead.then((rows) => phasePublicReads.seasonMatchRecords(scope.id, groupStageIds(rows)))
        : publicReads.seasonMatchRecords(scope.id),
      stageRead,
    ]);
    if (!season) {
      return null;
    }
    // The season table scores the Swiss stages' stored byes like each stage's own table, so the league scope
    // agrees with the tournament scope. The stages come from the entry the league page shares; the byes are ONE
    // batched read for all Swiss stages, and a league with no Swiss stage, or an Evolution Point Buy one (its
    // tables never read byes), reads none.
    const readsByes = formatScoresByes(season.format_type) && stages.some((stage) => stage.bracket_type === 'swiss');
    const [byeRounds, ranking] = await Promise.all([
      readsByes
        ? native ? phasePublicReads.seasonByeRounds(scope.id) : publicReads.seasonByeRounds(scope.id)
        : [],
      // An Evolution Point Buy or kit league ranks like its tables.
      leagueRanking(scope.id, season.format_type, native),
    ]);
    const byes = scoringByeRecordsForStages(stages, groupRoundsByStage<(typeof byeRounds)[number]>(byeRounds));
    return {
      title: season.name,
      isDoubles: isLeagueDoubles(season.format_type, stages),
      participants: parts.map((p) => ({ id: p.id, name: p.name })),
      tournamentId: null,
      killRanking: buildKillRanking(battleStats),
      standings: buildStandingsRowsFromMatchRecords(
        parts.map((p) => ({
          id: p.id,
          name: p.name,
          avatar_url: p.avatar_url,
          gym_type: p.gym_type,
        })),
        matchRecords,
        byes,
        ranking ? groupStageRanking(ranking, stages) : ranking,
      ),
    };
  }

  return {
    title: null,
    isDoubles: false,
    participants: [],
    tournamentId: null,
    standings: [],
    killRanking: [],
  };
}

/**
 * Everything the selected scope renders. Data flow (D36 fix 6): the
 * aggregate COUNTERS (no move_counts) and the game total run alongside the
 * scope reads instead of before them.
 */
async function loadScopeData(scope: InsightsScope, native: boolean) {
  const { scopeType, scopeId } = scope.type === 'archive'
    ? { scopeType: 'archive' as const, scopeId: scope.id }
    : scopeAggregateKey(scope);

  const [[aggregates, totalGames], rows, historical] = await Promise.all([
    scopeType === 'archive' ? Promise.resolve<[never[], number]>([[], 0]) : Promise.all([
      publicReads.aggregatesSummary(scopeType, scopeId),
      native && scope.type === 'league' ? phasePublicReads.seasonGameTotal(scope.id)
        : native && scope.type === 'global' ? phasePublicReads.allTimeGameTotal()
          : publicReads.totalGames(scopeType, scopeId),
    ]),
    loadScopeRows(scope, native),
    readHistoricalUsage({ scopeType, scopeId }),
  ]);
  if (!rows) {
    return null;
  }

  let usageRows: CombinedPokemonUsageRow[] = historical.data
    ? combinePokemonUsage(aggregates, totalGames, historical.data)
    : aggregatesToUsageRows(aggregates, totalGames);
  if (scope.type === 'global' && usageRows.length === 0 && historical.history.state !== 'failed' && historical.history.state !== 'not_ready') {
    const meta = await publicReads.metaUsage(DEFAULT_GLOBAL_META_FORMAT, 100);
    usageRows = metaUsageToUsageRows(meta.data);
  }

  return {
    ...rows,
    usageRows,
    history: historical.history,
    aggregateScopeType: scopeType,
    aggregateScopeId: scopeId,
  };
}

type SupplementaryKills = { state: 'ready'; rows: SupplementaryKillRowView[] } | { state: 'failed' } | undefined;

/**
 * The pack extension's all-time supplementary kill ranking (docs/format-packs.md, "Pack
 * extensions"), for the global scope only and outside every cached read. Undefined (no tab, no
 * query) when the pack has no provider, the records do not count for the viewer, or the scope is
 * not global.
 */
async function loadSupplementaryKills(scope: InsightsScope): Promise<SupplementaryKills> {
  if (scope.type !== 'global' || packExtensions.historicalUsage) return undefined;
  const result = await loadSupplement('supplementaryKillRanking', packExtensions.supplementaryKillRanking);
  if (result.state === 'failed') return { state: 'failed' };
  if (result.state !== 'ready') return undefined;
  return {
    state: 'ready',
    rows: result.value
      .filter((row) => row.kos > 0)
      .map((row) => ({ pokemonName: row.pokemonName, kos: row.kos })),
  };
}

async function InsightsPageContent({ searchParams }: PageProps) {
  const params = await searchParams;
  const scope = parseScopeFromSearchParams(params);
  const mode = await getPhaseRouteMode();
  const native = mode === 'phase' || mode === 'frozen_phase';
  if (mode === 'phase' && scope.type === 'tournament') {
    const phase = await findNativePhaseAliasOwner({ phaseId: scope.id });
    if (phase) {
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(params)) {
        if (key === 'scope' || key === 'id' || value === undefined) continue;
        for (const item of Array.isArray(value) ? value : [value]) query.append(key, item);
      }
      redirect(`${phaseStatsHref(phase)}${query.size ? `?${query}` : ''}`);
    }
  }
  const tab = parseInsightsTab(
    typeof params.tab === 'string' ? params.tab : undefined,
  );

  const [leagues, tournaments, allRatingRows, scopeData, allStreakEntries, t, supplementaryKills, hiddenPlayerIds, archiveOptions, signaturesWithSupplement] = await Promise.all([
    native ? publicReads.nativeSeasonList() : publicReads.seasonList(),
    publicReads.tournamentList(),
    publicReads.ratingLeaderboard(5),
    loadScopeData(scope, native),
    publicReads.streakLeaderboard(),
    getT(insightsMessages),
    loadSupplementaryKills(scope),
    publicReads.hiddenPlayerIds(),
    historicalCompetitionOptions(),
    signaturesIncludeSupplement(),
  ]);
  const ratingRows = withoutHiddenPlayers(allRatingRows, hiddenPlayerIds)
    .map((row) => selectSignatureSet(row, signaturesWithSupplement));
  const streakEntries = withoutHiddenPlayers(allStreakEntries, hiddenPlayerIds);
  const ExtensionInsightsSection = packExtensions.InsightsSection;

  if (!scopeData) {
    return (
      <PageContainer title={t('page.title')} icon="scope-lens" maxWidth="xl">
        <p className="text-body text-fg-muted">{t('page.scopeNotFound')}</p>
      </PageContainer>
    );
  }

  // The scope's table was scored over every participant — a hidden player's
  // matches still count for their opponents — so only their own rows drop.
  const scopeRows = {
    ...scopeData,
    participants: withoutHiddenIds(scopeData.participants, hiddenPlayerIds),
    standings: withoutHiddenPlayers(scopeData.standings, hiddenPlayerIds),
  };

  // The public list includes test leagues; the stats scope picker never offers one.
  const leagueOptions = insightsLeagueOptions(leagues);
  const listedTournaments = tournaments.map((t) => ({ id: t.id, name: t.name }));
  // A league stage is not in the public tournament list; while it is the scope, the picker still names it.
  const tournamentOptions =
    scope.type === 'tournament' && scopeData.title && !listedTournaments.some((option) => option.id === scope.id)
      ? [{ id: scope.id, name: scopeData.title }, ...listedTournaments]
      : listedTournaments;

  return (
    <PageContainer title={scopeData.title ?? t('page.globalTitle')} icon="scope-lens" subtitle={t('page.subtitle')} maxWidth="xl">
      <ScopeSelector
        scope={scope}
        leagues={leagueOptions}
        tournaments={tournamentOptions}
        archiveOptions={archiveOptions}
        globalOnly={tab === 'ratings'}
      />
      {ExtensionInsightsSection && <ExtensionInsightsSection />}
      <InsightsTabs
        activeTab={tab}
        scope={scope}
        usageRows={scopeData.usageRows}
        history={scopeData.history}
        isDoubles={scopeData.isDoubles}
        standings={scopeRows.standings}
        killRanking={scopeData.killRanking}
        participants={scopeRows.participants}
        tournamentId={scopeData.tournamentId}
        aggregateScopeType={scopeData.aggregateScopeType}
        aggregateScopeId={scopeData.aggregateScopeId}
        ratingRows={ratingRows}
        signaturesWithSupplement={signaturesWithSupplement}
        streakEntries={streakEntries}
        supplementaryKills={supplementaryKills}
      />
    </PageContainer>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(insightsMessages);
  return { title: t('page.title') };
}

export default async function InsightsPage(props: PageProps) {
  const t = await getT(insightsMessages);
  return (
    <Suspense
      fallback={
        <PageContainer title={t('page.title')} icon="scope-lens" maxWidth="xl">
          <p className="text-body text-fg-muted">{t('page.loading')}</p>
        </PageContainer>
      }
    >
      <InsightsPageContent {...props} />
    </Suspense>
  );
}
