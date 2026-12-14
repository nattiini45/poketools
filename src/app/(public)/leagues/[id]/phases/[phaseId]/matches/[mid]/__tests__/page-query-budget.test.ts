/**
 * Query budget of the public league match page (anonymous viewer, cold cache).
 *
 * Every read the page may make is mocked at its module and counted; the service-role client itself throws on use,
 * so a read that bypasses those modules (an eager roster read, a new query) fails the test instead of slipping past
 * the count. The roster comparison is offered as a lazy section: its endpoint is read by the viewer's click, never by
 * the page render, so the budget is the same for every league format.
 */
import { isValidElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fullMatchRow } from '@/lib/match/__tests__/private-match-fields';
import { toPublicMatch } from '@/lib/match/public-match';

const reads = vi.hoisted(() => ({
  mode: vi.fn(), nativeOwner: vi.fn(), nativeMatch: vi.fn(), phase: vi.fn(), phaseRounds: vi.fn(), phaseMatches: vi.fn(),
  phaseParticipants: vi.fn(), context: vi.fn(), gameStats: vi.fn(), analysis: vi.fn(), contentLocale: vi.fn(), streaks: vi.fn(),
  access: vi.fn(), phaseAdmin: vi.fn(), privateMatch: vi.fn(), proposals: vi.fn(), snapshots: vi.fn(), replayViewed: vi.fn(),
  season: vi.fn(), listEntries: vi.fn(), legacyOwner: vi.fn(), legacyMatch: vi.fn(), renderLegacy: vi.fn(),
}));
const direct = vi.hoisted(() => ({ uses: 0 }));

vi.mock('@/lib/supabase/client', () => ({
  get supabase() {
    direct.uses += 1;
    throw new Error('the match page read the database outside its counted read modules');
  },
}));
// Cached reads run straight through to their query, so an uncounted read reaches the throwing client.
vi.mock('next/cache', () => ({ unstable_cache: <T>(fn: T) => fn, revalidateTag: vi.fn(), revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND'); } }));
vi.mock('@/i18n/server', async () => {
  const { createTranslator } = await import('@/i18n/core');
  return {
    getT: (ns: Parameters<typeof createTranslator>[0]) => createTranslator(ns, 'en'),
    getLocale: () => 'en',
    getDataLocale: () => 'en',
  };
});
vi.mock('@/i18n/content-locale', () => ({ resolveContentLocale: reads.contentLocale }));
vi.mock('@/lib/league-phase/route-mode', () => ({ requireOpenPhaseRouteMode: reads.mode }));
vi.mock('@/lib/supabase/queries/phase-route-owners', () => ({
  resolveLeaguePhaseRoute: reads.legacyOwner, findNativePhaseAliasOwner: reads.nativeOwner,
}));
vi.mock('@/lib/cache/phase-public-reads', () => ({
  phasePublicReads: {
    match: reads.nativeMatch, detail: reads.phase, rounds: reads.phaseRounds, matches: reads.phaseMatches,
    participants: reads.phaseParticipants,
  },
}));
vi.mock('@/lib/supabase/queries/matches', () => ({ getMatchById: reads.legacyMatch }));
vi.mock('@/lib/match/render-legacy-match-detail', () => ({ renderLegacyMatchDetail: reads.renderLegacy }));
vi.mock('@/lib/league-phase/standings-context', () => ({ loadNativeSeasonStandingsContext: reads.context }));
vi.mock('@/lib/tournament/season-standings', () => ({ computeStandingsFromContext: () => [] }));
vi.mock('@/lib/supabase/queries/phase-games', () => ({ getPhaseBattleStatsByMatch: reads.gameStats }));
vi.mock('@/lib/supabase/queries/phase-ai-artifacts', () => ({ getPhaseMatchAnalysis: reads.analysis }));
vi.mock('@/lib/supabase/queries/phase-matches', () => ({ getPhaseMatchById: reads.privateMatch }));
vi.mock('@/lib/supabase/queries/match-proposals', () => ({ listPhaseMatchProposals: reads.proposals }));
vi.mock('@/lib/supabase/queries/streaks', () => ({ getPlayerStreaks: reads.streaks }));
vi.mock('@/lib/auth/helpers', () => ({ getLiveAccess: reads.access }));
vi.mock('@/lib/auth/phase-access', () => ({ canAdministerPhaseAccess: reads.phaseAdmin }));
vi.mock('@/lib/supabase/queries/phase-epb-animation-views', () => ({ hasViewedPhaseEpbReplay: reads.replayViewed }));
vi.mock('@/lib/supabase/queries/phase-match-snapshots', () => ({ getPhaseMatchSnapshots: reads.snapshots }));
vi.mock('@/lib/supabase/queries/seasons', () => ({ getSeasonById: reads.season }));
vi.mock('@/lib/supabase/queries/point-buy-lists', () => ({ getListEntries: reads.listEntries }));

import Page from '../page';
import MatchRosterComparison from '@/components/match/MatchRosterComparison';

const LEAGUE = '11111111-1111-4111-8111-111111111111';
const PHASE = '22222222-2222-4222-8222-222222222222';
const MATCH = '33333333-3333-4333-8333-333333333333';
const ROW = fullMatchRow({ id: MATCH, tournament_id: PHASE, status: 'scheduled', games: [] });
const { tournament_id: phaseId, ...projection } = toPublicMatch(ROW);
const NATIVE_MATCH = { ...projection, phase_id: phaseId, round_number: 1 };
const PHASE_ROW = {
  id: PHASE, season_id: LEAGUE, name: 'Matchdays', season_name: 'Example League',
  ruleset_name: 'Gen 9', bracket_type: 'round_robin',
};

/** Reads of an anonymous render: route mode, owner, match, phase, rounds, matches, participants, standings context,
 *  game stats, analysis, two streaks and the live access probe. EPB adds snapshots, the season row and its list. */
const BUDGET = { base: 13, evolution_point_buy: 16 } as const;

function totalReads(): number {
  return Object.values(reads).reduce((sum, fn) => sum + fn.mock.calls.length, 0);
}

function elements(node: ReactNode): { type: unknown; props: Record<string, unknown> }[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, unknown> & { children?: ReactNode; action?: ReactNode }>(node)) return [];
  return [node, ...elements(node.props.children), ...elements(node.props.action)];
}

async function render(format: string) {
  reads.phase.mockResolvedValue({ ...PHASE_ROW, season_format_type: format });
  const page = await Page({ params: Promise.resolve({ id: LEAGUE, phaseId: PHASE, mid: MATCH }) });
  return elements(page);
}

beforeEach(() => {
  vi.resetAllMocks();
  direct.uses = 0;
  reads.mode.mockResolvedValue('phase');
  reads.nativeOwner.mockResolvedValue({ kind: 'phase', phase_id: PHASE, season_id: LEAGUE });
  reads.nativeMatch.mockResolvedValue(NATIVE_MATCH);
  reads.phaseRounds.mockResolvedValue([{ id: NATIVE_MATCH.round_id, phase_id: PHASE, name: 'Round 1', best_of: 1, round_number: 1 }]);
  reads.phaseMatches.mockResolvedValue([NATIVE_MATCH]);
  reads.phaseParticipants.mockResolvedValue([]);
  reads.context.mockResolvedValue({ formatType: 'singles' });
  reads.gameStats.mockResolvedValue({});
  reads.analysis.mockResolvedValue(null);
  reads.streaks.mockResolvedValue(null);
  reads.access.mockResolvedValue(null);
  reads.snapshots.mockResolvedValue([]);
  reads.season.mockResolvedValue({ id: LEAGUE, point_buy_list_id: 'list' });
  reads.listEntries.mockResolvedValue([]);
});

describe('league match page query budget (anonymous, cold)', () => {
  it.each([
    ['evolution_point_buy', BUDGET.evolution_point_buy],
    ['draft', BUDGET.base],
  ])('offers the %s roster comparison lazily, within the page budget', async (format, budget) => {
    const items = await render(format);
    const section = items.find((el) => el.type === MatchRosterComparison);
    expect(section?.props).toEqual({
      href: `/api/seasons/${LEAGUE}/roster-comparison?player_1_id=${NATIVE_MATCH.player_1_id}&player_2_id=${NATIVE_MATCH.player_2_id}`,
      firstName: NATIVE_MATCH.player_1_name,
      secondName: NATIVE_MATCH.player_2_name,
    });
    expect(direct.uses).toBe(0);
    expect(totalReads()).toBe(budget);
  });

  it.each(['singles', 'doubles', 'custom'])('renders a %s league without a roster section, within the same budget', async (format) => {
    const items = await render(format);
    expect(items.some((el) => el.type === MatchRosterComparison)).toBe(false);
    expect(direct.uses).toBe(0);
    expect(totalReads()).toBe(BUDGET.base);
  });
});
