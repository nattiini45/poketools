import 'server-only';

import crypto from 'node:crypto';

/**
 * Constant-time authentication helpers for server-to-server Showdown endpoints
 * (`GET /api/showdown/staff`, `GET /api/showdown/formats`, `POST /api/showdown/battle-result`).
 */

function sha256Buffer(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

/** Constant-time string comparison via fixed-length SHA-256 digests. */
export function constantTimeStringEqual(a: string, b: string): boolean {
  return crypto.timingSafeEqual(sha256Buffer(a), sha256Buffer(b));
}

/**
 * Verify an `Authorization: Bearer <secret>` header in constant time.
 * Returns false if either header or configured secret is missing/empty.
 */
export function verifyBearerSecret(authHeader: string | null, expectedSecret: string | null): boolean {
  if (!authHeader || !expectedSecret) return false;
  if (!authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice('Bearer '.length);
  if (!token) return false;
  return constantTimeStringEqual(token, expectedSecret);
}

export const SHOWDOWN_WEBHOOK_MAX_SKEW_SECONDS = 600;

export type WebhookSignatureResult =
  | { ok: true; timestamp: number }
  | { ok: false; code: 'showdown_webhook_signature' | 'showdown_webhook_stale' };

/**
 * Verify `X-PLC-Timestamp` (unix seconds, ±10 min window) and
 * `X-PLC-Signature: sha256=<hex HMAC-SHA256 over "<timestamp>.<rawBody>">`.
 */
export function verifyShowdownWebhookSignature(params: {
  rawBody: string;
  timestampHeader: string | null;
  signatureHeader: string | null;
  secret: string;
  nowSeconds?: number;
}): WebhookSignatureResult {
  const { rawBody, timestampHeader, signatureHeader, secret } = params;
  if (!timestampHeader || !signatureHeader || !secret) {
    return { ok: false, code: 'showdown_webhook_signature' };
  }

  const tsTrimmed = timestampHeader.trim();
  if (!/^\d+$/.test(tsTrimmed)) {
    return { ok: false, code: 'showdown_webhook_signature' };
  }
  const timestamp = Number.parseInt(tsTrimmed, 10);
  if (!Number.isSafeInteger(timestamp)) {
    return { ok: false, code: 'showdown_webhook_signature' };
  }

  const now = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - timestamp) > SHOWDOWN_WEBHOOK_MAX_SKEW_SECONDS) {
    return { ok: false, code: 'showdown_webhook_stale' };
  }

  const sigTrimmed = signatureHeader.trim();
  if (!sigTrimmed.startsWith('sha256=')) {
    return { ok: false, code: 'showdown_webhook_signature' };
  }
  const providedHex = sigTrimmed.slice('sha256='.length).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(providedHex)) {
    return { ok: false, code: 'showdown_webhook_signature' };
  }

  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(`${tsTrimmed}.${rawBody}`, 'utf8')
    .digest('hex')
    .toLowerCase();

  const matches = crypto.timingSafeEqual(Buffer.from(providedHex, 'hex'), Buffer.from(expectedHex, 'hex'));
  if (!matches) {
    return { ok: false, code: 'showdown_webhook_signature' };
  }

  return { ok: true, timestamp };
}
