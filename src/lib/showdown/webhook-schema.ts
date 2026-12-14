import { z } from 'zod';

export const SHOWDOWN_WEBHOOK_MAX_BODY_BYTES = 1024 * 1024; // 1 MiB
const SHOWDOWN_LOG_MAX_CHARS = 950_000;

const showdownBattleWebhookObject = z.object({
  battleId: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[a-z0-9-]+$/i, 'Invalid battleId'),
  formatId: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[a-z0-9]+$/i, 'Invalid formatId'),
  formatVersion: z
    .string()
    .trim()
    .regex(/^[a-f0-9]{8,64}$/, 'Invalid formatVersion')
    .optional(),
  p1: z.string().trim().min(1).max(64),
  p2: z.string().trim().min(1).max(64),
  winner: z.string().trim().max(64).nullable().optional(),
  endedAt: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid endedAt timestamp'),
  log: z.string().min(1).max(SHOWDOWN_LOG_MAX_CHARS),
  rated: z.boolean().optional().default(false),
  challenge: z.boolean().optional().default(false),
});

/**
 * Normalizes the plugin contract of docs/showdown/README.md (`players: [p1, p2]`, `endedAt` in Unix seconds)
 * to the internal shape; a body already carrying `p1`/`p2` and an ISO `endedAt` passes through unchanged.
 */
function normalizeWebhookBody(body: unknown): unknown {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return body;
  const input = body as Record<string, unknown>;
  const out: Record<string, unknown> = { ...input };
  if (Array.isArray(input.players) && input.p1 === undefined && input.p2 === undefined) {
    if (input.players.length !== 2) return { ...out, p1: undefined, p2: undefined };
    out.p1 = input.players[0];
    out.p2 = input.players[1];
    delete out.players;
  }
  if (typeof input.endedAt === 'number' && Number.isSafeInteger(input.endedAt) && input.endedAt > 0) {
    out.endedAt = new Date(input.endedAt * 1000).toISOString();
  }
  if (input.winner === '') out.winner = null;
  return out;
}

export const showdownBattleWebhookSchema = z.preprocess(normalizeWebhookBody, showdownBattleWebhookObject);

export type ShowdownBattleWebhookPayload = z.infer<typeof showdownBattleWebhookSchema>;
