/**
 * A kit league whose stage spec defines its own table (a made-up league shaped like a cumulative Swiss cup: 30 points a
 * win, 10 a loss, one per fainted opponent Pokémon, ranked by points then an organizer's decision match, columns points,
 * wins, losses and KOs). The league page's tables show that spec's columns only: no Buchholz column, and no generic
 * "1 point per win, ½ per draw · Buchholz breaks ties" note, on the season table and on the Swiss tab.
 *
 * The panels come from `loadLeagueHubPanel` (phase storage, the public reads mocked) and render through `LeagueHub`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';

const phaseReads = vi.hoisted(() => ({
  rounds: vi.fn(),
  participants: vi.fn(),
  groups: vi.fn(),
  battleStats: vi.fn(),
  reports: vi.fn(),
  seasonGameTotal: vi.fn(),
  seasonBattleStats: vi.fn(),
}));

vi.mock('@/lib/cache/public-reads', () => ({ publicReads: {} }));
vi.mock('@/lib/cache/phase-public-reads', () => ({ phasePublicReads: phaseReads }));
vi.mock('@/lib/supabase/queries/rulesets', () => ({ getRulesetById: vi.fn() }));
vi.mock('@/lib/supabase/client', () => ({
  get supabase(): never {
    throw new Error('league hub render must not reach Supabase');
  },
}));
vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated', update: async () => null }),
}));
vi.mock('next/link', async () => {
  const { createElement } = await import('react');
  function Link({ href, children, ...rest }: { href: string; children?: ReactNode; [key: string]: unknown }) {
    const { scroll: _scroll, prefetch: _prefetch, ...attrs } = rest;
    return createElement('a', { ...attrs, href }, children);
  }
  return { default: Link, useLinkStatus: () => ({ pending: false }) };
});

import LeagueHub from '../LeagueHub';
import { loadLeagueHubPanel, type LeagueHubLoadContext } from '@/lib/league-hub/load';
import { availableLeagueHubTabs } from '@/lib/league-hub/tabs';
import { kitStandings, type KitStageRules, type KitStandingsData } from '@/lib/format-engine/context';
import type { LeagueFixture } from '@/lib/supabase/queries/league-standings';
import type { PublicSeasonParticipant } from '@/lib/players/public-player';
import type { WorldRouteData } from '@/lib/worlds/route-data';
import type { MatchRecord } from '@/lib/tournament/types';
import type { SeasonWithDetails } from '@/types/season';
import type { TournamentWithDetails } from '@/types/tournament';
import { withI18n } from '@/test/i18n';

const SEASON = 'season-cup';
const SWISS = 'phase-swiss';
const PLAYOFF = 'phase-playoff';
const STAMP = '2026-12-01T18:00:00Z';

const SWISS_RULES: KitStageRules = {
  key: 'swiss',
  scoring: { win: 30, loss: 10, bye: 0, per_opponent_faint: 1, forfeit: { win: 30, loss: 0, faint_bonus: false } },
  rank: [{ kind: 'metric', metric: 'points', direction: 'desc' }, { kind: 'decision_match' }],
  columns: ['points', 'wins', 'losses', 'faints_dealt'],
};
const PLAYOFF_RULES: KitStageRules = { key: 'playoff', scoring: { win: 1, loss: 0, bye: 0 }, rank: [], columns: [] };

const PLAYERS: PublicSeasonParticipant[] = [
  { id: 'p-a', name: 'Pip Marlow', gym_type: null, avatar_url: null, core_types: null },
  { id: 'p-b', name: 'Quill Ardent', gym_type: null, avatar_url: null, core_types: null },
  { id: 'p-c', name: 'Rook Fenner', gym_type: null, avatar_url: null, core_types: null },
  { id: 'p-d', name: 'Sable Ivers', gym_type: null, avatar_url: null, core_types: null },
];
const NAMES = Object.fromEntries(PLAYERS.map((player) => [player.id, player.name]));

const KIT: KitStandingsData = {
  engine: 'kit',
  stages: { [SWISS]: SWISS_RULES, [PLAYOFF]: PLAYOFF_RULES },
  stageOfMatch: { 'm-1': SWISS, 'm-2': SWISS },
  // m-1: Pip wins 6-0; m-2: Rook wins with two of his own fainted, four of Sable's.
  outcomes: { 'm-1': { kind: 'played', p1_faints: 0, p2_faints: 6 }, 'm-2': { kind: 'played', p1_faints: 2, p2_faints: 4 } },
  coinFlips: {},
};

function stage(id: string, name: string, overrides: Partial<TournamentWithDetails>): TournamentWithDetails {
  return {
    id,
    name,
    description: '',
    season_id: SEASON,
    ruleset_id: 'rs-1',
    bracket_type: 'swiss',
    best_of_default: 1,
    bo_overrides: {},
    is_doubles: false,
    team_visibility: 'always_public',
    status: 'active',
    current_round: 2,
    stage_order: 1,
    advancement_rule: null,
    enrollment_source: null,
    archived: false,
    legacy: false,
    created_at: STAMP,
    updated_at: STAMP,
    ruleset_name: 'Cup Rules',
    season_name: 'Frost Cup',
    participant_count: 4,
    ...overrides,
  } as TournamentWithDetails;
}

const STAGES = [
  stage(SWISS, 'Swiss Rounds', { advancement_rule: { type: 'top_n', count: 2, per_group: false } }),
  stage(PLAYOFF, 'Playoffs', { bracket_type: 'single_elim', status: 'upcoming', current_round: 0, stage_order: 2 }),
];

const LEAGUE = {
  id: SEASON,
  name: 'Frost Cup',
  description: '',
  format_type: 'custom',
  ruleset_id: 'rs-1',
  start_date: '2026-12-01',
  end_date: '2027-01-31',
  status: 'active',
  archived: false,
  legacy: false,
  is_test_season: false,
  core_pool: null,
  point_buy_list_id: null,
  language: 'en',
  created_at: STAMP,
  updated_at: STAMP,
  ruleset_name: 'Cup Rules',
  participant_count: 4,
  tournament_count: 2,
} as SeasonWithDetails;

function fixture(id: string, p1: string, p2: string, winner: string): LeagueFixture {
  return {
    stageId: SWISS,
    stageName: 'Swiss Rounds',
    match: {
      id,
      round_id: 'round-1',
      phase_id: SWISS,
      season_id: SEASON,
      player_1_id: p1,
      player_2_id: p2,
      winner_id: winner,
      status: 'completed',
      date_played: null,
      scheduled_at: null,
      social_image_url: null,
      bracket_side: null,
      bracket_pos: null,
      created_at: STAMP,
      updated_at: STAMP,
      player_1_name: NAMES[p1],
      player_2_name: NAMES[p2],
      player_1_avatar_url: null,
      player_2_avatar_url: null,
      winner_name: NAMES[winner],
      round_status: 'completed',
      games: [{ id: `${id}-g1`, game_number: 1, winner_id: winner, replay_url: '', source: 'manual', stats_locked: false }],
    },
  } as unknown as LeagueFixture;
}

const FIXTURES = [fixture('m-1', 'p-a', 'p-b', 'p-a'), fixture('m-2', 'p-c', 'p-d', 'p-c')];
const RECORDS: MatchRecord[] = [
  { match_id: 'm-1', player_1_id: 'p-a', player_2_id: 'p-b', winner_id: 'p-a', round_number: 1 },
  { match_id: 'm-2', player_1_id: 'p-c', player_2_id: 'p-d', winner_id: 'p-c', round_number: 1 },
];

function routeData(kit: KitStandingsData): WorldRouteData {
  const standings = kitStandings({ ...kit, stages: { [SWISS]: SWISS_RULES } }, PLAYERS.map((p) => p.id), NAMES, RECORDS)
    .map((row) => ({ ...row, rank_change: null }));
  return { fixtures: FIXTURES, standings, trackers: [], formatRules: null, kit } as unknown as WorldRouteData;
}

function context(kit: KitStandingsData = KIT): LeagueHubLoadContext {
  return { seasonId: SEASON, league: LEAGUE, stages: STAGES, participants: PLAYERS, routeData: Promise.resolve(routeData(kit)), storage: 'phase' };
}

async function render(tab: 'standings' | 'groups', kit?: KitStandingsData): Promise<string> {
  const panel = await loadLeagueHubPanel(tab, context(kit));
  if (!panel) throw new Error('no panel');
  return renderToStaticMarkup(
    withI18n(
      <LeagueHub
        storage="phase"
        league={LEAGUE}
        stages={STAGES}
        participants={PLAYERS}
        locale="en"
        query={{}}
        tabs={availableLeagueHubTabs(STAGES, { reports: false })}
        activeTab={tab}
        panel={panel}
      />,
      { locale: 'en' },
    ),
  );
}

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

/** The header cells of every table, in document order. */
function headers(html: string): string[][] {
  return [...html.matchAll(/<thead[^>]*>([\s\S]*?)<\/thead>/g)].map(([, head]) =>
    [...head.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map(([, cell]) => text(cell)),
  );
}

/** The cells of one body row, by the player's name. */
function rowOf(html: string, name: string): string[] {
  const row = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(([, cells]) => cells).find((cells) => cells.includes(name));
  if (!row) throw new Error(`no row for ${name}`);
  return [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(([, cell]) => text(cell));
}

beforeEach(() => {
  for (const fn of Object.values(phaseReads)) fn.mockReset().mockResolvedValue([]);
  phaseReads.participants.mockImplementation(async (id: string) =>
    id === SWISS ? PLAYERS.map((player, index) => ({ id: player.id, name: player.name, avatar_url: null, seed: index + 1 })) : [],
  );
});

describe('a kit league whose stage spec defines its table', () => {
  it('the season table shows the spec columns and no Buchholz', async () => {
    const html = await render('standings');
    expect(headers(html)).toEqual([['#', 'Trainer', 'Move', 'Pts', 'W', 'L', 'KOs']]);
    expect(rowOf(html, 'Pip Marlow')).toEqual(['1', 'Pip Marlow', '–', '36', '1', '0', '6']);
    expect(rowOf(html, 'Rook Fenner')).toEqual(['2', 'Rook Fenner', '–', '34', '1', '0', '4']);
    expect(text(html)).not.toContain('Buchholz');
    // The generic scoring sentence does not describe this league (30/10 plus KOs): it is not shown.
    expect(text(html)).not.toContain('1 point per win');
    expect(text(html)).toContain('Season table: every phase combined.');
  });

  it('the Swiss tab shows the spec columns, no Buchholz and no generic scoring note', async () => {
    const html = await render('groups');
    expect(headers(html)).toEqual([['#', 'Trainer', 'Pts', 'W', 'L', 'KOs']]);
    expect(rowOf(html, 'Quill Ardent')).toEqual(['4', 'Quill Ardent', '10', '0', '1', '0']);
    expect(text(html)).not.toContain('Buchholz');
    expect(text(html)).not.toContain('1 point per win');
    expect(text(html)).toContain('Top 2 overall advance');
    expect(text(html)).toContain('Swiss · Top 2 overall advance');
  });
});
