/**
 * Query budget of a public match page (tournament route, which the legacy league route shares): an
 * anonymous view reads exactly the getters below, once each, and nothing else touches Supabase. The
 * replay player derives everything from `games.replay_url` in the page payload, so a match whose
 * games carry replays (our Showdown server, replay.pokemonshowdown.com, a private PS replay) reads
 * the same as one without, and the rendered games section frames nothing until a Watch click.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement, ReactNode } from 'react';
import { isValidElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { withI18n } from '@/test/i18n';

const reads = vi.hoisted(() => ({ list: [] as string[], supabase: [] as string[] }));
const fixture = vi.hoisted(() => ({ games: [] as Array<{ id: string; replay_url: string; game_number: number }> }));
const { MATCH_ID, TOURNAMENT_ID } = vi.hoisted(() => ({ MATCH_ID: 'm-1', TOURNAMENT_ID: 't-1' }));

function spy<T>(name: string, value: T) {
  return vi.fn(async () => {
    reads.list.push(name);
    return value;
  });
}

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('notFound'); }, useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('@/lib/supabase/client', () => ({
  get supabase() {
    return new Proxy({}, {
      get(_target, prop) {
        reads.supabase.push(String(prop));
        throw new Error(`unbudgeted Supabase access: ${String(prop)}`);
      },
    });
  },
}));
vi.mock('@/lib/auth/helpers', () => ({
  getSessionPlayer: vi.fn(async () => null),
  getLiveAccess: vi.fn(async () => null),
}));


vi.mock('@/lib/supabase/queries/matches', () => ({
  getMatchById: vi.fn(async () => {
    reads.list.push('getMatchById');
    return {
      id: MATCH_ID, tournament_id: TOURNAMENT_ID, round_id: 'r-1', player_1_id: 'p1', player_2_id: 'p2',
      player_1_name: 'Mara', player_2_name: 'Cilan', player_1_avatar_url: null, player_2_avatar_url: null,
      status: 'completed', winner_id: 'p1', player_1_score: 2, player_2_score: 0, scheduled_at: null, deadline: null,
      notes: null, match_number: 1, bracket_position: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
      games: fixture.games.map((g) => ({ ...g, winner_id: 'p1', source: 'ps_replay', stats_locked: false })),
    };
  }),
  getCompletedMatchRecords: vi.fn(async () => { reads.list.push('getCompletedMatchRecords'); return []; }),
}));
vi.mock('@/lib/supabase/queries/games', () => ({
  getBattleStatsByMatch: vi.fn(async () => { reads.list.push('getBattleStatsByMatch'); return {}; }),
  getGamesByMatch: vi.fn(async () => { reads.list.push('getGamesByMatch'); return []; }),
}));
vi.mock('@/lib/supabase/queries/match-analyses', () => ({ getMatchAnalysis: spy('getMatchAnalysis', null) }));
vi.mock('@/lib/supabase/queries/tournaments', () => ({
  getTournamentWithDetails: spy('getTournamentWithDetails', { id: TOURNAMENT_ID, name: 'Cup', season_id: null, season_format_type: null, bracket_type: 'round_robin', status: 'completed' }),
  getParticipants: spy('getParticipants', [{ id: 'p1', name: 'Mara' }, { id: 'p2', name: 'Cilan' }]),
}));
vi.mock('@/lib/supabase/queries/rounds', () => ({ getRoundById: spy('getRoundById', { id: 'r-1', round_number: 1, name: null, best_of: 3 }) }));
vi.mock('@/lib/supabase/queries/streaks', () => ({ getPlayerStreaks: spy('getPlayerStreaks', null) }));
vi.mock('@/lib/supabase/queries/match-proposals', () => ({ listMatchProposals: spy('listMatchProposals', []) }));
vi.mock('@/lib/supabase/queries/resource-admins', () => ({ isResourceAdminFor: spy('isResourceAdminFor', false) }));
vi.mock('@/lib/supabase/queries/match-snapshots', () => ({ getMatchSnapshots: spy('getMatchSnapshots', []) }));
vi.mock('@/lib/supabase/queries/point-buy-lists', () => ({ getListEntries: spy('getListEntries', []) }));
vi.mock('@/lib/supabase/queries/seasons', () => ({ getSeasonById: spy('getSeasonById', null) }));
vi.mock('@/lib/supabase/queries/epb-animation-views', () => ({ hasViewedEpbReplay: spy('hasViewedEpbReplay', false) }));
vi.mock('@/lib/tournament/season-standings', () => ({ computeStandingsForSeason: spy('computeStandingsForSeason', []) }));
vi.mock('@/lib/tournament/scoring-byes', () => ({ loadScoringByes: spy('loadScoringByes', []) }));

import { renderLegacyMatchDetail } from '../render-legacy-match-detail';
import GameDetailCard from '@/components/match/GameDetailCard';

const ANONYMOUS_READS = [
  'getBattleStatsByMatch',
  'getCompletedMatchRecords',
  'getMatchAnalysis',
  'getMatchById',
  'getParticipants',
  'getPlayerStreaks',
  'getPlayerStreaks',
  'getRoundById',
  'getTournamentWithDetails',
  'computeStandingsForSeason',
  'loadScoringByes',
].sort();

const REPLAY_GAMES = [
  { id: 'g1', game_number: 1, replay_url: 'https://showdown.plc-toolkit.com/replay/battle-plcgen9ouv1-42' },
  { id: 'g2', game_number: 2, replay_url: 'https://replay.pokemonshowdown.com/gen8bdspou-1001303' },
  { id: 'g3', game_number: 3, replay_url: 'https://replay.pokemonshowdown.com/gen9ou-2729047757-abcdefghijklmnopqrstuvwxyz012345pw' },
  { id: 'g4', game_number: 4, replay_url: 'showdown://battle-plcgen9ouv1-7' },
];

/** Every element of a type in a returned tree, without rendering the async server parts. */
function findElements(node: ReactNode, type: unknown, found: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, type, found);
  } else if (isValidElement(node)) {
    if (node.type === type) found.push(node);
    findElements((node.props as { children?: ReactNode }).children, type, found);
  }
  return found;
}

async function renderPage() {
  reads.list = [];
  reads.supabase = [];
  const tree = await renderLegacyMatchDetail(TOURNAMENT_ID, MATCH_ID);
  return { tree, reads: [...reads.list].sort(), supabase: [...reads.supabase] };
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_ENABLE_SHOWDOWN', 'true');
  vi.stubEnv('NEXT_PUBLIC_SHOWDOWN_URL', 'https://showdown.plc-toolkit.com');
});
afterEach(() => vi.unstubAllEnvs());

describe('public match page query budget', () => {
  it('reads each getter once for an anonymous view, and nothing else', async () => {
    fixture.games = [{ id: 'g1', game_number: 1, replay_url: '' }];
    const page = await renderPage();
    expect(page.reads).toEqual(ANONYMOUS_READS);
    expect(page.supabase).toEqual([]);
  });

  it('reads the same for games whose replays play on the page', async () => {
    fixture.games = REPLAY_GAMES;
    const page = await renderPage();
    expect(page.reads).toEqual(ANONYMOUS_READS);
    expect(page.supabase).toEqual([]);
  });

  it('renders the games with Watch buttons and no frame, still without a read', async () => {
    fixture.games = REPLAY_GAMES;
    const { tree } = await renderPage();
    const cards = findElements(tree, GameDetailCard);
    expect(cards).toHaveLength(REPLAY_GAMES.length);

    reads.list = [];
    const html = renderToStaticMarkup(withI18n(<>{cards}</>));
    expect(html.match(/class="sr-only">Watch replay</g)).toHaveLength(REPLAY_GAMES.length);
    expect(html).not.toContain('<iframe');
    expect(reads.list).toEqual([]);
    expect(reads.supabase).toEqual([]);
  });
});
