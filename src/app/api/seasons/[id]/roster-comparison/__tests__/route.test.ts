import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { GET } from '../route';

const h = vi.hoisted(() => ({ seasonRow: vi.fn(), participants: vi.fn(), load: vi.fn(), logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/cache/public-reads', () => ({ publicReads: { seasonRow: h.seasonRow, seasonParticipants: h.participants } }));
vi.mock('@/lib/team-comparison.server', () => ({ loadSeasonRosterComparison: h.load }));
vi.mock('@/lib/logger', () => ({ logger: h.logger }));

const id = '10000000-0000-4000-8000-000000000001';
const a = '30000000-0000-4000-8000-0000000000ab';
const b = '40000000-0000-4000-8000-0000000000bc';
const outsider = '50000000-0000-4000-8000-0000000000cd';
const comparison = {
  first: { hidden: false, pokemon: [{ species: 'Charmeleon', types: ['Fire'] }] },
  second: { hidden: false, pokemon: [{ species: 'Wartortle', types: ['Water'] }] },
  firstHits: [],
  secondHits: [{ attacker: 'Wartortle', defender: 'Charmeleon', type: 'Water', multiplier: 2 }],
};

function call(query = `player_1_id=${a}&player_2_id=${b}`, leagueId = id) {
  return GET(new NextRequest(`http://localhost/api/seasons/${leagueId}/roster-comparison?${query}`), { params: Promise.resolve({ id: leagueId }) });
}

beforeEach(() => {
  vi.resetAllMocks();
  h.seasonRow.mockResolvedValue({ id, format_type: 'evolution_point_buy', name: 'Private name', status: 'active' });
  h.participants.mockResolvedValue([{ id: a, name: 'One' }, { id: b, name: 'Two' }]);
  h.load.mockResolvedValue(comparison);
});

it('answers both seats of an EPB league from the cached reads, in the requested order', async () => {
  const response = await call(`player_1_id=${a.toUpperCase()}&player_2_id=${b}`);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ success: true, data: comparison });
  expect(h.seasonRow).toHaveBeenCalledExactlyOnceWith(id);
  expect(h.load).toHaveBeenCalledExactlyOnceWith({ id, format_type: 'evolution_point_buy' }, a, b);
});

it('serves a draft league too', async () => {
  h.seasonRow.mockResolvedValue({ id, format_type: 'draft' });
  expect((await call()).status).toBe(200);
  expect(h.load).toHaveBeenCalledExactlyOnceWith({ id, format_type: 'draft' }, a, b);
});

it.each([
  ['a malformed league id', `player_1_id=${a}&player_2_id=${b}`, 'bad', 'INVALID_SEASON_ID'],
  ['a missing seat', `player_1_id=${a}`, id, 'MISSING_PARAM'],
  ['a malformed seat', `player_1_id=${a}&player_2_id=nope`, id, 'INVALID_PARAM'],
  ['the same trainer twice', `player_1_id=${a}&player_2_id=${a}`, id, 'SAME_PLAYER'],
])('refuses %s before reading a roster', async (_label, query, leagueId, code) => {
  const body = await (await call(query, leagueId)).json();
  expect(body).toMatchObject({ success: false, code });
  expect(h.load).not.toHaveBeenCalled();
});

it('answers 404 for an unknown league', async () => {
  h.seasonRow.mockResolvedValue(null);
  const response = await call();
  expect(response.status).toBe(404);
  expect(await response.json()).toMatchObject({ success: false, code: 'SEASON_NOT_FOUND' });
  expect(h.load).not.toHaveBeenCalled();
});

it.each(['singles', 'doubles', 'custom'])('refuses a %s league, which has no league roster', async (format) => {
  h.seasonRow.mockResolvedValue({ id, format_type: format });
  const response = await call();
  expect(response.status).toBe(404);
  expect(await response.json()).toMatchObject({ success: false, code: 'roster_comparison_unsupported' });
  expect(h.participants).not.toHaveBeenCalled();
  expect(h.load).not.toHaveBeenCalled();
});

it('refuses a trainer who is not in the league', async () => {
  const response = await call(`player_1_id=${a}&player_2_id=${outsider}`);
  expect(response.status).toBe(404);
  expect(await response.json()).toMatchObject({ success: false, code: 'roster_comparison_not_participant', params: { player_id: outsider } });
  expect(h.load).not.toHaveBeenCalled();
});

it('keeps an unexpected read failure distinct and safe', async () => {
  h.load.mockRejectedValue(new Error('relation does not exist'));
  const response = await call();
  expect(response.status).toBe(500);
  const body = await response.json();
  expect(body.error).toBe('Failed to compare rosters');
  expect(JSON.stringify(body)).not.toContain('relation');
});
