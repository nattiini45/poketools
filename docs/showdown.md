# Showdown Module

> Module doc for `src/lib/showdown/`. Architecture and rollout runbook: [Showdown integration](./showdown/README.md).

## Overview

The Showdown module owns PokéTools' integration with a self-hosted Pokémon Showdown server (subdomain deployment framed by `/showdown`):
- URL normalization and `ENABLE_SHOWDOWN` feature-flag gating (client-safe).
- RSA-SHA256 login assertion signing (`POST /api/showdown/assertion`) so logged-in PokéTools players sign into Showdown automatically with their linked `ps_username` (with active `ps_username` collision refusal).
- Constant-time service authentication (`Authorization: Bearer SHOWDOWN_SYNC_SECRET` and HMAC-SHA256 `X-PLC-Timestamp` + `X-PLC-Signature` with `SHOWDOWN_WEBHOOK_SECRET`).
- Live staff export (`GET /api/showdown/staff`) synced by the server's `plc-bridge` plugin.
- Live format export (`GET /api/showdown/formats`) consumed by the Showdown server's format sync script (`sync-plc-formats.mjs` in `poketools-showdown-server`): per live league a season format `[PLC] <league>` and a pool format `[PLC] <league> Pool`, per live standalone tournament `[PLC] <ruleset> vN`.
- Battle-result webhook ingestion (`POST /api/showdown/battle-result`) backed by `showdown_battles`, the `showdown.battle` state machine, draft/EPB roster checks, and the `/admin/showdown` admin inbox (`retry` and `assign`).
- Replay viewing: a recorded game links to the replay viewer on the Showdown host (`<NEXT_PUBLIC_SHOWDOWN_URL>/replay/<battleId>`), which reads the public log from `GET /api/showdown/battles/[battleId]/log` ([spec](./showdown/README.md#replay-viewer)).

## File Structure

```
src/lib/showdown/
├── assertion.ts        # Pure RSA-SHA256 assertion signer, parseChallstr, toShowdownId, validateShowdownUsername
├── auth.ts             # Constant-time Bearer token & HMAC-SHA256 webhook signature verification
├── battle-state.ts     # Client-safe showdown.battle state machine (received -> recorded/unmatched/ambiguous/roster_violation/failed)
├── config.ts           # Server env readers for assertion, sync secret, and webhook secret
├── formats.ts          # Live leagues + pinned rulesets -> PS plc-formats.json payload (league names only, no ids or player data)
├── ingest.ts           # Battle webhook ingest, open-match auto-matching, draft/EPB roster check, admin assign
├── public-url.ts       # Client-safe URL normalization and ENABLE_SHOWDOWN gate
├── staff.ts            # PokéTools role -> PS globalAuth rank mapper (~ / @ / %, skipping collisions)
├── read-capped-body.ts # Streams a request body and stops past a byte cap (webhook 1 MiB limit)
├── replay-embed.ts     # Client-safe player source for match pages and /replays (derived from replay_url)
├── replay-link.ts      # Client-safe replay viewer URL and replayLinkHref (never a showdown:// link)
├── replay-log.ts       # Public replay of a recorded battle (log without chat/joins), for the viewer
└── webhook-schema.ts   # Zod schema and 1 MiB body limit for POST /api/showdown/battle-result

src/lib/supabase/queries/
└── showdown-battles.ts # Service-role queries and state-machine-guarded transitions for showdown_battles

src/app/
├── (player)/showdown/page.tsx                              # Authenticated /showdown iframe host
├── admin/showdown/{page.tsx,ShowdownBattlesInbox.tsx}      # Site-admin Showdown battle inbox
└── api/
    ├── showdown/
    │   ├── assertion/route.ts                              # POST/OPTIONS RSA-SHA256 SSO assertion
    │   ├── staff/route.ts                                  # GET Bearer-authenticated staff list
    │   ├── formats/route.ts                                # GET Bearer-authenticated [PLC] formats
    │   ├── battle-result/route.ts                          # POST HMAC-signed battle-end webhook
    │   └── battles/[battleId]/log/route.ts                 # GET public log of a recorded battle (replay viewer)
    └── admin/showdown/battles/
        ├── route.ts                                        # GET paged admin inbox
        └── [battleId]/{retry,assign}/route.ts              # POST admin retry & match assignment
```

## Core Functions/Classes

- `normalizeShowdownUrl(raw)` / `getShowdownPublicUrl()` (`public-url.ts`) — validates `http:`/`https:` origin and enforces `NEXT_PUBLIC_ENABLE_SHOWDOWN=true`.
- `signShowdownAssertion(...)` / `parseChallstr(...)` / `toShowdownId(...)` (`assertion.ts`) — signs PS `validateToken`-compatible RSA-SHA256 assertions (`;name,1,userid,ts,addr;sig`).
- `verifyBearerSecret(...)` / `verifyShowdownWebhookSignature(...)` (`auth.ts`) — timing-safe Bearer and `±10m` HMAC-SHA256 verification.
- `buildShowdownStaffList(...)` (`staff.ts`) — maps superadmin (`~`), site admin (`@`), and resource admin (`%`), excluding inactive/invalid/colliding usernames.
- `buildShowdownFormatsExport(...)` / `loadShowdownFormatsExport()` (`formats.ts`) — builds the PS format entries from `listLiveShowdownFormatSources()` via `toShowdownFormatEntry` (`src/lib/pkmn/showdown-challenge.ts`). Each entry carries `plcKind`: `season` (`[PLC] <league>`), `pool` (`[PLC] <league> Pool`) or `ruleset` (`[PLC] <ruleset> vN` for a standalone tournament). A league's season and pool formats carry the same rules: its pinned ruleset narrowed to the league's pool (every stage species of an Evolution Point Buy list or the draft pool entries; a league without a pool keeps the ruleset as is). A league's formats use the pin of its current live stage (an active stage before an upcoming one, then the lowest stage order); the season pin applies only when no live stage pins a ruleset. A format id that two sources produce is left out of the export and answered `format_ambiguous` on ingest. Each entry also carries `plcVersion`, an opaque digest of the ruleset version it was built from (`showdownFormatVersionToken`): a league's format keeps its name when its pin changes, so the token is what tells a battle under the previous pin apart.
- `showdownReplayViewerUrl(battleId)` / `replayLinkHref(replayUrl)` (`replay-link.ts`) — the viewer URL a recorded game stores, and the `href` every replay link renders (`showdown://<battleId>` becomes the viewer URL, or no link without a Showdown host; only http(s) links pass).
- `replayEmbedSource(replayUrl, showdownOrigin)` / `replayEmbedUrl(source, theme, showdownOrigin)` / `readReplayEmbedMessage(data)` (`replay-embed.ts`) — what the on-page player plays for a stored `replay_url`, derived at render time with no row rewrite: our viewer URL or `showdown://<battleId>` plays from our log, a public replay.pokemonshowdown.com URL or bare id plays through `/replay/ps/<id>`, a private PS replay (`-<password>pw`) is `private` and never framed, anything else has no player. `readReplayEmbedMessage` reads the height and error messages the viewer posts; the player checks their origin and source window.
- `loadPublicShowdownReplay(battleId)` / `publicReplayLog(rawLog)` (`replay-log.ts`) — a `recorded` battle whose game still exists, in the replay JSON shape, with chat, join, leave and rename lines removed; anything else is null.
- `showdownBattleMachine` (`battle-state.ts`) — explicit state machine registered in `src/lib/state-machine/registry.ts` (see [State Machines](./state-machines.md)).
- `ingestShowdownDelivery(...)` / `ingestShowdownBattle(...)` / `evaluateShowdownBattle(...)` / `assignShowdownBattleToMatch(...)` (`ingest.ts`) — pool-format battles are dropped before anything is stored (`ignored: 'pool_format'`); otherwise idempotent ingest on `battle_id`, auto-match on a single open match of the format's league in a live stage that plays the format's version (season format) or of a tournament or native phase pinning the format (ruleset format), draft/EPB roster validation, and game recording through `recordGameResult` / `recordAdminPhaseReplay` (landing in `submitted` with the 24 h auto-confirm window; no upload to `replay.pokemonshowdown.com`).

## Data Flows

1. **SSO login:** Player opens `/showdown` → iframe loads self-hosted PS client → PS server emits `|challstr|` → client sends credentialed `POST /api/showdown/assertion` → PokéTools verifies live `requirePlayer()`, strict `Origin === SHOWDOWN_CLIENT_ORIGIN`, rate limit (30 / 10 min), and no `ps_username` collision → returns signed assertion → PS verifies with public key.
2. **Staff & format sync:** PS server `plc-bridge` polls `GET /api/showdown/staff` every 10 min (`SHOWDOWN_SYNC_SECRET`) and reconciles `Users.globalAuth`. systemd timer runs `sync-plc-formats.mjs` against `GET /api/showdown/formats`, validates every entry with PS `TeamValidator`, and swaps `config/plc-formats.json`.
3. **Battle-result webhook:** PS `plc-bridge` hooks `onBattleEnd` for `[PLC]` (`plc*`) battles between two logged-in users, skipping pool formats (`plcKind: 'pool'`), writes to an on-disk retry outbox (`logs/plc-outbox/`), and POSTs signed JSON to `/api/showdown/battle-result` → `ingestShowdownBattle` inserts `showdown_battles` (`received`), parses log via `bindReplay`, matches pinned ruleset + players + single open match, checks draft/EPB rosters, and writes the game via the standard pipeline. The bridge records the format's `plcVersion` when the battle is created and sends it as `formatVersion`; ingest stores it in `payload_meta.format_version` and parks a battle whose token is not the format's current version as `unmatched` with `format_version_stale` (the server had not synced the new pin yet). A battle without a token (an older bridge, or a battle already running when the bridge was deployed) is parked as `unmatched` with `format_version_missing`: its ruleset version is unknown, so it is never matched against the current pin. Unresolved battles appear in `/admin/showdown` for admin `retry` or `assign`.

## Dependencies

- **External Libraries**: Node `node:crypto`, `zod`.
- **Internal Modules**: [Feature Flags](./feature-flags.md), [PKMN](./pkmn.md), [Match](./match.md), [League Phase](./league-phase.md), [State Machine](./state-machine.md), [Ruleset Studio](./ruleset-studio.md), [Audit](./audit.md).

## API Routes

| Route | Auth | Purpose |
|---|---|---|
| `POST /api/showdown/assertion` (+ `OPTIONS`) | Live `requirePlayer()` + strict `Origin` CORS | Sign RSA-SHA256 PS login assertion |
| `GET` / `PUT /api/showdown/background` (+ `OPTIONS`) | Live `requirePlayer()` + strict `Origin` CORS with credentials; reads 60 / 10 min, writes 30 / min per player | The player's background: read the stored and resolved one, save a change from the client ([Backgrounds](./backgrounds.md)) |
| `GET /api/showdown/staff` | `Bearer SHOWDOWN_SYNC_SECRET` | Export active staff ranks (`~`, `@`, `%`) |
| `GET /api/showdown/formats` | `Bearer SHOWDOWN_SYNC_SECRET` | Export `[PLC]` formats for pinned live competitions |
| `POST /api/showdown/battle-result` | HMAC-SHA256 (`SHOWDOWN_WEBHOOK_SECRET`, `±10m`) | Idempotent battle-end ingest (1 MiB cap) |
| `GET /api/showdown/battles/[battleId]/log` | Public (CORS: Showdown host, no credentials; 60/min per IP) | Log of a recorded battle for the replay viewer; CDN-cached |
| `GET /api/admin/showdown/battles` | Live `requireAdmin()` | Paged Showdown battle inbox (omits `raw_log`) |
| `POST /api/admin/showdown/battles/[battleId]/retry` | Live `requireAdmin()` | Reset unresolved/failed battle to `received` and re-evaluate |
| `POST /api/admin/showdown/battles/[battleId]/assign` | Live `requireAnyAdmin()` + target match scope | Assign unresolved battle to a specific match |

## Testing

- `src/lib/showdown/__tests__/public-url.test.ts` — URL validation and feature-flag gating.
- `src/lib/showdown/__tests__/assertion.test.ts` — RSA-SHA256 signer + ported PS `validateToken` fixture.
- `src/lib/showdown/__tests__/staff.test.ts` — role ranking and collision filtering.
- `src/lib/showdown/__tests__/ingest.test.ts` — `recorded` (legacy & phase), `duplicate`, `unmatched`, `ambiguous`, `roster_violation`, `failed`; the stored replay viewer URL.
- `src/lib/showdown/__tests__/replay-embed.test.ts` — player sources from stored URLs (ours, `showdown://`, PS URL or id, private), embed URL, viewer message whitelist.
- `src/lib/showdown/__tests__/replay-link.test.ts` — viewer URL, battle id whitelist, `showdown://` mapping, no script or unknown links.
- `src/lib/showdown/__tests__/replay-log.test.ts` — only recorded games with a game are public; chat and joins removed.
- `src/app/api/showdown/battles/[battleId]/log/__tests__/route.test.ts` — CORS, cache headers, 400/404/429/503, safe 500.
- `src/app/api/showdown/assertion/__tests__/route.test.ts` — CORS, live auth, suspension, collision, rate limit.
- `src/app/api/showdown/background/__tests__/route.test.ts` — exact-origin CORS with credentials, live auth, rate limits, 503 when off, PUT validation and tag expiry.
- `src/app/api/showdown/staff/__tests__/route.test.ts` — Bearer auth + `expectNoPrivatePlayerData`.
- `src/lib/showdown/__tests__/formats.test.ts` — season/pool naming, pool envelopes, live-stage pin rule, id collisions.
- `src/app/api/showdown/formats/__tests__/route.test.ts` — Bearer auth + zero UUID leakage.
- `src/app/api/showdown/battle-result/__tests__/route.test.ts` — HMAC, timestamp skew, 1 MiB cap, schema validation, pool formats ignored.
- `src/app/api/admin/showdown/battles/__tests__/routes.test.ts` — admin inbox, retry, assign, resource-admin scope, state-machine guards.
- `src/app/(player)/showdown/__tests__/page.test.tsx` — iframe rendering and missing-username prompt.

## Related Modules

- [Showdown integration spec](./showdown/README.md)
- [State Machines](./state-machines.md)
- [Replays](./replays.md)
- [Feature Flags](./feature-flags.md)
