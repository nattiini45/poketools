# Showdown Module

> Module doc for `src/lib/showdown/`. Architecture and rollout runbook: [Showdown integration](./showdown/README.md).

## Overview

The Showdown module owns PokéTools' integration with a self-hosted Pokémon Showdown server (subdomain deployment framed by `/showdown`):
- URL normalization and `ENABLE_SHOWDOWN` feature-flag gating (client-safe).
- RSA-SHA256 login assertion signing (`POST /api/showdown/assertion`) so logged-in PokéTools players sign into Showdown automatically with their linked `ps_username` (with active `ps_username` collision refusal).
- Constant-time service authentication (`Authorization: Bearer SHOWDOWN_SYNC_SECRET` and HMAC-SHA256 `X-PLC-Timestamp` + `X-PLC-Signature` with `SHOWDOWN_WEBHOOK_SECRET`).
- Live staff export (`GET /api/showdown/staff`) synced by the server's `plc-bridge` plugin.
- Live pinned ruleset format export (`GET /api/showdown/formats`) consumed by the Showdown server's format sync script (`sync-plc-formats.mjs` in `poketools-showdown-server`).
- Battle-result webhook ingestion (`POST /api/showdown/battle-result`) backed by `showdown_battles`, the `showdown.battle` state machine, draft/EPB roster checks, and the `/admin/showdown` admin inbox (`retry` and `assign`).

## File Structure

```
src/lib/showdown/
├── assertion.ts        # Pure RSA-SHA256 assertion signer, parseChallstr, toShowdownId, validateShowdownUsername
├── auth.ts             # Constant-time Bearer token & HMAC-SHA256 webhook signature verification
├── battle-state.ts     # Client-safe showdown.battle state machine (received -> recorded/unmatched/ambiguous/roster_violation/failed)
├── config.ts           # Server env readers for assertion, sync secret, and webhook secret
├── formats.ts          # Pinned live ruleset versions -> PS plc-formats.json payload (no league/player data)
├── ingest.ts           # Battle webhook ingest, open-match auto-matching, draft/EPB roster check, admin assign
├── public-url.ts       # Client-safe URL normalization and ENABLE_SHOWDOWN gate
├── staff.ts            # PokéTools role -> PS globalAuth rank mapper (~ / @ / %, skipping collisions)
├── read-capped-body.ts # Streams a request body and stops past a byte cap (webhook 1 MiB limit)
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
    │   └── battle-result/route.ts                          # POST HMAC-signed battle-end webhook
    └── admin/showdown/battles/
        ├── route.ts                                        # GET paged admin inbox
        └── [battleId]/{retry,assign}/route.ts              # POST admin retry & match assignment
```

## Core Functions/Classes

- `normalizeShowdownUrl(raw)` / `getShowdownPublicUrl()` (`public-url.ts`) — validates `http:`/`https:` origin and enforces `NEXT_PUBLIC_ENABLE_SHOWDOWN=true`.
- `signShowdownAssertion(...)` / `parseChallstr(...)` / `toShowdownId(...)` (`assertion.ts`) — signs PS `validateToken`-compatible RSA-SHA256 assertions (`;name,1,userid,ts,addr;sig`).
- `verifyBearerSecret(...)` / `verifyShowdownWebhookSignature(...)` (`auth.ts`) — timing-safe Bearer and `±10m` HMAC-SHA256 verification.
- `buildShowdownStaffList(...)` (`staff.ts`) — maps superadmin (`~`), site admin (`@`), and resource admin (`%`), excluding inactive/invalid/colliding usernames.
- `buildShowdownFormatsExport(...)` (`formats.ts`) — converts pinned live `ruleset_definition_versions` to PS format entries via `toShowdownFormatEntry` (`src/lib/pkmn/showdown-challenge.ts`).
- `showdownBattleMachine` (`battle-state.ts`) — explicit state machine registered in `src/lib/state-machine/registry.ts` (see [State Machines](./state-machines.md)).
- `ingestShowdownBattle(...)` / `evaluateShowdownBattle(...)` / `assignShowdownBattleToMatch(...)` (`ingest.ts`) — idempotent ingest on `battle_id`, auto-match on a single open tournament or native phase match pinning the format, draft/EPB roster validation, and game recording through `recordGameResult` / `recordAdminPhaseReplay` (landing in `submitted` with the 24 h auto-confirm window; no upload to `replay.pokemonshowdown.com`).

## Data Flows

1. **SSO login:** Player opens `/showdown` → iframe loads self-hosted PS client → PS server emits `|challstr|` → client sends credentialed `POST /api/showdown/assertion` → PokéTools verifies live `requirePlayer()`, strict `Origin === SHOWDOWN_CLIENT_ORIGIN`, rate limit (30 / 10 min), and no `ps_username` collision → returns signed assertion → PS verifies with public key.
2. **Staff & format sync:** PS server `plc-bridge` polls `GET /api/showdown/staff` every 10 min (`SHOWDOWN_SYNC_SECRET`) and reconciles `Users.globalAuth`. systemd timer runs `sync-plc-formats.mjs` against `GET /api/showdown/formats`, validates every entry with PS `TeamValidator`, and swaps `config/plc-formats.json`.
3. **Battle-result webhook:** PS `plc-bridge` hooks `onBattleEnd` for `[PLC]` (`plc*`) battles between two logged-in users, writes to an on-disk retry outbox (`logs/plc-outbox/`), and POSTs signed JSON to `/api/showdown/battle-result` → `ingestShowdownBattle` inserts `showdown_battles` (`received`), parses log via `bindReplay`, matches pinned ruleset + players + single open match, checks draft/EPB rosters, and writes the game via the standard pipeline. Unresolved battles appear in `/admin/showdown` for admin `retry` or `assign`.

## Dependencies

- **External Libraries**: Node `node:crypto`, `zod`.
- **Internal Modules**: [Feature Flags](./feature-flags.md), [PKMN](./pkmn.md), [Match](./match.md), [League Phase](./league-phase.md), [State Machine](./state-machine.md), [Ruleset Studio](./ruleset-studio.md), [Audit](./audit.md).

## API Routes

| Route | Auth | Purpose |
|---|---|---|
| `POST /api/showdown/assertion` (+ `OPTIONS`) | Live `requirePlayer()` + strict `Origin` CORS | Sign RSA-SHA256 PS login assertion |
| `GET /api/showdown/staff` | `Bearer SHOWDOWN_SYNC_SECRET` | Export active staff ranks (`~`, `@`, `%`) |
| `GET /api/showdown/formats` | `Bearer SHOWDOWN_SYNC_SECRET` | Export `[PLC]` formats for pinned live competitions |
| `POST /api/showdown/battle-result` | HMAC-SHA256 (`SHOWDOWN_WEBHOOK_SECRET`, `±10m`) | Idempotent battle-end ingest (1 MiB cap) |
| `GET /api/admin/showdown/battles` | Live `requireAdmin()` | Paged Showdown battle inbox (omits `raw_log`) |
| `POST /api/admin/showdown/battles/[battleId]/retry` | Live `requireAdmin()` | Reset unresolved/failed battle to `received` and re-evaluate |
| `POST /api/admin/showdown/battles/[battleId]/assign` | Live `requireAnyAdmin()` + target match scope | Assign unresolved battle to a specific match |

## Testing

- `src/lib/showdown/__tests__/public-url.test.ts` — URL validation and feature-flag gating.
- `src/lib/showdown/__tests__/assertion.test.ts` — RSA-SHA256 signer + ported PS `validateToken` fixture.
- `src/lib/showdown/__tests__/staff.test.ts` — role ranking and collision filtering.
- `src/lib/showdown/__tests__/ingest.test.ts` — `recorded` (legacy & phase), `duplicate`, `unmatched`, `ambiguous`, `roster_violation`, `failed`.
- `src/app/api/showdown/assertion/__tests__/route.test.ts` — CORS, live auth, suspension, collision, rate limit.
- `src/app/api/showdown/staff/__tests__/route.test.ts` — Bearer auth + `expectNoPrivatePlayerData`.
- `src/app/api/showdown/formats/__tests__/route.test.ts` — Bearer auth + zero league/UUID leakage.
- `src/app/api/showdown/battle-result/__tests__/route.test.ts` — HMAC, timestamp skew, 1 MiB cap, schema validation.
- `src/app/api/admin/showdown/battles/__tests__/routes.test.ts` — admin inbox, retry, assign, resource-admin scope, state-machine guards.
- `src/app/(player)/showdown/__tests__/page.test.tsx` — iframe rendering and missing-username prompt.

## Related Modules

- [Showdown integration spec](./showdown/README.md)
- [State Machines](./state-machines.md)
- [Replays](./replays.md)
- [Feature Flags](./feature-flags.md)
