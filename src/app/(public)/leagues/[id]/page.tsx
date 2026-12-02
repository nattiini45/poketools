import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { publicReads } from '@/lib/cache/public-reads';
import { phasePublicReads } from '@/lib/cache/phase-public-reads';
import { getPhaseRouteMode } from '@/lib/league-phase/route-mode';
import { leagueMetadata } from '@/lib/seo/page-metadata';
import { readLeague } from '@/lib/seo/page-reads';
import { hasPublicFormatPoolOverview } from '@/lib/supabase/queries/season-formats';
import { withoutHiddenIds } from '@/lib/players/hidden-players';
import { getSessionPlayer } from '@/lib/auth/helpers';
import { getPlayerWorldExperience } from '@/lib/supabase/queries/players';
import { DEFAULT_WORLD_EXPERIENCE, type WorldExperience } from '@/types/player';
import PageContainer from '@/components/ui/PageContainer';
import { resolveViewerWorld, WORLD_OVERRIDE_URL_PARAM } from '@/lib/worlds/registry';
import type { WorldRouteData } from '@/lib/worlds/route-data';
import type { SeasonWorld } from '@/lib/worlds/types';
import WorldOverrideRedirect from '@/components/world/route/WorldOverrideRedirect';
import EvoligaWorld from '@/components/world/evoliga/EvoligaWorld';
import SakuraWorld from '@/components/world/themes/sakura/SakuraWorld';
import MountainWorld from '@/components/world/themes/mountain/MountainWorld';
import CloudsWorld from '@/components/world/themes/clouds/CloudsWorld';
import LeagueHub from '@/components/league/hub/LeagueHub';
import LeagueHero from '@/components/league/hero/LeagueHero';
import { buildLeagueHero } from '@/lib/league-hub/hero';
import { ENABLE_KALE_CABBAGE } from '@/lib/feature-flags';
import {
  availableLeagueHubTabs,
  LEAGUE_HUB_TAB_PARAM,
  parseLeagueHubTab,
} from '@/lib/league-hub/tabs';
import { loadLeagueHubPanel } from '@/lib/league-hub/load';
import { getLocale } from '@/i18n/server';

/**
 * The route worlds' id → component dispatch (C-094: a third world forced
 * the two-arm ternary into this record — component references in a server
 * component are fine; the callable-import law targets functions, not
 * component refs). The generic data contract is C-093's; every arm consumes
 * `WorldRouteData` and adapts it inside its own root.
 */
const ROUTE_WORLDS: Partial<Record<
  string,
  (props: {
    world: SeasonWorld;
    data: WorldRouteData;
    worldExperience?: WorldExperience;
    hub?: ReactNode;
    stationsOnly?: boolean;
  }) => ReactNode
>> = {
  evoliga: EvoligaWorld,
  sakura: SakuraWorld,
  mountain: MountainWorld,
  clouds: CloudsWorld,
};

// Dynamic: the page reads the viewer's session (world preference). Every public read comes from the tagged public read cache (30 s,
// expired by match writes); see `src/lib/cache/public-reads.ts`.
export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

export async function generateMetadata({ params }: Pick<PageProps, 'params'>): Promise<Metadata> {
  return leagueMetadata((await params).id);
}

/**
 * League detail page.
 *
 * Data flow (query budget, D36 fix 4). Every public read below goes through
 * the tagged public read cache (D36 fix 5), so a warm render issues only the
 * viewer-scoped reads; the counts are for a cold cache:
 *   1. the season row, with draft availability (also the world resolver's input);
 *   2. one wave shared by both branches: stages, PUBLIC participant rows
 *      (`getPublicSeasonParticipants` — no private player columns are read)
 *      and the viewer's session;
 *   3. the world route payload (`buildWorldRouteData`) with the rows above
 *      preloaded, plus, for a signed-in viewer of a 3D-capable world only, the
 *      world-experience preference. The league hub's default tab (season
 *      standings) and the hero render from that payload, so a bare league URL
 *      reads no ruleset, aggregates, game totals or battle_stats. Only a
 *      selected hub tab (`?tab=matches|groups|playoffs|phases|insights|rules|reports`)
 *      adds its own reads, in the same wave (`loadLeagueHubPanel`).
 *
 * Every world renders the hero and the hub. The old painted world sections and
 * their tab strip are gone; a route world mounts below the hub only as the
 * opt-in 3D scene (world experience not 'off', or the `?tier=route` override).
 */
export default async function LeagueDetailPage({ params, searchParams }: PageProps) {
  const { id: requestedId } = await params;
  const query = await searchParams;
  const [leaguePage, mode] = await Promise.all([readLeague(requestedId), getPhaseRouteMode()]);
  if (!leaguePage) notFound();
  const { hasDraftPool, ...league } = leaguePage;
  const { id } = league;
  const native = mode === 'phase' || mode === 'frozen_phase';

  // Every format resolves a world (evoliga for Evolution Point Buy, the sakura
  // park for the others; mountain and clouds by pin or override). It themes the
  // hero and, for viewers who opted in, the 3D scene below the hub.
  //
  // B2: the VIEWER override is resolved here, server-side, so the scene root,
  // the shell's token namespace, the station manifest and the DOM sections all
  // come from ONE world. Precedence stays `?world=` > admin pin > auto-map; a
  // persisted preference reaches the server as that param via
  // `WorldOverrideRedirect`. The world is resolved from the season row alone,
  // BEFORE any branch-specific read, so each branch fetches only what it renders.
  const themedWorld = resolveViewerWorld(league, query[WORLD_OVERRIDE_URL_PARAM]);
  const customFormat = league.format_type === 'custom';
  // The route scenes have fixed point-buy and gym stations. Custom leagues use
  // the same theme's DOM sections without those stations.
  const world = customFormat ? {
    ...themedWorld,
    liteOnly: true,
    sections: themedWorld.sections.filter(({ id }) => id !== 'roster' && id !== 'teams'),
  } : themedWorld;
  const RouteWorld = ROUTE_WORLDS[world.id];

  // The viewer's language is a cookie read (no query); every visible word
  // below and in the hub follows it, whatever the world.
  const [stages, participants, sessionPlayer, locale, hiddenPlayerIds] = await Promise.all([
    native ? phasePublicReads.bySeasonIds([id]).then((rows) => rows[id] ?? []) : publicReads.seasonStages(id),
    publicReads.seasonParticipants(id),
    getSessionPlayer(),
    getLocale(),
    publicReads.hiddenPlayerIds(),
  ]);
  // Banned/suspended/test players drop out of every participant list the page
  // shows; their matches still count in the standings the preloads compute.
  const visibleParticipants = withoutHiddenIds(participants, hiddenPlayerIds);
  const nativePreload = native ? { storage: 'phase' as const } : {};

  const sceneWorld = Boolean(RouteWorld && world.routeThemeId && !world.liteOnly);
  // The debug/share tier override (`?tier=route`, `?routeDebug=1`) still mounts the scene.
  const sceneForced = sceneWorld && (query.tier === 'route' || query.routeDebug === '1');

  // C-093 wave-1 production wiring: EVERY route world fetches through the
  // generic contract builder — the pages' data path is the contract, and
  // each world root adapts it (evoliga: the inline toEvoligaRouteData
  // mapping; sakura: toSakuraRouteData; mountain: toMountainRouteData,
  // each inside its root). The builder receives the season, stages and
  // participants already loaded above instead of reading them again, and
  // maps participants to the public shape before they reach the client.
  //
  // The signed-in viewer's 3D world preference rides along: ONE targeted
  // single-column read, only on this branch (pages that mount no scene do
  // not read it). Signed-out visitors and a failed preference read get
  // DEFAULT_WORLD_EXPERIENCE ('off', the simple version) — a settings hiccup
  // must never 500 a public league page.
  //
  // The league hub (standings, matches, group tables, playoffs, phases,
  // insights, rules) reads only its selected tab (`?tab=`), in this same
  // wave. The default tab renders from the world payload alone, so a bare
  // league URL keeps the budget above; each other tab adds its own reads
  // (see `loadLeagueHubPanel`).
  const hubTabs = availableLeagueHubTabs(stages, { reports: ENABLE_KALE_CABBAGE });
  const hubTab = parseLeagueHubTab(query[LEAGUE_HUB_TAB_PARAM], hubTabs);
  const routeDataRead = publicReads.worldRouteData(id, { league, stages, participants, hasDraftPool, hiddenPlayerIds, ...nativePreload });
  const viewerId = sessionPlayer?.playerId;
  const showPlayerPools = customFormat && visibleParticipants.some(({ id: playerId }) => playerId === viewerId);
  const [routeData, worldExperience, hubPanel, hasPoolOverview] = await Promise.all([
    routeDataRead,
    sessionPlayer && sceneWorld
      ? getPlayerWorldExperience(sessionPlayer.playerId).catch((err: unknown): WorldExperience => {
          console.error('[leagues/[id]] world_experience read failed:', err);
          return DEFAULT_WORLD_EXPERIENCE;
        })
      : Promise.resolve<WorldExperience>(DEFAULT_WORLD_EXPERIENCE),
    loadLeagueHubPanel(hubTab, { seasonId: id, league, stages, participants, hiddenPlayerIds, routeData: routeDataRead, ...nativePreload }),
    showPlayerPools ? hasPublicFormatPoolOverview(id) : false,
  ]);
  if (!routeData || !hubPanel) notFound();

  // The hero (the page's h1) and the hub sit above the world, on the site's own tokens (redesign B2): the
  // themed world below is frozen and renders without the hub. Both render from the payload read above; the
  // viewer's id only picks which match the hero shows (display, from the session copy).
  const hero = buildLeagueHero({
    league,
    stages,
    standings: routeData.finalPlacings ?? routeData.standings,
    fixtures: routeData.fixtures,
    teamAces: routeData.teamAces,
    viewerId: sessionPlayer?.playerId ?? null,
  });

  return (
    <PageContainer>
      <WorldOverrideRedirect />
      <div data-league-top className="flex flex-col gap-6">
        <LeagueHero league={league} worldId={world.id} view={hero} locale={locale} />
        <LeagueHub
          {...nativePreload}
          league={league}
          stages={stages}
          participants={visibleParticipants}
          locale={locale}
          query={query}
          tabs={hubTabs}
          activeTab={hubTab}
          panel={hubPanel}
          hasPoolOverview={hasPoolOverview}
        />
      </div>
      {/* Only the opt-in 3D scene renders under the hub: empty scroll stations
          and the scene's HUD (with the world switcher), never the old painted
          sections. `world` is restated on the payload so the contract can
          never carry the format auto-map's identity alongside a different
          viewer- or pin-resolved composition. */}
      {RouteWorld && (worldExperience !== 'off' || sceneForced) && (
        <RouteWorld world={world} data={{ ...routeData, world }} worldExperience={worldExperience} stationsOnly />
      )}
    </PageContainer>
  );
}
