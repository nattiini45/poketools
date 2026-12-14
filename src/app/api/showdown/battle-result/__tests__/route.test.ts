import crypto from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  readShowdownWebhookSecret: vi.fn(),
  ingestShowdownDelivery: vi.fn(),
}));

vi.mock('@/lib/showdown/config', () => ({
  readShowdownWebhookSecret: mocks.readShowdownWebhookSecret,
}));

vi.mock('@/lib/showdown/ingest', () => ({
  ingestShowdownDelivery: mocks.ingestShowdownDelivery,
}));

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { POST } from '../route';

const TEST_SECRET = 'test-webhook-secret-0123456789abcdef';

function signBody(rawBody: string, timestamp: number, secret = TEST_SECRET): string {
  const hex = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`, 'utf8')
    .digest('hex');
  return `sha256=${hex}`;
}

function makeSignedRequest(
  rawBody: string,
  opts: { timestamp?: number; signature?: string; extraHeaders?: Record<string, string> } = {},
): NextRequest {
  const ts = opts.timestamp ?? Math.floor(Date.now() / 1000);
  const sig = opts.signature ?? signBody(rawBody, ts);
  return new NextRequest('http://localhost:3000/api/showdown/battle-result', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-plc-timestamp': String(ts),
      'x-plc-signature': sig,
      ...(opts.extraHeaders ?? {}),
    },
    body: rawBody,
  });
}

const VALID_BODY = JSON.stringify({
  battleId: 'battle-plcgen9ouv1-42',
  formatId: 'plcgen9ouv1',
  p1: 'Red',
  p2: 'Blue',
  winner: 'Red',
  endedAt: '2026-12-01T18:00:00.000Z',
  log: '|player|p1|Red|101|\n|player|p2|Blue|102|\n|win|Red',
  rated: false,
  challenge: true,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.readShowdownWebhookSecret.mockReturnValue(TEST_SECRET);
  mocks.ingestShowdownDelivery.mockResolvedValue({
    battleId: 'battle-plcgen9ouv1-42',
    status: 'recorded',
    duplicate: false,
    matchId: 'match-1',
    gameId: 'game-1',
    errorCode: null,
    errorDetail: null,
  });
});

describe('POST /api/showdown/battle-result', () => {
  it('accepts the documented plugin payload (players array, endedAt in Unix seconds)', async () => {
    const body = JSON.stringify({
      battleId: 'battle-plcgen9ouv1-42',
      formatId: 'plcgen9ouv1',
      endedAt: 1764700000,
      players: ['Red', 'Blue'],
      winner: 'Red',
      log: '|player|p1|Red|101|\n|player|p2|Blue|102|\n|win|Red',
    });
    const res = await POST(makeSignedRequest(body));
    expect(res.status).toBe(200);
    expect(mocks.ingestShowdownDelivery).toHaveBeenCalledWith(
      expect.objectContaining({ p1: 'Red', p2: 'Blue', endedAt: new Date(1764700000 * 1000).toISOString() }),
    );
  });

  it('returns 413 for an oversized body without a content-length header', async () => {
    const big = 'x'.repeat(1024 * 1024 + 1);
    const req = new NextRequest('http://localhost:3000/api/showdown/battle-result', {
      method: 'POST',
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(big));
          controller.close();
        },
      }),
      duplex: 'half',
    } as ConstructorParameters<typeof NextRequest>[1]);
    const res = await POST(req);
    expect(res.status).toBe(413);
    expect((await res.json()).code).toBe('showdown_webhook_payload_too_large');
    expect(mocks.ingestShowdownDelivery).not.toHaveBeenCalled();
  });

  it('returns 503 when SHOWDOWN_WEBHOOK_SECRET is not configured', async () => {
    mocks.readShowdownWebhookSecret.mockReturnValue(null);
    const res = await POST(makeSignedRequest(VALID_BODY));
    const json = await res.json();
    expect(res.status).toBe(503);
    expect(json.code).toBe('showdown_not_configured');
  });

  it('returns 413 when payload exceeds 1 MiB', async () => {
    const oversized = 'x'.repeat(1024 * 1024 + 10);
    const res = await POST(makeSignedRequest(oversized));
    const json = await res.json();
    expect(res.status).toBe(413);
    expect(json.code).toBe('showdown_webhook_payload_too_large');
    expect(mocks.ingestShowdownDelivery).not.toHaveBeenCalled();
  });

  it('returns 401 showdown_webhook_signature on invalid HMAC signature', async () => {
    const res = await POST(makeSignedRequest(VALID_BODY, { signature: 'sha256=' + '0'.repeat(64) }));
    const json = await res.json();
    expect(res.status).toBe(401);
    expect(json.code).toBe('showdown_webhook_signature');
    expect(mocks.ingestShowdownDelivery).not.toHaveBeenCalled();
  });

  it('returns 401 showdown_webhook_stale when timestamp is older than 10 minutes', async () => {
    const staleTs = Math.floor(Date.now() / 1000) - 900;
    const res = await POST(makeSignedRequest(VALID_BODY, { timestamp: staleTs }));
    const json = await res.json();
    expect(res.status).toBe(401);
    expect(json.code).toBe('showdown_webhook_stale');
    expect(mocks.ingestShowdownDelivery).not.toHaveBeenCalled();
  });

  it('returns 400 showdown_battle_webhook_invalid on malformed JSON or schema', async () => {
    const badJsonRes = await POST(makeSignedRequest('{not-json'));
    expect(badJsonRes.status).toBe(400);
    expect((await badJsonRes.json()).code).toBe('showdown_battle_webhook_invalid');

    const badSchemaRes = await POST(makeSignedRequest(JSON.stringify({ battleId: 'ok' })));
    expect(badSchemaRes.status).toBe(400);
    expect((await badSchemaRes.json()).code).toBe('showdown_battle_webhook_invalid');
  });

  it('passes the format version token the bridge recorded at battle start through to ingest', async () => {
    const body = JSON.stringify({ ...JSON.parse(VALID_BODY), formatVersion: '0123456789abcdef' });
    const res = await POST(makeSignedRequest(body));
    expect(res.status).toBe(200);
    expect(mocks.ingestShowdownDelivery).toHaveBeenCalledWith(expect.objectContaining({ formatVersion: '0123456789abcdef' }));
  });

  it('returns 400 showdown_battle_webhook_invalid for a malformed format version token', async () => {
    const body = JSON.stringify({ ...JSON.parse(VALID_BODY), formatVersion: 'not a token' });
    const res = await POST(makeSignedRequest(body));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('showdown_battle_webhook_invalid');
    expect(mocks.ingestShowdownDelivery).not.toHaveBeenCalled();
  });

  it('returns 200 with ingest outcome on a validly signed webhook', async () => {
    const res = await POST(makeSignedRequest(VALID_BODY));
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data).toMatchObject({
      battleId: 'battle-plcgen9ouv1-42',
      status: 'recorded',
      duplicate: false,
      matchId: 'match-1',
      gameId: 'game-1',
    });
    expect(mocks.ingestShowdownDelivery).toHaveBeenCalledTimes(1);
  });
});
