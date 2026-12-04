import { NextRequest, NextResponse } from 'next/server';
import { isShowdownEnabled } from '@/lib/showdown/public-url';
import { z } from 'zod';
import { requireAnyAdmin } from '@/lib/auth/helpers';
import { safeErrorResponse } from '@/lib/api/error-response';
import {
  showdownBattleMachine,
  type ShowdownBattleStatus,
} from '@/lib/showdown/battle-state';
import {
  assignShowdownBattleToMatch,
  type ShowdownBattleIngestResult,
} from '@/lib/showdown/ingest';
import {
  getShowdownBattleById,
  type ShowdownCandidateMatch,
} from '@/lib/supabase/queries/showdown-battles';
import { getTournamentById } from '@/lib/supabase/queries/tournaments';
import {
  canAdministerReplayMatch,
  resolveAdminReplayMatch,
} from '@/lib/league-phase/admin-replay';
import { isValidUuid } from '@/lib/utils/uuid';
import showdownErrors from '@/i18n/messages/errors/showdown/en';
import matchErrors from '@/i18n/messages/errors/matches/en';
import commonErrors from '@/i18n/messages/errors/common/en';
import { logger } from '@/lib/logger';
import type { ApiResult } from '@/types/api';

const BATTLE_ID_PATTERN = /^[a-z0-9-]+$/i;

const assignBodySchema = z.object({
  matchId: z.string().trim().refine(isValidUuid, 'Invalid matchId'),
  sidePlayerIds: z
    .tuple([
      z.string().trim().refine(isValidUuid, 'Invalid player ID'),
      z.string().trim().refine(isValidUuid, 'Invalid player ID'),
    ])
    .optional(),
  overrideRoster: z.boolean().optional().default(false),
});

/**
 * POST /api/admin/showdown/battles/[battleId]/assign
 *
 * Explicitly assigns an unresolved (`unmatched` | `ambiguous` | `roster_violation`)
 * Showdown battle to a specific open match and records the game through the pipeline.
 * Authorized for site admins and resource admins of the target match's tournament/phase.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ battleId: string }> },
) {
  try {
    const admin = await requireAnyAdmin();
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

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch (parseErr) {
      logger.warn('showdown/assign', 'malformed JSON body in Showdown battle assign', { error: parseErr });
      // safe-error-response-allow: client sent malformed JSON; return coded 400 after logging
      return NextResponse.json<ApiResult<never>>(
        {
          success: false,
          error: showdownErrors.showdown_battle_assign_invalid,
          code: 'showdown_battle_assign_invalid',
        },
        { status: 400 },
      );
    }

    const parsed = assignBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json<ApiResult<never>>(
        {
          success: false,
          error: showdownErrors.showdown_battle_assign_invalid,
          code: 'showdown_battle_assign_invalid',
        },
        { status: 400 },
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
    if (!showdownBattleMachine.can(fromStatus, 'recorded', 'admin')) {
      return NextResponse.json<ApiResult<never>>(
        {
          success: false,
          error: showdownErrors.showdown_battle_invalid_state,
          code: 'showdown_battle_invalid_state',
        },
        { status: 409 },
      );
    }

    const target = await resolveAdminReplayMatch(parsed.data.matchId);
    if (!target) {
      return NextResponse.json<ApiResult<never>>(
        {
          success: false,
          error: matchErrors.match_not_found,
          code: 'match_not_found',
        },
        { status: 404 },
      );
    }

    const allowed = await canAdministerReplayMatch(admin, target);
    if (!allowed) {
      return NextResponse.json<ApiResult<never>>(
        {
          success: false,
          error: commonErrors.forbidden,
          code: 'forbidden',
        },
        { status: 403 },
      );
    }

    let candidate: ShowdownCandidateMatch;
    if (target.kind === 'phase') {
      candidate = {
        kind: 'phase',
        matchId: target.match.id,
        phaseId: target.owner.phase_id,
        seasonId: target.owner.season_id,
        player1Id: target.match.player_1_id,
        player2Id: target.match.player_2_id,
      };
    } else {
      const tournament = await getTournamentById(target.match.tournament_id);
      candidate = {
        kind: 'match',
        matchId: target.match.id,
        tournamentId: target.match.tournament_id,
        seasonId: tournament?.season_id ?? null,
        player1Id: target.match.player_1_id,
        player2Id: target.match.player_2_id,
      };
    }

    const result = await assignShowdownBattleToMatch({
      battle: existing,
      candidate,
      sidePlayerIds: parsed.data.sidePlayerIds,
      overrideRoster: parsed.data.overrideRoster,
      actor: { playerId: admin.playerId, name: admin.name },
    });

    return NextResponse.json<ApiResult<ShowdownBattleIngestResult>>({
      success: true,
      data: result,
    });
  } catch (err) {
    return safeErrorResponse(err, showdownErrors.showdown_webhook_failed, 500, 'showdown_webhook_failed', request);
  }
}
