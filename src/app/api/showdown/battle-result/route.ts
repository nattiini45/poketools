import { NextRequest, NextResponse } from 'next/server';
import { safeErrorResponse } from '@/lib/api/error-response';
import { verifyShowdownWebhookSignature } from '@/lib/showdown/auth';
import { readShowdownWebhookSecret } from '@/lib/showdown/config';
import {
  ingestShowdownDelivery,
  type ShowdownBattleIgnoredResult,
  type ShowdownBattleIngestResult,
} from '@/lib/showdown/ingest';
import {
  SHOWDOWN_WEBHOOK_MAX_BODY_BYTES,
  showdownBattleWebhookSchema,
} from '@/lib/showdown/webhook-schema';
import showdownErrors from '@/i18n/messages/errors/showdown/en';
import { logger } from '@/lib/logger';
import { readCappedBody } from '@/lib/showdown/read-capped-body';
import type { ApiResult } from '@/types/api';

/**
 * POST /api/showdown/battle-result
 *
 * Self-hosted Pokémon Showdown battle-end webhook.
 * Authenticated via HMAC-SHA256 (`X-PLC-Timestamp` + `X-PLC-Signature` using `SHOWDOWN_WEBHOOK_SECRET`),
 * capped at 1 MiB, idempotent on `battleId`.
 */
// Public: authenticated via HMAC-SHA256 webhook signature (SHOWDOWN_WEBHOOK_SECRET)
export async function POST(request: NextRequest) {
  try {
    const webhookSecret = readShowdownWebhookSecret();
    if (!webhookSecret) {
      return NextResponse.json<ApiResult<never>>(
        {
          success: false,
          error: showdownErrors.showdown_not_configured,
          code: 'showdown_not_configured',
        },
        { status: 503 },
      );
    }

    const declaredLength = request.headers.get('content-length');
    if (declaredLength !== null) {
      const parsedLength = Number.parseInt(declaredLength, 10);
      if (Number.isFinite(parsedLength) && parsedLength > SHOWDOWN_WEBHOOK_MAX_BODY_BYTES) {
        return NextResponse.json<ApiResult<never>>(
          {
            success: false,
            error: showdownErrors.showdown_webhook_payload_too_large,
            code: 'showdown_webhook_payload_too_large',
          },
          { status: 413 },
        );
      }
    }

    const rawBytes = await readCappedBody(request.body, SHOWDOWN_WEBHOOK_MAX_BODY_BYTES);
    if (rawBytes === null) {
      logger.warn('showdown/webhook', 'rejected an oversized Showdown battle webhook body');
      return NextResponse.json<ApiResult<never>>(
        {
          success: false,
          error: showdownErrors.showdown_webhook_payload_too_large,
          code: 'showdown_webhook_payload_too_large',
        },
        { status: 413 },
      );
    }

    const rawBody = new TextDecoder('utf-8').decode(rawBytes);
    const sig = verifyShowdownWebhookSignature({
      rawBody,
      timestampHeader: request.headers.get('x-plc-timestamp'),
      signatureHeader: request.headers.get('x-plc-signature'),
      secret: webhookSecret,
    });

    if (!sig.ok) {
      logger.warn('showdown/webhook', 'rejected Showdown battle webhook signature', { code: sig.code });
      return NextResponse.json<ApiResult<never>>(
        {
          success: false,
          error: showdownErrors[sig.code],
          code: sig.code,
        },
        { status: 401 },
      );
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch (parseErr) {
      logger.warn('showdown/webhook', 'malformed JSON body in Showdown battle webhook', { error: parseErr });
      // safe-error-response-allow: client sent malformed JSON; return coded 400 after logging
      return NextResponse.json<ApiResult<never>>(
        {
          success: false,
          error: showdownErrors.showdown_battle_webhook_invalid,
          code: 'showdown_battle_webhook_invalid',
        },
        { status: 400 },
      );
    }

    const parsed = showdownBattleWebhookSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return NextResponse.json<ApiResult<never>>(
        {
          success: false,
          error: showdownErrors.showdown_battle_webhook_invalid,
          code: 'showdown_battle_webhook_invalid',
        },
        { status: 400 },
      );
    }

    const result = await ingestShowdownDelivery(parsed.data);
    return NextResponse.json<ApiResult<ShowdownBattleIngestResult | ShowdownBattleIgnoredResult>>(
      { success: true, data: result },
      { status: 200 },
    );
  } catch (err) {
    return safeErrorResponse(err, showdownErrors.showdown_webhook_failed, 500, 'showdown_webhook_failed', request);
  }
}
