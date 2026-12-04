import crypto from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthError } from '@/lib/auth/helpers';
import type { SessionPlayer } from '@/types/auth';

const mockRequirePlayer = vi.fn();
const mockCheckRateLimit = vi.fn();
const mockHasCollision = vi.fn();

vi.mock('@/lib/auth/helpers', () => ({
  AuthError: class AuthError extends Error {
    statusCode: number;
    constructor(message: string, statusCode: number) {
      super(message);
      this.name = 'AuthError';
      this.statusCode = statusCode;
    }
  },
  requirePlayer: () => mockRequirePlayer(),
}));

vi.mock('@/lib/utils/rate-limit', async () => {
  const actual = await vi.importActual<typeof import('@/lib/utils/rate-limit')>('@/lib/utils/rate-limit');
  return {
    ...actual,
    checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
  };
});

vi.mock('@/lib/supabase/queries/players', () => ({
  hasActivePsUsernameCollision: (...args: unknown[]) => mockHasCollision(...args),
}));

import { OPTIONS, POST } from '../route';

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const VALID_CHALLENGE = 'f'.repeat(128) + '0123456789abcdef'.repeat(8);
const VALID_ORIGIN = 'https://showdown.plc-toolkit.com';

const ACTIVE_PLAYER: SessionPlayer = {
  playerId: '11111111-1111-4111-8111-111111111111',
  name: 'Red',
  isAdmin: false,
  isResourceAdmin: false,
  isCreator: false,
  psUsername: 'Red_Champion',
  championsUsername: '',
  avatarUrl: null,
  status: 'active',
};

function makeRequest(
  method: 'POST' | 'OPTIONS',
  opts: { origin?: string | null; body?: unknown } = {},
): NextRequest {
  const headers = new Headers();
  if (opts.origin !== null) {
    headers.set('origin', opts.origin ?? VALID_ORIGIN);
  }
  if (method === 'POST') {
    headers.set('content-type', 'application/json');
  }
  return new NextRequest('https://plc-toolkit.com/api/showdown/assertion', {
    method,
    headers,
    body: method === 'POST' ? JSON.stringify(opts.body ?? { challstr: `101|${VALID_CHALLENGE}` }) : undefined,
  });
}

const originalEnv = { ...process.env };

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NEXT_PUBLIC_ENABLE_SHOWDOWN = 'true';
  process.env.SHOWDOWN_ASSERTION_PRIVATE_KEY = privateKey;
  process.env.SHOWDOWN_ASSERTION_KEY_ID = '101';
  process.env.SHOWDOWN_CLIENT_ORIGIN = VALID_ORIGIN;
  process.env.SHOWDOWN_SERVER_HOST = 'showdown.plc-toolkit.com';

  mockRequirePlayer.mockResolvedValue(ACTIVE_PLAYER);
  mockCheckRateLimit.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
  mockHasCollision.mockResolvedValue(false);
});

afterEach(() => {
  process.env = { ...originalEnv };
});

describe('OPTIONS /api/showdown/assertion', () => {
  it('returns 204 with strict CORS headers for SHOWDOWN_CLIENT_ORIGIN', async () => {
    const res = await OPTIONS(makeRequest('OPTIONS'));
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe(VALID_ORIGIN);
    expect(res.headers.get('access-control-allow-credentials')).toBe('true');
    expect(res.headers.get('vary')).toBe('Origin');
  });

  it('refuses disallowed origins with 403 and no ACAO header', async () => {
    const res = await OPTIONS(makeRequest('OPTIONS', { origin: 'https://evil.example' }));
    expect(res.status).toBe(403);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('POST /api/showdown/assertion', () => {
  it('returns 200 with a verifiable RSA-SHA256 assertion on valid request', async () => {
    const res = await POST(makeRequest('POST'));
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe(VALID_ORIGIN);
    expect(res.headers.get('access-control-allow-credentials')).toBe('true');
    expect(res.headers.get('cache-control')).toBe('private, no-store');

    const json = (await res.json()) as { assertion: string; username: string; userid: string };
    expect(json.username).toBe('Red_Champion');
    expect(json.userid).toBe('redchampion');

    const [data, sig] = json.assertion.split(';');
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(data);
    verifier.end();
    expect(verifier.verify(publicKey, sig, 'hex')).toBe(true);
    expect(data).toMatch(new RegExp(`^${VALID_CHALLENGE},redchampion,2,\\d+,showdown\\.plc-toolkit\\.com$`));
  });

  it('returns 401 with CORS headers when player is not signed in', async () => {
    mockRequirePlayer.mockRejectedValue(new AuthError('Authentication required', 401));
    const res = await POST(makeRequest('POST'));
    expect(res.status).toBe(401);
    expect(res.headers.get('access-control-allow-origin')).toBe(VALID_ORIGIN);
  });

  it('returns 403 when player is suspended or banned', async () => {
    mockRequirePlayer.mockRejectedValue(new AuthError('Account suspended', 403));
    const res = await POST(makeRequest('POST'));
    expect(res.status).toBe(403);
    expect(res.headers.get('access-control-allow-origin')).toBe(VALID_ORIGIN);
  });

  it('returns 403 without ACAO when Origin is missing or mismatched', async () => {
    const res1 = await POST(makeRequest('POST', { origin: null }));
    expect(res1.status).toBe(403);
    expect(res1.headers.get('access-control-allow-origin')).toBeNull();
    expect((await res1.json()).code).toBe('showdown_origin_forbidden');

    const res2 = await POST(makeRequest('POST', { origin: 'https://evil.example' }));
    expect(res2.status).toBe(403);
    expect(res2.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('returns 429 with CORS headers when rate limited', async () => {
    mockCheckRateLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 120 });
    const res = await POST(makeRequest('POST'));
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('120');
    expect(res.headers.get('access-control-allow-origin')).toBe(VALID_ORIGIN);
  });

  it('returns 400 for malformed challstr or foreign key id', async () => {
    const bad = await POST(makeRequest('POST', { body: { challstr: 'not-valid' } }));
    expect(bad.status).toBe(400);
    expect((await bad.json()).code).toBe('showdown_challstr_invalid');

    const foreign = await POST(makeRequest('POST', { body: { challstr: `4|${VALID_CHALLENGE}` } }));
    expect(foreign.status).toBe(400);
    expect((await foreign.json()).code).toBe('showdown_key_id_mismatch');
  });

  it('returns 409 for missing, invalid, mismatched, or colliding ps_username', async () => {
    mockRequirePlayer.mockResolvedValue({ ...ACTIVE_PLAYER, psUsername: '' });
    const missing = await POST(makeRequest('POST'));
    expect(missing.status).toBe(409);
    expect((await missing.json()).code).toBe('showdown_name_missing');

    mockRequirePlayer.mockResolvedValue({ ...ACTIVE_PLAYER, psUsername: 'Guest 123' });
    const invalid = await POST(makeRequest('POST'));
    expect(invalid.status).toBe(409);
    expect((await invalid.json()).code).toBe('showdown_name_invalid');

    mockRequirePlayer.mockResolvedValue(ACTIVE_PLAYER);
    const mismatch = await POST(
      makeRequest('POST', { body: { challstr: `101|${VALID_CHALLENGE}`, userid: 'blue' } }),
    );
    expect(mismatch.status).toBe(409);
    expect((await mismatch.json()).code).toBe('showdown_name_mismatch');

    mockHasCollision.mockResolvedValue(true);
    const collision = await POST(makeRequest('POST'));
    expect(collision.status).toBe(409);
    expect((await collision.json()).code).toBe('showdown_name_collision');
  });

  it('returns 503 when Showdown assertion env vars are unset', async () => {
    delete process.env.SHOWDOWN_ASSERTION_PRIVATE_KEY;
    const res = await POST(makeRequest('POST'));
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe('showdown_not_configured');
  });
});
