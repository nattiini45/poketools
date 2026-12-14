import { NextRequest, NextResponse } from 'next/server';
import { safeErrorResponse } from '@/lib/api/error-response';
import { logger } from '@/lib/logger';
import { getShowdownPublicUrl } from '@/lib/showdown/public-url';
import { isShowdownBattleId } from '@/lib/showdown/replay-link';
import { loadPublicShowdownReplay } from '@/lib/showdown/replay-log';
import { checkPublicRateLimit, rateLimitedResponse } from '@/lib/utils/rate-limit';

/**
 * Battle log of a game recorded from our Showdown server, for the replay viewer on the Showdown host
 * (client fork `replay.html`, served under `/replay/<battleId>`; docs/showdown/README.md "Replay viewer").
 *
 * Public on purpose: the log is the spectator log of a public battle room, and the game it belongs to is
 * already shown on a public match page. Viewers open replays from the match page, the replay library and
 * Discord posts without a PokéTools session, and the viewer runs on another origin. Only battles recorded
 * as a still existing game are served (`loadPublicShowdownReplay`), without chat, joins or renames.
 *
 * CORS allows the Showdown host only (`NEXT_PUBLIC_SHOWDOWN_URL`), no credentials. A served log never
 * changes, so the CDN keeps it for an hour; a miss is cached for a minute.
 */

const LOG_RATE_BUCKET = 'showdown-replay-log';
const LOG_RATE_LIMIT = { limit: 60, windowSeconds: 60 } as const;
const FOUND_CACHE_CONTROL = 'public, max-age=300, s-maxage=3600';
const MISSING_CACHE_CONTROL = 'public, max-age=60, s-maxage=60';

function corsHeaders(showdownOrigin: string | null): Record<string, string> {
  return showdownOrigin ? { 'Access-Control-Allow-Origin': showdownOrigin } : {};
}

// Public: no auth required (public spectator log of a recorded game; see the module comment)
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ battleId: string }> },
): Promise<NextResponse> {
  const showdownOrigin = getShowdownPublicUrl();
  const cors = corsHeaders(showdownOrigin);
  try {
    if (!showdownOrigin) {
      logger.warn('api/showdown/battles/log', 'replay log requested while the Showdown integration is off');
      return NextResponse.json(
        {
          success: false,
          error: 'Pokémon Showdown integration is not configured on this deployment.',
          code: 'showdown_not_configured',
        },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const { battleId } = await params;
    if (!isShowdownBattleId(battleId)) {
      logger.warn('api/showdown/battles/log', 'replay log requested with a malformed battle id', {
        length: battleId.length,
      });
      return NextResponse.json(
        { success: false, error: 'Invalid Showdown battle id.', code: 'showdown_battle_id_invalid' },
        { status: 400, headers: { ...cors, 'Cache-Control': MISSING_CACHE_CONTROL } },
      );
    }

    const rate = await checkPublicRateLimit(LOG_RATE_BUCKET, request, LOG_RATE_LIMIT);
    if (!rate.allowed) {
      const limited = rateLimitedResponse(rate.retryAfterSeconds);
      for (const [name, value] of Object.entries(cors)) limited.headers.set(name, value);
      return limited;
    }

    const replay = await loadPublicShowdownReplay(battleId);
    if (!replay) {
      return NextResponse.json(
        {
          success: false,
          error: 'No replay of this Showdown battle is available.',
          code: 'showdown_replay_not_found',
        },
        { status: 404, headers: { ...cors, 'Cache-Control': MISSING_CACHE_CONTROL } },
      );
    }

    return NextResponse.json(replay, { status: 200, headers: { ...cors, 'Cache-Control': FOUND_CACHE_CONTROL } });
  } catch (err) {
    const res = safeErrorResponse(err, 'Failed to load the Showdown battle log', 500, 'showdown_replay_log_failed', request);
    for (const [name, value] of Object.entries(cors)) res.headers.set(name, value);
    res.headers.set('Cache-Control', 'no-store');
    return res;
  }
}
