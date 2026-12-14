# Bring your own Supabase project

PokéTools does not ship with, or point at, any hosted Supabase project. Every deployment, including a local dev setup, uses its own: either a local stack run by the Supabase CLI or a hosted project you create.

## Option A: local stack (development)

Requires Docker and the Supabase CLI (`npx supabase` works without a global install).

```bash
npx supabase start          # boots Postgres, Auth, Storage and the REST API locally
npx supabase db reset       # applies supabase/migrations/ to the local database
npx supabase status -o env  # prints the local API URL, anon key and service_role key
```

Put the printed values into `.env.local`:

| Variable | Local value |
|----------|-------------|
| `NEXT_PUBLIC_SUPABASE_URL` | `http://127.0.0.1:54321` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `ANON_KEY` from `supabase status` |
| `SUPABASE_SERVICE_ROLE_KEY` | `SERVICE_ROLE_KEY` from `supabase status` (server only) |

`supabase/config.toml` holds the local stack's settings. It contains no hosted-project values.

### Zero-setup sign-in (no Discord)

Discord is optional. Leave `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET` blank (set both or neither) and the sign-in page offers email and password only. On the local stack:

```bash
npm run dev:seed   # a local admin (local-admin@poketools.test, password poketools-local-admin), the standard rulesets, one demo league; safe to run again
npm run dev
```

- The seed is the first-admin route on a local stack. On a hosted project (or a stack you did not seed) use `POST /api/bootstrap` with `BOOTSTRAP_SECRET` instead (README, "First run"). Neither route involves `SUPERADMIN_DISCORD_ID`, and `SUPERADMIN_EMAIL` alone never makes an email/password account superadmin (`docs/auth-email-password.md`).
- The local stack requires email confirmation (`enable_confirmations = true`): a new email/password sign-up gets its confirmation mail in Mailpit at http://127.0.0.1:54324. The seed refuses any Supabase URL that is not the loopback interface and never reads `.env`.

If `.env.local` points at a hosted project, you can still run the dev server against the local stack without editing it:
the `dev-localdb` configuration in `.claude/launch.json` (or
`node --require ./.claude/local-db.cjs node_modules/next/dist/bin/next dev --port 3010`) overrides the three Supabase
variables with the local stack's URL and keys, derived from `supabase/config.toml` the way the CLI derives its local
defaults, sets `NEXTAUTH_URL` to `http://localhost:3010` (`LOCAL_DB_DEV_PORT` changes the port) and keeps the rate limiter
in memory. It also loads `.claude/local-assets.cjs`, so world and sprite assets come from the local mirrors. Use it for
manual and browser checks: nothing it does reaches the hosted project.

`supabase start` keeps its database volume between runs and does not replay migrations added since; run
`npx supabase db reset --local` after pulling new migrations.

### Local-stack suites (`npm run test:db`)

Some suites prove behaviour only a real Postgres shows (grants, RPCs, constraints, PostgREST shapes). They live in `*.local.test.ts` and `*.live-db.test.ts` files and run in their own Vitest project, `db`, which `npm run test` never loads, so a plain test run cannot reach a database.

Ordinary Vitest projects replace inherited Supabase configuration with dummy values before loading tests. Their worker setup refuses unmocked HTTP(S) fetches and socket connections, and fails the suite even when application code catches the refusal (for example, a fail-open limiter). Mock the Supabase client or `fetch` explicitly. Non-network fetches keep native behaviour, including rejection of relative URLs in Node. The guard covers the worker, not subprocesses spawned by script tests; subprocess harnesses must supply their own isolated environment and network policy. The opt-in `db` project keeps its explicit local configuration and existing loopback/CI guards instead of the unit guard.

A transport integration test can register its own already-listening loopback server with `allowLoopbackFixture` (`src/test/loopback-fixture.ts`). Only that server's numeric loopback address and port are allowed, until it closes; other loopback ports and hosted redirects remain refused. This keeps the SDK deadline tests active without allowing a real database or blanket localhost access.

The existing live Smogon-tool tests retain GET access to `https://pkmn.github.io/smogon/data/` (and its HTTPS socket destination). This read-only public dataset is the only remote exception; Supabase remains blocked. The harness is an accident guard, not a sandbox against test code that deliberately replaces its transports.

```bash
npx supabase start
npx supabase migration up --local   # or db reset --local, which also empties the data
npm run test:db                     # reads the URL and keys from `supabase status -o env`
npm run test:db -- src/lib/supabase # extra arguments go to Vitest
```

- The suites touch the local stack only. `src/test/local-stack.ts` is the one place that decides: the `db` project refuses to start unless `NEXT_PUBLIC_SUPABASE_URL` is on the loopback interface (127.0.0.1, localhost or ::1), and no suite loads `.env`. A hosted URL stops the run before any query is sent.
- Several suites count rows or assume a freshly reset database (`npx supabase db reset --local`); run them serially, which the project does.
- On CI a real-DB suite is off unless `LOCAL_STACK_CI=1` is set. Only the advisory `database` and `e2e` jobs set it, after starting their own ephemeral stack on the runner (no Supabase secret, nothing hosted). Those jobs are not required checks; they replay every migration on an empty database, run `npm run db:types:check` and then `npm run test:db`.
- Run one file with `npm run test:db -- <path>`. The shared `LOCAL_STACK=1` opens every suite's own flag (`LOCAL_RULESETS`, `LOCAL_LEAGUE_TRASH`, ...); the `db` project exists only for that script.
- `ruleset-conversion.local.test.ts` keeps its own gate (`RULESET_REHEARSAL_DIR`) and the timing-only league-trash `huge` case stays opt-in (`LOCAL_LEAGUE_TRASH_HUGE=1`).
- The native phase lifecycle and format suites (`LOCAL_LEAGUE_PHASE=1` / `LOCAL_PHASE_FORMAT=1`, or the shared switch) additionally require operator-enabled `phase` storage mode. CI enables it only on its disposable stack after the dormant-fence rehearsal. Do not change a shared development or hosted stack's mode for these suites; see [Phase-owned storage](./phase-separation.md).
## Option B: hosted project

1. Create a project in the [Supabase dashboard](https://supabase.com/dashboard).
2. Link the CLI and push the migrations:

   ```bash
   npx supabase link --project-ref <your-project-ref>
   npx supabase db push
   ```

3. Copy the project URL (`https://<your-project-ref>.supabase.co`), the anon/publishable key and the service role key from **Project Settings → API** into your environment (`.env.local`, or your host's environment variables).
4. If you enable email/password sign-in, configure Supabase Auth as described in [`auth-email-password.md`](./auth-email-password.md).

## What the migrations set up

- The full `public` schema, its RLS policies and grants (`supabase/migrations/`). The API roles `anon` and `authenticated` hold no privilege in `public`; every table read and write goes through the app's API routes with the service role key. See [`security/anon-match-columns.md`](./security/anon-match-columns.md) for the reasoning and the read-only checks.
- The public Storage buckets `avatars` and `social-images` (`20260608100001_setup_storage_infra.sql`).
- Optional: the 3D route worlds read their assets from `NEXT_PUBLIC_WORLD_ASSETS_URL`. Leaving it blank serves `/models/world` from a local mirror (`public/models/world/`, git-ignored), which only suits local development with a mirrored folder. A fresh clone has no models, so the route world still renders at the viewer's tier, but the figures fall back to sprite billboards and there are no props (the loader falls back to an empty manifest, see [`worlds.md`](./worlds.md)). A deployment must publish a world-assets set to a bucket with `scripts/world-assets/` (see `scripts/world-assets/README.md`) and set the URL; that turns the billboards into 3D figures.
- Optional: the broadcast sprite style reads its renders from `NEXT_PUBLIC_SPRITES_URL` (the public bucket `sprites`, created by `scripts/sprites/upload-supabase.mjs --live` with a maintainer's approval). Leaving it blank makes the broadcast style fall back to the HOME renders; see [`pkmn.md`](./pkmn.md#sprite-styles). Deployment checklist: the value must be an absolute `https://<project-ref>.supabase.co/storage/v1/object/public/sprites` URL (or a root-relative path); a configured but unusable value fails `next build` (`SpritesBaseConfigError`) instead of silently serving HOME. Keep it blank in a local `.env.local`: a plain `npm run dev` does not preload `.claude/local-assets.cjs`, so a bucket URL there would spend the quota. Deploy order: apply pending migrations with `npx supabase db push` before deploying code that reads `players.sprite_style` (this one is `20261018190000_players_sprite_style.sql`), or signed-in sprite-style calls answer 500.
- **Required before deploying the rating storage-mode change (#403):** `20261117102000_phase_storage_fence.sql` (the `phase_storage_state` table). Finalize, its heal, the rating and streak rebuilds and reconcile read the storage mode from that table and refuse with 503 `phase_schema_missing` while it is missing, writing nothing. Apply pending migrations with `npx supabase db push` first. See [`rating.md`](./rating.md#storage-mode).

## Rules

- Never commit project URLs, refs or keys. `.env.example` uses placeholders only.
- Automated runs (tests, capture harnesses, preview loops, CI jobs) never query a hosted project. Measure query cost against a local stack (`SUPABASE_METER=1`, see `AGENTS.md`).
- Restoring a dump, or regenerating or squashing the baseline, must end by re-running `20261008081402_revoke_anon_private_match_columns.sql` and `20261008081443_close_public_api_roles.sql` (see `AGENTS.md`, Never Do).
- Backups by plan, the dump recipe, the restore drill and lock-safe migrations: [Backups, Restore and Migration Safety](./operations-backup.md).
- Do not add `@supabase/ssr`: PokéTools uses NextAuth and the existing clients in `src/lib/supabase/`.
