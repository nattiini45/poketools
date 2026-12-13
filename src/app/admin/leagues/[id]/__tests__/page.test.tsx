import { readFileSync } from 'node:fs';
import path from 'node:path';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fullPlayerRow, expectNoPrivatePlayerData } from '@/lib/players/__tests__/private-player-fields';
import { epbPack, formatPack } from '@/lib/format-pack';
import { LEAGUE_ADMIN_TABS, type LeagueAdminTab } from '@/lib/league-admin/tabs';

// ─── Mocks ──────────────────────────────────────────────────────────

const mocks = vi.hoisted(() => ({
  locale: 'en' as 'en' | 'de',
  getLiveAccess: vi.fn(),
  isResourceAdminFor: vi.fn(),
  getSeasonWithDetails: vi.fn(),
  getSeasonParticipants: vi.fn(),
  listRulesetOptionsFor: vi.fn(),
  getRulesetPinInfo: vi.fn(),
  getDraftPoolBySeason: vi.fn(),
  getDraftPoolsBySeason: vi.fn(),
  getFormatRules: vi.fn(),
  getSeasonGroups: vi.fn(),
  getDraftPoolsBySeasonWithGroups: vi.fn(),
  getListEntries: vi.fn(),
  loadPublishRefusals: vi.fn(),
  getSeasonPhaseStartSignals: vi.fn(),
  isNativeSeasonStarted: vi.fn(),
  getPhaseRouteMode: vi.fn(),
  loadLeagueFormat: vi.fn(),
  loadLeagueFormatState: vi.fn(),
  loadAttachCandidates: vi.fn(),
  getSeasonFormatSummary: vi.fn(),
  livePanel: vi.fn(),
}));

function stub(name: string) {
  const C = function Stub({ children }: { children?: ReactNode }) {
    return children ?? null;
  };
  Object.defineProperty(C, 'name', { value: name });
  return { default: C };
}

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
}));
vi.mock('next/link', () => stub('Link'));
vi.mock('@/i18n/server', async () => {
  const { createTranslator } = await import('@/i18n/core');
  const { createFormatter } = await import('@/i18n/format');
  return {
    getLocale: async () => mocks.locale,
    getT: async (ns: Parameters<typeof createTranslator>[0]) => createTranslator(ns, mocks.locale),
    getFormatter: async () => createFormatter({ locale: mocks.locale, timeZone: 'Europe/Berlin' }),
  };
});
// The page decides site-admin parts from the live access read only; the session copy is not imported.
vi.mock('@/lib/auth/helpers', () => ({ getLiveAccess: mocks.getLiveAccess }));
vi.mock('@/lib/supabase/queries/seasons', () => ({
  getSeasonWithDetails: mocks.getSeasonWithDetails,
  getSeasonParticipants: mocks.getSeasonParticipants,
}));
vi.mock('@/lib/supabase/queries/resource-admins', () => ({ isResourceAdminFor: mocks.isResourceAdminFor }));
vi.mock('@/lib/supabase/queries/rulesets', () => ({ listRulesetOptionsFor: mocks.listRulesetOptionsFor }));
vi.mock('@/lib/ruleset-studio/pin-info.server', () => ({ getRulesetPinInfo: mocks.getRulesetPinInfo }));
vi.mock('@/components/ruleset/RulesetPinCard', () => ({ default: function RulesetPinCard() { return null; } }));
vi.mock('@/lib/supabase/queries/season-start', () => ({
  getSeasonPhaseStartSignals: mocks.getSeasonPhaseStartSignals,
  isNativeSeasonStarted: mocks.isNativeSeasonStarted,
}));
vi.mock('@/lib/league-phase/route-mode', () => ({ getPhaseRouteMode: mocks.getPhaseRouteMode }));
vi.mock('@/lib/supabase/queries/drafts', () => ({
  getDraftPoolBySeason: mocks.getDraftPoolBySeason,
  getDraftPoolsBySeason: mocks.getDraftPoolsBySeason,
  getDraftPoolsBySeasonWithGroups: mocks.getDraftPoolsBySeasonWithGroups,
}));
vi.mock('@/lib/supabase/queries/season-groups', () => ({ getSeasonGroups: mocks.getSeasonGroups }));
vi.mock('@/lib/supabase/queries/point-buy-lists', () => ({ getListEntries: mocks.getListEntries }));
vi.mock('@/lib/format-studio/loader', () => ({ loadLeagueFormat: mocks.loadLeagueFormat }));
vi.mock('@/lib/format-studio/readiness-loader', () => ({ loadLeagueFormatState: mocks.loadLeagueFormatState }));
vi.mock('@/lib/format-studio/attach-candidates', () => ({ loadAttachCandidates: mocks.loadAttachCandidates }));
vi.mock('@/lib/supabase/queries/season-formats', () => ({ getSeasonFormatSummary: mocks.getSeasonFormatSummary }));
// The Live tab is a server panel of its own (it loads the kit context); its test is live-panel.test.tsx.
vi.mock('../_components/panels/LivePanel', () => ({ formatLivePanel: mocks.livePanel }));
vi.mock('@/components/format-studio/attach/FormatAttachPanel', () => stub('FormatAttachPanel'));
vi.mock('@/components/format-studio/attach/ReadinessCard', () => stub('ReadinessCard'));
vi.mock('@/components/format-studio/FormatDetail', () => stub('FormatDetail'));
vi.mock('../draft/_lib/load', () => ({ loadPublishRefusals: mocks.loadPublishRefusals }));
vi.mock('@/components/league/groups/LeagueGroupsEditor', () => stub('LeagueGroupsEditor'));
vi.mock('@/i18n/LocalTime', () => ({ LocalTime: stub('LocalTime').default }));
vi.mock('@/lib/supabase/queries/format-rules', () => ({ getFormatRules: mocks.getFormatRules }));
vi.mock('@/components/shared/AdminGuard', () => stub('AdminGuard'));
vi.mock('@/components/shared/ResourceForbidden', () => stub('ResourceForbidden'));
vi.mock('@/components/ui/Section', () => stub('Section'));
vi.mock('@/components/ui/Badge', () => stub('Badge'));
vi.mock('@/components/league/LeagueRosterManager', () => stub('LeagueRosterManager'));
vi.mock('@/components/league/CoreLigaManager', () => stub('CoreLigaManager'));
vi.mock('@/components/league/PhaseTimeline', () => stub('PhaseTimeline'));
vi.mock('@/components/shared/ResourceAdminManager', () => stub('ResourceAdminManager'));
vi.mock('@/components/shared/ArchiveButton', () => stub('ArchiveButton'));
vi.mock('@/components/shared/DeleteResourceButton', () => stub('DeleteResourceButton'));
vi.mock('@/components/league/LeagueStatusControl', () => stub('LeagueStatusControl'));
vi.mock('@/components/league/LeagueThemeControl', () => stub('LeagueThemeControl'));
vi.mock('@/components/league/LeagueSettingsForm', () => stub('LeagueSettingsForm'));
vi.mock('@/components/league/LeagueTestFlagControl', () => stub('LeagueTestFlagControl'));
vi.mock('@/components/shared/EditableDescription', () => stub('EditableDescription'));
vi.mock('@/components/league/EvolutionTierEditor', () => stub('EvolutionTierEditor'));
vi.mock('@/components/league/DraftTierLimitsEditor', () => stub('DraftTierLimitsEditor'));
vi.mock('@/components/draft/DraftPoolManager', () => stub('DraftPoolManager'));
vi.mock('@/components/league/DraftPoolEditor', () => stub('DraftPoolEditor'));
vi.mock('@/components/league/PointBuyListManager', () => stub('PointBuyListManager'));
vi.mock('@/components/league/FormatRulesEditor', () => stub('FormatRulesEditor'));
vi.mock('@/components/league/EpbImportPanel', () => stub('EpbImportPanel'));
vi.mock('@/components/league/EvolutionPointRecalcButton', () => stub('EvolutionPointRecalcButton'));
vi.mock('@/components/draft-admin/TokenAdminSummary', () => stub('TokenAdminSummary'));
vi.mock('@/components/league/hub/HubTabStripScroll', () => stub('HubTabStripScroll'));
vi.mock('../_components/AdminTabPending', () => stub('AdminTabPending'));
vi.mock('../_components/ContentLanguageControl', () => stub('ContentLanguageControl'));
vi.mock('../_components/EpbDraftRoomCreate', () => stub('EpbDraftRoomCreate'));

import AdminLeagueDetailPage from '../page';
import Link from 'next/link';
import AdminGuard from '@/components/shared/AdminGuard';
import Section from '@/components/ui/Section';
import WorkspaceCard from '@/components/admin/WorkspaceCard';
import AccordionSection from '@/components/admin/AccordionSection';
import SettingsSection from '@/components/admin/SettingsSection';
import DraftPoolManager from '@/components/draft/DraftPoolManager';
import TokenAdminSummary from '@/components/draft-admin/TokenAdminSummary';
import EvolutionTierEditor from '@/components/league/EvolutionTierEditor';
import FormatRulesEditor from '@/components/league/FormatRulesEditor';
import ContentLanguageControl from '../_components/ContentLanguageControl';
import LeagueThemeControl from '@/components/league/LeagueThemeControl';
import LeagueSettingsForm from '@/components/league/LeagueSettingsForm';
import RulesetPinCard from '@/components/ruleset/RulesetPinCard';
import LeagueTestFlagControl from '@/components/league/LeagueTestFlagControl';
import LeagueStatusControl from '@/components/league/LeagueStatusControl';
import EditableDescription from '@/components/shared/EditableDescription';
import ResourceAdminManager from '@/components/shared/ResourceAdminManager';
import ArchiveButton from '@/components/shared/ArchiveButton';
import DeleteResourceButton from '@/components/shared/DeleteResourceButton';
import PhaseTimeline from '@/components/league/PhaseTimeline';
import EpbDraftRoomCreate from '../_components/EpbDraftRoomCreate';
import LeagueAdminTabs from '../_components/LeagueAdminTabs';
import LeagueWorkspaceHeader from '../_components/LeagueWorkspaceHeader';
import LeaguePrimaryAction from '../_components/LeaguePrimaryAction';
import AliasSectionScroll from '../_components/AliasSectionScroll';
import ReadinessCard from '@/components/format-studio/attach/ReadinessCard';
import { createTranslator } from '@/i18n/core';
import { formatStudioAttachMessages } from '@/i18n/messages/format-studio/attach';
import { leagueAdminSeasonPageMessages } from '@/i18n/messages/league-admin/season-page';

/** The league id: a uuid, since the page answers 404 for any other `[id]`. */
const S1 = '5e150000-0000-4000-8000-000000000001';

// ─── Helpers ────────────────────────────────────────────────────────

type El = ReactElement<Record<string, unknown>>;

function walk(node: ReactNode, visit: (el: El) => void): void {
  if (Array.isArray(node)) {
    node.forEach((n) => walk(n as ReactNode, visit));
    return;
  }
  if (isValidElement<Record<string, unknown>>(node)) {
    visit(node);
    walk(node.props.children as ReactNode, visit);
    // The workspace header takes its status control and primary action as props.
    if (node.props.action) walk(node.props.action as ReactNode, visit);
    if (node.props.status) walk(node.props.status as ReactNode, visit);
    // The settings frame takes the pin card of the details section as a prop.
    if (node.props.pinCard) walk(node.props.pinCard as ReactNode, visit);
  }
}

function findByType(node: ReactNode, type: unknown): El[] {
  const found: El[] = [];
  walk(node, (el) => {
    if (el.type === type) found.push(el);
  });
  return found;
}

/**
 * What draws a titled section of a panel: `Section`, the workspace cards of the overview, and on the Settings tab
 * the sheet's sections and the details form, which renders the first one itself.
 */
const SECTION_TYPES: unknown[] = [Section, WorkspaceCard, AccordionSection, SettingsSection, LeagueSettingsForm];

/** The titles of the panel's sections in reading order. */
function sectionTitles(node: ReactNode): string[] {
  const titles: string[] = [];
  walk(node, (el) => {
    if (SECTION_TYPES.includes(el.type)) titles.push(String(el.props.title));
  });
  return titles;
}

function sectionTitled(node: ReactNode, title: string): El | undefined {
  let found: El | undefined;
  walk(node, (el) => {
    if (found === undefined && SECTION_TYPES.includes(el.type) && el.props.title === title) found = el;
  });
  return found;
}

/** Every string a viewer sees, joined with `sep`: string children plus title/subtitle props. */
function visibleText(node: ReactNode, sep = ' | '): string {
  const out: string[] = [];
  const collect = (n: ReactNode): void => {
    if (typeof n === 'string' || typeof n === 'number') out.push(String(n));
    else if (Array.isArray(n)) n.forEach((c) => collect(c as ReactNode));
    else if (isValidElement<Record<string, unknown>>(n)) {
      for (const k of ['name', 'title', 'subtitle', 'testLabel', 'label', 'pendingMessage'] as const) {
        if (typeof n.props[k] === 'string') out.push(n.props[k] as string);
      }
      collect(n.props.children as ReactNode);
      if (n.props.action) collect(n.props.action as ReactNode);
      if (n.props.status) collect(n.props.status as ReactNode);
    }
  };
  collect(node);
  return out.join(sep);
}

/** Running text, rich-text links included (`t.rich` splits a sentence around its `<link>`). */
const plainText = (node: ReactNode) => visibleText(node, '');

function season(overrides: Record<string, unknown> = {}) {
  return {
    id: S1,
    name: 'Summer League S3',
    format_type: 'evolution_point_buy',
    ruleset_name: 'Reg H',
    ruleset_id: 'rs-1',
    archived: false,
    is_test_season: false,
    status: 'active',
    description: 'House rules',
    route_theme: 'auto',
    point_buy_list_id: 'list-1',
    language: 'de',
    participant_count: 2,
    tournament_count: 3,
    start_date: '2026-09-01',
    end_date: '2026-12-15',
    ...overrides,
  };
}

async function render(tab?: string | string[], id = S1): Promise<ReactNode> {
  const query = tab === undefined ? {} : { tab };
  return AdminLeagueDetailPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve(query) });
}

function tabsOf(tree: ReactNode): El {
  const [nav] = findByType(tree, LeagueAdminTabs);
  expect(nav).toBeDefined();
  return nav;
}

/** The tab panel region: the element carrying `data-admin-panel`. */
function panelOf(tree: ReactNode): El {
  let panel: El | undefined;
  walk(tree, (el) => {
    if (el.props['data-admin-panel'] !== undefined) panel = el;
  });
  expect(panel).toBeDefined();
  return panel as El;
}

const TAB_READS = [
  'getSeasonParticipants',
  'listRulesetOptionsFor',
  'getRulesetPinInfo',
  'getSeasonGroups',
  'getDraftPoolBySeason',
  'getDraftPoolsBySeason',
  'getDraftPoolsBySeasonWithGroups',
  'getFormatRules',
  'getListEntries',
  'getSeasonPhaseStartSignals',
  'loadLeagueFormat',
  'loadLeagueFormatState',
  'loadAttachCandidates',
] as const;

/** The tab-specific reads this render made (the league row and the live access read are shared). */
function tabReads(): string[] {
  return TAB_READS.filter((name) => mocks[name].mock.calls.length > 0);
}

const PARTICIPANTS = [
  { ...fullPlayerRow({ id: 'p1', name: 'Mara' }), gym_type: null, core_types: null, core_assigned_at: null },
  { ...fullPlayerRow({ id: 'p2', name: 'Misty' }), gym_type: null, core_types: null, core_assigned_at: null },
];

function liveAccess(overrides: Partial<{ isSiteAdmin: boolean; isAnyAdmin: boolean }> = {}) {
  return { player: { playerId: 'u1' }, isSiteAdmin: true, isAnyAdmin: true, isCreator: true, ...overrides };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.locale = 'en';
  mocks.getLiveAccess.mockResolvedValue(liveAccess());
  mocks.isResourceAdminFor.mockResolvedValue(true);
  mocks.getSeasonWithDetails.mockResolvedValue(season());
  mocks.getSeasonParticipants.mockResolvedValue(PARTICIPANTS);
  mocks.listRulesetOptionsFor.mockResolvedValue([]);
  mocks.getRulesetPinInfo.mockResolvedValue(null);
  mocks.getDraftPoolBySeason.mockResolvedValue({ id: 'pool-1', draft_type: 'budget', pick_order: 'free', status: 'in_progress' });
  mocks.getDraftPoolsBySeason.mockResolvedValue([
    { id: 'pool-1', kind: 'initial', phase: 'complete', mode: 'live', status: 'complete' },
  ]);
  mocks.getFormatRules.mockResolvedValue({ comeback_spend_open: true });
  // A league without groups (the default): the Draft tab reads its groups first and finds none.
  mocks.getSeasonGroups.mockResolvedValue([]);
  mocks.getDraftPoolsBySeasonWithGroups.mockResolvedValue([]);
  mocks.getListEntries.mockResolvedValue([]);
  mocks.loadPublishRefusals.mockResolvedValue({});
  mocks.getSeasonPhaseStartSignals.mockResolvedValue([]);
  mocks.isNativeSeasonStarted.mockResolvedValue(false);
  mocks.getPhaseRouteMode.mockResolvedValue('legacy');
  // The Format tab loads its descriptor through one call; a league without phases is the cheapest result.
  mocks.loadLeagueFormat.mockResolvedValue({ kind: 'no_phases' });
  // A custom league: nothing attached, no hand-made phase, not started; no format to pick from.
  mocks.loadLeagueFormatState.mockResolvedValue({
    readiness: { applicable: true, ready: false, blockedReason: 'format_not_attached', items: [] },
    attached: null,
    manualPhaseCount: 0,
    started: false,
  });
  mocks.loadAttachCandidates.mockResolvedValue({ items: [], capped: false });
  mocks.getSeasonFormatSummary.mockResolvedValue(null);
  mocks.livePanel.mockResolvedValue(null);
});

// ─── Tabs ───────────────────────────────────────────────────────────

describe('admin league page tabs (?tab=)', () => {
  it.each([
    ['singles', ['overview', 'participants', 'phases', 'format', 'settings']],
    ['doubles', ['overview', 'participants', 'phases', 'format', 'settings']],
    ['draft', ['overview', 'participants', 'phases', 'format', 'draft', 'settings']],
    ['evolution_point_buy', LEAGUE_ADMIN_TABS.filter((tab) => tab !== 'live')],
    ['custom', ['overview', 'participants', 'phases', 'format', 'live', 'settings']],
  ])('%s: the tab strip shows the format’s tabs', async (format, expected) => {
    mocks.getSeasonWithDetails.mockResolvedValue(season({ format_type: format }));
    const nav = tabsOf(await render());
    expect(nav.props.tabs).toEqual(expected);
    expect(nav.props.activeTab).toBe('overview');
    expect(nav.props.leagueId).toBe(S1);
  });

  it('a bare URL opens the overview, which reads nothing beyond the league row', async () => {
    const tree = await render();
    expect(panelOf(tree).props['data-admin-panel']).toBe('overview');
    expect(panelOf(tree).props['aria-labelledby']).toBe('league-admin-tab-overview');
    expect(tabReads()).toEqual([]);
    expect(mocks.getSeasonWithDetails).toHaveBeenCalledTimes(1);
    expect(sectionTitles(tree)).toEqual(['Needs attention', 'At a glance', 'Description']);
    expect(findByType(tree, EditableDescription)[0].props).toEqual({
      resourceType: 'season',
      resourceId: S1,
      initialValue: 'House rules',
    });
  });

  it('the overview lists the league facts', async () => {
    const text = visibleText(await render());
    for (const fact of ['Evolution Point Buy', 'Reg H', 'Active', '2', '3']) expect(text).toContain(fact);
    expect(text).toMatch(/2026.*–.*2026/);
    expect(text).toContain('Open the public league page');
  });

  it.each([['nope'], ['DRAFT'], [['draft', 'format']], ['']])('an invalid tab (%j) falls back to the overview', async (tab) => {
    const tree = await render(tab);
    expect(panelOf(tree).props['data-admin-panel']).toBe('overview');
    expect(tabsOf(tree).props.activeTab).toBe('overview');
    expect(tabReads()).toEqual([]);
  });

  it('a tab the format does not have falls back to the overview (singles has no draft or live tab)', async () => {
    mocks.getSeasonWithDetails.mockResolvedValue(season({ format_type: 'singles', point_buy_list_id: null }));
    for (const tab of ['draft', 'live']) {
      vi.clearAllMocks();
      mocks.getLiveAccess.mockResolvedValue(liveAccess());
      mocks.getSeasonWithDetails.mockResolvedValue(season({ format_type: 'singles', point_buy_list_id: null }));
      const tree = await render(tab);
      expect(panelOf(tree).props['data-admin-panel'], tab).toBe('overview');
      expect(tabReads(), tab).toEqual([]);
    }
  });

  it.each<[string, LeagueAdminTab, string[], string[]]>([
    ['evolution_point_buy', 'participants', [], ['Participants', 'League groups']],
    [
      'evolution_point_buy',
      'draft',
      ['getSeasonGroups', 'getSeasonParticipants', 'getDraftPoolBySeason', 'getDraftPoolsBySeason', 'getFormatRules'],
      ['Draft Room', 'Redraft', 'Tokens'],
    ],
    ['evolution_point_buy', 'phases', ['listRulesetOptionsFor'], ['Phases', 'Evolution Points']],
    // Format and rules: the format view (no phases in the default mock: the empty state, no section), then the rules editors.
    [
      'evolution_point_buy',
      'format',
      ['loadLeagueFormat', 'getSeasonPhaseStartSignals'],
      ['Point-Buy List', 'Format Rules', 'Data Import'],
    ],
    // Settings ends with the danger zone, which reads nothing.
    [
      'evolution_point_buy',
      'settings',
      ['listRulesetOptionsFor', 'getRulesetPinInfo', 'getSeasonPhaseStartSignals'],
      ['League details', 'Content Language', '3D World Theme', 'League Admins', 'Test League', 'Danger zone'],
    ],
    ['draft', 'participants', [], ['Participants', 'League groups', 'Type Cores (Core Liga)']],
    ['draft', 'draft', ['getSeasonGroups', 'getDraftPoolBySeason'], ['Draft Pool Pokémon', 'Draft Room']],
    ['draft', 'format', ['loadLeagueFormat', 'getSeasonParticipants'], ['Evolution Tiers', 'Draft Settings']],
    // A format without rules editors: the format view alone, no rules read.
    ['singles', 'format', ['loadLeagueFormat'], []],
    ['singles', 'phases', ['listRulesetOptionsFor'], ['Phases']],
    // A custom league: the overview adds its readiness checklist, the Format tab its checklist and the attach panel.
    ['custom', 'overview', ['loadLeagueFormatState'], ['At a glance', 'Description']],
    ['custom', 'format', ['loadLeagueFormat', 'loadLeagueFormatState', 'loadAttachCandidates', 'getRulesetPinInfo'], ['Format']],
  ])('%s ?tab=%s renders only its panel and makes only its reads', async (format, tab, reads, titles) => {
    mocks.getSeasonWithDetails.mockResolvedValue(
      season({ format_type: format, point_buy_list_id: format === 'evolution_point_buy' ? 'list-1' : null }),
    );
    const tree = await render(tab);
    expect(panelOf(tree).props['data-admin-panel']).toBe(tab);
    expect(tabsOf(tree).props.activeTab).toBe(tab);
    expect(tabReads().sort()).toEqual([...reads].sort());
    expect(sectionTitles(tree)).toEqual(titles);
  });

  it('TokenAdminSummary renders on the draft tab only', async () => {
    for (const tab of LEAGUE_ADMIN_TABS) {
      const count = findByType(await render(tab), TokenAdminSummary).length;
      expect(count, tab).toBe(tab === 'draft' ? 1 : 0);
    }
  });

  it('the header (test badge, status control) is on every tab; archive and delete only on the settings tab', async () => {
    mocks.getSeasonWithDetails.mockResolvedValue(season({ is_test_season: true }));
    for (const tab of LEAGUE_ADMIN_TABS) {
      const tree = await render(tab);
      expect(findByType(tree, LeagueStatusControl), tab).toHaveLength(1);
      expect(visibleText(tree), tab).toContain('Test');
      expect(findByType(tree, LeagueWorkspaceHeader), tab).toHaveLength(1);
      expect(findByType(tree, ArchiveButton).length, tab).toBe(tab === 'settings' ? 1 : 0);
      expect(findByType(tree, DeleteResourceButton).length, tab).toBe(tab === 'settings' ? 1 : 0);
    }
  });

  it.each([
    ['en', 'Edit dates'],
    ['de', 'Zeitraum bearbeiten'],
  ] as const)('the dates fact links to the Settings tab where the dates are edited (%s)', async (locale, label) => {
    mocks.locale = locale;
    const links = findByType(await render(), Link);
    const edit = links.filter((l) => l.props.href === `/admin/leagues/${S1}?tab=settings`);
    expect(edit).toHaveLength(1);
    expect(plainText(edit[0])).toBe(label);
    expect(label).toBe(createTranslator(leagueAdminSeasonPageMessages, locale)('overview.editDates'));
  });

  it('the dates link shows for a league admin who is not a site admin, and for a league without dates', async () => {
    mocks.getLiveAccess.mockResolvedValue(liveAccess({ isSiteAdmin: false }));
    mocks.getSeasonWithDetails.mockResolvedValue(season({ start_date: null, end_date: null }));
    const tree = await render();
    expect(visibleText(tree)).toContain('Not set');
    expect(findByType(tree, Link).map((l) => l.props.href)).toContain(`/admin/leagues/${S1}?tab=settings`);
  });

  it('an admin of another league sees no overview, so no link to the Settings tab', async () => {
    mocks.getLiveAccess.mockResolvedValue(liveAccess({ isSiteAdmin: false }));
    mocks.isResourceAdminFor.mockResolvedValue(false);
    const tree = await render();
    expect(findByType(tree, Link)).toHaveLength(0);
    expect(visibleText(tree)).not.toContain('Edit dates');
  });

  it('an old ?tab=rules link opens Format and rules at the rules editors', async () => {
    const tree = await render('rules');
    expect(panelOf(tree).props['data-admin-panel']).toBe('format');
    expect(panelOf(tree).props['aria-labelledby']).toBe('league-admin-tab-format');
    expect(tabsOf(tree).props.activeTab).toBe('format');
    expect(tabReads().sort()).toEqual(['getSeasonPhaseStartSignals', 'loadLeagueFormat']);
    expect(sectionTitles(tree)).toEqual(['Point-Buy List', 'Format Rules', 'Data Import']);
    // The rules editors sit in the anchored section the alias scrolls to.
    let rules: El | undefined;
    walk(tree, (el) => {
      if (el.props.id === 'league-rules') rules = el;
    });
    expect(rules).toBeDefined();
    expect(sectionTitles(rules)).toEqual(['Point-Buy List', 'Format Rules', 'Data Import']);
    expect(findByType(tree, AliasSectionScroll).map((el) => el.props.sectionId)).toEqual(['league-rules']);
  });

  it('an old ?tab=rules link on a format without rules editors opens the format view, with no rules read', async () => {
    mocks.getSeasonWithDetails.mockResolvedValue(season({ format_type: 'singles', point_buy_list_id: null }));
    const tree = await render('rules');
    expect(panelOf(tree).props['data-admin-panel']).toBe('format');
    expect(tabReads()).toEqual(['loadLeagueFormat']);
  });

  it('an old ?tab=danger link opens Settings at the danger zone, its last section', async () => {
    const tree = await render('danger');
    expect(panelOf(tree).props['data-admin-panel']).toBe('settings');
    expect(tabsOf(tree).props.activeTab).toBe('settings');
    expect(sectionTitles(tree).at(-1)).toBe('Danger zone');
    let zone: El | undefined;
    walk(tree, (el) => {
      if (el.props.id === 'danger-zone') zone = el;
    });
    expect(zone).toBeDefined();
    expect(findByType(zone, ArchiveButton)).toHaveLength(1);
    expect(findByType(tree, AliasSectionScroll).map((el) => el.props.sectionId)).toEqual(['danger-zone']);
  });

  it('a tab opened by its own id scrolls nowhere', async () => {
    for (const tab of [undefined, 'settings', 'format', 'schedule']) {
      expect(findByType(await render(tab), AliasSectionScroll), String(tab)).toHaveLength(0);
    }
  });

  it('an old ?tab=schedule link opens the phases tab', async () => {
    const tree = await render('schedule');
    expect(panelOf(tree).props['data-admin-panel']).toBe('phases');
    expect(tabsOf(tree).props.activeTab).toBe('phases');
    expect(tabReads()).toEqual(['listRulesetOptionsFor']);
  });

  it('the phases tab is labelled Phases / Phasen', async () => {
    expect((tabsOf(await render()).props.labels as Record<string, string>).phases).toBe('Phases');
    mocks.locale = 'de';
    expect((tabsOf(await render()).props.labels as Record<string, string>).phases).toBe('Phasen');
  });

  describe('the Live tab (?tab=live)', () => {
    beforeEach(() => {
      mocks.getSeasonWithDetails.mockResolvedValue(season({ format_type: 'custom', point_buy_list_id: null }));
    });

    it('a custom league renders the live panel, once, with the page context and nothing else', async () => {
      const tree = await render('live');
      expect(panelOf(tree).props['data-admin-panel']).toBe('live');
      expect(panelOf(tree).props['aria-labelledby']).toBe('league-admin-tab-live');
      expect(tabsOf(tree).props.activeTab).toBe('live');
      expect(mocks.livePanel).toHaveBeenCalledTimes(1);
      expect(mocks.livePanel.mock.calls[0][0]).toMatchObject({ id: S1, playerId: 'u1', isSiteAdmin: true });
      expect(tabReads()).toEqual([]);
    });

    it('the strip lists the tab between Format and Settings, labelled Live format / Live-Format', async () => {
      const nav = tabsOf(await render());
      expect(nav.props.tabs).toEqual(['overview', 'participants', 'phases', 'format', 'live', 'settings']);
      expect((nav.props.labels as Record<string, string>).live).toBe('Live format');
      mocks.locale = 'de';
      expect((tabsOf(await render()).props.labels as Record<string, string>).live).toBe('Live-Format');
    });

    it('no other tab runs the live panel', async () => {
      for (const tab of ['overview', 'format', 'settings']) await render(tab);
      expect(mocks.livePanel).not.toHaveBeenCalled();
    });

    it.each(['singles', 'doubles', 'draft', 'evolution_point_buy'])('%s has no live tab: ?tab=live opens the overview', async (format) => {
      mocks.getSeasonWithDetails.mockResolvedValue(season({ format_type: format, point_buy_list_id: null }));
      const tree = await render('live');
      expect(panelOf(tree).props['data-admin-panel']).toBe('overview');
      expect(tabsOf(tree).props.tabs).not.toContain('live');
      expect(mocks.livePanel).not.toHaveBeenCalled();
    });

    it('a league admin of another league gets the forbidden notice and the panel never runs', async () => {
      mocks.getLiveAccess.mockResolvedValue(liveAccess({ isSiteAdmin: false }));
      mocks.isResourceAdminFor.mockResolvedValue(false);
      await render('live');
      expect(mocks.livePanel).not.toHaveBeenCalled();
    });
  });

  it('German tab labels and landmark name', async () => {
    mocks.locale = 'de';
    const nav = tabsOf(await render());
    expect(nav.props.navLabel).toBe('Bereiche der Liga-Verwaltung');
    expect(nav.props.labels).toEqual({
      overview: 'Übersicht',
      participants: 'Teilnehmer',
      phases: 'Phasen',
      format: 'Format und Regeln',
      draft: 'Draft',
      live: 'Live-Format',
      settings: 'Einstellungen',
    });
  });
});

// ─── Live access ────────────────────────────────────────────────────

describe('site-admin parts follow the live access check', () => {
  it('a league admin (not a site admin): no test flag, league admins, phase delete or league delete', async () => {
    mocks.getLiveAccess.mockResolvedValue(liveAccess({ isSiteAdmin: false }));
    const settings = await render('settings');
    expect(findByType(settings, LeagueTestFlagControl)).toHaveLength(0);
    expect(findByType(settings, ResourceAdminManager)).toHaveLength(0);
    expect(sectionTitles(settings)).toEqual(['League details', 'Content Language', '3D World Theme', 'Danger zone']);

    const phases = await render('phases');
    expect(findByType(phases, PhaseTimeline)[0].props.canDelete).toBe(false);

    const danger = await render('danger');
    expect(findByType(danger, DeleteResourceButton)).toHaveLength(0);
    expect(findByType(danger, ArchiveButton)).toHaveLength(1);
    expect(visibleText(danger)).toContain('Only site admins can delete a league.');
    // The list of what the trash keeps is for the people who can delete.
    expect(visibleText(danger)).not.toContain('The trash keeps a full copy of');
    expect(mocks.isResourceAdminFor).toHaveBeenCalledWith('u1', 'season', S1);
  });

  it('an admin of another league: the forbidden notice, no header, tabs or tab data', async () => {
    for (const tab of LEAGUE_ADMIN_TABS) {
      vi.clearAllMocks();
      mocks.getLiveAccess.mockResolvedValue(liveAccess({ isSiteAdmin: false }));
      mocks.isResourceAdminFor.mockResolvedValue(false);
      mocks.getSeasonWithDetails.mockResolvedValue(season());
      const tree = await render(tab);
      expect((tree as El).type, tab).toBe(AdminGuard);
      expect(visibleText(tree), tab).toBe('Only admins of this league can open its admin page.');
      expect(findByType(tree, LeagueStatusControl), tab).toHaveLength(0);
      expect(findByType(tree, LeagueAdminTabs), tab).toHaveLength(0);
      expect(tabReads(), tab).toEqual([]);
      expect(mocks.isResourceAdminFor).toHaveBeenCalledWith('u1', 'season', S1);
    }
    mocks.locale = 'de';
    expect(visibleText(await render())).toBe('Nur Admins dieser Liga können ihre Admin-Seite öffnen.');
  });

  it('a site admin skips the per-league check', async () => {
    await render('settings');
    expect(mocks.isResourceAdminFor).not.toHaveBeenCalled();
  });

  it('the delete hint says the league moves to the trash, what the trash copies, what is recalculated and what stays (en + de)', async () => {
    const text = visibleText(await render('danger'));
    expect(text).toContain('Moves the league to the trash. The superadmin can restore it for 90 days');
    for (const part of [
      'its participants',
      'its league groups and their members',
      'its format rules, evolution tiers, tier limits and draft pool list',
      'its phases with their groups, rounds and reports',
      'every match with its games, battle stats, analyses, proposals and highlights',
      'its draft pools with participants, slots, picks and replay events',
      'its teams',
      'every evolution record',
      'every token grant, Draft Kill Token purchase and Comeback Token spend',
      'every Redraft slot, submission, history entry and trade request',
      'its storylines',
      'its league admins, Discord webhooks, social integrations and wiki notes',
      'recalculated without it',
      'Cast sessions, agent suggestions, Showdown battles and teams outside the league',
      "including teams in another league's phases",
      'Win streaks whose last match was one of its matches lose that link for good',
      'The audit log, the draft action log and the site-wide statistics rebuild lock are kept.',
      'Running drafts are paused',
    ])
      expect(text).toContain(part);
    // A delete is never refused for what the league holds, and it is not final any more.
    expect(text).not.toContain('refused');
    expect(text).not.toContain('permanently');
    expect(text).not.toContain('cannot be undone');
    mocks.locale = 'de';
    const de = visibleText(await render('danger'));
    expect(de).toContain('Verschiebt die Liga in den Papierkorb. Der Superadmin kann sie 90 Tage lang wiederherstellen');
    expect(de).toContain('ihren Phasen mit Gruppen, Runden und Berichten');
    expect(de).toContain('Das Audit-Log, das Draft-Aktionslog und die seitenweite Sperre für den Statistik-Neuaufbau bleiben erhalten.');
    expect(de).not.toContain('endgültig, zusammen mit');
  });

  it('a site admin gets them', async () => {
    const settings = await render('settings');
    expect(findByType(settings, LeagueTestFlagControl)).toHaveLength(1);
    expect(findByType(settings, ResourceAdminManager)).toHaveLength(1);
    expect(findByType(await render('phases'), PhaseTimeline)[0].props.canDelete).toBe(true);
    const [del] = findByType(await render('danger'), DeleteResourceButton);
    expect(del.props).toEqual({
      resourceType: 'season',
      resourceId: S1,
      resourceName: 'Summer League S3',
      redirectTo: '/admin/leagues',
    });
  });

  it('not an admin: only the guard, and no tab data is read', async () => {
    mocks.getLiveAccess.mockResolvedValue(liveAccess({ isSiteAdmin: false, isAnyAdmin: false }));
    const tree = await render('draft');
    expect(isValidElement(tree) && (tree as El).type).toBe(AdminGuard);
    expect((tree as El).props.children).toBeNull();
    expect(tabReads()).toEqual([]);
  });

  it('signed out: only the guard (it redirects)', async () => {
    mocks.getLiveAccess.mockResolvedValue(null);
    const tree = await render();
    expect((tree as El).type).toBe(AdminGuard);
    expect(tabReads()).toEqual([]);
  });

  it('the page source no longer reads the session copy', () => {
    const src = readFileSync(path.join(__dirname, '..', 'page.tsx'), 'utf8');
    expect(src).not.toMatch(/\bisAdmin\(|getSession\(/);
  });
});

// ─── Settings tab ───────────────────────────────────────────────────

describe('settings tab', () => {
  it('the settings controls sit in plain sections (no collapse remount) and get the stored values', async () => {
    mocks.getSeasonWithDetails.mockResolvedValue(season({ is_test_season: true, route_theme: 'sakura' }));
    const tree = await render('settings');
    // The sheet's sections have no collapse at all, and no collapsible `Section` is left on the tab.
    expect(findByType(tree, SettingsSection).length).toBeGreaterThan(0);
    for (const section of findByType(tree, Section)) expect(section.props.collapsible).toBeUndefined();
    expect(findByType(tree, LeagueTestFlagControl)[0].props).toEqual({ seasonId: S1, isTestSeason: true });
    expect(findByType(tree, LeagueThemeControl)[0].props).toEqual({ seasonId: S1, currentTheme: 'sakura' });
    expect(findByType(tree, ContentLanguageControl)[0].props).toEqual({ seasonId: S1, currentLanguage: 'de' });
  });

  it('lists the league details first, with the stored values and the rulesets', async () => {
    const rulesets = [{ id: 'rs-1', name: 'Gen 9 RU' }];
    mocks.listRulesetOptionsFor.mockResolvedValue(rulesets);
    mocks.getSeasonWithDetails.mockResolvedValue(
      season({ format_type: 'singles', point_buy_list_id: null, status: 'upcoming', ruleset_id: 'rs-1' }),
    );
    const tree = await render('settings');

    expect(sectionTitles(tree)[0]).toBe('League details');
    expect(sectionTitled(tree, 'League details')?.props.subtitle).toContain('Name, league type, battle ruleset');
    const [form] = findByType(tree, LeagueSettingsForm);
    expect(form.props).toMatchObject({
      seasonId: S1,
      rulesets,
      formatLock: null,
      initial: {
        name: 'Summer League S3',
        formatType: 'singles',
        rulesetId: 'rs-1',
        startDate: '2026-09-01',
        endDate: '2026-12-15',
      },
    });
    // Not keyed by the stored values: a keyed form would remount after every save and lose its
    // "saved" notice; it takes new stored values over itself (adoptStoredLeagueSettings).
    expect(form.key).toBeNull();
    expect(mocks.getSeasonPhaseStartSignals).toHaveBeenCalledWith(S1);
  });

  it('lists the rulesets the viewer may use, with the pin of the league kept in, and shows the pin card under the form', async () => {
    const pin = { definition_id: 'def-1', name: 'Gen 9 RU', version_id: 'rs-1', version_no: 1, update: null, can_view: true };
    mocks.getRulesetPinInfo.mockResolvedValue(pin);
    mocks.getLiveAccess.mockResolvedValue(liveAccess({ isSiteAdmin: false }));
    mocks.getSeasonWithDetails.mockResolvedValue(season({ format_type: 'singles', status: 'active', ruleset_id: 'rs-1' }));
    const tree = await render('settings');

    expect(mocks.listRulesetOptionsFor).toHaveBeenCalledWith({ actor: { playerId: 'u1', isAdmin: false }, seasonId: S1, keep: ['rs-1'] });
    expect(mocks.getRulesetPinInfo).toHaveBeenCalledWith('rs-1', { playerId: 'u1', isAdmin: false });
    const [card] = findByType(tree, RulesetPinCard);
    expect(card.props).toEqual({ kind: 'season', target: { kind: 'season', id: S1, name: 'Summer League S3', status: 'active' }, pin });
  });

  it('a league without a ruleset shows no pin card', async () => {
    mocks.getSeasonWithDetails.mockResolvedValue(season({ format_type: 'singles', status: 'upcoming', ruleset_id: null }));
    expect(findByType(await render('settings'), RulesetPinCard)).toHaveLength(0);
  });

  it.each(['phase', 'frozen_phase'])('locks both selects from the native start in %s', async (mode) => {
    mocks.getPhaseRouteMode.mockResolvedValue(mode);
    mocks.isNativeSeasonStarted.mockResolvedValue(true);
    mocks.getSeasonWithDetails.mockResolvedValue(season({ format_type: 'singles', status: 'upcoming', ruleset_id: 'rs-1' }));
    const [form] = findByType(await render('settings'), LeagueSettingsForm);
    expect(form.props).toMatchObject({ formatLock: 'started', rulesetLocked: true });
    expect(mocks.isNativeSeasonStarted).toHaveBeenCalledExactlyOnceWith(S1);
    expect(mocks.getSeasonPhaseStartSignals).not.toHaveBeenCalled();
  });

  it('maps unset ruleset and dates to empty form values', async () => {
    mocks.getSeasonWithDetails.mockResolvedValue(
      season({ format_type: 'singles', status: 'upcoming', ruleset_id: null, start_date: null, end_date: null }),
    );
    const [form] = findByType(await render('settings'), LeagueSettingsForm);
    expect(form.props.initial).toMatchObject({ rulesetId: '', startDate: '', endDate: '' });
  });

  it.each<[string, Record<string, unknown>, unknown[], string | null]>([
    ['an upcoming classic league without rounds', { format_type: 'singles', status: 'upcoming' }, [], null],
    [
      'an upcoming league whose phases never started',
      { format_type: 'doubles', status: 'upcoming' },
      [{ status: 'upcoming', rounds_total: 0 }],
      null,
    ],
    ['an active league', { format_type: 'singles', status: 'active' }, [], 'started'],
    [
      'an upcoming league with a phase that has rounds',
      { format_type: 'draft', status: 'upcoming' },
      [{ status: 'upcoming', rounds_total: 2 }],
      'started',
    ],
    [
      'an upcoming league with an active phase',
      { format_type: 'singles', status: 'upcoming' },
      [{ status: 'active', rounds_total: 0 }],
      'started',
    ],
    ['a point-buy league', { format_type: 'evolution_point_buy', status: 'upcoming' }, [], 'point_buy'],
    ['an active point-buy league', { format_type: 'evolution_point_buy', status: 'active' }, [], 'point_buy'],
  ])('passes the league type lock for %s', async (_label, overrides, phases, lock) => {
    mocks.getSeasonWithDetails.mockResolvedValue(
      season({ point_buy_list_id: overrides.format_type === 'evolution_point_buy' ? 'list-1' : null, ...overrides }),
    );
    mocks.getSeasonPhaseStartSignals.mockResolvedValue(phases);
    const [form] = findByType(await render('settings'), LeagueSettingsForm);
    expect(form.props.formatLock).toBe(lock);
  });

  it.each<[string, Record<string, unknown>, unknown[], boolean]>([
    ['an upcoming league with a ruleset', { status: 'upcoming', ruleset_id: 'rs-1' }, [], false],
    ['an upcoming league whose phases never started', { status: 'upcoming', ruleset_id: 'rs-1' }, [{ status: 'upcoming', rounds_total: 0 }], false],
    ['an active league with a ruleset', { status: 'active', ruleset_id: 'rs-1' }, [], true],
    ['a finished league with a ruleset', { status: 'completed', ruleset_id: 'rs-1' }, [], true],
    ['an upcoming league with a running phase', { status: 'upcoming', ruleset_id: 'rs-1' }, [{ status: 'active', rounds_total: 0 }], true],
    ['an upcoming league with a phase that has rounds', { status: 'upcoming', ruleset_id: 'rs-1' }, [{ status: 'upcoming', rounds_total: 1 }], true],
    ['an active league that has no ruleset yet (it may still get one)', { status: 'active', ruleset_id: null }, [], false],
  ])('locks the ruleset select for %s', async (_label, overrides, phases, locked) => {
    mocks.getSeasonWithDetails.mockResolvedValue(season({ format_type: 'singles', point_buy_list_id: null, ...overrides }));
    mocks.getSeasonPhaseStartSignals.mockResolvedValue(phases);
    const [form] = findByType(await render('settings'), LeagueSettingsForm);
    expect(form.props.rulesetLocked).toBe(locked);
  });

  it('reads the phase signals for the settings tab and the point-buy rules editors (Format and rules) only', async () => {
    for (const tab of LEAGUE_ADMIN_TABS.filter((t) => t !== 'settings' && t !== 'format')) {
      vi.clearAllMocks();
      mocks.getLiveAccess.mockResolvedValue(liveAccess());
      mocks.getSeasonWithDetails.mockResolvedValue(season());
      mocks.listRulesetOptionsFor.mockResolvedValue([]);
      mocks.getSeasonGroups.mockResolvedValue([]);
      mocks.getDraftPoolsBySeasonWithGroups.mockResolvedValue([]);
      mocks.getListEntries.mockResolvedValue([]);
      mocks.getFormatRules.mockResolvedValue({ comeback_spend_open: true });
      mocks.getDraftPoolBySeason.mockResolvedValue({ id: 'pool-1', draft_type: 'budget', pick_order: 'free', status: 'in_progress' });
      mocks.getDraftPoolsBySeason.mockResolvedValue([]);
      mocks.getSeasonParticipants.mockResolvedValue(PARTICIPANTS);
      mocks.loadPublishRefusals.mockResolvedValue({});
      await render(tab);
      expect(mocks.getSeasonPhaseStartSignals, tab).not.toHaveBeenCalled();
    }
    await render('format');
    expect(mocks.getSeasonPhaseStartSignals).toHaveBeenCalledWith(S1);
  });

  it('the classic draft rules tab makes no phase signals read (it has no format rules section)', async () => {
    mocks.getSeasonWithDetails.mockResolvedValue(season({ format_type: 'draft', point_buy_list_id: null }));
    const tree = await render('rules');
    expect(mocks.getSeasonPhaseStartSignals).not.toHaveBeenCalled();
    expect(findByType(tree, FormatRulesEditor)).toHaveLength(0);
  });

  it('falls back to the default content language when the row has none', async () => {
    mocks.getSeasonWithDetails.mockResolvedValue(season({ language: undefined }));
    const [control] = findByType(await render('settings'), ContentLanguageControl);
    expect(control.props.currentLanguage).toBe('de');
  });
});

// ─── Rules tab: format rules editor ─────────────────────────────────

describe('rules tab: format rules editor', () => {
  it('passes the native start to the existing confirmation flow', async () => {
    mocks.getPhaseRouteMode.mockResolvedValue('phase');
    mocks.isNativeSeasonStarted.mockResolvedValue(true);
    const [editor] = findByType(await render('rules'), FormatRulesEditor);
    expect(editor.props).toEqual({ seasonId: S1, seasonStarted: true });
    expect(mocks.isNativeSeasonStarted).toHaveBeenCalledExactlyOnceWith(S1);
    expect(mocks.getSeasonPhaseStartSignals).not.toHaveBeenCalled();
  });

  it.each<[string, Record<string, unknown>, unknown[], boolean]>([
    ['an active league', { status: 'active' }, [], true],
    ['a completed league', { status: 'completed' }, [], true],
    ['an upcoming league with a phase that has rounds', { status: 'upcoming' }, [{ status: 'upcoming', rounds_total: 2 }], true],
    ['an upcoming league with an active phase', { status: 'upcoming' }, [{ status: 'active', rounds_total: 0 }], true],
    ['an upcoming league with no phases', { status: 'upcoming' }, [], false],
    [
      'an upcoming league whose phases never started',
      { status: 'upcoming' },
      [{ status: 'upcoming', rounds_total: 0 }],
      false,
    ],
  ])('passes seasonStarted for %s', async (_label, overrides, phases, started) => {
    mocks.getSeasonWithDetails.mockResolvedValue(season(overrides));
    mocks.getSeasonPhaseStartSignals.mockResolvedValue(phases);
    const [editor] = findByType(await render('rules'), FormatRulesEditor);
    expect(editor.props).toEqual({ seasonId: S1, seasonStarted: started });
  });

  it('mounts the editor inside the Format Rules section, with the truthful subtitle (en + de)', async () => {
    const en = await render('rules');
    const section = sectionTitled(en, 'Format Rules');
    expect(findByType(section as El, FormatRulesEditor)).toHaveLength(1);
    expect(section?.props.subtitle).toContain('Edit the draft budget, picks');
    expect(section?.props.subtitle).toContain('Tera rules come from the format pack and cannot be edited here.');
    expect(section?.props.subtitle).not.toContain('Configure');

    mocks.locale = 'de';
    const de = sectionTitled(await render('rules'), 'Formatregeln');
    expect(de?.props.subtitle).toContain('Bearbeite Draft-Budget, Picks');
    expect(de?.props.subtitle).toContain('Tera-Regeln kommen aus dem Format Pack');
  });

  it('a failed phase signals read fails the tab instead of guessing "not started"', async () => {
    mocks.getSeasonPhaseStartSignals.mockRejectedValue(new Error('db down'));
    await expect(render('rules')).rejects.toThrow('db down');
  });
});

// ─── Draft tab (DF7b, draft-frontend §7.4) ──────────────────────────

describe('draft tab (DF7b, draft-frontend §7.4)', () => {
  it('no longer imports the retired free-swap / Kill Token components', () => {
    const files = ['page.tsx', '_components/panels/DraftPanel.tsx'];
    for (const file of files) {
      const src = readFileSync(path.join(__dirname, '..', file), 'utf8');
      for (const retired of ['RedraftManager', 'KillTokenViewer', 'KillTokenAllocator', 'DraftTokenAllocator', 'DraftTokenAdminPanel']) {
        expect(src, file).not.toContain(retired);
      }
    }
  });

  it('EPB: links the draft control panel from the Draft Room and Redraft sections', async () => {
    const tree = await render('draft');
    const hrefs = findByType(tree, Link).map((l) => l.props.href);
    expect(hrefs.filter((h) => h === `/admin/leagues/${S1}/draft`)).toHaveLength(2);
    expect(hrefs).toContain(`/leagues/${S1}/draft`);
    expect(visibleText(tree)).toContain('Open the draft control panel');
    expect(visibleText(tree)).toContain('Open the Redraft in the draft control panel');
  });

  it('EPB: mounts TokenAdminSummary with narrow participants and the season flags', async () => {
    const tree = await render('draft');
    const [summary] = findByType(tree, TokenAdminSummary);
    expect(summary).toBeDefined();
    expect(summary.props).toMatchObject({ seasonId: S1, comebackSpendOpen: true, hasRedraft: false });
    expect(summary.props.participants).toEqual([
      { id: 'p1', name: 'Mara' },
      { id: 'p2', name: 'Misty' },
    ]);
    expectNoPrivatePlayerData(summary.props);
  });

  it('classic draft rules tab: EvolutionTierEditor gets narrow participants', async () => {
    mocks.getSeasonWithDetails.mockResolvedValue(season({ format_type: 'draft', point_buy_list_id: null }));
    const [editor] = findByType(await render('rules'), EvolutionTierEditor);
    expect(editor.props.participants).toEqual([
      { id: 'p1', name: 'Mara' },
      { id: 'p2', name: 'Misty' },
    ]);
    expectNoPrivatePlayerData(editor.props);
  });

  it('EPB: an unstarted legacy placeholder pool shows the create summary, not "pool active"', async () => {
    mocks.getDraftPoolBySeason.mockResolvedValue({ id: 'pool-0', draft_type: 'budget', status: 'pending', engine: 'legacy' });
    mocks.getFormatRules.mockResolvedValue(null);
    const tree = await render('draft');
    const [create] = findByType(tree, EpbDraftRoomCreate);
    // Only the numbers the summary shows cross into the client. Without a format rules row the
    // format pack's defaults apply, and the summary must not credit them to the format rules.
    expect(create.props).toEqual({
      seasonId: S1,
      budget: epbPack.defaults.draftBudget,
      rosterSize: epbPack.defaults.draftPicks,
      fromFormatRules: false,
    });
    // EPB has no draft-type picker: the queue engine always creates a snake draft.
    expect(findByType(tree, DraftPoolManager)).toHaveLength(0);
    expect(visibleText(tree)).not.toContain('Draft pool active');
  });

  it('EPB: the create summary shows the format rules budget and pick count', async () => {
    mocks.getDraftPoolBySeason.mockResolvedValue(null);
    mocks.getFormatRules.mockResolvedValue({ comeback_spend_open: false, draft_budget: 200, draft_picks: 10 });
    const [create] = findByType(await render('draft'), EpbDraftRoomCreate);
    expect(create.props).toEqual({ seasonId: S1, budget: 200, rosterSize: 10, fromFormatRules: true });
  });

  it('EPB: without participants there is no create summary; the hint links the Participants tab', async () => {
    mocks.getDraftPoolBySeason.mockResolvedValue(null);
    mocks.getSeasonParticipants.mockResolvedValue([]);
    const tree = await render('draft');
    expect(findByType(tree, EpbDraftRoomCreate)).toHaveLength(0);
    expect(plainText(tree)).toContain('Add participants on the Participants tab first.');
    expect(findByType(tree, Link).map((l) => l.props.href)).toContain(`/admin/leagues/${S1}?tab=participants`);
  });

  it('EPB: one participant: no create summary (the draft could never start), the minimum is named', async () => {
    mocks.getDraftPoolBySeason.mockResolvedValue(null);
    mocks.getSeasonParticipants.mockResolvedValue(PARTICIPANTS.slice(0, 1));
    const tree = await render('draft');
    expect(findByType(tree, EpbDraftRoomCreate)).toHaveLength(0);
    expect(plainText(tree)).toContain('A draft needs at least 2 participants, and this league has 1.');
  });

  it('EPB: exactly the seat minimum gets the create summary', async () => {
    mocks.getDraftPoolBySeason.mockResolvedValue(null);
    expect(PARTICIPANTS).toHaveLength(2);
    expect(findByType(await render('draft'), EpbDraftRoomCreate)).toHaveLength(1);
  });

  it('EPB: with neither a list nor participants, the list comes first (linked to the rules editors)', async () => {
    mocks.getDraftPoolBySeason.mockResolvedValue(null);
    mocks.getSeasonWithDetails.mockResolvedValue(season({ point_buy_list_id: null }));
    mocks.getSeasonParticipants.mockResolvedValue([]);
    const tree = await render('draft');
    const text = plainText(tree);
    expect(text).toContain('Bind a point-buy list on the Format and rules tab first.');
    expect(text).not.toContain('Add participants');
    expect(findByType(tree, Link).map((l) => l.props.href)).toContain(`/admin/leagues/${S1}?tab=format#league-rules`);
  });

  it('EPB: more participants than a draft has seats: no create summary, the limit is named', async () => {
    mocks.getDraftPoolBySeason.mockResolvedValue(null);
    const roster = Array.from({ length: 33 }, (_, i) => ({
      ...fullPlayerRow({ id: `p${i}`, name: `Player ${i}` }),
      gym_type: null,
      core_types: null,
      core_assigned_at: null,
    }));
    mocks.getSeasonParticipants.mockResolvedValue(roster);
    const tree = await render('draft');
    expect(findByType(tree, EpbDraftRoomCreate)).toHaveLength(0);
    expect(plainText(tree)).toContain('A draft has room for at most 32 participants, and this league has 33.');
  });

  it('EPB: exactly the seat limit still gets the create summary', async () => {
    mocks.getDraftPoolBySeason.mockResolvedValue(null);
    const roster = Array.from({ length: 32 }, (_, i) => ({
      ...fullPlayerRow({ id: `p${i}`, name: `Player ${i}` }),
      gym_type: null,
      core_types: null,
      core_assigned_at: null,
    }));
    mocks.getSeasonParticipants.mockResolvedValue(roster);
    expect(findByType(await render('draft'), EpbDraftRoomCreate)).toHaveLength(1);
  });

  it('EPB: without a bound point-buy list there is no create summary', async () => {
    mocks.getDraftPoolBySeason.mockResolvedValue(null);
    mocks.getSeasonWithDetails.mockResolvedValue(season({ point_buy_list_id: null }));
    const tree = await render('draft');
    expect(findByType(tree, EpbDraftRoomCreate)).toHaveLength(0);
    expect(plainText(tree)).toContain('Bind a point-buy list on the Format and rules tab first.');
  });

  it('EPB: a started pool shows "pool active" and no create form', async () => {
    const tree = await render('draft');
    expect(findByType(tree, DraftPoolManager)).toHaveLength(0);
    expect(findByType(tree, EpbDraftRoomCreate)).toHaveLength(0);
    const room = sectionTitled(tree, 'Draft Room');
    expect(room?.props.collapsible).toBeUndefined();
    const roomText = visibleText(room?.props.children as ReactNode);
    // A legacy pool of a point-buy season is labelled by its order and Point Buy.
    expect(roomText).toContain('Draft pool active: ');
    expect(roomText).toContain('Free order · Point Buy');
    expect(roomText).toContain(' to manage picks.');
    expect(roomText).not.toMatch(/Bind a point-buy list|Add participants/);
  });

  it('EPB: a cancelled queue pool reads as cancelled, not as complete (its status twin)', async () => {
    const pool = { id: 'pool-1', draft_type: 'snake', pick_order: 'snake', engine: 'queue', kind: 'initial' };
    mocks.getDraftPoolBySeason.mockResolvedValue({ ...pool, status: 'complete', phase: 'cancelled' });
    const cancelled = visibleText(sectionTitled(await render('draft'), 'Draft Room') as El);
    expect(cancelled).toContain(' ( | Cancelled | ).');
    expect(cancelled).not.toContain('Complete');
    mocks.getDraftPoolBySeason.mockResolvedValue({ ...pool, status: 'complete', phase: 'complete' });
    expect(visibleText(sectionTitled(await render('draft'), 'Draft Room') as El)).toContain(' ( | Complete | ).');
  });

  it('plain draft season: one three-type form in the Draft Room, no EPB summary, no format-rules read', async () => {
    mocks.getDraftPoolBySeason.mockResolvedValue(null);
    mocks.getSeasonWithDetails.mockResolvedValue(season({ format_type: 'draft', point_buy_list_id: null }));
    const tree = await render('draft');
    const room = sectionTitled(tree, 'Draft Room');
    expect(findByType(room?.props.children as ReactNode, DraftPoolManager)).toHaveLength(1);
    expect(findByType(tree, DraftPoolManager)).toHaveLength(1);
    expect(findByType(tree, EpbDraftRoomCreate)).toHaveLength(0);
    expect(mocks.getFormatRules).not.toHaveBeenCalled();
    expect(mocks.getSeasonParticipants).not.toHaveBeenCalled();
  });

  it('plain draft season with a draft: no create form', async () => {
    mocks.getSeasonWithDetails.mockResolvedValue(season({ format_type: 'draft', point_buy_list_id: null }));
    const tree = await render('draft');
    expect(findByType(tree, DraftPoolManager)).toHaveLength(0);
    expect(visibleText(sectionTitled(tree, 'Draft Room') as El)).toContain('Draft pool active: ');
  });

  it('hasRedraft is true once a redraft pool is complete', async () => {
    mocks.getDraftPoolsBySeason.mockResolvedValue([
      { id: 'pool-1', kind: 'initial', phase: 'complete', mode: 'live', status: 'complete' },
      { id: 'pool-2', kind: 'redraft', phase: 'complete', mode: 'live', status: 'complete' },
    ]);
    const tree = await render('draft');
    expect(findByType(tree, TokenAdminSummary)[0].props.hasRedraft).toBe(true);
  });

  it('trades are retired: no pending-trade read or list, the Redraft section only links the panel', async () => {
    for (const file of ['page.tsx', '_components/panels/DraftPanel.tsx']) {
      const src = readFileSync(path.join(__dirname, '..', file), 'utf8');
      for (const retired of ['AdminPendingTrades', 'redraft-trade-requests', 'getPendingTradeRequestsForSeason', 'pendingTrades']) {
        expect(src, file).not.toContain(retired);
      }
    }
    for (const locale of ['en', 'de'] as const) {
      mocks.locale = locale;
      const tree = await render('draft');
      const redraft = sectionTitled(tree, 'Redraft');
      expect(redraft, locale).toBeDefined();
      expect(visibleText(redraft as El), locale).not.toMatch(/trade|Tausch/i);
    }
  });

  it('renames Kill Tokens to the spec token names and drops the Cosmog 2:1 text', async () => {
    const text = visibleText(await render('draft'));
    expect(text).not.toMatch(/Kill Tokens?\b(?<!Draft Kill Tokens?)|Killtoken|Cosmog 2:1|Cosmo-Punkte/);
    const tokens = formatPack.messages.en.glossary.token;
    expect(text).toContain(`${tokens.draftKill}, ${tokens.comeback} and ${tokens.cosmo}`);
  });

  it('non-EPB league: no token, redraft or panel surfaces on any tab', async () => {
    mocks.getSeasonWithDetails.mockResolvedValue(season({ format_type: 'singles', point_buy_list_id: null }));
    for (const tab of LEAGUE_ADMIN_TABS) {
      const tree = await render(tab);
      expect(findByType(tree, TokenAdminSummary), tab).toHaveLength(0);
      expect(findByType(tree, Link).map((l) => l.props.href), tab).not.toContain(`/admin/leagues/${S1}/draft`);
      expect(sectionTitles(tree), tab).not.toContain('Redraft');
    }
    expect(mocks.getDraftPoolsBySeason).not.toHaveBeenCalled();
  });
});

// ─── Page header and i18n ───────────────────────────────────────────

describe('page header and i18n', () => {
  it('English: no German copy is left on any tab', async () => {
    for (const tab of LEAGUE_ADMIN_TABS) {
      const tree = await render(tab);
      expect(visibleText(tree), tab).not.toMatch(/Hinrunde|Rückrunde|Archiviert|Beschreibung|Gefahrenzone/);
    }
    const [header] = findByType(await render(), LeagueWorkspaceHeader);
    expect(header.props.name).toBe('Summer League S3');
    expect(header.props.subtitle).toBe('Evolution Point Buy · Reg H');
    // A real league carries no test chip.
    expect(header.props.testLabel).toBeUndefined();
  });

  it('German: section titles, subtitle and archived marker are translated', async () => {
    mocks.locale = 'de';
    mocks.getSeasonWithDetails.mockResolvedValue(season({ archived: true, ruleset_name: null }));
    expect(sectionTitles(await render())).toEqual(['Braucht dich', 'Auf einen Blick', 'Beschreibung']);
    expect(sectionTitles(await render('settings'))).toEqual(
      expect.arrayContaining(['Liga-Daten', 'Inhaltssprache', '3D-Welt-Thema']),
    );
    expect(sectionTitles(await render('draft'))).toEqual(['Draft-Raum', 'Redraft', 'Tokens']);
    const tree = await render('draft');
    const [header] = findByType(tree, LeagueWorkspaceHeader);
    expect(header.props.subtitle).toBe('Evolution Point Buy · Archiviert');
    expect(visibleText(tree)).toContain('Hin- und Rückrunde');
    expect(visibleText(await render('danger'))).toContain('Gefahrenzone');
  });

  it('a failed per-league read fails closed (the page throws, no league or tab data is read)', async () => {
    mocks.getLiveAccess.mockResolvedValue(liveAccess({ isSiteAdmin: false }));
    mocks.isResourceAdminFor.mockRejectedValue(new Error('db down'));
    await expect(render('participants')).rejects.toThrow('db down');
    expect(mocks.getSeasonWithDetails).not.toHaveBeenCalled();
    expect(tabReads()).toEqual([]);
  });

  it('missing league → notFound', async () => {
    mocks.getSeasonWithDetails.mockResolvedValue(null);
    await expect(render()).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('a malformed league id → notFound before any read (never a Postgres error and a 500)', async () => {
    for (const id of ['s1', 'not-a-uuid', `${S1}x`, "1' or '1'='1"]) {
      await expect(render('danger', id), id).rejects.toThrow('NEXT_NOT_FOUND');
    }
    expect(mocks.getSeasonWithDetails).not.toHaveBeenCalled();
    expect(mocks.getLiveAccess).not.toHaveBeenCalled();
  });
});

// ─── League groups ──────────────────────────────────────────────────

describe('league groups (Participants editor, per-group Draft tab)', () => {
  const GA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const GB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const POOL_A = '11111111-1111-4111-8111-111111111111';
  const REDRAFT_A = '22222222-2222-4222-8222-222222222222';
  const ROSTER = ['p1', 'p2', 'p3', 'p4', 'p5'].map((id) => ({
    ...fullPlayerRow({ id, name: `Trainer ${id}` }),
    gym_type: null,
    core_types: null,
    core_assigned_at: null,
  }));
  /** Enough cheap lines for two 2-slot rosters within 10 points each. */
  const LINES = [1, 2, 3, 4, 5, 6].map((n) => ({ line_id: `line-${n}`, price: 2 }));

  function groupedLeague(groupB = ['p3', 'p4']) {
    mocks.getSeasonGroups.mockResolvedValue([
      { id: GA, season_id: S1, name: 'Group A', sort_order: 1, player_ids: ['p1', 'p2'] },
      { id: GB, season_id: S1, name: 'Group B', sort_order: 2, player_ids: groupB },
    ]);
    mocks.getSeasonParticipants.mockResolvedValue(ROSTER);
    mocks.getFormatRules.mockResolvedValue({ draft_budget: 10, draft_picks: 2, comeback_spend_open: false });
    mocks.getDraftPoolsBySeasonWithGroups.mockResolvedValue([
      { id: POOL_A, engine: 'queue', kind: 'initial', phase: 'complete', mode: 'live', status: 'complete', season_group_id: GA, season_group_name: 'Group A', season_group_sort_order: 1 },
      { id: REDRAFT_A, engine: 'queue', kind: 'redraft', phase: 'submissions', mode: 'live', status: 'in_progress', season_group_id: GA, season_group_name: 'Group A', season_group_sort_order: 1 },
    ]);
    mocks.getListEntries.mockResolvedValue(LINES);
    mocks.loadPublishRefusals.mockResolvedValue({ [REDRAFT_A]: '2026-10-18T20:00:00.000Z' });
  }

  it('the Participants tab mounts the groups editor for the league (no server read)', async () => {
    const tree = await render('participants');
    const LeagueGroupsEditor = (await import('@/components/league/groups/LeagueGroupsEditor')).default;
    const [editor] = findByType(tree, LeagueGroupsEditor);
    expect(editor.props).toEqual({ seasonId: S1 });
    expect(tabReads()).toEqual([]);
  });

  it('EPB with groups: one card per group, pools with links and the refusal line, a create form for the group without one', async () => {
    groupedLeague();
    const tree = await render('draft');
    expect(tabReads().sort()).toEqual(
      ['getDraftPoolsBySeasonWithGroups', 'getFormatRules', 'getListEntries', 'getSeasonGroups', 'getSeasonParticipants'].sort(),
    );
    expect(mocks.getDraftPoolBySeason).not.toHaveBeenCalled();
    expect(sectionTitles(tree)).toEqual(['Draft Room', 'Redraft', 'Tokens']);
    const text = plainText(tree);
    expect(text).toContain('This league drafts per group');
    expect(text).toContain('Group A');
    expect(text).toContain('Group B');
    expect(text).toContain('Initial draft');
    expect(text).toContain('Automatic publish refused at');
    expect(text).toContain('1 participant is in no group');
    const hrefs = findByType(tree, Link).map((l) => String(l.props.href));
    expect(hrefs).toContain(`/admin/leagues/${S1}/draft?pool=${POOL_A}`);
    expect(hrefs).toContain(`/leagues/${S1}/draft-room?pool=${REDRAFT_A}`);
    const LocalTime = (await import('@/i18n/LocalTime')).LocalTime;
    expect(findByType(tree, LocalTime)[0].props.value).toBe('2026-10-18T20:00:00.000Z');
    const creates = findByType(tree, EpbDraftRoomCreate);
    expect(creates).toHaveLength(1);
    expect(creates[0].props).toMatchObject({ seasonId: S1, seasonGroupId: GB, budget: 10, rosterSize: 2, seatsLabel: 'One per group member.' });
    // The Comeback switch stays while a group has no completed Redraft.
    expect(findByType(tree, TokenAdminSummary)[0].props.hasRedraft).toBe(false);
    expectNoPrivatePlayerData(findByType(tree, TokenAdminSummary)[0].props.participants);
  });

  it('EPB with groups: a group that could never complete its draft gets the split-into-groups warning, no create form', async () => {
    groupedLeague();
    mocks.getListEntries.mockResolvedValue(LINES.slice(0, 3));
    const tree = await render('draft');
    expect(findByType(tree, EpbDraftRoomCreate)).toHaveLength(0);
    expect(plainText(tree)).toContain(
      'This group’s draft could never finish: the 3 lines of the list cannot fill all 4 roster slots of its 2 trainers within their budgets. Split the participants into smaller groups on the Participants tab.',
    );
  });

  it('EPB with groups: a one-trainer group names the seat minimum (German too)', async () => {
    groupedLeague(['p3']);
    expect(plainText(await render('draft'))).toContain('A draft needs at least 2 trainers, and this group has 1.');
    mocks.locale = 'de';
    expect(plainText(await render('draft'))).toContain('Ein Draft braucht mindestens 2 Trainer, und diese Gruppe hat 1.');
  });

  it('a non-EPB league with groups explains that groups draft only in Evolution Point Buy leagues', async () => {
    mocks.getSeasonWithDetails.mockResolvedValue(season({ format_type: 'draft', point_buy_list_id: null }));
    groupedLeague();
    const tree = await render('draft');
    expect(findByType(tree, DraftPoolManager)).toHaveLength(0);
    expect(plainText(tree)).toContain('Groups draft separately, which only Evolution Point Buy leagues support.');
    expect(mocks.getDraftPoolBySeason).not.toHaveBeenCalled();
  });
});

// ─── Custom league: readiness and the status reason ─────────────────

function statusControlOf(tree: ReactNode): El {
  const [control] = findByType(tree, LeagueStatusControl);
  expect(control).toBeDefined();
  return control;
}

describe('custom league: readiness checklist and the disabled Active status', () => {
  const custom = (overrides: Record<string, unknown> = {}) =>
    season({ format_type: 'custom', status: 'upcoming', ruleset_id: null, ruleset_name: null, point_buy_list_id: null, ...overrides });

  it.each([
    ['en', 'Attach a format first. A custom league cannot start without one.'],
    ['de', 'Hänge zuerst ein Format an. Eine eigene Liga kann ohne Format nicht starten.'],
  ] as const)('no format attached: Active is blocked with its reason on every tab (%s)', async (locale, reason) => {
    mocks.locale = locale;
    mocks.getSeasonWithDetails.mockResolvedValue(custom());
    for (const tab of ['overview', 'format', 'settings']) {
      expect(statusControlOf(await render(tab)).props.blocked, tab).toEqual({ active: reason });
    }
    expect(mocks.getSeasonFormatSummary).toHaveBeenCalledWith(S1);
    expect(reason).toBe(createTranslator(formatStudioAttachMessages, locale)('status.blockedNoFormat'));
  });

  it('a format is attached: the control gets no blocked prop at all', async () => {
    mocks.getSeasonWithDetails.mockResolvedValue(custom());
    mocks.getSeasonFormatSummary.mockResolvedValue({ season_id: S1, version_no: 1 });
    const control = statusControlOf(await render('settings'));
    expect(Object.keys(control.props)).toEqual(['seasonId', 'currentStatus']);
  });

  it('an active custom league is never blocked and the attached format is not read for it', async () => {
    mocks.getSeasonWithDetails.mockResolvedValue(custom({ status: 'active' }));
    const control = statusControlOf(await render('settings'));
    expect(Object.keys(control.props)).toEqual(['seasonId', 'currentStatus']);
    expect(mocks.getSeasonFormatSummary).not.toHaveBeenCalled();
  });

  it.each(['singles', 'doubles', 'draft', 'evolution_point_buy'])(
    '%s: no extra read, no blocked prop, no readiness card on any tab',
    async (format) => {
      mocks.getSeasonWithDetails.mockResolvedValue(
        season({ format_type: format, status: 'upcoming', point_buy_list_id: format === 'evolution_point_buy' ? 'list-1' : null }),
      );
      for (const tab of ['overview', 'format', 'settings']) {
        const tree = await render(tab);
        expect(Object.keys(statusControlOf(tree).props), `${format} ${tab}`).toEqual(['seasonId', 'currentStatus']);
        expect(findByType(tree, ReadinessCard), `${format} ${tab}`).toHaveLength(0);
      }
      expect(mocks.getSeasonFormatSummary).not.toHaveBeenCalled();
      expect(mocks.loadLeagueFormatState).not.toHaveBeenCalled();
      expect(mocks.loadAttachCandidates).not.toHaveBeenCalled();
    },
  );

  it('the overview shows the readiness card above the facts, from one read', async () => {
    mocks.getSeasonWithDetails.mockResolvedValue(custom());
    const tree = await render('overview');
    const [card] = findByType(tree, ReadinessCard);
    expect(card).toBeDefined();
    expect(card.props.seasonId).toBe(S1);
    expect((card.props.result as { blockedReason: string }).blockedReason).toBe('format_not_attached');
    expect(mocks.loadLeagueFormatState).toHaveBeenCalledTimes(1);
    expect(mocks.loadLeagueFormatState).toHaveBeenCalledWith(expect.objectContaining({ id: S1, format_type: 'custom' }));
    expect(mocks.loadAttachCandidates).not.toHaveBeenCalled();
  });

  it('the overview of a league that has started shows no readiness card', async () => {
    mocks.getSeasonWithDetails.mockResolvedValue(custom());
    mocks.loadLeagueFormatState.mockResolvedValue({
      readiness: { applicable: true, ready: true, blockedReason: null, items: [] },
      attached: null,
      manualPhaseCount: 0,
      started: true,
    });
    const tree = await render('overview');
    expect(findByType(tree, ReadinessCard)).toHaveLength(0);
    expect(mocks.loadLeagueFormatState).toHaveBeenCalledTimes(1);
  });

  it('the malformed-id and forbidden paths read nothing new', async () => {
    mocks.getLiveAccess.mockResolvedValue(liveAccess({ isSiteAdmin: false }));
    mocks.isResourceAdminFor.mockResolvedValue(false);
    await render('format');
    expect(mocks.getSeasonFormatSummary).not.toHaveBeenCalled();
    expect(mocks.loadLeagueFormatState).not.toHaveBeenCalled();
  });
});

// ─── Workspace header: primary action; overview: attention ──────────

describe('workspace header primary action', () => {
  /** The header's action and the phone bar's: the same action twice, the bar's filling its row. */
  function actionsOf(tree: ReactNode): El[] {
    return findByType(tree, LeaguePrimaryAction);
  }

  it('a running league links to its rounds from the header and from the phone action bar, on every tab, without a read', async () => {
    mocks.getSeasonWithDetails.mockResolvedValue(season({ format_type: 'singles', point_buy_list_id: null }));
    for (const tab of ['overview', 'participants', 'settings']) {
      const actions = actionsOf(await render(tab));
      expect(actions.map((a) => a.props.block), tab).toEqual([false, true]);
      for (const action of actions) {
        expect(action.props.action, tab).toEqual({ id: 'manageRounds', kind: 'link', href: `/admin/leagues/${S1}?tab=phases` });
        expect(action.props.label, tab).toBe('Manage rounds');
      }
    }
    expect(mocks.getSeasonFormatSummary).not.toHaveBeenCalled();
  });

  it('a league that is set up and not started offers Activate, to the status the league machine names', async () => {
    mocks.getSeasonWithDetails.mockResolvedValue(season({ status: 'upcoming' }));
    const [action] = actionsOf(await render());
    expect(action.props).toMatchObject({
      action: { id: 'activate', kind: 'status', to: 'active' },
      label: 'Activate league',
      seasonId: S1,
      currentStatus: 'upcoming',
    });
  });

  it('a custom league without a format is sent to the attach panel instead of a blocked Activate (en + de)', async () => {
    mocks.getSeasonWithDetails.mockResolvedValue(season({ format_type: 'custom', status: 'upcoming', point_buy_list_id: null }));
    const [action] = actionsOf(await render());
    expect(action.props.action).toEqual({ id: 'attachFormat', kind: 'link', href: `/admin/leagues/${S1}?tab=format#format-attach` });
    expect(action.props.label).toBe('Attach a format');
    mocks.locale = 'de';
    expect(actionsOf(await render())[0].props.label).toBe('Format anhängen');
    // Still the one cheap read the status control needs, nothing more.
    expect(mocks.getSeasonFormatSummary).toHaveBeenCalledTimes(2);
  });

  it('an archived league has no primary action and no action bar', async () => {
    mocks.getSeasonWithDetails.mockResolvedValue(season({ archived: true }));
    const tree = await render();
    expect(actionsOf(tree)).toHaveLength(0);
    let bar = false;
    walk(tree, (el) => {
      if (el.props['data-admin-league-actionbar'] !== undefined) bar = true;
    });
    expect(bar).toBe(false);
  });

  it('an admin of another league gets no header and no action', async () => {
    mocks.getLiveAccess.mockResolvedValue(liveAccess({ isSiteAdmin: false }));
    mocks.isResourceAdminFor.mockResolvedValue(false);
    const tree = await render();
    expect(findByType(tree, LeagueWorkspaceHeader)).toHaveLength(0);
    expect(actionsOf(tree)).toHaveLength(0);
  });
});

describe('overview attention list', () => {
  it('names what the league still needs, each linked to the tab that fixes it, from the league row alone', async () => {
    mocks.getSeasonWithDetails.mockResolvedValue(
      season({ format_type: 'singles', status: 'upcoming', point_buy_list_id: null, participant_count: 0, tournament_count: 0, ruleset_id: null, ruleset_name: null, start_date: null }),
    );
    const tree = await render();
    const text = visibleText(tree);
    for (const line of [
      'The league has no participants yet.',
      'The league has no phase yet, so no round can be generated.',
      'No battle ruleset is set for the league.',
      'The league has no start date.',
    ])
      expect(text).toContain(line);
    const hrefs = findByType(tree, Link).map((l) => l.props.href);
    expect(hrefs).toContain(`/admin/leagues/${S1}?tab=participants`);
    expect(hrefs).toContain(`/admin/leagues/${S1}?tab=phases`);
    expect(tabReads()).toEqual([]);
  });

  it('a league that needs nothing says so (en + de)', async () => {
    expect(visibleText(await render())).toContain('Nothing needs you here right now.');
    mocks.locale = 'de';
    expect(visibleText(await render())).toContain('Hier ist gerade nichts zu tun.');
  });

  it('a custom league that has not started shows its readiness checklist instead of an empty attention list', async () => {
    mocks.getSeasonWithDetails.mockResolvedValue(season({ format_type: 'custom', status: 'upcoming', point_buy_list_id: null }));
    const tree = await render();
    expect(findByType(tree, ReadinessCard)).toHaveLength(1);
    expect(sectionTitles(tree)).toEqual(['At a glance', 'Description']);
  });

  it('the facts keep their hook and list the content language', async () => {
    let facts: El | undefined;
    const tree = await render();
    walk(tree, (el) => {
      if (el.props['data-admin-overview-facts'] !== undefined) facts = el;
    });
    expect(facts?.type).toBe('dl');
    expect(visibleText(facts)).toContain('Deutsch');
  });
});
