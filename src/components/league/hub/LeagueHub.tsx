import Link from 'next/link';
import { FOCUS_RING } from '@/components/world/panel';
import type { CSSProperties } from 'react';
import { itemIconSource, type ItemIconId } from '@/lib/pkmn/item-icons';
import { HUB_INSET, HUB_PANEL, HUB_SUBHEADING } from './hub-style';
import { getFormatCapabilities } from '@/lib/season/format-capabilities';
import { isEvolutionPointBuy, leagueDraftHref } from '@/lib/season/format-utils';
import { LEAGUE_TIME_ZONE, type Locale } from '@/i18n/config';
import { createFormatter } from '@/i18n/format';
import { hubSharedLabels, leagueHubCopy, type HubSharedLabels, type LeagueHubCopy } from '@/lib/league-hub/copy';
import { leagueHubHref, type LeagueHubTab, type PhaseStorage } from '@/lib/league-hub/tabs';
import type { LeagueHubPanelData } from '@/lib/league-hub/load';
import type { PublicSeasonParticipant } from '@/lib/players/public-player';
import type { SeasonWithDetails } from '@/types/season';
import type { LeagueStage } from '@/lib/supabase/queries/league-standings';
import { PLAYER_POOL_SECTION_ID } from '@/lib/format-engine/runtime/view-types';
import { HubNotice, HubStatusChip } from './HubBits';
import HubTabPending from './HubTabPending';
import HubTabStripScroll from './HubTabStripScroll';
import HubStandingsTable from './HubStandingsTable';
import HubMatchesPanel from './HubMatchesPanel';
import HubGroupsPanel from './HubGroupsPanel';
import HubPlayoffsPanel from './HubPlayoffsPanel';
import HubPhasesPanel from './HubPhasesPanel';
import HubInsightsPanel from './HubInsightsPanel';
import HubRulesPanel from './HubRulesPanel';
import { EpbRulebook } from '@/components/world/evoliga/RulesSection';
import HubReportsPanel from './HubReportsPanel';

export interface LeagueHubProps {
  league: SeasonWithDetails;
  stages: readonly LeagueStage[];
  storage?: PhaseStorage;
  participants: readonly PublicSeasonParticipant[];
  /** The viewer's UI language (`getLocale()`); the hub no longer follows the world. */
  locale: Locale;
  /** The request's query, so tab links keep every other param (`?world=`, focus params). */
  query: Readonly<Record<string, string | string[] | undefined>>;
  tabs: readonly LeagueHubTab[];
  activeTab: LeagueHubTab;
  panel: LeagueHubPanelData;
  hasPoolOverview?: boolean;
}

/** The item icon of each hub tab (the approved map's league tabs). */
const TAB_ICON: Record<LeagueHubTab, ItemIconId> = {
  standings: 'star-piece',
  matches: 'vs-seeker',
  groups: 'town-map',
  playoffs: 'kings-rock',
  phases: 'metronome',
  insights: 'scope-lens',
  rules: 'ability-shield',
  reports: 'poke-flute',
};

/**
 * A tab's icon as CSS variables: `.hub-tab` (globals.css) draws the plate and the icon with pseudo-elements, so
 * the link holds nothing but its label and the pending mark.
 */
function tabIconStyle(tab: LeagueHubTab): CSSProperties {
  const source = itemIconSource(TAB_ICON[tab]);
  return {
    '--hub-tab-icon': `url(${source.url})`,
    ...(source.kind === 'sheet'
      ? { '--hub-tab-icon-position': `${source.coords.left}px ${source.coords.top}px`, '--hub-tab-icon-size': 'auto' }
      : {}),
  } as CSSProperties;
}

/** The DOM id of the active panel; the active tab points at it. */
export const LEAGUE_HUB_PANEL_ID = 'league-hub-panel';

function tabLabel(tab: LeagueHubTab, stages: readonly LeagueStage[], copy: LeagueHubCopy): string {
  if (tab === 'groups' && !stages.some((stage) => stage.bracket_type === 'round_robin')) return copy.swissTab;
  return copy.tabs[tab];
}

function Panel({
  panel,
  league,
  phaseSeasonId,
  participants,
  copy,
  shared,
  locale,
}: {
  panel: LeagueHubPanelData;
  league: SeasonWithDetails;
  phaseSeasonId?: string;
  participants: readonly PublicSeasonParticipant[];
  copy: LeagueHubCopy;
  /** German labels for the shared components the panels embed; null in English (their defaults). */
  shared: HubSharedLabels | null;
  locale: Locale;
}) {
  switch (panel.tab) {
    case 'standings': {
      // The tiebreak column the note names is shown, so tied rows read in
      // order: Buchholz for the generic table, evolution points for EPB. A kit
      // league whose stages define their table shows those columns instead, and
      // no generic scoring note (it would name scoring the league does not use).
      const gymTypes = Object.fromEntries(participants.map((participant) => [participant.id, participant.gym_type]));
      const specColumns = panel.tableColumns ?? null;
      const columns = {
        movement: true,
        evolution: panel.isEvolutionPointBuy,
        buchholz: !panel.isEvolutionPointBuy,
      };
      const scoring = specColumns
        ? null
        : panel.isEvolutionPointBuy
          ? copy.seasonEvolutionScoring
          : copy.seasonScoring;
      const groupStandings = panel.groupStandings ?? [];
      const byPointsPerMatch = panel.standingsRanking === 'points_per_match';
      const finalTable = panel.finalPlacings ? (
        <div className="space-y-2" data-hub-final-placings>
          <h4 className="font-heading text-title text-fg">{copy.finalPlacings}</h4>
          <p className="text-caption text-fg-muted">{copy.finalPlacingsNote}</p>
          <HubStandingsTable
            rows={panel.finalPlacings}
            copy={copy}
            caption={copy.finalPlacings}
            gymTypes={gymTypes}
            specColumns={specColumns}
          />
        </div>
      ) : null;
      // No groups, or a single league group (its table IS the combined
      // table): one table, as a league without groups shows it.
      if (groupStandings.length <= 1) {
        return (
          <div className="space-y-2">
            {finalTable}
            <p className="text-caption text-fg-muted">
              {[panel.finalPlacings ? copy.groupStageNote : copy.standingsNote, scoring].filter(Boolean).join(' ')}
              {byPointsPerMatch ? ` ${copy.combinedByPointsPerMatch}` : ''}
            </p>
            <HubStandingsTable
              rows={panel.standings}
              copy={copy}
              caption={copy.tabs.standings}
              gymTypes={gymTypes}
              columns={byPointsPerMatch ? { ...columns, matches: true, pointsPerMatch: true } : columns}
              specColumns={specColumns}
            />
          </div>
        );
      }
      // League groups: the group tables first (cross-group matches count),
      // the combined table below them.
      return (
        <div className="space-y-6" data-hub-group-standings>
          {finalTable}
          <p className="text-xs text-arena-ink-secondary">
            {[copy.groupTablesNote, scoring].filter(Boolean).join(' ')}
          </p>
          <div
            className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-2"
          >
            {groupStandings.map((group) => (
              <div key={group.groupId} className={`${HUB_INSET} min-w-0 space-y-3 p-4`} data-hub-group-table={group.groupId}>
                <h4 className={HUB_SUBHEADING}>
                  {group.name}
                </h4>
                <HubStandingsTable
                  rows={group.standings}
                  copy={copy}
                  caption={`${copy.tabs.standings} · ${group.name}`}
                  gymTypes={gymTypes}
                  columns={{ ...columns, matches: true }}
                  specColumns={specColumns}
                />
              </div>
            ))}
          </div>
          <div className="space-y-2" data-hub-combined-table={panel.standingsRanking ?? 'points'}>
            <h4 className="font-heading text-title text-fg">{copy.combinedTable}</h4>
            <p className="text-xs text-arena-ink-secondary">
              {byPointsPerMatch ? copy.combinedByPointsPerMatch : copy.combinedByPoints}
            </p>
            <HubStandingsTable
              rows={panel.standings}
              copy={copy}
              caption={copy.combinedTable}
              gymTypes={gymTypes}
              columns={{ ...columns, matches: true, pointsPerMatch: byPointsPerMatch }}
              specColumns={specColumns}
            />
          </div>
        </div>
      );
    }
    case 'matches':
      return <HubMatchesPanel stages={panel.stages} copy={copy} phaseSeasonId={phaseSeasonId} />;
    case 'groups':
      return (
        <HubGroupsPanel
          stages={panel.stages}
          isEvolutionPointBuy={panel.isEvolutionPointBuy}
          copy={copy}
          gridLabels={shared?.resultsGrid}
          phaseSeasonId={phaseSeasonId}
        />
      );
    case 'playoffs':
      return <HubPlayoffsPanel stages={panel.stages} copy={copy} bracketCopy={shared?.bracket} phaseSeasonId={phaseSeasonId} />;
    case 'phases':
      return <HubPhasesPanel phases={panel.phases} copy={copy} phaseSeasonId={phaseSeasonId} />;
    case 'insights':
      return (
        <HubInsightsPanel
          leagueId={league.id}
          usageRows={panel.usageRows}
          killRanking={panel.killRanking}
          isDoubles={panel.isDoubles}
          copy={copy}
          labels={shared?.insights}
        />
      );
    case 'rules':
      return (
        <HubRulesPanel
          description={league.description}
          ruleset={panel.ruleset}
          coreParticipants={
            getFormatCapabilities(league.format_type).typeCores
              ? participants.map((participant) => ({
                  id: participant.id,
                  name: participant.name,
                  coreTypes: participant.core_types,
                }))
              : undefined
          }
          formatRulebook={
            isEvolutionPointBuy(league.format_type) ? (
              <EpbRulebook formatRules={panel.formatRules} rulesetName={panel.ruleset?.name ?? null} locale={locale} />
            ) : undefined
          }
          copy={copy}
          rulesetLabels={shared?.ruleset}
        />
      );
    case 'reports':
      return <HubReportsPanel reports={panel.reports} copy={copy} phaseSeasonId={phaseSeasonId} />;
    case 'unavailable':
      // The tab's reads failed (logged server-side by the loader); the rest
      // of the league page still renders.
      return (
        <div data-hub-unavailable={panel.requested}>
          <HubNotice>{copy.tabUnavailable}</HubNotice>
        </div>
      );
  }
}

/**
 * The league hub: everything about a league one click away, at the top of
 * the league page (inside the world's #pulse section, so it takes the
 * world's palette and hides with the other sections while the 3D scene runs).
 *
 * A header strip (format, ruleset, trainers, status, dates, league links),
 * a tab bar, and the active panel. Tabs are links (`?tab=`): the server
 * renders only the selected panel, reading only its data, and the switch
 * keeps the scroll position and every client state on the page. Server
 * component; the client pieces are the pending mark on a clicked tab and the
 * kickoff times (`<LocalTime>`, the viewer's zone). The words follow the
 * viewer's language (`locale`, from the page's `getLocale()`).
 */
export default function LeagueHub({
  league,
  stages,
  storage = 'legacy',
  participants,
  locale,
  query,
  tabs,
  activeTab,
  panel,
  hasPoolOverview = false,
}: LeagueHubProps) {
  const copy = leagueHubCopy(locale);
  const caps = getFormatCapabilities(league.format_type);
  // The format's own draft page: the arena (`/draft-room`) for Evolution
  // Point Buy, `/draft` for the plain draft format, as the Pulse CTA links.
  const draftHref = leagueDraftHref(league.id, league.format_type);
  const playHref = `/dashboard/leagues/${league.id}/play`;
  const links = [
    { href: `/insights?scope=league&id=${league.id}&tab=usage`, label: copy.links.insights },
    ...(draftHref ? [{ href: draftHref, label: copy.links.draft }] : []),
    ...(caps.matchupRoles ? [{ href: `/leagues/${league.id}/matchup`, label: copy.links.matchup }] : []),
    ...(league.format_type === 'custom' ? [{ href: playHref, label: copy.links.play }] : []),
    ...(hasPoolOverview ? [{ href: `${playHref}#${PLAYER_POOL_SECTION_ID}`, label: copy.links.playerPools }] : []),
  ];
  const facts = [
    copy.formatType[league.format_type] ?? league.format_type,
    league.ruleset_name,
    copy.trainers(league.participant_count),
  ].filter((fact): fact is string => typeof fact === 'string' && fact.length > 0);
  // Calendar days (Postgres `date`): zone-free, so the server may format them (rule T2).
  const formatter = createFormatter({ locale, timeZone: LEAGUE_TIME_ZONE });
  const dates = [
    league.start_date ? copy.startDate(formatter.calendarDate(league.start_date)) : null,
    league.end_date ? copy.endDate(formatter.calendarDate(league.end_date)) : null,
  ].filter((date): date is string => date !== null);
  const activeTabId = `league-hub-tab-${activeTab}`;

  // `scroll-mt-24` clears the sticky site and anchor navs (as SectionShell
  // does for the world sections), so a `#league-hub` landing shows the
  // heading, not just the tab bar.
  return (
    <div
      id="league-hub"
      role="region"
      aria-labelledby="league-hub-heading"
      data-league-hub={activeTab}
      className={`league-hub scroll-mt-24 ${HUB_PANEL} p-4 sm:p-6`}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 space-y-1">
          <h2 id="league-hub-heading" className="font-heading text-title text-fg">
            {copy.heading}
          </h2>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body text-fg-muted">
            {facts.map((fact, index) => (
              <span key={fact} className="inline-flex items-center gap-2">
                {index > 0 && <span aria-hidden="true">·</span>}
                {fact}
              </span>
            ))}
            <HubStatusChip status={league.status} label={copy.status[league.status] ?? league.status} />
          </p>
          {dates.length > 0 && <p className="text-xs text-arena-ink-secondary">{dates.join(' — ')}</p>}
        </div>
        <ul className="flex flex-wrap gap-2">
          {links.map((link) => (
            <li key={link.href}>
              <Link
                href={link.href}
                className={`hub-action ${FOCUS_RING}`}
              >
                {link.label}
              </Link>
            </li>
          ))}
        </ul>
      </div>

      <nav aria-label={copy.tablistLabel} className="mt-5 border-b border-hairline pb-3">
        <ul data-hub-tab-strip className="-mx-1 flex gap-2 overflow-x-auto px-1 py-1 [scrollbar-width:none]">
          {tabs.map((tab) => {
            const active = tab === activeTab;
            return (
              <li key={tab} className="shrink-0">
                <Link
                  id={`league-hub-tab-${tab}`}
                  href={leagueHubHref(league.id, query, tab)}
                  scroll={false}
                  prefetch={false}
                  aria-current={active ? 'page' : undefined}
                  aria-controls={active ? LEAGUE_HUB_PANEL_ID : undefined}
                  data-hub-tab={tab}
                  style={tabIconStyle(tab)}
                  className={`hub-tab ${FOCUS_RING} focus-visible:outline-offset-[-2px]`}
                >
                  {tabLabel(tab, stages, copy)}
                  <HubTabPending />
                </Link>
              </li>
            );
          })}
        </ul>
        <HubTabStripScroll activeTab={activeTab} />
      </nav>

      <div id={LEAGUE_HUB_PANEL_ID} role="region" aria-labelledby={activeTabId} className="pt-5">
        <Panel
          panel={panel}
          league={league}
          phaseSeasonId={storage === 'phase' ? league.id : undefined}
          participants={participants}
          copy={copy}
          shared={hubSharedLabels(locale)}
          locale={locale}
        />
      </div>
    </div>
  );
}
