import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requirePlayer: vi.fn(),
  checkRateLimit: vi.fn(),
  upsert: vi.fn(),
  load: vi.fn(),
  expire: vi.fn(),
}));

vi.mock('@/lib/auth/helpers', () => ({
  AuthError: class AuthError extends Error {
    statusCode: number;
    code?: string;
    constructor(message: string, statusCode: number, code?: string) {
      super(message);
      this.statusCode = statusCode;
      this.code = code;
    }
  },
  requirePlayer: () => mocks.requirePlayer(),
}));
vi.mock('@/lib/utils/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/utils/rate-limit')>()),
  checkRateLimit: (...a: unknown[]) => mocks.checkRateLimit(...a),
}));
vi.mock('@/lib/supabase/queries/player-backgrounds', () => ({ upsertPlayerBackground: (...a: unknown[]) => mocks.upsert(...a) }));
vi.mock('@/lib/backgrounds/load.server', () => ({ loadPlayerBackground: (...a: unknown[]) => mocks.load(...a) }));
vi.mock('@/lib/revalidation', () => ({ expirePlayerBackgroundReads: (...a: unknown[]) => mocks.expire(...a) }));

import { AuthError } from '@/lib/auth/helpers';
import { GET, PUT } from '../route';

const PLAYER = { playerId: '11111111-1111-4111-8111-111111111111' };
const BODY = { kind: 'halftone', nativeArt: null, source: 'pick', species: ['litten', 'froakie'], figureCount: 6, arrangement: 'peek', effects: ['rings'] };
const VIEW = { stored: null, resolved: { kind: 'off', isDefault: true } };

function put(body: unknown): NextRequest {
  return new NextRequest('https://poketools.test/api/players/me/background', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requirePlayer.mockResolvedValue(PLAYER);
  mocks.checkRateLimit.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
  mocks.upsert.mockResolvedValue(undefined);
  mocks.load.mockResolvedValue(VIEW);
});

describe('GET /api/players/me/background', () => {
  it("returns the guard's player's background, never cached", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: VIEW });
    expect(mocks.load).toHaveBeenCalledWith(PLAYER.playerId);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });

  it('refuses a signed-out or banned caller through the live guard', async () => {
    mocks.requirePlayer.mockRejectedValue(new AuthError('Your account has been banned', 403, 'account_banned'));
    const res = await GET();
    expect(res.status).toBe(403);
    expect(mocks.load).not.toHaveBeenCalled();
  });
});

describe('PUT /api/players/me/background', () => {
  it("stores the species ids on the guard's player, expires the public reads and returns the new view", async () => {
    const res = await PUT(put(BODY));
    expect(res.status).toBe(200);
    expect(mocks.upsert).toHaveBeenCalledWith(PLAYER.playerId, { ...BODY, species: ['litten', 'froakie'] });
    expect(mocks.expire).toHaveBeenCalledWith(PLAYER.playerId);
    expect(mocks.upsert.mock.invocationCallOrder[0]).toBeLessThan(mocks.expire.mock.invocationCallOrder[0]);
    expect((await res.json()).data).toEqual(VIEW);
  });

  it('refuses an invalid body with background_invalid and writes nothing', async () => {
    for (const body of [{ ...BODY, arrangement: 'grid' }, { ...BODY, playerId: 'someone-else' }, 'not json', '']) {
      const res = await PUT(put(body));
      expect(res.status).toBe(400);
      expect((await res.json()).code).toBe('background_invalid');
    }
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('refuses a species the Dex does not know', async () => {
    const res = await PUT(put({ ...BODY, species: ['litten', 'notapokemon'] }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'background_species_unknown', params: { species: 'notapokemon' } });
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('refuses an oversized body', async () => {
    const res = await PUT(put({ ...BODY, padding: 'x'.repeat(3000) }));
    expect(res.status).toBe(413);
    expect((await res.json()).code).toBe('background_too_large');
  });

  it('is rate limited per player', async () => {
    mocks.checkRateLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 42 });
    const res = await PUT(put(BODY));
    expect(res.status).toBe(429);
    expect(mocks.checkRateLimit).toHaveBeenCalledWith('player-background', PLAYER.playerId, { limit: 30, windowSeconds: 60 });
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('refuses a caller the live guard refuses, before reading the body', async () => {
    mocks.requirePlayer.mockRejectedValue(new AuthError('Not authenticated', 401, 'unauthenticated'));
    const res = await PUT(put(BODY));
    expect(res.status).toBe(401);
    expect(mocks.checkRateLimit).not.toHaveBeenCalled();
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('a failed write answers background_save_failed and expires nothing', async () => {
    mocks.upsert.mockRejectedValue(new Error('db down'));
    const res = await PUT(put(BODY));
    expect(res.status).toBe(500);
    expect((await res.json()).code).toBe('background_save_failed');
    expect(mocks.expire).not.toHaveBeenCalled();
  });
});
