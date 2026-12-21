# Self-hosted Pokémon Showdown integration

> Build handoff and spec. Status: the PokéTools side is built (local phases 1–3; module doc [Showdown](../showdown.md)). What is still pending is the hosted rollout: the VPS, DNS, the keys and secrets in Vercel and on the box, the deploys and the live smoke tests (the build-plan steps marked owner go). Paths in backticks exist in this repository, and the public-docs guard checks them; paths in **bold** belong to the server fork and are not in this repository. Where the built code settled a point this spec left open, the module doc and the code win. Entry point for the agent that runs the rollout: [AGENT-START.md](./AGENT-START.md). Ordered steps: [build-plan.md](./build-plan.md). Server runbook: [ops.md](./ops.md).

## Goal

Players of a PokéTools deployment play their league and tournament battles on the deployment's own Pokémon Showdown (PS) server, reached from a "Showdown" page inside PokéTools, logged in with their existing PokéTools (Discord) identity, in formats generated from the league's pinned ruleset version, and the finished battle flows back into PokéTools as a game result through the same paths a replay import uses.

For plc-toolkit.com the PS host is **showdown.plc-toolkit.com**. Every other deployment substitutes its own subdomain.

## Decisions

These were taken by the owner (PawCommit Studio) on 2026-12-02. They are fixed inputs; a build agent does not revisit them.

| ID | Decision | Consequence for the build |
|---|---|---|
| D1 | Host the PS server on its **own small VPS** (2 shared vCPU, 2 GB RAM, 60 GB SSD class), never on the forge/CI box. | Measured need for at most 6 parallel battles is about 300 to 400 MB RAM with every subprocess pool trimmed to 1, negligible CPU, about 220 MB disk. The client is **built off the box** (CI or a dev machine) and only artifacts are shipped, because 2 GB is tight for a client build. |
| D2 | **Full account integration**: the Discord login of PokéTools logs the player into PS. | A PokéTools endpoint behind the live guards signs PS login assertions with our own RSA key for the player's Showdown name; the PS server trusts our public key; the client's `getassertion` call goes to our endpoint; PS staff ranks derive from PokéTools roles. No passwords anywhere, no loginserver of our own. |
| D3 | The modified client is AGPLv3; login gating is allowed, but the source must be offered to every user. | A **public** GitHub fork of pokemon-showdown-client with a visible "Source" link in the client UI. The server fork (MIT) may stay private. No AGPL client code enters this repository or the private companion. |
| D4 | Sprites and audio are **hotlinked from play.pokemonshowdown.com**. | The client build keeps PS main's asset URLs; nothing is self-hosted; CSP and image config allowlist that origin where needed. |
| D5 | All three phases are in scope now. | Phase 1 MVP, phase 2 same-site iframe and SSO, phase 3 automatic format export and battle-result feedback. |

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    P[plc-toolkit.com/showdown<br/>Next page, full-height iframe]
    C[PS client<br/>showdown.plc-toolkit.com]
  end
  subgraph Vercel[PokéTools on Vercel]
    A[POST /api/showdown/assertion<br/>live guard, RSA sign]
    F[GET /api/showdown/formats<br/>bearer secret]
    S[GET /api/showdown/staff<br/>bearer secret]
    W[POST /api/showdown/battle-result<br/>HMAC webhook]
    B[GET and PUT /api/showdown/background<br/>live guard, player background]
    L["GET /api/showdown/battles/[battleId]/log<br/>public battle log"]
    DB[(Supabase)]
  end
  subgraph VPS[Own VPS]
    RP[Caddy reverse proxy, TLS<br/>static client + /showdown socket]
    PS[PS server process<br/>config.js, formats, plugins]
  end
  P -- iframe --> C
  C -- HTTPS static files --> RP
  C -- WebSocket / SockJS --> RP --> PS
  C -- getassertion with session cookie --> A
  C -- background with session cookie --> B
  C -- replay viewer, no credentials --> L
  C -- sprites, audio --> PSMain[play.pokemonshowdown.com]
  PS -- deploy-time pull --> F
  PS -- periodic pull --> S
  PS -- battle end --> W
  A & F & S & W & B & L --> DB
```

Why this shape (evidence in the doability study, summarised):

- **No Vercel rewrite of the socket.** A rewrite to an external origin is an HTTP request/response proxy; it does not upgrade WebSockets, and SockJS long-polling through it would turn every poll into a metered request. The client therefore connects directly to showdown.plc-toolkit.com; PokéTools only frames it.
- **Iframe of a same-site subdomain.** plc-toolkit.com and showdown.plc-toolkit.com share a registrable domain, so they are same-site: the PokéTools session cookie (SameSite=Lax) is sent on the client's credentialed `fetch` to plc-toolkit.com, which is what makes the assertion bridge work without third-party cookies.
- **PS stays an untouched product boundary.** PokéTools never talks to the PS process over its socket. The PS server pulls formats and staff lists from PokéTools and pushes finished battles to it, each over an authenticated HTTPS endpoint.

## Repositories

| Repository | Visibility | Licence | Holds |
|---|---|---|---|
| Server fork of smogon/pokemon-showdown | private (allowed) | MIT | `config/config.js` (no secrets: the public key only), the **plc** formats section loader, the **plc** mod, the chat plugin **plc-bridge** (battle-end webhook, staff sync), deploy scripts. Secrets live in an env file on the VPS. |
| Client fork of smogon/pokemon-showdown-client | **public** (required by AGPLv3) | AGPLv3 | `config/config.js` pointing at showdown.plc-toolkit.com, the `getassertion` patch, the auto-login patch, the "Source" link, CI that builds the static artifact. |
| nattiini45/poketools (this repo) | public | the repo's own | The /showdown page, nav item, CSP change, the six `/api/showdown/*` endpoints, the format generator, the result ingest, migrations, i18n, tests, docs. Never AGPL code. |
| Private companion | private | — | Nothing Showdown-specific. Generated formats are never committed anywhere public (see [Export generator](#export-generator)). |

Upstream baselines checked for this spec (2026-12-02): server `fa76963dc18f29769c412915476caec2864aff5a`, client `815e2eb90fc6b31e3993a6a4018ddcb0763c84a5`. Line numbers below refer to those commits; re-check them before patching.

## Login assertion bridge

### How PS verifies a login (upstream, verified)

1. On connect the server sends `|challstr|<keyid>|<challenge>`, where `keyid` is `Config.loginserverpublickeyid` and `challenge` is 128 random bytes in hex (server `server/users.ts` around line 1674).
2. The client asks its loginserver for an assertion: new client `PSLoginServer.rawQuery('getassertion', { userid, challstr })` (client `play.pokemonshowdown.com/src/client-main.ts` line 742, request built in `play.pokemonshowdown.com/src/client-connection.ts` lines 452-470, URL `/~~<serverid>/action.php`); old client posts `act=getassertion` to `getActionPHP()` (`play.pokemonshowdown.com/src/oldclient/client.js` lines 219-227 and 291-297).
3. The client sends `/trn <name>,0,<assertion>`. The server's `validateToken` (`server/users.ts` lines 642-715) splits the assertion at the first `;` into data and signature, splits data on `,` into `challenge, userid, userType, date, hostname`, and rejects when: fewer than 5 fields; `hostname` not in `Config.legalhosts` (when set); `userid` differs from the requested name's id; `challenge` differs from the connection's; `|date - now| > Config.tokenexpiry` (default 25 h); or the signature fails `crypto.createVerify(Config.loginserverkeyalgo).verify(Config.loginserverpublickey, sig, 'hex')` (`server/verifier.ts`).
4. `userType` sets the session: `1` unregistered, `2` registered, `3` sysop (with `Config.backdoor` it grants console rights), `4` autoconfirmed, `5` locked, `6` semilocked (`server/users.ts` around line 830). Upstream's loginserver builds data as `<userid>,<userType>,<unix seconds>,<serverHost>` and prefixes the challenge (client `api/src/user.ts` `getAssertion`, lines 225-345). The assertion PS main returns for errors starts with `;` (`;;message` shows the message).

### Keys

- One RSA key pair, 2048 bit, generated once on the owner's machine (`openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048`). PKCS#8 PEM private key, SPKI PEM public key.
- Algorithm `RSA-SHA1`: that is what `exports.loginserverkeyalgo` names upstream and what the client-side tooling expects. PS's verifier calls `crypto.createVerify(Config.loginserverkeyalgo)`, so `RSA-SHA256` also works if the server config names it; the build uses **RSA-SHA256** on both ends (no SHA-1 signatures) and records that choice in the server config comment. Signature encoding: lowercase hex.
- Key id: a small positive integer of our own, default **101** (upstream uses 4; any value works because our endpoint and our server agree). Rotation = new pair, new id, both ends updated in the same window; old assertions die within `tokenexpiry`.
- Private key: Vercel env **SHOWDOWN_ASSERTION_PRIVATE_KEY** (PEM, newlines as `\n`) and **SHOWDOWN_ASSERTION_KEY_ID**, read through the env schema in `src/lib/env.ts`, server-only. Public key: `exports.loginserverpublickey` in the server fork's config (public by nature, may be committed).

### Endpoint contract: POST /api/showdown/assertion

Route `src/app/api/showdown/assertion/route.ts`, signing logic in `src/lib/showdown/assertion.ts` (pure, unit-tested with a throwaway key).

- Guard: `requirePlayer()` first (live status read: a banned or suspended player gets no assertion on the next call). Rate limit with `checkRateLimit` (bucket `showdown-assertion`, e.g. 30 per 10 minutes per player).
- CORS: only origin `https://showdown.plc-toolkit.com` (from env **SHOWDOWN_CLIENT_ORIGIN**), `Access-Control-Allow-Credentials: true`, methods POST and OPTIONS. Any other Origin header: 403 without signing. This also blocks CSRF: a third-party page cannot read the response and cannot get the cookie sent cross-site.
- Request body (JSON, bounded, zod-validated): `{ challstr: string }` where challstr is `<keyid>|<hex challenge>` as the client received it (also accept `;` and `%7C` as separators, as upstream does), and optional `userid`. Reject a key id that is not ours and a challenge that is not 256 lowercase hex characters.
- Username mapping: the signed userid is always `toID(players.ps_username)` of the live player (the column exists, `ps_username` in `src/types/database.ts`). A sent `userid` that differs is refused (`code: showdown_name_mismatch`). A player with no `ps_username` gets `code: showdown_name_missing` and the client shows a link to the profile settings. A userid longer than 18 characters, starting with `guest` or without a letter is refused with its own code (mirrors upstream's checks). Two players cannot hold the same Showdown ID: `players_ps_username_showdown_id_key` (`supabase/migrations/20261202120100_players_ps_username_unique.sql`) is a unique index on the folded username (the `toID` fold: lowercase, every character outside `[a-z0-9]` removed), and a player write that would collide answers 409 `ps_username_taken`.
- userType: `2` for every player the live `requirePlayer()` guard lets through. A banned or suspended player (site admins excepted, as for every live guard) gets no assertion (403 from the guard), so `5` (locked) is never issued. Never `3`.
- Response: 200 `{ assertion: "<challenge>,<userid>,<userType>,<unix seconds>,<host>;<hex signature>" }`, where host is **SHOWDOWN_SERVER_HOST** (`showdown.plc-toolkit.com`) and matches the server's `exports.legalhosts`. Errors use `safeErrorResponse()` or a distinct `code` from a new errors catalog namespace, each logged; the English `error` text is new, so tests assert it.
- Audit: none per login (too chatty); log at info with player id and ps userid, never the assertion.

### Client patch (public client fork)

- New client: in `PSLoginServer.rawQuery` (`client-connection.ts`), when `act === 'getassertion'`, `fetch(Config.plcAssertionUrl, { method: 'POST', credentials: 'include', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({ challstr: data.challstr, userid: data.userid }) })` and return `json.assertion`, or `;;<message>` built from the error code so the stock UI shows it. Every other act (`login`, `register`, `upkeep`, ladder) returns `;;Accounts are managed by PokéTools` or null; the password and register dialogs are hidden.
- Old client: the same in `rename` (`oldclient/client.js` line 291) and `upkeep`.
- Auto-login: after `|challstr|` arrives, call the endpoint without `userid`; on success send `/trn <ps_username>,0,<assertion>`. On 401 show "Sign in to PokéTools" linking to `https://plc-toolkit.com/` with target `_top`.
- `Config.plcAssertionUrl` = `https://plc-toolkit.com/api/showdown/assertion` lives in the client's `config/config.js`; nothing deployment-specific is hard-coded in source.

### Endpoint contract: GET and PUT /api/showdown/background

Route `src/app/api/showdown/background/route.ts`. The client's background picker (**play.pokemonshowdown.com/src/plc-backgrounds.ts**) reads and saves the signed-in player's PokéTools background here, so the client and the profile show the same one. It is called like the assertion endpoint: cross-origin from `<Config.plcApiOrigin>/api/showdown/background` with the PokéTools session cookie.

- CORS allows exactly `SHOWDOWN_CLIENT_ORIGIN` with credentials, methods GET, PUT and OPTIONS. Any other origin, or none, gets 403 before the guard runs. With the integration off the route answers 503.
- The live `requirePlayer()` guard decides. `GET` (60 per 10 minutes per player) returns the stored preference, what it resolves to and the signature species; `PUT` replaces the preference with the same checks and write limit as `PUT /api/players/me/background`. Answers are never cached.
- The client treats any answer to `GET` other than a successful 200 as signed out: the choice then stays local (off or Showdown art).
- Plates are not served by this route. The client loads them from its own `Config.plcBackgroundPlatesUrl`; without it only Off and Showdown art exist.
- Deploying the client change needs the Vercel firewall bypass for this path to cover GET, PUT and OPTIONS.

Body and response shapes: [Backgrounds](../backgrounds.md#showdown-client).

### Rank mapping

PS ranks live in the server's `config/usergroups.csv` (userid to group symbol) and are applied per user on login. PokéTools is the source of truth:

| PokéTools (live) | PS group |
|---|---|
| superadmin | `&` (administrator) |
| site admin (`is_admin`) | `@` (moderator) |
| resource admin of any league or tournament | `%` (driver) |
| everyone else | none (regular user) |

Endpoint **GET /api/showdown/staff** (route `src/app/api/showdown/staff/route.ts`): `// Public: no auth required` is NOT used; it requires `Authorization: Bearer <SHOWDOWN_SYNC_SECRET>` compared in constant time, returns `{ staff: [{ userid, group }] }` for players with a ps_username and a staff role, nothing else (no player ids, no names). The server plugin **plc-bridge** pulls it every 10 minutes and on start, rewrites `config/usergroups.csv` atomically, and calls `Users.setOfflineGroup` for changed entries so a revocation applies within 10 minutes. `exports.backdoor = false` on our server. Room-level ranks are not synced.

## Iframe and CSP

- Page `src/app/(player)/showdown/page.tsx` (server component, login required with the live view gate `getLiveSessionPlayer()`; a signed-out visitor gets the sign-in prompt the player route group already uses): a full-height iframe (`src=https://showdown.plc-toolkit.com/`, `allow="autoplay; fullscreen"`, title from i18n) plus a header link "Open in new tab" (`target=_blank rel=noopener`) and a "Source of the Showdown client" link to the public fork. The host comes from **NEXT_PUBLIC_SHOWDOWN_URL**; when it is unset the page returns 404 and the nav item is hidden, so self-hosters without a PS server see nothing. Gate it additionally behind a feature flag **ENABLE_SHOWDOWN** in `src/lib/feature-flags.ts` (and its row in `docs/feature-flags.md`).
- Nav: a "Showdown" item in `src/components/shared/NavBar.tsx`, text through the `nav` namespace (en "Showdown", de "Showdown").
- CSP (`src/lib/security/csp-policy.mjs`, used by `src/proxy.ts` and `next.config.mjs`): `showdownFrameOrigin()` turns the origin of `NEXT_PUBLIC_SHOWDOWN_URL` into `frame-src 'self' <origin>` when `NEXT_PUBLIC_ENABLE_SHOWDOWN=true`. Without it neither policy has a `frame-src`, frames fall back to `default-src 'self'` and the iframe is blocked ([Security patterns](../security-patterns.md), CSP). `X-Frame-Options: DENY` in `next.config.mjs` only governs framing of PokéTools and stays.
- PS host headers (Caddy): `Content-Security-Policy: frame-ancestors https://plc-toolkit.com`, no `X-Frame-Options`. The client loads sprites and audio from play.pokemonshowdown.com, so the PS host itself needs no CSP beyond frame-ancestors unless the build agent adds one; if it does, it must allow that origin for img, media and connect.
- PokéTools `img-src` already allows `https://play.pokemonshowdown.com` and `next.config.mjs` already lists it for images; nothing else changes for D4.

## Export generator

Goal: every live league and live standalone tournament that pins a ruleset version appears in PS formats that are generated, never hand-written. A league gets two formats, a season format for official battles and a pool format for test battles; standalone tournaments get one per version they pin.

- Source of truth: published `ruleset_definition_versions` rows, read only through their frozen `resolved` rules (`src/lib/ruleset-kit/types.ts` `ResolvedRules`). Which competitions: `listLiveShowdownFormatSources` (`src/lib/supabase/queries/ruleset-definitions.ts`) reads the leagues that are not completed or archived (a league in the recycle bin is no longer in the table) and the live standalone tournaments, never from the browser. A league's formats carry the pin of its current live stage (an active stage before an upcoming one, then the lowest stage order); the season pin applies only when no live stage pins a ruleset. A stage is a native phase in phase route mode and a league tournament in legacy mode.
- Mapping: `toShowdownFormatEntry` (`src/lib/pkmn/showdown-challenge.ts`) turns the rule pieces that `toShowdownChallenge` also uses (base format, clauses, allowlist with forme closing, bans, unbans) into a PS format object `{ name, mod, gameType, ruleset, banlist, unbanlist, restricted }`. `src/lib/showdown/formats.ts` adds `plcKind` (`season`, `pool` or `ruleset`) and `plcVersion`, an opaque digest of the ruleset version. A league's two formats carry the same rules: its ruleset narrowed to the league's pool (every stage species of an Evolution Point Buy list, or the draft pool entries; a league without a pool keeps the ruleset as is).
- Naming: `[PLC] <league name>` and `[PLC] <league name> Pool` for a league, `[PLC] <ruleset name> v<version number>` for a standalone tournament. League names are public on PokéTools; a format carries no ids and no player data. PS derives the format id from the name; no competition stores it, ingest recomputes it. An id that two sources would claim is left out of the export, and ingest answers `format_ambiguous`.
- What a format does not carry (level rules, team constraints, which player owns which Pokémon) stays in PokéTools: the generated format is the legality envelope, and the per-player roster check runs in PokéTools at ingest (players can also check a team through `/api/validate-team`). The `mod` is always the ruleset's generation (`gen<n>`); the server fork's static mod **plc** (`inherit: 'gen9'`) is not used by the generator, and the build agent asks before adding data overrides to it.
- Delivery: **GET /api/showdown/formats** (Bearer **SHOWDOWN_SYNC_SECRET**) returns `{ generatedAt, formats: [...] }` as JSON. The server fork's `config/formats.ts` has one small marked patch that loads `config/plc-formats.json` if present and lists it under **Current Gen PokéTools** and **Previous Gens PokéTools**. A timer (about every 15 minutes) runs **scripts/sync-plc-formats.mjs**, which fetches the JSON, validates every entry, writes it atomically and, only if it changed, reloads the formats in the running server through its console socket ([Operations](./ops.md#provisioning)). Generated formats therefore exist only in a PokéTools response and on the VPS disk, never in a repository.
- Cache: the route is not a public read; it does not use `publicReads` and holds no localized text.

## Battle-result webhook

Server side (server fork, plugin **server/chat-plugins/plc-bridge.ts**): a `handlers.onBattleEnd(battle, winner, players)` handler (hook confirmed at server `server/chat.ts` line 93 and `server/room-battle.ts` line 857) that, for a battle between two logged-in users whose format id starts with `plc` and is not a league's pool format, POSTs:

```json
{
  "v": 1,
  "battleId": "battle-plcleague3v2-123",
  "formatId": "plcleague3v2",
  "formatVersion": "0123456789abcdef",
  "endedAt": 1764700000,
  "players": ["p1userid", "p2userid"],
  "winner": "p1userid",
  "log": "|j|...
|player|p1|...
..."
}
```

`log` is the battle's spectator log (the same text a replay upload carries; `battle.room.log.log.join('\n')`, confirm the accessor against the pinned server commit). Headers: `X-PLC-Timestamp` (unix seconds) and `X-PLC-Signature: sha256=<hex HMAC-SHA256 over "<timestamp>.<raw body>" with SHOWDOWN_WEBHOOK_SECRET>`. Retries: 5 attempts with backoff over about an hour from a small on-disk queue in `logs/plc-outbox/`, so a PokéTools outage loses nothing. A forfeit or tie posts too (`winner` empty for a tie). `formatVersion` is the format's `plcVersion` from `config/plc-formats.json` as it was when the battle was created. Ingest parks a battle whose token is not the format's current version (`format_version_stale`) or that carries none (`format_version_missing`) as `unmatched` for an admin; the schema accepts a body without it so that such a battle is stored, not lost.

PokéTools side, route `src/app/api/showdown/battle-result/route.ts`, logic in `src/lib/showdown/ingest.ts`:

1. Verify the HMAC in constant time and reject a timestamp older than 10 minutes (`code: showdown_webhook_signature`, `showdown_webhook_stale`). Body bounded (log up to 1 MB). No session guard: the signature is the authentication; say so in the route's header comment.
2. Idempotency: a new table `showdown_battles` (`id` uuid primary key, `battle_id` unique, `received_at`, `status`, `match_id` nullable FK, `game_id` nullable FK, `error_code`). A repeat delivery returns 200 with the stored outcome.
3. Resolve: the format id against the same plan the export sends (a league's season format or a standalone tournament's ruleset format; a pool-format delivery is dropped before step 2 with 200 `ignored: 'pool_format'`), the version token, the two PS userids to players through `players.ps_username`, then the one open match between those two players that plays that format. Zero or several candidates: store `unmatched` / `ambiguous` and surface it in the admin view; never guess.
4. Write through the normal pipeline, exactly as a replay import does (`src/app/api/admin/matches/[id]/replay-import/route.ts`): phase-storage aware resolution (`src/lib/league-phase/admin-replay.ts` for league phases), `recordGameResult` in `src/lib/pkmn/game-pipeline.ts` with the log parsed by `src/lib/pkmn/replay.ts`, which enqueues the aggregate job (`enqueueAggregateJob`, `src/lib/match/aggregate-queue.ts`), match status moves only through the match state machine (`validateTransition` in `src/lib/tournament/match-state.ts` with a guarded UPDATE), result effects through `src/lib/match/result-effects.ts`, cache expiry through `expireTournamentReads` / `expireSeasonReads` (`src/lib/revalidation.ts`), and `logAuditEvent` with actor "showdown-webhook". The roster check of draft and point-buy leagues runs here; a team outside the roster stores `roster_violation` and records nothing, for an admin to decide.
5. Whether a game from the webhook confirms the match or awaits the players' confirmation follows the existing submit-and-confirm rules of that competition. Built: the battle's winner is recorded as the submitter (not an admin), so a decided series waits for confirmation with the 24 h auto-confirm of replay sources ([build plan](./build-plan.md), open question 3).
6. Own replay host (upstream `routes.replays`) is not in scope: the stored log is the replay. The recorded game's `replay_url` is the replay viewer on our Showdown host (next section).

The new table follows the hard rules: RLS enabled, `GRANT ... TO service_role` explicitly, no grant to `anon` or `authenticated`, classification in `league_trash__inventory()` by a new migration because it references matches, row types in `src/types/database.ts`, and a state machine for `showdown_battles.status` (`received → recorded | unmatched | ambiguous | roster_violation | failed`, admin `retry` back to `received`) registered in `src/lib/state-machine/registry.ts` with `npm run docs:state-machines` rerun.

## Replay viewer

A game recorded from our Showdown server links to `<NEXT_PUBLIC_SHOWDOWN_URL>/replay/<battleId>` (`showdownReplayViewerUrl`, `src/lib/showdown/replay-link.ts`). That page belongs to the client fork, not to PokéTools (AGPL code stays on the PS host):

- Client fork: `play.pokemonshowdown.com/plc-replay.html` (built to `replay.html`) and `play.pokemonshowdown.com/src/plc-replay.ts`. It takes the battle id from the path, fetches `<Config.plcApiOrigin>/api/showdown/battles/<battleId>/log` without credentials, and plays it with the normal battle engine and replay controls (play, pause, turn steps, go to turn, switch sides, speed, colour scheme, music). It opens paused at turn 0, so the result shows only when the viewer plays to the end.
- Host: Caddy rewrites `/replay/*` to `/replay.html` ([Operations](./ops.md#provisioning), step 6).
- PokéTools: `GET /api/showdown/battles/[battleId]/log` (`src/app/api/showdown/battles/[battleId]/log/route.ts`, `src/lib/showdown/replay-log.ts`). **Public**, because the log is the spectator log of a public battle room and the game it belongs to is already on a public match page; replays are opened from the match page, the replay library and Discord posts by people without a PokéTools session, on another origin. It serves only a battle in state `recorded` whose game still exists, answers in the replay.pokemonshowdown.com JSON shape (`id`, `format`, `players`, `uploadtime`, `log`), and drops chat, join, leave and rename lines from the log. CORS allows `NEXT_PUBLIC_SHOWDOWN_URL` only, without credentials. Every answer (found, missing or invalid) is cached `public, max-age=60, s-maxage=60`, so the log of a game deleted later leaves the CDN within a minute; per-IP rate limit 60 per minute on CDN misses. Off (503 `showdown_not_configured`) while `NEXT_PUBLIC_ENABLE_SHOWDOWN` or `NEXT_PUBLIC_SHOWDOWN_URL` is unset.
- **On-page player** (match pages and `/replays`): every game card's "Watch replay" (UI SDK collapsible, `src/components/match/replay/`) folds out the viewer in embed mode, `?embed=1&theme=light|dark`, as a sandboxed iframe; one player is open at a time per page (`ReplayGroup`), and nothing is framed before the click. On a match page the player sits inside the game card's foldable body: the card's chevron folds the results and the player together (the frame unmounts, so nothing keeps playing), unfolding shows both again, and Watch on a folded card unfolds it. Opening a player closes the one above it, which can shift the opened card up under the sticky nav; `useRevealWhenOpened` then scrolls the card back to just below the nav (`scroll-mt-20`). The source comes from the stored `replay_url` at render time (`replayEmbedSource`, `src/lib/showdown/replay-embed.ts`), so old rows need no rewrite:
  - our viewer URL or `showdown://<battleId>` → `/replay/<battleId>`;
  - a public replay.pokemonshowdown.com URL or bare id → `/replay/ps/<replayId>`: the viewer reads `https://replay.pokemonshowdown.com/<replayId>.json` itself (that endpoint answers `Access-Control-Allow-Origin: *`), so PokéTools reads nothing and frames nothing from pokemonshowdown.com;
  - a private PS replay (`-<password>pw`) is never framed: the card shows a calm notice with the ↗ link, as it does when the viewer reports a missing or unloadable replay or says nothing for 30 seconds.
  - Embed mode drops the page header and the colour switch (the theme comes from `?theme=`), wraps the speed chooser, shortens the log on phones and keeps a small "Source" link (AGPL §13). It posts `{ source: 'plc-replay', type: 'height' | 'error' }` to `Config.plcApiOrigin` only; PokéTools accepts a message only from `NEXT_PUBLIC_SHOWDOWN_URL` and from the frame's own window.
  - Host: the `/replay/*` rewrite already covers `/replay/ps/<replayId>`; no new Caddy line.
- Rows ingested before the viewer existed store `showdown://<battleId>`; `replayLinkHref` renders those as the viewer link, or as no link without a Showdown host. Without a host at ingest time the game keeps `showdown://<battleId>`. Each battle has its own URL, so the per-match duplicate replay check is unaffected.

## Security notes

- Secrets: SHOWDOWN_ASSERTION_PRIVATE_KEY, SHOWDOWN_SYNC_SECRET and SHOWDOWN_WEBHOOK_SECRET live in Vercel env and (the two shared secrets) in the VPS env file only. Never in a repository, a log line, an error response or a PR body. Three separate values: a leaked sync secret must not let anyone post results.
- The assertion endpoint is the crown jewel: anyone who gets an assertion for a name is that name on the PS server. Live guard, exact origin CORS, rate limit, short `tokenexpiry` (set `exports.tokenexpiry = 600` on our server: assertions are used within seconds), challenge format check, no userid override.
- `exports.legalhosts = ['showdown.plc-toolkit.com']` so an assertion for another host is refused, and `exports.backdoor = false`.
- `exports.proxyip` set to the reverse proxy's address only (loopback when Caddy runs on the box), otherwise any client could spoof `X-Forwarded-For` and dodge IP bans.
- The PS server is internet-facing chat: moderation is by the synced staff; `exports.autolockdown` stays on; chat rooms other than lobby are optional.
- No Supabase credential ever reaches the VPS; it talks to PokéTools over the three endpoints only.
- No PokéTools endpoint reflects private player data to the PS server beyond ps userids and staff group symbols. The public replay log carries only what the battle room showed spectators, minus chat and joins.

## Licence obligations

- Client (AGPLv3): the public fork must contain the exact source of what showdown.plc-toolkit.com serves, including config and build scripts. Each deploy records the fork's commit hash in the served `index.html` (a meta tag or the footer) and the visible "Source" link points to that commit. Keep upstream's LICENSE and copyright notices. Do not copy client code into PokéTools; PokéTools only links and frames.
- Server (MIT): keep the LICENSE file in the fork; a private fork is allowed.
- Assets (D4): sprites and audio are not ours and not in either fork; they are hotlinked. If PS main asks us to stop hotlinking, self-hosting is a separate decision.
- Non-commercial: no ads or paid features around the Showdown page.

## Related

- [Ruleset Studio](../ruleset-studio.md): versions, pins and the existing challenge string.
- [Replays](../replays.md): the replay library the ingested logs can feed.
- [Security patterns](../security-patterns.md): error handling and input validation every new route follows.
- [Format packs](../format-packs.md) and [Format kit](../format-kit.md): league tuning the generated formats must not duplicate.
