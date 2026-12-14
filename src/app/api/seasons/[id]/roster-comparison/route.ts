import { type NextRequest, NextResponse } from 'next/server';
import { rejectInvalidPathId } from '@/lib/api/invalid-path-id';
import { safeErrorResponse } from '@/lib/api/error-response';
import { UserFacingError } from '@/lib/api/user-facing-error';
import { publicReads } from '@/lib/cache/public-reads';
import { supportsRosterComparison, type SeasonRosterComparison } from '@/lib/team-comparison';
import { loadSeasonRosterComparison } from '@/lib/team-comparison.server';
import { isValidUuid } from '@/lib/utils/uuid';
import type { ApiResult } from '@/types/api';

interface RouteParams {
  params: Promise<{ id: string }>;
}

// Public: no auth required — the match page's roster comparison (league-level rosters only, read on demand)
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const invalidId = rejectInvalidPathId(id, 'INVALID_SEASON_ID');
    if (invalidId) return invalidId;
    const seasonId = id.toLowerCase();

    const [first, second] = ['player_1_id', 'player_2_id'].map((name) => {
      const value = request.nextUrl.searchParams.get(name);
      if (!value) throw new UserFacingError(`${name} is required`, { code: 'MISSING_PARAM', params: { name } });
      if (!isValidUuid(value)) throw new UserFacingError(`${name} must be a valid UUID`, { code: 'INVALID_PARAM', params: { name } });
      return value.toLowerCase();
    });
    if (first === second) throw new UserFacingError('player_1_id and player_2_id must differ', { code: 'SAME_PLAYER' });

    const league = await publicReads.seasonRow(seasonId);
    if (!league) throw new UserFacingError('League not found', { code: 'SEASON_NOT_FOUND', status: 404 });
    if (!supportsRosterComparison(league.format_type)) {
      throw new UserFacingError('This league has no rosters to compare', { code: 'roster_comparison_unsupported', status: 404 });
    }

    const participants = new Set((await publicReads.seasonParticipants(seasonId)).map((player) => player.id));
    const outsider = [first, second].find((playerId) => !participants.has(playerId));
    if (outsider) {
      throw new UserFacingError(`Player ${outsider} is not a participant of this league`, {
        code: 'roster_comparison_not_participant', params: { player_id: outsider }, status: 404,
      });
    }

    const data = await loadSeasonRosterComparison({ id: seasonId, format_type: league.format_type }, first, second);
    return NextResponse.json<ApiResult<SeasonRosterComparison>>({ success: true, data });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to compare rosters');
  }
}
