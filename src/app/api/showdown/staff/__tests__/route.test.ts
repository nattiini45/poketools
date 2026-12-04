import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectNoPrivatePlayerData } from '@/lib/players/__tests__/private-player-fields';

const mockListPlayers = vi.fn();
const mockListResourceAdminIds = vi.fn();

vi.mock('@/lib/supabase/queries/players', () => ({
  listActivePlayersForShowdownStaff: () => mockListPlayers(),
}));

vi.mock('@/lib/supabase/queries/resource-admins', () => ({
  listAllResourceAdminPlayerIds: () => mockListResourceAdminIds(),
}));

import { GET } from '../route';

const originalEnv = { ...process.env };

function makeReq(authHeader?: string): NextRequest {
  const headers = new Headers();
  if (authHeader !== undefined) headers.set('authorization', authHeader);
  return new NextRequest('https://plc-toolkit.com/api/showdown/staff', { method: 'GET', headers });
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NEXT_PUBLIC_ENABLE_SHOWDOWN = 'true';
  process.env.SHOWDOWN_SYNC_SECRET = 'test-sync-secret';
  process.env.SUPERADMIN_DISCORD_ID = '999999999999999999';
  mockListPlayers.mockResolvedValue([
    { id: 'uuid-1', ps_username: 'Owner_Boss', is_admin: true, discord_id: '999999999999999999', status: 'active' },
    { id: 'uuid-2', ps_username: 'Site_Admin', is_admin: true, discord_id: '111', status: 'active' },
    { id: 'uuid-3', ps_username: 'League_Mod', is_admin: false, discord_id: '222', status: 'active' },
  ]);
  mockListResourceAdminIds.mockResolvedValue(new Set(['uuid-3']));
});

afterEach(() => {
  process.env = { ...originalEnv };
});

describe('GET /api/showdown/staff', () => {
  it('returns 503 when SHOWDOWN_SYNC_SECRET is unset', async () => {
    delete process.env.SHOWDOWN_SYNC_SECRET;
    const res = await GET(makeReq('Bearer test-sync-secret'));
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe('showdown_not_configured');
  });

  it('returns 503 while NEXT_PUBLIC_ENABLE_SHOWDOWN is off, even with the secret set', async () => {
    process.env.NEXT_PUBLIC_ENABLE_SHOWDOWN = 'false';
    const res = await GET(makeReq('Bearer test-sync-secret'));
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe('showdown_not_configured');
  });

  it('returns 401 when bearer secret is missing or invalid', async () => {
    expect((await GET(makeReq())).status).toBe(401);
    expect((await GET(makeReq('Bearer wrong'))).status).toBe(401);
  });

  it('returns 200 with only { userid, group } and zero private player fields', async () => {
    const res = await GET(makeReq('Bearer test-sync-secret'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as { staff: Array<{ userid: string; group: string }> };
    expect(body).toEqual({
      staff: [
        { userid: 'leaguemod', group: '%' },
        { userid: 'ownerboss', group: '~' },
        { userid: 'siteadmin', group: '@' },
      ],
    });
    expectNoPrivatePlayerData(body);
    expect(JSON.stringify(body)).not.toContain('uuid-');
    expect(JSON.stringify(body)).not.toContain('999999999999999999');
  });
});
