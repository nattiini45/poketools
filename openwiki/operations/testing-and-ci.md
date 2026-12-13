# Testing & CI

> Test structure, CI pipeline, coverage expectations, and the safe-error-response enforcement guard.

## Test Framework

**Framework:** Vitest (v4+)

**Commands:**
| Command | Purpose |
|---|---|
| `npm test` | Single run |
| `npm run test:watch` | Watch mode |
| `npm run test:coverage` | Coverage report (V8 provider) |
| `npm run test:db` | The local-stack suites (`*.local.test.ts`, `*.live-db.test.ts`) in the `db` project, against `supabase start`; refuses a non-loopback host |
| `npm run build:e2e` / `npm run test:e2e` | The production build the Playwright smoke suite serves, and the suite (`e2e/`, Chromium, local stack only; setup in CONTRIBUTING.md) |

Vitest seeds dummy Supabase env vars when unset, so unit tests don't require real secrets.

## Test File Locations

Tests live in `__tests__/` directories adjacent to the modules they cover:

```
src/lib/tournament/__tests__/*.test.ts       # Tournament engines, match state
src/lib/rating/__tests__/glicko2.test.ts     # Glicko-2 math
src/lib/rating/__tests__/tiers.test.ts       # Rating tier classifier
src/lib/draft/__tests__/engine.test.ts       # Draft state/pick validation
src/lib/broadcast/__tests__/tracker-reducer.test.ts  # Overlay state
src/lib/team/__tests__/visibility.test.ts    # Team visibility/redaction
src/lib/auth/__tests__/helpers.test.ts       # Auth helpers
src/lib/pkmn/__tests__/*.test.ts             # Dex legality, speed calc, replay frames
src/lib/stats/__tests__/usage-rows.test.ts   # Usage row computation
src/lib/insights/__tests__/scope.test.ts     # Scope parsing
src/lib/ai/agent/__tests__/*.test.ts         # Agent orchestrator, context pack, tools
src/lib/ai/__tests__/*.test.ts               # Legacy AI, league context, scouting parse
src/lib/supabase/queries/__tests__/*.test.ts # Query module tests
src/lib/api/__tests__/*.test.ts              # Error response, pagination
src/lib/utils/__tests__/*.test.ts            # LRU cache, crypto, csv, rate limit, uuid
src/lib/validation/__tests__/*.test.ts       # Input validation
src/lib/season/__tests__/*.test.ts           # Core assignment
src/lib/social/__tests__/*.test.ts           # Social crypto
src/lib/smogon/__tests__/*.test.ts           # Format registry, import stats/sets
src/app/(public)/replays/__tests__/*.test.ts # Replay library utils
src/app/api/**/ __tests__/*.test.ts          # API route tests
scripts/__tests__/safe-error-scan.test.mjs   # CI guard self-test
```

## Key Test Suites

| Module | Focus |
|---|---|
| Rating / Glicko-2 | `glicko2Update`, `expectedScore`, `inflateRD` — pure math |
| Rating / Tiers | `getRatingTier` — Poké/Great/Ultra/Master bands, provisional rule, Master RD gate |
| Draft Engine | Snake order, pick validation, draft state, completion |
| Broadcast Tracker | Reducer actions, undo, game submit/reset, payload builder |
| Team Visibility | `canViewTeamPokemon`, `filterTeamVisibility` (Spec §7) |
| Auth Helpers | `requireAuth`, `requireAdmin`, `requireCreator`, sync checks |
| Tournament Engine | Match state transitions, standings, Swiss/RR/SE/DE pairing |
| PKMN Utilities | Dex legality, speed calc, replay frame extraction |
| Stats / Usage | `aggregatesToUsageRows`, `metaUsageToUsageRows` |
| Insights / Scope | `parseScopeFromSearchParams`, `scopeAggregateKey` |
| Agent Orchestrator | Tool dispatch, context pack, memory, model fallback |
| API / Pagination | `parsePagination` — limit clamp, default fallback |
| Utils / LruCache | TTL expiry, LRU eviction, cached-undefined-vs-miss |
| CI Guard | `safe-error-scan` — per-return catch-block enforcement |

## CI Pipeline

**File:** `.github/workflows/ci.yml`

Runs on push to `main` and PRs targeting `main`. Concurrency: cancel in-progress runs for the same branch. The single `build-and-test` job has `timeout-minutes: 30` (the required check name is unchanged).

### Steps
1. **Checkout** and **Node setup** (the version in `.nvmrc`, npm cache), then `npm ci`; `engines.node` plus `engine-strict` make an unsupported Node fail here
2. **Security audit** — `npm audit --omit=dev --audit-level=high` (blocking, what ships), then `npm audit --audit-level=high` over all dependencies (report only)
3. **Lint** — `npm run lint` (`src/` and tracked `scripts/`, `--max-warnings=0`: a warning fails the step)
4. **Safe error response guard** — `ENFORCE=1 node scripts/check-safe-error-response.mjs`
5. **Mojibake guard** — `ENFORCE=1 node scripts/check-mojibake.mjs`, over every tracked text file whatever its extension (YAML, TOML, CSV, `.mts`, snapshots and dotfiles included); only binary files are skipped, by extension or by a NUL byte
6. **i18n hard-coded string check** — `ENFORCE=1 node scripts/check-i18n-strings.mjs --all`
7. **Design guardrails** — `npm run design:guards`, which exits 1 on a type size below 11 px, `uppercase` or `tracking-*`, a Tailwind palette colour or a raw `<select>` outside the frozen surfaces, in every `.tsx`/`.ts` under `src/components` and every `.tsx` under `src/app` (`docs/design.md`, "Guardrails")
8. **Type-check (example format pack)** — `npm run typecheck:example`, the only type-check of the run
9. **Build** — `npm run build` with `FORMAT_PACK=example`, placeholder env vars and `CI_SKIP_BUILD_TYPECHECK=1` (`next.config.mjs` maps that variable alone to `typescript.ignoreBuildErrors`, so the build does not type-check a second time; never `CI`, which Vercel sets too)
10. **Tests and coverage** — `npm run test:coverage`, the only Vitest run (floors on `src/lib/**` and API route handlers; components and pages are report-only)

`npm test` and the coverage run execute the same projects, which include repo-wide guards that no workflow step names, notably `src/lib/__tests__/source-line-endings.test.ts` (a lone CR or a NUL byte in a tracked source file makes git treat it as binary and hides its diff; fix with `tr -d '\r'` or the `\0` escape).

`npm run verify:ci` (`scripts/verify-ci.mjs`) runs the same steps locally, in a clean clone, with an allow-listed environment (what the toolchain needs: paths, home, temp dirs, npm cache, CA trust, proxies; PATH is still honoured) plus `CI=true` and `TZ=UTC`, so a project variable in your shell cannot change the result.

### Advisory jobs

Besides the required `build-and-test` job, `ci.yml` has jobs that are **advisory** (`continue-on-error`, never required checks, never in the main-protection ruleset):

- **`database`** — starts an ephemeral Supabase stack on the runner (`supabase start -x studio,imgproxy,edge-runtime,logflare,vector,supavisor`; postgres-meta stays for `gen types`), runs `supabase db reset --local` (every migration on an empty database), `npm run db:types:check`, exports `supabase status -o env`, and runs `npm run test:db` with `LOCAL_STACK_CI=1`.
- **`e2e`** — its own ephemeral stack (Mailpit included), `supabase db reset --local`, `npm run build:e2e` (a production build against the local stack and the local asset mirrors), `npx playwright install --with-deps chromium`, then `npm run test:e2e`: the Playwright smoke suite in `e2e/` (public pages, email sign-up through Mailpit, report and confirm a result, admin match history, broadcast overlay, German switch). On failure it uploads the HTML report and the traces (`playwright-report` artifact). Running and updating it: [CONTRIBUTING.md](../../CONTRIBUTING.md#end-to-end-tests).

- **`visual`** — pull requests only: its own ephemeral stack, the deterministic visual seed, then frozen-surface captures of the PR's base and head, compared at zero diff; it uploads the `visual-report` artifact. The harness and how to run it: [docs/visual-harness.md](../../docs/visual-harness.md).

They use no Supabase secret and reach no hosted project; `src/test/local-stack.ts` keeps a real-DB suite off on CI unless `LOCAL_STACK_CI=1`, and refuses every non-loopback host. `npm run verify:ci` mirrors `build-and-test` only.

### Other workflows and the required checks

The `main-protection` ruleset requires five status-check contexts: `build-and-test` (above), `security / gitleaks`, `security / workflow-lint`, `title / pr-title` and `pawcommit-review` (an external review app with no workflow file). The job `name:` of each workflow job is its status-check context, so renaming a required one blocks every PR until the ruleset follows.

| Workflow | Job context | Required? | What it runs |
|---|---|---|---|
| `.github/workflows/security.yml` | `security / gitleaks` | required | gitleaks secret scan (pinned, checksum-verified binary) |
| `.github/workflows/security.yml` | `security / semgrep` | advisory | semgrep SAST on application code |
| `.github/workflows/security.yml` | `security / workflow-lint` | required | actionlint (blocking) and zizmor (advisory step) over the workflow files |
| `.github/workflows/pr-title.yml` | `title / pr-title` | required | the PR title follows Conventional Commits |
| `.github/workflows/codeql.yml` | `codeql / javascript-typescript`, `codeql / actions` | advisory | CodeQL code scanning |

`scripts/__tests__/ci-docs.test.mjs` fails when a workflow gains, loses or renames a job this page does not name, or when a required context no longer names a workflow job.

### CI Environment
Build and tests use placeholder env vars (`NEXT_PUBLIC_SUPABASE_URL=https://placeholder.supabase.co`, etc.). Real secrets are never needed for CI, and CI never reaches a Supabase project.

## Safe Error Response Guard

**Files:** `scripts/check-safe-error-response.mjs`, `scripts/safe-error-scan.mjs`

Custom CI guard that scans every non-test source file under `src/` (route handlers, `src/lib`, components; derived from the tree on each run, `__tests__/` and `*.test.*` skipped) for catch blocks that return a `NextResponse`, a `new Response(…)` or a `Response.json(…)` / `Response.redirect(…)` without first logging the caught error (`logger.error`) or calling `safeErrorResponse()`.

### What it enforces
- Every catch block that returns a response must log the error server-side first
- Prefers `safeErrorResponse()` over a manual log call + `NextResponse.json()`
- Escape hatch: `// safe-error-response-allow: <reason>` on the line before the return

### Running locally
```bash
# Check mode (advisory)
node scripts/check-safe-error-response.mjs

# Enforce mode (exits non-zero on violations)
ENFORCE=1 node scripts/check-safe-error-response.mjs
```

## Test Configuration

**File:** `vitest.config.ts`

- Uses `@vitejs/plugin-react`
- Coverage provider: V8
- Tests run against the `src/` directory
- Projects: `app` (all `src/**/__tests__` except the local-stack suites, always against the public example format pack), `scripts`, `db` (only in `npm run test:db`: the `*.local.test.ts` and `*.live-db.test.ts` suites), and `private-pack` (only when the private format pack is on disk and `FORMAT_PACK` is not `example`). CI runs the same projects through `npm run test:coverage` in a checkout without the private pack, which is the public view (`FORMAT_PACK=example npm test` gives the same set on a maintainer checkout). See `docs/format-packs.md`.

## Writing Tests

### API route tests
Use Next.js test helpers. Pattern:
```typescript
import { POST } from '../route';
import { createMockRequest } from '@/lib/test-helpers';

it('returns 401 without auth', async () => {
  const req = createMockRequest({ body: {} });
  const res = await POST(req);
  expect(res.status).toBe(401);
});
```

### Pure logic tests
Standard Vitest assertions against exported functions. No mocking needed for pure modules (Glicko-2, standings, match state).
