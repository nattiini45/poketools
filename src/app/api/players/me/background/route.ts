import { NextRequest, NextResponse } from 'next/server';
import { safeErrorResponse } from '@/lib/api/error-response';
import { requirePlayer } from '@/lib/auth/helpers';
import { loadPlayerBackground, type PlayerBackgroundView } from '@/lib/backgrounds/load.server';
import { parseBackgroundBody, savePlayerBackground } from '@/lib/backgrounds/save.server';
import { logger } from '@/lib/logger';
import { checkRateLimit, rateLimitedResponse } from '@/lib/utils/rate-limit';
import type { ApiResult } from '@/types/api';

/**
 * The signed-in player's background (docs/backgrounds.md, "Preference").
 *
 * GET: the stored preference (null until the player chooses one) and what it resolves to.
 * PUT: replaces the preference. The live `requirePlayer()` guard authorizes both and names the row; no id comes from
 * the request. Writes are limited per player, and each one expires the player's public reads (the profile header).
 */

const RATE_BUCKET = 'player-background';
/** A person clicking through the chooser stays far below this; a script cannot hammer the table. */
const RATE_LIMIT = { limit: 30, windowSeconds: 60 } as const;
const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;

export async function GET(): Promise<NextResponse<ApiResult<PlayerBackgroundView>>> {
  try {
    const player = await requirePlayer();
    const view = await loadPlayerBackground(player.playerId);
    return NextResponse.json<ApiResult<PlayerBackgroundView>>({ success: true, data: view }, { headers: NO_STORE });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to load the background', 500, 'background_load_failed');
  }
}

export async function PUT(request: NextRequest): Promise<NextResponse<ApiResult<PlayerBackgroundView>>> {
  try {
    const player = await requirePlayer();

    const rate = await checkRateLimit(RATE_BUCKET, player.playerId, RATE_LIMIT);
    if (!rate.allowed) return rateLimitedResponse(rate.retryAfterSeconds);

    const body = parseBackgroundBody(await request.text());
    if (!body.ok) {
      logger.warn('api/players/me/background', body.log, { playerId: player.playerId, ...body.detail });
      return NextResponse.json<ApiResult<never>>(
        { success: false, error: body.error, code: body.code, ...(body.params ? { params: body.params } : {}) },
        { status: body.status, headers: NO_STORE },
      );
    }

    const view = await savePlayerBackground(player.playerId, body.preference);
    return NextResponse.json<ApiResult<PlayerBackgroundView>>({ success: true, data: view }, { headers: NO_STORE });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to save the background', 500, 'background_save_failed');
  }
}
