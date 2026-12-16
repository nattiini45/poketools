import { NextRequest, NextResponse } from 'next/server';
import { safeErrorResponse } from '@/lib/api/error-response';
import { requirePlayer } from '@/lib/auth/helpers';
import { loadPlayerBackground, type PlayerBackgroundView } from '@/lib/backgrounds/load.server';
import { backgroundPreferenceSchema } from '@/lib/backgrounds/preference';
import { backgroundSpeciesId } from '@/lib/backgrounds/species';
import { logger } from '@/lib/logger';
import { expirePlayerBackgroundReads } from '@/lib/revalidation';
import { upsertPlayerBackground } from '@/lib/supabase/queries/player-backgrounds';
import { checkRateLimit, rateLimitedResponse } from '@/lib/utils/rate-limit';
import type { ApiResult } from '@/types/api';

/**
 * The signed-in player's background (docs/backgrounds.md, "Preference").
 *
 * GET: the stored preference (null until the player chooses one) and what it resolves to.
 * PUT: replaces the preference. The live `requirePlayer()` guard authorizes both and names the row; no id comes from
 * the request. Writes are limited per player, and each one expires the player's public reads (the profile header).
 */

const BODY_MAX_BYTES = 2048;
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

    const raw = await request.text();
    if (raw.length > BODY_MAX_BYTES) {
      logger.warn('api/players/me/background', 'background body too large', { playerId: player.playerId, bytes: raw.length });
      return NextResponse.json<ApiResult<never>>(
        { success: false, error: 'The background settings are too large.', code: 'background_too_large' },
        { status: 413, headers: NO_STORE },
      );
    }
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch (parseErr) {
      logger.warn('api/players/me/background', 'background body is not JSON', { playerId: player.playerId, error: String(parseErr) });
      body = undefined;
    }
    const parsed = backgroundPreferenceSchema.safeParse(body);
    if (!parsed.success) {
      logger.warn('api/players/me/background', 'invalid background body', { playerId: player.playerId, issues: parsed.error.issues.map((i) => i.path.join('.')) });
      return NextResponse.json<ApiResult<never>>(
        { success: false, error: 'The background settings are invalid.', code: 'background_invalid' },
        { status: 400, headers: NO_STORE },
      );
    }

    const species: string[] = [];
    for (const name of parsed.data.species) {
      const id = backgroundSpeciesId(name);
      if (!id) {
        logger.warn('api/players/me/background', 'unknown background species', { playerId: player.playerId, species: name });
        return NextResponse.json<ApiResult<never>>(
          { success: false, error: `Unknown Pokémon: ${name}.`, code: 'background_species_unknown', params: { species: name } },
          { status: 400, headers: NO_STORE },
        );
      }
      if (!species.includes(id)) species.push(id);
    }

    await upsertPlayerBackground(player.playerId, { ...parsed.data, species });
    expirePlayerBackgroundReads(player.playerId);

    const view = await loadPlayerBackground(player.playerId);
    return NextResponse.json<ApiResult<PlayerBackgroundView>>({ success: true, data: view }, { headers: NO_STORE });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to save the background', 500, 'background_save_failed');
  }
}
