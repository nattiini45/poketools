import { NextRequest, NextResponse } from 'next/server';
import { getLeaderboardEntries } from '@/lib/supabase/queries/ratings';
import { publicReads } from '@/lib/cache/public-reads';
import { withoutHiddenPlayers } from '@/lib/players/hidden-players';
import { safeErrorResponse } from '@/lib/api/error-response';
import { CACHE, cacheHeaders } from '@/lib/api/cache';
import { hasSignatureSupplement, signaturesIncludeSupplement } from '@/lib/pack-extensions';
import { selectSignatureSet } from '@/lib/gamification/signature-sets';
import type { ApiResult } from '@/types/api';
import type { RatingLeaderboardEntry } from '@/types/rating';

// Public: no auth required — leaderboard
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const minGamesRaw = searchParams.get('min_games');
    const parsedMinGames = minGamesRaw ? Number.parseInt(minGamesRaw, 10) : undefined;
    const minGames =
      Number.isFinite(parsedMinGames ?? Number.NaN) && (parsedMinGames ?? 0) >= 0
        ? parsedMinGames
        : undefined;

    const [entries, hidden, withSupplement] = await Promise.all([
      getLeaderboardEntries(minGames),
      publicReads.hiddenPlayerIds(),
      signaturesIncludeSupplement(),
    ]);
    const leaderboard: RatingLeaderboardEntry[] = withoutHiddenPlayers(entries, hidden)
      .map((entry) => selectSignatureSet(entry, withSupplement));

    // With a signature supplement the rows depend on the viewer's choice, so no shared cache may keep them.
    return NextResponse.json<ApiResult<RatingLeaderboardEntry[]>>(
      { success: true, data: leaderboard },
      { headers: hasSignatureSupplement() ? CACHE.NONE : cacheHeaders(300, 60) }
    );
  } catch (err) {
    return safeErrorResponse(err, 'Failed to fetch rating leaderboard');
  }
}
