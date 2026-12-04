import { NextRequest, NextResponse } from 'next/server';
import { safeErrorResponse } from '@/lib/api/error-response';
import { logger } from '@/lib/logger';
import { verifyBearerSecret } from '@/lib/showdown/auth';
import { readShowdownSyncSecret } from '@/lib/showdown/config';
import { buildShowdownFormatsExport } from '@/lib/showdown/formats';
import { listPinnedLiveRulesetVersions } from '@/lib/supabase/queries/ruleset-definitions';

/**
 * Service-to-service format export endpoint for the self-hosted Pokémon Showdown server
 * (docs/showdown/README.md, "Export generator").
 *
 * Authentication: `Authorization: Bearer <SHOWDOWN_SYNC_SECRET>` compared in constant time.
 * Returns only `{ generatedAt, formats: [...] }` derived from published pinned ruleset versions
 * of live (non-completed, non-archived, non-trashed) leagues and tournaments.
 * Never includes league/tournament names, IDs, or player data. Not cached in `publicReads`.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const secret = readShowdownSyncSecret();
    if (!secret) {
      logger.warn('api/showdown/formats', 'formats export requested while SHOWDOWN_SYNC_SECRET is unset');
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
      logger.warn('api/showdown/formats', 'unauthorized formats export request');
      return NextResponse.json(
        {
          success: false,
          error: 'Unauthorized Showdown service request.',
          code: 'showdown_unauthorized',
        },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const pinnedVersions = await listPinnedLiveRulesetVersions();
    const payload = buildShowdownFormatsExport(pinnedVersions);

    return NextResponse.json(payload, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to export Showdown formats', 500, 'showdown_assertion_failed');
  }
}
