import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { safeErrorResponse } from '@/lib/api/error-response';
import { requirePlayer } from '@/lib/auth/helpers';
import { logger } from '@/lib/logger';
import { signShowdownAssertion } from '@/lib/showdown/assertion';
import { readShowdownAssertionConfig } from '@/lib/showdown/config';
import { hasActivePsUsernameCollision } from '@/lib/supabase/queries/players';
import { checkRateLimit, rateLimitedResponse } from '@/lib/utils/rate-limit';

/**
 * Self-hosted Pokémon Showdown login assertion bridge (docs/showdown/README.md).
 *
 * POST signs a short-lived RSA-SHA256 login assertion for the live signed-in player's
 * linked `ps_username`. Protected by the live `requirePlayer()` guard (banned and
 * suspended players get no assertion), strict exact-origin CORS (`SHOWDOWN_CLIENT_ORIGIN`),
 * per-player rate limiting, and `toID(ps_username)` collision refusal.
 */

const ASSERTION_BODY_MAX_BYTES = 4096;
const ASSERTION_RATE_BUCKET = 'showdown-assertion';
const ASSERTION_RATE_LIMIT = { limit: 30, windowSeconds: 600 } as const;

const assertionBodySchema = z
  .object({
    challstr: z.string().min(1).max(512),
    userid: z.string().max(64).optional(),
  })
  .strict();

function corsHeaders(allowedOrigin: string): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin',
  };
}

function originMatches(request: NextRequest, allowedOrigin: string): boolean {
  const origin = request.headers.get('origin');
  return origin !== null && origin === allowedOrigin;
}

async function readBoundedJson(request: NextRequest): Promise<unknown> {
  const raw = await request.text().catch(() => null);
  if (raw === null || raw.length === 0 || raw.length > ASSERTION_BODY_MAX_BYTES) return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

// Public: no auth required (CORS preflight only; POST enforces live requirePlayer())
export async function OPTIONS(request: NextRequest): Promise<NextResponse> {
  try {
    const config = readShowdownAssertionConfig();
    if (!config) {
      return NextResponse.json(
        {
          success: false,
          error: 'Pokémon Showdown integration is not configured on this deployment.',
          code: 'showdown_not_configured',
        },
        { status: 503 },
      );
    }

    if (!originMatches(request, config.clientOrigin)) {
      logger.warn('api/showdown/assertion', 'preflight refused for disallowed origin', {
        origin: request.headers.get('origin'),
      });
      return NextResponse.json(
        {
          success: false,
          error: 'Origin is not allowed for Showdown login assertions.',
          code: 'showdown_origin_forbidden',
        },
        { status: 403 },
      );
    }

    return new NextResponse(null, { status: 204, headers: corsHeaders(config.clientOrigin) });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to sign Showdown login assertion', 500, 'showdown_assertion_failed');
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  let matchedOrigin: string | null = null;
  try {
    const player = await requirePlayer();

    const config = readShowdownAssertionConfig();
    if (!config) {
      logger.warn('api/showdown/assertion', 'assertion requested while Showdown config is unset', {
        playerId: player.playerId,
      });
      return NextResponse.json(
        {
          success: false,
          error: 'Pokémon Showdown integration is not configured on this deployment.',
          code: 'showdown_not_configured',
        },
        { status: 503, headers: { 'Cache-Control': 'private, no-store' } },
      );
    }

    if (!originMatches(request, config.clientOrigin)) {
      logger.warn('api/showdown/assertion', 'assertion refused for disallowed origin', {
        playerId: player.playerId,
        origin: request.headers.get('origin'),
      });
      return NextResponse.json(
        {
          success: false,
          error: 'Origin is not allowed for Showdown login assertions.',
          code: 'showdown_origin_forbidden',
        },
        { status: 403, headers: { 'Cache-Control': 'private, no-store' } },
      );
    }
    matchedOrigin = config.clientOrigin;
    const responseHeaders: Record<string, string> = {
      ...corsHeaders(matchedOrigin),
      'Cache-Control': 'private, no-store',
    };

    const rate = await checkRateLimit(ASSERTION_RATE_BUCKET, player.playerId, ASSERTION_RATE_LIMIT);
    if (!rate.allowed) {
      const limited = rateLimitedResponse(rate.retryAfterSeconds);
      for (const [k, v] of Object.entries(responseHeaders)) limited.headers.set(k, v);
      return limited;
    }

    const rawBody = await readBoundedJson(request);
    const parsed = assertionBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      logger.warn('api/showdown/assertion', 'invalid assertion request body', { playerId: player.playerId });
      return NextResponse.json(
        {
          success: false,
          error: 'The Showdown login challenge is invalid.',
          code: 'showdown_challstr_invalid',
        },
        { status: 400, headers: responseHeaders },
      );
    }

    const signed = signShowdownAssertion({
      challstr: parsed.data.challstr,
      psUsername: player.psUsername,
      requestedUserid: parsed.data.userid,
      privateKeyPem: config.privateKeyPem,
      expectedKeyId: config.keyId,
      serverHost: config.serverHost,
    });

    if (!signed.ok) {
      logger.warn('api/showdown/assertion', 'assertion refused', {
        playerId: player.playerId,
        code: signed.code,
      });
      return NextResponse.json(
        { success: false, error: signed.error, code: signed.code },
        { status: signed.status, headers: responseHeaders },
      );
    }

    const collision = await hasActivePsUsernameCollision(signed.userid, player.playerId);
    if (collision) {
      logger.warn('api/showdown/assertion', 'assertion refused due to ps_username collision', {
        playerId: player.playerId,
        userid: signed.userid,
      });
      return NextResponse.json(
        {
          success: false,
          error: 'Your Pokémon Showdown username conflicts with another active account. Contact an admin.',
          code: 'showdown_name_collision',
        },
        { status: 409, headers: responseHeaders },
      );
    }

    logger.info('api/showdown/assertion', 'signed Showdown login assertion', {
      playerId: player.playerId,
      userid: signed.userid,
    });

    return NextResponse.json(
      {
        assertion: signed.assertion,
        username: player.psUsername.trim(),
        userid: signed.userid,
      },
      { status: 200, headers: responseHeaders },
    );
  } catch (err) {
    const res = safeErrorResponse(err, 'Failed to sign Showdown login assertion', 500, 'showdown_assertion_failed');
    const allowedOrigin =
      matchedOrigin ??
      (() => {
        try {
          const cfg = readShowdownAssertionConfig();
          return cfg && originMatches(request, cfg.clientOrigin) ? cfg.clientOrigin : null;
        } catch {
          return null;
        }
      })();
    if (allowedOrigin) {
      for (const [k, v] of Object.entries(corsHeaders(allowedOrigin))) res.headers.set(k, v);
    }
    res.headers.set('Cache-Control', 'private, no-store');
    return res;
  }
}
