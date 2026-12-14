import { NextRequest, NextResponse } from 'next/server';
import { safeErrorResponse } from '@/lib/api/error-response';
import { logger } from '@/lib/logger';
import { verifyBearerSecret } from '@/lib/showdown/auth';
import { readShowdownSyncSecret } from '@/lib/showdown/config';
import { loadShowdownFormatsExport } from '@/lib/showdown/formats';

/**
 * Service-to-service format export endpoint for the self-hosted Pokémon Showdown server
 * (docs/showdown/README.md, "Export generator").
 *
 * Authentication: `Authorization: Bearer <SHOWDOWN_SYNC_SECRET>` compared in constant time.
 * Returns only `{ generatedAt, formats: [...] }`: per live league a season format `[PLC] <league>` and a pool
 * format `[PLC] <league> Pool` (each marked with `plcKind`), plus one `[PLC] <ruleset> v<n>` per version a live
 * standalone tournament pins. Public names only: never ids or player data. Not cached in `publicReads`.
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

    const payload = await loadShowdownFormatsExport();

    return NextResponse.json(payload, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to export Showdown formats', 500, 'showdown_assertion_failed');
  }
}
