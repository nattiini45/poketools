import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  loadPublicShowdownReplay: vi.fn(),
  checkPublicRateLimit: vi.fn(),
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('@/lib/showdown/replay-log', () => ({
  loadPublicShowdownReplay: mocks.loadPublicShowdownReplay,
}));

vi.mock('@/lib/utils/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/utils/rate-limit')>()),
  checkPublicRateLimit: mocks.checkPublicRateLimit,
}));

vi.mock('@/lib/logger', () => ({ logger: mocks.logger }));

import { GET } from '../route';

const ORIGIN = 'https://showdown.plc-toolkit.com';
const BATTLE_ID = 'battle-plcgen9ouv1-42';

const REPLAY = {
  id: BATTLE_ID,
  format: 'plcgen9ouv1',
  players: ['Red', 'Blue'],
  uploadtime: 1764612000,
  log: '|player|p1|Red|101|\n|win|Red',
};

function get(battleId: string) {
  return GET(new NextRequest(`http://localhost:3000/api/showdown/battles/${battleId}/log`, { headers: { origin: ORIGIN } }), {
    params: Promise.resolve({ battleId }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_ENABLE_SHOWDOWN', 'true');
  vi.stubEnv('NEXT_PUBLIC_SHOWDOWN_URL', ORIGIN);
  mocks.checkPublicRateLimit.mockResolvedValue({ allowed: true, remaining: 59, retryAfterSeconds: 0 });
  mocks.loadPublicShowdownReplay.mockResolvedValue(REPLAY);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET /api/showdown/battles/[battleId]/log', () => {
  it('serves the stored log of a recorded battle to the Showdown host, cacheable by the CDN', async () => {
    const res = await get(BATTLE_ID);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(REPLAY);
    expect(mocks.loadPublicShowdownReplay).toHaveBeenCalledWith(BATTLE_ID);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(res.headers.get('access-control-allow-credentials')).toBeNull();
    expect(res.headers.get('cache-control')).toMatch(/^public, /);
    expect(res.headers.get('cache-control')).toContain('s-maxage=');
  });

  it('answers 404 with a short shared cache for a battle that is not a recorded game', async () => {
    mocks.loadPublicShowdownReplay.mockResolvedValue(null);

    const res = await get(BATTLE_ID);

    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ success: false, code: 'showdown_replay_not_found' });
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(res.headers.get('cache-control')).toBe('public, max-age=60, s-maxage=60');
  });

  it('refuses a malformed battle id before any read', async () => {
    const res = await get('..%2Fstaff');

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ success: false, code: 'showdown_battle_id_invalid' });
    expect(mocks.loadPublicShowdownReplay).not.toHaveBeenCalled();
  });

  it('answers 503 while the Showdown integration is off, without reading', async () => {
    vi.stubEnv('NEXT_PUBLIC_ENABLE_SHOWDOWN', 'false');

    const res = await get(BATTLE_ID);

    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ success: false, code: 'showdown_not_configured' });
    expect(mocks.loadPublicShowdownReplay).not.toHaveBeenCalled();
  });

  it('rate limits per client before reading', async () => {
    mocks.checkPublicRateLimit.mockResolvedValue({ allowed: false, remaining: 0, retryAfterSeconds: 30 });

    const res = await get(BATTLE_ID);

    expect(res.status).toBe(429);
    expect(mocks.loadPublicShowdownReplay).not.toHaveBeenCalled();
  });

  it('answers a safe 500 when the read fails', async () => {
    mocks.loadPublicShowdownReplay.mockRejectedValue(new Error('db down: secret detail'));

    const res = await get(BATTLE_ID);

    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toMatchObject({ success: false, code: 'showdown_replay_log_failed' });
    expect(JSON.stringify(body)).not.toContain('secret detail');
    expect(res.headers.get('cache-control')).toContain('no-store');
  });
});
