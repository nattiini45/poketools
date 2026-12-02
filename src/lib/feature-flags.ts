/**
 * Centralized feature flags.
 *
 * Use NEXT_PUBLIC_ prefix so flags are available in both
 * server components/routes and client components.
 */

/** Soft-deprecated Kale Cabbage AI sports journalist — default disabled. */
export const ENABLE_KALE_CABBAGE = process.env.NEXT_PUBLIC_ENABLE_KALE_CABBAGE === 'true';

/**
 * Route the scouting card through the new tool-driven agent endpoint
 * (`/api/ai/agent/analyze-match`, free-text) instead of the legacy SSE route.
 * Default disabled — the legacy route stays the rollback path.
 *
 * NOTE: post-match analysis has its own flag ({@link ENABLE_AGENT_POST_MATCH})
 * so the two cards can cut over independently — flipping post-match must not
 * force scouting to free-text.
 */
export const ENABLE_AGENT_MATCH_ANALYSIS =
  process.env.NEXT_PUBLIC_AGENT_MATCH_ANALYSIS === 'true';

/**
 * Route the post-match analysis card through the agent endpoint
 * (`/api/ai/agent/analyze-match`, `post_match`). The agent persists the SAME
 * structured `MatchAnalysisContent` the cards render, so the card keeps its
 * reload-on-done flow — only the endpoint changes. Default disabled; the legacy
 * `/api/ai/match-analysis` route stays the rollback path.
 */
export const ENABLE_AGENT_POST_MATCH =
  process.env.NEXT_PUBLIC_AGENT_POST_MATCH === 'true';

/**
 * Show the Admin Assistant UI (admin nav item, drawer, `/admin/assistant`).
 * Default disabled. This only hides UI: the server switch `ADMIN_AGENT_ENABLED`
 * and the route guards are the real gate (`src/lib/ai/admin-agent/env.ts`).
 */
export const ENABLE_ADMIN_ASSISTANT =
  process.env.NEXT_PUBLIC_ENABLE_ADMIN_ASSISTANT === 'true';

/**
 * Show and register the offline shell (`public/sw.js`, docs/push.md "Service worker"). Default disabled; with it off
 * the registrar removes a worker and caches an earlier PWA-enabled build left, and Web Push (when configured)
 * registers the push-only worker instead.
 */
export const ENABLE_PWA = process.env.NEXT_PUBLIC_PWA_ENABLED === 'true';

/**
 * Show the self-hosted Pokémon Showdown integration (nav item and `/showdown` page).
 * Default disabled; also requires `NEXT_PUBLIC_SHOWDOWN_URL` to be a valid http(s) URL.
 */
export const ENABLE_SHOWDOWN = process.env.NEXT_PUBLIC_ENABLE_SHOWDOWN === 'true';
