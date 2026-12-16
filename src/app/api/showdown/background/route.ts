import { NextRequest, NextResponse } from 'next/server';
import { safeErrorResponse } from '@/lib/api/error-response';
import { requirePlayer } from '@/lib/auth/helpers';
import { loadPlayerBackground } from '@/lib/backgrounds/load.server';
import type { ResolvedBackground } from '@/lib/backgrounds/preference';
import { logger } from '@/lib/logger';
import { readShowdownClientOrigin } from '@/lib/showdown/config';
import { checkRateLimit, rateLimitedResponse } from '@/lib/utils/rate-limit';
import type { ApiResult } from '@/types/api';

/**
 * The signed-in player's background for the self-hosted Showdown client (docs/backgrounds.md, "Showdown client").
 *
 * GET returns what the player's background resolves to. Shaped like POST /api/showdown/assertion: the client calls it
 * cross-origin with the PokéTools session cookie, so CORS allows exactly `SHOWDOWN_CLIENT_ORIGIN` with credentials; the
 * live `requirePlayer()` guard decides (a banned or suspended player gets nothing); reads are limited per player.
 * Never cached: the answer is per player.
 */

const RATE_BUCKET = 'showdown-background';
/** The client reads once per page load and again after the chooser saves. */
const RATE_LIMIT = { limit: 60, windowSeconds: 600 } as const;
const NO_STORE = 'private, no-store';

function corsHeaders(origin: string): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin',
  };
}

function notConfigured(): NextResponse<ApiResult<never>> {
  return NextResponse.json<ApiResult<never>>(
    { success: false, error: 'Pokémon Showdown integration is not configured on this deployment.', code: 'showdown_not_configured' },
    { status: 503, headers: { 'Cache-Control': NO_STORE } },
  );
}

function originForbidden(): NextResponse<ApiResult<never>> {
  return NextResponse.json<ApiResult<never>>(
    { success: false, error: 'Origin is not allowed for the Showdown background.', code: 'showdown_background_origin_forbidden' },
    { status: 403, headers: { 'Cache-Control': NO_STORE } },
  );
}

// Public: no auth required (CORS preflight only; GET enforces live requirePlayer())
export async function OPTIONS(request: NextRequest): Promise<NextResponse> {
  try {
    const origin = readShowdownClientOrigin();
    if (!origin) {
      logger.warn('api/showdown/background', 'preflight while the Showdown client origin is unset');
      return notConfigured();
    }
    if (request.headers.get('origin') !== origin) {
      logger.warn('api/showdown/background', 'preflight refused for disallowed origin', { origin: request.headers.get('origin') });
      return originForbidden();
    }
    return new NextResponse(null, { status: 204, headers: corsHeaders(origin) });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to load the Showdown background', 500, 'showdown_background_failed');
  }
}

export async function GET(request: NextRequest): Promise<NextResponse<ApiResult<ResolvedBackground>>> {
  let allowed: string | null = null;
  try {
    const origin = readShowdownClientOrigin();
    if (!origin) {
      logger.warn('api/showdown/background', 'background requested while the Showdown client origin is unset');
      return notConfigured();
    }
    if (request.headers.get('origin') !== origin) {
      logger.warn('api/showdown/background', 'background refused for disallowed origin', { origin: request.headers.get('origin') });
      return originForbidden();
    }
    allowed = origin;
    const headers = { ...corsHeaders(origin), 'Cache-Control': NO_STORE };

    const player = await requirePlayer();

    const rate = await checkRateLimit(RATE_BUCKET, player.playerId, RATE_LIMIT);
    if (!rate.allowed) {
      const limited = rateLimitedResponse(rate.retryAfterSeconds);
      for (const [k, v] of Object.entries(headers)) limited.headers.set(k, v);
      return limited;
    }

    const { resolved } = await loadPlayerBackground(player.playerId);
    return NextResponse.json<ApiResult<ResolvedBackground>>({ success: true, data: resolved }, { headers });
  } catch (err) {
    const res = safeErrorResponse(err, 'Failed to load the Showdown background', 500, 'showdown_background_failed');
    if (allowed) for (const [k, v] of Object.entries(corsHeaders(allowed))) res.headers.set(k, v);
    res.headers.set('Cache-Control', NO_STORE);
    return res;
  }
}
