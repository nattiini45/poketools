import { NextRequest, NextResponse } from 'next/server';
import { isShowdownEnabled } from '@/lib/showdown/public-url';
import { logger } from '@/lib/logger';
import { requireAdmin } from '@/lib/auth/helpers';
import { safeErrorResponse } from '@/lib/api/error-response';
import {
  showdownBattleMachine,
  type ShowdownBattleStatus,
} from '@/lib/showdown/battle-state';
import {
  evaluateShowdownBattle,
  type ShowdownBattleIngestResult,
} from '@/lib/showdown/ingest';
import {
  getShowdownBattleById,
  transitionShowdownBattleStatus,
} from '@/lib/supabase/queries/showdown-battles';
import { logAuditEvent } from '@/lib/audit/log';
import showdownErrors from '@/i18n/messages/errors/showdown/en';
import type { ApiResult } from '@/types/api';

const BATTLE_ID_PATTERN = /^[a-z0-9-]+$/i;

/**
 * POST /api/admin/showdown/battles/[battleId]/retry
 *
 * Resets an unresolved or failed Showdown battle back to `received` (through
 * `showdownBattleMachine`) and re-runs auto-matching & ingest.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ battleId: string }> },
) {
  try {
    const admin = await requireAdmin();
    if (!isShowdownEnabled()) {
      logger.warn('showdown/admin', 'Showdown admin route called while the integration is disabled');
      return NextResponse.json<ApiResult<never>>(
        { success: false, error: showdownErrors.showdown_not_configured, code: 'showdown_not_configured' },
        { status: 404 },
      );
    }
    const { battleId } = await context.params;
    const trimmedId = battleId.trim();

    if (!trimmedId || trimmedId.length > 128 || !BATTLE_ID_PATTERN.test(trimmedId)) {
      return NextResponse.json<ApiResult<never>>(
        {
          success: false,
          error: showdownErrors.showdown_battle_not_found,
          code: 'showdown_battle_not_found',
        },
        { status: 404 },
      );
    }

    const existing = await getShowdownBattleById(trimmedId);
    if (!existing) {
      return NextResponse.json<ApiResult<never>>(
        {
          success: false,
          error: showdownErrors.showdown_battle_not_found,
          code: 'showdown_battle_not_found',
        },
        { status: 404 },
      );
    }

    const fromStatus = existing.status as ShowdownBattleStatus;
    if (!showdownBattleMachine.can(fromStatus, 'received', 'admin')) {
      return NextResponse.json<ApiResult<never>>(
        {
          success: false,
          error: showdownErrors.showdown_battle_invalid_state,
          code: 'showdown_battle_invalid_state',
        },
        { status: 409 },
      );
    }

    const resetRow = await transitionShowdownBattleStatus(
      trimmedId,
      fromStatus,
      'received',
      'admin',
      { error_code: null, error_detail: null },
    );
    if (!resetRow) {
      return NextResponse.json<ApiResult<never>>(
        {
          success: false,
          error: showdownErrors.showdown_battle_invalid_state,
          code: 'showdown_battle_invalid_state',
        },
        { status: 409 },
      );
    }

    const result = await evaluateShowdownBattle(resetRow);

    logAuditEvent({
      actor_id: admin.playerId,
      actor_name: admin.name,
      action: 'showdown.battle_retry',
      resource_type: 'showdown_battle',
      resource_id: trimmedId,
      metadata: {
        from_status: fromStatus,
        outcome: result.status,
        match_id: result.matchId,
        game_id: result.gameId,
        error_code: result.errorCode,
      },
    });

    return NextResponse.json<ApiResult<ShowdownBattleIngestResult>>({
      success: true,
      data: result,
    });
  } catch (err) {
    return safeErrorResponse(err, showdownErrors.showdown_webhook_failed, 500, 'showdown_webhook_failed', request);
  }
}
