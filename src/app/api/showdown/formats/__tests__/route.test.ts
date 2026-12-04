import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rulesFromBans } from '@/lib/ruleset-kit/effective';

const mockListPinned = vi.fn();

vi.mock('@/lib/supabase/queries/ruleset-definitions', () => ({
  listPinnedLiveRulesetVersions: () => mockListPinned(),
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
  mockListPinned.mockResolvedValue([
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
        allow: { pokemon: ['Pikachu', 'Rayquaza'] },
        bans: { items: ['Light Clay'] },
        clauses: ['Species Clause', 'Terastal Clause'],
      }),
    },
  ]);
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

  it('exports [PLC] formats with zero league/tournament names, ids, or version UUIDs', async () => {
    const res = await GET(makeReq('Bearer test-formats-secret'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');

    const body = (await res.json()) as {
      generatedAt: string;
      formats: Array<{
        name: string;
        mod: string;
        gameType: string;
        ruleset: string[];
        banlist: string[];
        unbanlist: string[];
        restricted: string[];
      }>;
    };

    expect(typeof body.generatedAt).toBe('string');
    expect(body.formats.map((f) => f.name)).toEqual([
      '[PLC] NatDex Draft v1',
      '[PLC] Standard Gen 9 Singles v2',
    ]);

    const natdex = body.formats[0]!;
    expect(natdex.ruleset).toEqual(['gen9nationaldexag', 'Species Clause', 'Terastal Clause']);
    expect(natdex.unbanlist).toEqual(['pokemon:pikachu', 'pokemon:rayquaza']);
    expect(natdex.banlist).toContain('All Pokemon');
    expect(natdex.banlist).toContain('pokemon:rayquazamega');
    expect(natdex.banlist).toContain('item:lightclay');

    const std = body.formats[1]!;
    expect(std.ruleset).toEqual(['gen9anythinggoes', 'Item Clause = 1', 'Sleep Clause Mod', 'Species Clause']);
    expect(std.banlist).toEqual(['pokemon:koraidon', 'pokemon:miraidon', 'move:batonpass']);

    // Privacy check: no UUIDs, no season/tournament fields
    const raw = JSON.stringify(body);
    expect(raw).not.toContain('aaaaaaaa-aaaa');
    expect(raw).not.toContain('bbbbbbbb-bbbb');
    expect(raw).not.toContain('season');
    expect(raw).not.toContain('tournament');
    expect(raw).not.toContain('league');
  });
});
