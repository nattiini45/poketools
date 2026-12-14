import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/helpers';
import { safeErrorResponse } from '@/lib/api/error-response';
import { composePlayerProfile } from '@/lib/profile/compose';
import { selectProfileStorage } from '@/lib/profile/storage';
import { toPublicPlayerProfile } from '@/lib/profile/redact';
import { signaturesIncludeSupplement } from '@/lib/pack-extensions';
import { selectSignatureSet } from '@/lib/gamification/signature-sets';
import { combineHistoricalProfile, readHistoricalProfile } from '@/lib/profile/historical-statistics';
import type { ApiResult } from '@/types/api';
import type { PlayerProfile, PublicPlayerProfile } from '@/types/profile';
import { rejectInvalidPathId } from '@/lib/api/invalid-path-id';

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * Any signed-in player can view any player's profile (stats, leagues,
 * matches, achievements). The player row in it is the full row only for the
 * player themself or a site admin, decided from the LIVE player `requireAuth`
 * returns (never the token copy). Everyone else gets the `PublicPlayer` card
 * (`toPublicPlayer`): no identity, moderation or admin columns.
 */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const session = await requireAuth();
    const invalidId = rejectInvalidPathId(id, 'INVALID_PLAYER_ID');
    if (invalidId) return invalidId;
    const storage = await selectProfileStorage();
    const profile = storage === 'phase' ? await composePlayerProfile(id, storage) : await composePlayerProfile(id);

    if (!profile) {
      return NextResponse.json<ApiResult<never>>(
        { success: false, error: 'Player not found', code: 'player_not_found' },
        { status: 404 }
      );
    }

    const viewer = session.player;
    const seesFullRow = viewer != null && (viewer.playerId === id || viewer.isAdmin === true);
    const [historical, withSupplement] = await Promise.all([readHistoricalProfile(id), signaturesIncludeSupplement()]);
    const combined = combineHistoricalProfile(selectSignatureSet(profile, withSupplement), historical.data, historical.history);
    const publicProfile = toPublicPlayerProfile(combined);
    if (seesFullRow) {
      return NextResponse.json<ApiResult<PlayerProfile>>({ success: true, data: { ...publicProfile, player: combined.player } }, { headers: { 'Cache-Control': 'private, no-store' } });
    }

    return NextResponse.json<ApiResult<PublicPlayerProfile>>({ success: true, data: publicProfile }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to fetch player profile');
  }
}
