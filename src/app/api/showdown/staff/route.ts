import { NextRequest, NextResponse } from 'next/server';
import { safeErrorResponse } from '@/lib/api/error-response';
import { superadminDiscordId } from '@/lib/auth/superadmin';
import { logger } from '@/lib/logger';
import { verifyBearerSecret } from '@/lib/showdown/auth';
import { readShowdownSyncSecret } from '@/lib/showdown/config';
import { buildShowdownStaffList } from '@/lib/showdown/staff';
import { listActivePlayersForShowdownStaff } from '@/lib/supabase/queries/players';
import { listAllResourceAdminPlayerIds } from '@/lib/supabase/queries/resource-admins';

/**
 * Service-to-service staff sync endpoint for the self-hosted Pokémon Showdown server
 * (docs/showdown/README.md, "Rank mapping").
 *
 * Authentication: `Authorization: Bearer <SHOWDOWN_SYNC_SECRET>` compared in constant time.
 * Returns only `{ staff: [{ userid, group }] }` (no player IDs, display names, or Discord IDs).
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const secret = readShowdownSyncSecret();
    if (!secret) {
      logger.warn('api/showdown/staff', 'staff sync requested while SHOWDOWN_SYNC_SECRET is unset');
      return NextResponse.json(
        {
          success: false,
          error: 'Pokémon Showdown integration is not configured on this deployment.',
          code: 'showdown_not_configured',
        },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (!verifyBearerSecret(request.headers.get('authorization'), secret)) {
      logger.warn('api/showdown/staff', 'unauthorized staff sync request');
      return NextResponse.json(
        {
          success: false,
          error: 'Unauthorized Showdown service request.',
          code: 'showdown_unauthorized',
        },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const [players, resourceAdminIds] = await Promise.all([
      listActivePlayersForShowdownStaff(),
      listAllResourceAdminPlayerIds(),
    ]);

    const { staff, collidingUserids } = buildShowdownStaffList(
      players,
      superadminDiscordId(),
      resourceAdminIds,
    );

    if (collidingUserids.length > 0) {
      logger.warn('api/showdown/staff', 'skipped colliding ps_username entries during staff sync', {
        collidingUserids,
      });
    }

    return NextResponse.json({ staff }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to load Showdown staff list', 500, 'showdown_assertion_failed');
  }
}
