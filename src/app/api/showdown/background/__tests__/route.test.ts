import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ requirePlayer: vi.fn(), checkRateLimit: vi.fn(), load: vi.fn(), upsert: vi.fn(), expire: vi.fn() }));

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
vi.mock('@/lib/backgrounds/load.server', () => ({ loadPlayerBackground: (...a: unknown[]) => mocks.load(...a) }));
vi.mock('@/lib/supabase/queries/player-backgrounds', () => ({ upsertPlayerBackground: (...a: unknown[]) => mocks.upsert(...a) }));
vi.mock('@/lib/revalidation', () => ({ expirePlayerBackgroundReads: (...a: unknown[]) => mocks.expire(...a) }));

import { AuthError } from '@/lib/auth/helpers';
import { GET, OPTIONS, PUT } from '../route';

const ORIGIN = 'https://showdown.plc-toolkit.com';
const PLAYER = { playerId: '11111111-1111-4111-8111-111111111111' };
const RESOLVED = { kind: 'halftone', isDefault: false, species: ['litten'], arrangement: 'peek', effects: ['rings'] };
const VIEW = { stored: null, resolved: RESOLVED, signatures: ['litten'] };
const BODY = { kind: 'halftone', nativeArt: null, source: 'pick', species: ['litten', 'froakie'], figureCount: 6, arrangement: 'peek', effects: ['rings'] };

function req(method: 'GET' | 'OPTIONS' | 'PUT', origin: string | null = ORIGIN, body?: unknown): NextRequest {
  const headers = new Headers();
  if (origin !== null) headers.set('origin', origin);
  if (body !== undefined) headers.set('content-type', 'application/json');
  return new NextRequest('https://plc-toolkit.com/api/showdown/background', {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const env = { ...process.env };

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NEXT_PUBLIC_ENABLE_SHOWDOWN = 'true';
  process.env.SHOWDOWN_CLIENT_ORIGIN = ORIGIN;
  mocks.requirePlayer.mockResolvedValue(PLAYER);
  mocks.checkRateLimit.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
  mocks.load.mockResolvedValue(VIEW);
  mocks.upsert.mockResolvedValue(undefined);
});

afterEach(() => {
  process.env = { ...env };
});

describe('GET /api/showdown/background', () => {
  it("returns the guard's player's stored, resolved and signature background with credentialed CORS for the client origin only", async () => {
    const res = await GET(req('GET'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: VIEW });
    expect(mocks.load).toHaveBeenCalledWith(PLAYER.playerId);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(res.headers.get('access-control-allow-credentials')).toBe('true');
    expect(res.headers.get('vary')).toBe('Origin');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });

  it.each([['another origin', 'https://evil.example'], ['a lookalike', 'https://showdown.plc-toolkit.com.evil.example'], ['no origin', null]])(
    'refuses %s before the guard runs, without CORS headers',
    async (_label, origin) => {
      const res = await GET(req('GET', origin));
      expect(res.status).toBe(403);
      expect((await res.json()).code).toBe('showdown_background_origin_forbidden');
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
      expect(mocks.requirePlayer).not.toHaveBeenCalled();
    },
  );

  it('answers 503 when the Showdown integration is off', async () => {
    process.env.NEXT_PUBLIC_ENABLE_SHOWDOWN = 'false';
    const res = await GET(req('GET'));
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe('showdown_not_configured');
  });

  it('refuses a banned player through the live guard, keeping CORS so the client can read the refusal', async () => {
    mocks.requirePlayer.mockRejectedValue(new AuthError('Your account has been banned', 403, 'account_banned'));
    const res = await GET(req('GET'));
    expect(res.status).toBe(403);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(mocks.load).not.toHaveBeenCalled();
  });

  it('is rate limited per player', async () => {
    mocks.checkRateLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 9 });
    const res = await GET(req('GET'));
    expect(res.status).toBe(429);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(mocks.checkRateLimit).toHaveBeenCalledWith('showdown-background', PLAYER.playerId, { limit: 60, windowSeconds: 600 });
    expect(mocks.load).not.toHaveBeenCalled();
  });

  it('a failed read answers showdown_background_failed', async () => {
    mocks.load.mockRejectedValue(new Error('db down'));
    const res = await GET(req('GET'));
    expect(res.status).toBe(500);
    expect((await res.json()).code).toBe('showdown_background_failed');
  });
});

describe('OPTIONS /api/showdown/background', () => {
  it('allows GET and PUT with credentials from the client origin', async () => {
    const res = await OPTIONS(req('OPTIONS'));
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(res.headers.get('access-control-allow-methods')).toBe('GET, PUT, OPTIONS');
    expect(res.headers.get('access-control-allow-credentials')).toBe('true');
  });

  it('refuses any other origin', async () => {
    const res = await OPTIONS(req('OPTIONS', 'https://evil.example'));
    expect(res.status).toBe(403);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('PUT /api/showdown/background', () => {
  it("stores the guard's player's checked preference, expires the profile reads and answers the new view", async () => {
    const res = await PUT(req('PUT', ORIGIN, BODY));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: VIEW });
    expect(mocks.upsert).toHaveBeenCalledWith(PLAYER.playerId, BODY);
    expect(mocks.expire).toHaveBeenCalledWith(PLAYER.playerId);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(res.headers.get('access-control-allow-credentials')).toBe('true');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });

  it.each([['another origin', 'https://evil.example'], ['a lookalike', 'https://showdown.plc-toolkit.com.evil.example'], ['no origin', null]])(
    'refuses %s before the guard runs and writes nothing',
    async (_label, origin) => {
      const res = await PUT(req('PUT', origin, BODY));
      expect(res.status).toBe(403);
      expect((await res.json()).code).toBe('showdown_background_origin_forbidden');
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
      expect(mocks.requirePlayer).not.toHaveBeenCalled();
      expect(mocks.upsert).not.toHaveBeenCalled();
    },
  );

  it('refuses a banned player through the live guard and writes nothing', async () => {
    mocks.requirePlayer.mockRejectedValue(new AuthError('Your account has been banned', 403, 'account_banned'));
    const res = await PUT(req('PUT', ORIGIN, BODY));
    expect(res.status).toBe(403);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("shares the settings page's write limit", async () => {
    mocks.checkRateLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 9 });
    const res = await PUT(req('PUT', ORIGIN, BODY));
    expect(res.status).toBe(429);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(mocks.checkRateLimit).toHaveBeenCalledWith('player-background', PLAYER.playerId, { limit: 30, windowSeconds: 60 });
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it.each([
    ['an invalid body', { ...BODY, arrangement: 'zigzag' }, 400, 'background_invalid'],
    ['a body that is not JSON', '{nope', 400, 'background_invalid'],
    ['an unknown species', { ...BODY, species: ['notamon'] }, 400, 'background_species_unknown'],
    ['a body over 2 KB', JSON.stringify({ ...BODY, pad: 'x'.repeat(2100) }), 413, 'background_too_large'],
  ])('refuses %s with CORS so the client can show why', async (_label, body, status, code) => {
    const res = await PUT(req('PUT', ORIGIN, body));
    expect(res.status).toBe(status);
    expect((await res.json()).code).toBe(code);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('a failed write answers showdown_background_save_failed with CORS', async () => {
    mocks.upsert.mockRejectedValue(new Error('db down'));
    const res = await PUT(req('PUT', ORIGIN, BODY));
    expect(res.status).toBe(500);
    expect((await res.json()).code).toBe('showdown_background_save_failed');
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
  });
});
