# Showdown server: VPS runbook

> Operations for the PS server of [the spec](./README.md). Placeholders: `<vps-ip>`, `<ssh-port>`, `<admin-user>`, `<server-fork-url>`, `<client-fork-url>`. The only real hostname is showdown.plc-toolkit.com. Every command that changes the live box needs the owner's go unless the owner has handed the box over for that task.

## Box

A dedicated small VPS: 2 shared vCPU, 2 GB RAM, 60 GB SSD class, Debian 12 or Ubuntu 24.04 LTS. Nothing else runs on it. It is not the forge/CI box and never becomes one: no client builds here (they run in the client fork's CI), no Docker image builds.

Expected use at up to 6 parallel battles: 300 to 400 MB RAM for all PS processes with pools at 1, under 1 % of a core on average, about 220 MB for the server checkout and a few MB for the client artifact (sprites and audio are hotlinked). Add 1 GB swap as a guard.

## Provisioning

1. **Access.** SSH key login only for `<admin-user>` with sudo; `PermitRootLogin no`, `PasswordAuthentication no` in `/etc/ssh/sshd_config.d/10-hardening.conf`; optional `<ssh-port>`. Unattended security upgrades on (`unattended-upgrades`).
2. **Service user.** `useradd --system --create-home --home-dir /srv/showdown --shell /usr/sbin/nologin showdown`. Layout: `/srv/showdown/server` (server fork checkout), `/srv/showdown/client/releases/<commit>` and `/srv/showdown/client/current` (symlink), `/srv/showdown/env` (secrets, mode 600, owner showdown), `/srv/showdown/backups`.
3. **Firewall.** `ufw default deny incoming`, allow `<ssh-port>`/tcp, 80/tcp, 443/tcp. The PS process binds to `127.0.0.1:8000` only.
4. **Node.** Node 24 LTS from NodeSource or a pinned tarball (the client README asks for 24.12+ for builds; the server runs on the same major). `node -v` recorded in the deploy log.
5. **Swap.** 1 GB swapfile, `vm.swappiness=10`.
6. **Reverse proxy and TLS.** Caddy from its official apt repository. `/etc/caddy/Caddyfile`:

```caddyfile
showdown.plc-toolkit.com {
	encode zstd gzip
	header {
		Content-Security-Policy "frame-ancestors https://plc-toolkit.com"
		-X-Frame-Options
		Strict-Transport-Security "max-age=31536000"
		Referrer-Policy "strict-origin-when-cross-origin"
	}
	@socket path /showdown/*
	reverse_proxy @socket 127.0.0.1:8000
	rewrite /replay/* /replay.html
	root * /srv/showdown/client/current
	file_server
}
```

`rewrite /replay/* /replay.html` serves the replay viewer of the client fork for every `/replay/<battleId>` URL ([spec](./README.md#replay-viewer)). It needs a client release that contains `replay.html` (client fork commit with `plc-replay.html`); deploy that release first, then add the rewrite and `systemctl reload caddy`.

Caddy obtains and renews the Let's Encrypt certificate itself once DNS points at the box. Confirm the socket path the client uses (`/showdown/` for SockJS and the WebSocket upgrade) against the client config before going live; Caddy upgrades WebSockets on `reverse_proxy` without extra settings.

## Server config

`config/config.js` in the server fork, starting from upstream's `config/config-example.js`. Values that differ from the example:

| Key | Value | Why |
|---|---|---|
| `exports.port` | `8000` | Behind Caddy. |
| `exports.bindaddress` | `'127.0.0.1'` | Never reachable directly. |
| `exports.proxyip` | `['127.0.0.0/8']` | Trust X-Forwarded-For only from Caddy on loopback. |
| `exports.subprocesses` | every pool `1` (network, simulator, validator, verifier, and the other pools the example lists) | The measured 300 to 400 MB footprint; `0` is possible if RAM ever runs out. |
| `exports.crashguard` | `true` | Keep serving after a caught crash (lockdown on repeat). |
| `exports.loginserver` | `'https://plc-toolkit.com/'` | Informational; our client never asks PS main. |
| `exports.loginserverkeyalgo` | `'RSA-SHA256'` | Must equal what PokéTools signs with. |
| `exports.loginserverpublickeyid` | `101` (or the id in use) | Equals SHOWDOWN_ASSERTION_KEY_ID. |
| `exports.loginserverpublickey` | our SPKI PEM | Public by nature. |
| `exports.legalhosts` | `['showdown.plc-toolkit.com']` | Refuse assertions signed for another host. |
| `exports.tokenexpiry` | `600` | Assertions are used within seconds. |
| `exports.routes` | `{ root: 'plc-toolkit.com', client: 'showdown.plc-toolkit.com', dex: 'dex.pokemonshowdown.com', replays: 'replay.pokemonshowdown.com' }` | Links the server prints point at us. |
| `exports.backdoor` | `false` | No sysop console through a login. |
| `exports.autolockdown` | `true` | Default; restart only when no battles run. |
| `exports.nothrottle` | `false` | Default. |

Secrets are not in `config.js`: `/srv/showdown/env` holds `PLC_BASE_URL=https://plc-toolkit.com`, `PLC_SYNC_SECRET` and `PLC_WEBHOOK_SECRET`, read by the plc-bridge plugin and the format fetch script through `process.env`. `config/usergroups.csv` and `config/plc-formats.json` are written by the bridge and the timer, listed in the fork's `.gitignore`.

## Process management (systemd)

`/etc/systemd/system/pokemon-showdown.service`:

```ini
[Unit]
Description=Pokemon Showdown (PokéTools)
After=network-online.target
Wants=network-online.target

[Service]
User=showdown
WorkingDirectory=/srv/showdown/server
EnvironmentFile=/srv/showdown/env
ExecStart=/usr/bin/node pokemon-showdown start --skip-build
Restart=on-failure
RestartSec=5
MemoryMax=900M
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/srv/showdown/server/config /srv/showdown/server/logs /srv/showdown/server/databases
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

Confirm the start flags against the pinned server commit (`node pokemon-showdown --help`); if `--skip-build` is not supported, build once in the deploy step and start without it. Docker is not used: one Node process under systemd is lighter on a 2 GB box and simpler to back up.

Format timer (phase 3): `plc-formats-sync.service` (oneshot, user showdown, working directory `/srv/showdown/server`) runs `/usr/bin/node scripts/sync-plc-formats.mjs --hotpatch` from the server fork about every 15 minutes. The script GETs `/api/showdown/formats` with the bearer secret, validates every entry with the server's format loader, writes `config/plc-formats.json`, and on a change reloads the formats in the running server through its console socket (plc-bridge `reloadPlcFormats`, which also sends the new list to connected clients). `/plc reloadformats` does the same by hand.

## Deploys

Server (from the server fork; `/srv/showdown/server` is a plain file tree, not a git checkout):

1. Off the box (a cloud machine or CI, never the VPS): check out `<tag-or-commit>`, run `npm ci --omit=dev` and the server's own build (`node build`).
2. Sync that built tree into `/srv/showdown/server` as showdown (for example `rsync -a --delete`), excluding what the box writes itself: `config/usergroups.csv`, `config/plc-formats.json`, `logs/` and `databases/`. Keep the previous tree (or its commit) so a rollback is one more sync.
3. Check for running battles (`/battles` or the room count in the console); restart off-peak or after `/lockdown` drains battles: `sudo systemctl restart pokemon-showdown`. Config-only changes use `/hotpatch` instead of a restart.
4. Smoke: client connects, one battle in a PokéTools format starts.

Client (artifact from the public fork's CI, never built on the box):

1. Download the artifact for commit `<sha>` and unpack to `/srv/showdown/client/releases/<sha>`.
2. `ln -sfn releases/<sha> /srv/showdown/client/current` (atomic switch; Caddy needs no reload).
3. Check the served page carries `<sha>` in its "Source" link (licence obligation) and keep the last three releases.

Backgrounds (a client release that reads and writes them): PokéTools needs `SHOWDOWN_CLIENT_ORIGIN` set and the Vercel firewall bypass for `/api/showdown/background` covering GET, PUT and OPTIONS (owner go, a Vercel change); the release's `config/config.js` needs `Config.plcBackgroundPlatesUrl` for halftone and signature-pattern backgrounds ([spec](./README.md#endpoint-contract-get-and-put-apishowdownbackground)).

Record each deploy (date, server commit, client commit, who approved) in `/srv/showdown/DEPLOYS.md` on the box.

Order with PokéTools: a server release that changes what the plc-bridge sends goes live before the PokéTools release that reads it. The format version token is such a change: PokéTools parks every [PLC] battle without a `formatVersion` as `unmatched` (`format_version_missing`), so the bridge that sends it (server fork commit "send the format version a battle started under") is deployed first, then PokéTools. Battles already running when the server restarts carry no token and land in the admin inbox for assignment.

## Monthly upstream merge

1. In each fork: `git fetch upstream && git merge upstream/master` on a branch; conflicts are expected only in the marked PokéTools sections (`config/formats.ts` patch, client login patch).
2. Server: run the fork's tests that cover our plugin and `npm test` subsets that still pass upstream; start locally and battle once.
3. Client: CI build plus a local smoke against a local server with the bridge.
4. Re-check the facts the spec relies on (assertion format in `server/users.ts` `validateToken`, `onBattleEnd` handler signature, `getassertion` call sites); if one moved, update [the spec](./README.md) in the same change.
5. Deploy both off-peak.

## Backups

Nightly (systemd timer, 03:30): tar of `/srv/showdown/server/config` (without the fetched formats), `/srv/showdown/server/logs` (chat and battle logs, 30 days), `/srv/showdown/server/databases` and the plc-bridge outbox, to `/srv/showdown/backups`, kept 14 days, plus an off-box copy (the hoster's snapshot feature or an object storage bucket the owner names). Secrets are not in the tarball; they are re-created from Vercel env and the owner's records. The client needs no backup (artifacts are reproducible from the public fork), nor does the server code (the fork).

## Monitoring

- Uptime check on `https://showdown.plc-toolkit.com/` (HTTP 200) and on the socket (a check that opens `wss://showdown.plc-toolkit.com/showdown/websocket` and waits for `|challstr|`), every 5 minutes, alerting where the owner decides (open question 10 in the build plan).
- Disk (alert at 80 %), memory (alert when PS RSS passes 700 MB), certificate expiry (Caddy renews; alert under 14 days).
- PokéTools side: the battle-result route logs every outcome; `unmatched`, `ambiguous` and `failed` counts show in the admin view.
- `journalctl -u pokemon-showdown` and the server's `logs/errors.txt` for crashes.

## Rollback

- Client: point `current` back at the previous release (one `ln -sfn`). A release without `replay.html` makes `/replay/<battleId>` answer 404 until the rewrite is removed or a viewer release is back.
- Replay viewer: remove the `rewrite /replay/* /replay.html` line and reload Caddy; PokéTools keeps storing viewer URLs, which then answer 404 until it is back.
- Server: sync the previous built tree back into `/srv/showdown/server` (same excludes), restart (drain battles first).
- Login bridge broken: set the client's `Config.plcAssertionUrl` empty in a new artifact, which falls back to unregistered names, or stop the server; never re-enable PS main's loginserver key.
- Formats: the timer keeps the last good `plc-formats.json`; a bad fetch never replaces it.
- PokéTools: turn `ENABLE_SHOWDOWN` off (hides page and nav), and unset SHOWDOWN_WEBHOOK_SECRET to refuse all webhook posts; both need the owner's go for Vercel env and a deploy.
- Key compromise: generate a new pair and id, update Vercel env and the server config together, restart; old assertions are useless after `tokenexpiry`.
