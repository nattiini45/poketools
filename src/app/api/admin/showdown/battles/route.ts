import { NextRequest, NextResponse } from 'next/server';
import { isShowdownEnabled } from '@/lib/showdown/public-url';
import { logger } from '@/lib/logger';
import { requireAdmin } from '@/lib/auth/helpers';
import { safeErrorResponse } from '@/lib/api/error-response';
import {
  SHOWDOWN_BATTLE_STATUSES,
  type ShowdownBattleStatus,
} from '@/lib/showdown/battle-state';
import {
  listShowdownBattles,
  type ShowdownBattleSummary,
} from '@/lib/supabase/queries/showdown-battles';
import showdownErrors from '@/i18n/messages/errors/showdown/en';
import type { ApiResult } from '@/types/api';

const VALID_STATUS_SET = new Set<string>(SHOWDOWN_BATTLE_STATUSES);

const DEFAULT_UNRESOLVED_STATUSES: readonly ShowdownBattleStatus[] = [
  'received',
  'unmatched',
  'ambiguous',
  'roster_violation',
  'failed',
];

export interface AdminShowdownBattlesResponse {
  rows: ShowdownBattleSummary[];
  total: number;
  limit: number;
  offset: number;
}

/**
 * GET /api/admin/showdown/battles
 *
 * Site-admin inbox of self-hosted Showdown battle webhooks (omits `raw_log` from list rows).
 * Query params:
 *   status: 'all' | 'unresolved' | comma-separated ShowdownBattleStatus values (default 'unresolved')
 *   limit:  1..100 (default 50)
 *   offset: >= 0 (default 0)
 */
export async function GET(request: NextRequest) {
  try {
    await requireAdmin();
    if (!isShowdownEnabled()) {
      logger.warn('showdown/admin', 'Showdown admin route called while the integration is disabled');
      return NextResponse.json<ApiResult<never>>(
        { success: false, error: showdownErrors.showdown_not_configured, code: 'showdown_not_configured' },
        { status: 404 },
      );
    }

    const params = request.nextUrl.searchParams;
    const rawStatus = (params.get('status') ?? 'unresolved').trim().toLowerCase();

    let statuses: readonly ShowdownBattleStatus[] | undefined;
    if (rawStatus === 'all' || rawStatus === '') {
      statuses = undefined;
    } else if (rawStatus === 'unresolved') {
      statuses = DEFAULT_UNRESOLVED_STATUSES;
    } else {
      const requested = rawStatus
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const invalid = requested.filter((s) => !VALID_STATUS_SET.has(s));
      if (requested.length === 0 || invalid.length > 0) {
        return NextResponse.json<ApiResult<never>>(
          {
            success: false,
            error: `Invalid status filter: ${invalid.join(', ')}`,
            code: 'validation_failed',
            params: { issues: `Invalid status filter: ${invalid.join(', ')}` },
          },
          { status: 400 },
        );
      }
      statuses = requested as ShowdownBattleStatus[];
    }

    const rawLimit = Number.parseInt(params.get('limit') ?? '50', 10);
    const rawOffset = Number.parseInt(params.get('offset') ?? '0', 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 100) : 50;
    const offset = Number.isFinite(rawOffset) ? Math.max(rawOffset, 0) : 0;

    const { rows, total } = await listShowdownBattles({ statuses, limit, offset });

    return NextResponse.json<ApiResult<AdminShowdownBattlesResponse>>({
      success: true,
      data: { rows, total, limit, offset },
    });
  } catch (err) {
    return safeErrorResponse(err, showdownErrors.showdown_webhook_failed, 500, 'showdown_webhook_failed', request);
  }
}
