/**
 * Client-safe helpers for the self-hosted Pokémon Showdown URL and feature gate.
 *
 * Reads only `NEXT_PUBLIC_ENABLE_SHOWDOWN` and `NEXT_PUBLIC_SHOWDOWN_URL` so both
 * server components and client components agree on whether Showdown is enabled.
 */

/** Validate an http(s) Showdown client URL and return its origin without a trailing slash, or null. */
export function normalizeShowdownUrl(raw: string | undefined | null): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/** Whether the deployment turned the Showdown integration on (`NEXT_PUBLIC_ENABLE_SHOWDOWN=true`). */
export function isShowdownEnabled(): boolean {
  return process.env.NEXT_PUBLIC_ENABLE_SHOWDOWN === 'true';
}

/**
 * Return the configured Showdown origin when both `NEXT_PUBLIC_ENABLE_SHOWDOWN=true`
 * and a valid `NEXT_PUBLIC_SHOWDOWN_URL` are set; otherwise null.
 */
export function getShowdownPublicUrl(
  enabled: boolean = process.env.NEXT_PUBLIC_ENABLE_SHOWDOWN === 'true',
  rawUrl: string | undefined = process.env.NEXT_PUBLIC_SHOWDOWN_URL,
): string | null {
  if (!enabled) return null;
  return normalizeShowdownUrl(rawUrl);
}
