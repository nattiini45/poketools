import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rulesFromBans } from '@/lib/ruleset-kit/effective';

const mockListSources = vi.fn();
const mockGetListEntries = vi.fn();

vi.mock('@/lib/supabase/queries/ruleset-definitions', () => ({
  listLiveShowdownFormatSources: () => mockListSources(),
}));
vi.mock('@/lib/supabase/queries/point-buy-lists', () => ({
  getListEntries: (id: string) => mockGetListEntries(id),
}));
vi.mock('@/lib/supabase/queries/draft-pool-entries', () => ({
  getPoolEntries: vi.fn().mockResolvedValue([]),
}));

import { GET } from '../route';

const originalEnv = { ...process.env };

function makeReq(authHeader?: string): NextRequest {
  const headers = new Headers();
  if (authHeader !== undefined) headers.set('authorization', authHeader);
  return new NextRequest('https://plc-toolkit.com/api/showdown/formats', { method: 'GET', headers });
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NEXT_PUBLIC_ENABLE_SHOWDOWN = 'true';
  process.env.SHOWDOWN_SYNC_SECRET = 'test-formats-secret';
  mockGetListEntries.mockResolvedValue([
    {
      base_pokemon: 'Charmander',
      stage2_pokemon: 'Charmeleon',
      stage3_pokemon: 'Charizard',
      species_ids: { base: 'charmander', stage2: 'charmeleon', stage3: 'charizard' },
    },
  ]);
  mockListSources.mockResolvedValue({
    leagues: [
      {
        seasonId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        name: 'Fixture Evo League S1',
        formatType: 'evolution_point_buy',
        pointBuyListId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        seasonVersionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        stages: [],
      },
    ],
    tournamentVersionIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'],
    versions: [
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        version_no: 2,
        name_text: 'Standard Gen 9 Singles',
        resolved: rulesFromBans({
          gen: 9,
          universe: 'standard',
          bans: { pokemon: ['Miraidon', 'Koraidon'], moves: ['Baton Pass'] },
          clauses: ['Species Clause', 'Item Clause', 'Sleep Clause Mod'],
        }),
      },
      {
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        version_no: 1,
        name_text: 'NatDex Draft',
        resolved: rulesFromBans({
          gen: 9,
          universe: 'national',
          allow: { pokemon: ['Charizard', 'Charmeleon', 'Charmander', 'Rayquaza'] },
          bans: { items: ['Light Clay'] },
          clauses: ['Species Clause', 'Terastal Clause'],
        }),
      },
    ],
  });
});

afterEach(() => {
  process.env = { ...originalEnv };
});

describe('GET /api/showdown/formats', () => {
  it('returns 503 when SHOWDOWN_SYNC_SECRET is unset', async () => {
    delete process.env.SHOWDOWN_SYNC_SECRET;
    const res = await GET(makeReq('Bearer test-formats-secret'));
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe('showdown_not_configured');
  });

  it('returns 401 when bearer secret is missing or wrong', async () => {
    expect((await GET(makeReq())).status).toBe(401);
    expect((await GET(makeReq('Bearer wrong'))).status).toBe(401);
  });

  it('exports a season and a pool format per live league plus tournament rulesets, without any ids', async () => {
    const res = await GET(makeReq('Bearer test-formats-secret'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');

    const body = (await res.json()) as {
      generatedAt: string;
      formats: Array<{
        name: string;
        plcKind: string;
        mod: string;
        gameType: string;
        ruleset: string[];
        banlist: string[];
        unbanlist: string[];
        restricted: string[];
      }>;
    };

    expect(typeof body.generatedAt).toBe('string');
    expect(body.formats.map((f) => [f.name, f.plcKind])).toEqual([
      ['[PLC] Fixture Evo League S1', 'season'],
      ['[PLC] Fixture Evo League S1 Pool', 'pool'],
      ['[PLC] Standard Gen 9 Singles v2', 'ruleset'],
    ]);

    const [season, pool, std] = body.formats;
    expect(season!.ruleset).toEqual(['gen9nationaldexag', 'Species Clause', 'Terastal Clause']);
    expect(season!.unbanlist).toEqual(['pokemon:charizard', 'pokemon:charmander', 'pokemon:charmeleon']);
    expect(season!.banlist).toContain('All Pokemon');
    expect(season!.banlist).toContain('pokemon:charizardmegax');
    expect(season!.banlist).toContain('item:lightclay');
    expect({ ...pool!, name: season!.name, plcKind: 'season' }).toEqual(season);

    expect(std!.ruleset).toEqual(['gen9anythinggoes', 'Item Clause = 1', 'Sleep Clause Mod', 'Species Clause']);
    expect(std!.banlist).toEqual(['pokemon:koraidon', 'pokemon:miraidon', 'move:batonpass']);

    const raw = JSON.stringify(body);
    for (const id of ['aaaaaaaa-aaaa', 'bbbbbbbb-bbbb', 'cccccccc-cccc', 'dddddddd-dddd']) {
      expect(raw).not.toContain(id);
    }
    expect(raw).not.toContain('tournament');
    expect(raw).not.toContain('seasonId');
    const shared = new Set(Object.keys(std!));
    for (const format of body.formats) {
      expect(Object.keys(format).every((key) => shared.has(key))).toBe(true);
    }
  });
});
