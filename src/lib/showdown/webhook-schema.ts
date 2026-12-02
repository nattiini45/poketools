import { z } from 'zod';

export const SHOWDOWN_WEBHOOK_MAX_BODY_BYTES = 1024 * 1024; // 1 MiB
const SHOWDOWN_LOG_MAX_CHARS = 950_000;

export const showdownBattleWebhookSchema = z.object({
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

export type ShowdownBattleWebhookPayload = z.infer<typeof showdownBattleWebhookSchema>;
