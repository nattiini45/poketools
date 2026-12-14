import { NextRequest, NextResponse } from 'next/server';
import { safeErrorResponse } from '@/lib/api/error-response';
import { rejectInvalidPathId } from '@/lib/api/invalid-path-id';
import { getPlayerSignatures } from '@/lib/supabase/queries/signatures';
import { signaturesIncludeSupplement } from '@/lib/pack-extensions';
import { selectSignatureSet } from '@/lib/gamification/signature-sets';
import type { ApiResult } from '@/types/api';
import type { PlayerSignatures } from '@/types/signature';

/** A player's signatures as a viewer sees them: one set, chosen per request (`selectSignatureSet`). */
type PlayerSignaturesView = Omit<PlayerSignatures, 'supplemented_signatures'>;

interface RouteParams {
  params: Promise<{ playerId: string }>;
}

// Public: no auth required
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const { playerId } = await params;

    // A malformed id names no player. Answer 404 before the query: Postgres
    // rejects a non-UUID filter on player_signatures.player_id (a 500 otherwise).
    const invalidId = rejectInvalidPathId(playerId, 'INVALID_PLAYER_ID');
    if (invalidId) return invalidId;

    const [signatures, withSupplement] = await Promise.all([getPlayerSignatures(playerId), signaturesIncludeSupplement()]);

    return NextResponse.json<ApiResult<PlayerSignaturesView | null>>({
      success: true,
      data: signatures ? selectSignatureSet(signatures, withSupplement) : null,
    });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to fetch player signatures');
  }
}
