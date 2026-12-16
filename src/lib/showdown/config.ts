import 'server-only';

import {
  readEnv,
  showdownAssertionEnvSchema,
  showdownSyncEnvSchema,
  showdownWebhookEnvSchema,
} from '@/lib/env';
import { normalizePemKey } from './assertion';
import { isShowdownEnabled, normalizeShowdownUrl } from './public-url';

export interface ShowdownAssertionConfig {
  privateKeyPem: string;
  keyId: number;
  clientOrigin: string;
  serverHost: string;
}

/**
 * Read and validate the Showdown login-assertion server config.
 * Returns `null` when the feature flag is off or required variables are unset (feature not configured on this deployment).
 */
export function readShowdownAssertionConfig(): ShowdownAssertionConfig | null {
  if (!isShowdownEnabled()) return null;
  const env = readEnv(showdownAssertionEnvSchema);
  if (!env.SHOWDOWN_ASSERTION_PRIVATE_KEY || !env.SHOWDOWN_CLIENT_ORIGIN) return null;

  const clientOrigin = normalizeShowdownUrl(env.SHOWDOWN_CLIENT_ORIGIN);
  if (!clientOrigin) return null;

  const keyIdRaw = env.SHOWDOWN_ASSERTION_KEY_ID ?? '101';
  if (!/^\d+$/.test(keyIdRaw)) return null;
  const keyId = Number.parseInt(keyIdRaw, 10);
  if (!Number.isSafeInteger(keyId) || keyId <= 0) return null;

  const serverHost = (env.SHOWDOWN_SERVER_HOST ?? new URL(clientOrigin).hostname).trim().toLowerCase();
  if (!serverHost) return null;

  return {
    privateKeyPem: normalizePemKey(env.SHOWDOWN_ASSERTION_PRIVATE_KEY),
    keyId,
    clientOrigin,
    serverHost,
  };
}

/**
 * The Showdown client's origin (`SHOWDOWN_CLIENT_ORIGIN`) for credentialed client reads that need no signing key, such
 * as the background (`GET /api/showdown/background`). Null when the feature flag is off or the origin is unset.
 */
export function readShowdownClientOrigin(): string | null {
  if (!isShowdownEnabled()) return null;
  const env = readEnv(showdownAssertionEnvSchema);
  if (!env.SHOWDOWN_CLIENT_ORIGIN) return null;
  return normalizeShowdownUrl(env.SHOWDOWN_CLIENT_ORIGIN) || null;
}

/** Return the configured sync bearer secret, or null when unset. */
export function readShowdownSyncSecret(): string | null {
  if (!isShowdownEnabled()) return null;
  const env = readEnv(showdownSyncEnvSchema);
  return env.SHOWDOWN_SYNC_SECRET ?? null;
}

/** Return the configured webhook HMAC secret, or null when unset. */
export function readShowdownWebhookSecret(): string | null {
  if (!isShowdownEnabled()) return null;
  const env = readEnv(showdownWebhookEnvSchema);
  return env.SHOWDOWN_WEBHOOK_SECRET ?? null;
}
