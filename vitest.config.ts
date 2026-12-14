import { configDefaults, defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { existsSync } from 'fs';
import path from 'path';
import { isolateUnitEnv } from './src/test/unit-env';

if (process.env.LOCAL_STACK_DB !== '1') isolateUnitEnv(process.env);
// Unit tests exercise the Postgres limiter path against a mocked `supabase.rpc` (no network);
// tests of the in-memory store stub RATE_LIMIT_STORE themselves (src/lib/utils/rate-limit.ts).
process.env.RATE_LIMIT_STORE ??= 'postgres';

/**
 * Gauntlet integration tests that run run-queue.sh / floor.sh / swap.sh. Those scripts keep one
 * runner lock and one swap state in the checkout's gauntlet/work, so two of these files running at
 * once collide ("another runner holds …/RUNNER.lock"): they run one file at a time.
 *
 * These files belong to the private companion overlay (see the "private companion overlay" block in
 * .gitignore): a public checkout does not have them, so the list keeps only the files present on
 * disk and the `gauntlet-stateful` project exists only when at least one of them does.
 *
 * They drive the real capture queues and can run for an hour, so they are opt-in: a plain
 * `npm test` skips them (with a one-line note) and `GAUNTLET_TESTS=1 npm test` runs them.
 */
const RUN_GAUNTLET = process.env.GAUNTLET_TESTS === '1';
const GAUNTLET_STATEFUL = [
  'scripts/__tests__/d42-tools-d0.test.mjs',
  'scripts/__tests__/d42-tools-d1.test.mjs',
  'scripts/__tests__/d42-tools-eng.test.mjs',
  'scripts/__tests__/d42-tools-followups.test.mjs',
  'scripts/__tests__/d42-tools-int4.test.mjs',
  'scripts/__tests__/d42-tools-items.test.mjs',
  'scripts/__tests__/d42-tools-precheck.test.mjs',
  'scripts/__tests__/d42-tools-queues.test.mjs',
  'scripts/__tests__/d42-tools-runner.test.mjs',
  'scripts/__tests__/gauntlet-queues.test.mjs',
  'scripts/__tests__/gauntlet-swap.test.mjs',
].filter((file) => existsSync(path.resolve(__dirname, file)));

// Vitest evaluates this file once per project; the env flag keeps the note to one line.
if (GAUNTLET_STATEFUL.length > 0 && !RUN_GAUNTLET && !process.env.VITEST_GAUNTLET_NOTE) {
  process.env.VITEST_GAUNTLET_NOTE = '1';
  console.log(`[vitest] skipping ${GAUNTLET_STATEFUL.length} gauntlet-stateful harness files; set GAUNTLET_TESTS=1 to run them`);
}

/**
 * Format packs (docs/format-packs.md). `@format-pack` is resolved per project: the public `app`
 * project ALWAYS runs against the example pack, so public tests never depend on the companion.
 * The `private-pack` project exists only when the private pack (companion overlay, see the
 * "private companion overlay" block in .gitignore) is on disk and FORMAT_PACK is not 'example';
 * it runs the companion suite (golden parity, moved test copies) against the private pack.
 */
const PRIVATE_PACK = path.resolve(__dirname, 'src/format-packs/private/index.ts');
const EXAMPLE_PACK = path.resolve(__dirname, 'src/format-packs/example/index.ts');
/** `@pack-extensions` (docs/format-packs.md, "Pack extensions") follows `@format-pack` in every project. */
const PRIVATE_EXTENSIONS = path.resolve(__dirname, 'src/format-packs/private/extensions/index.ts');
const EXAMPLE_EXTENSIONS = path.resolve(__dirname, 'src/format-packs/example/extensions/index.ts');
/** `@pack-format-providers` is the lightweight pure-data entry, resolved with the pack like `@pack-extensions`. */
const PRIVATE_FORMAT_PROVIDERS = path.resolve(__dirname, 'src/format-packs/private/extensions/format-providers.ts');
const EXAMPLE_FORMAT_PROVIDERS = path.resolve(__dirname, 'src/format-packs/example/extensions/format-providers.ts');
/** `@pack-signature-providers`: the lightweight signature-provider entry, resolved with the pack like the others. */
const PRIVATE_SIGNATURE_PROVIDERS = path.resolve(__dirname, 'src/format-packs/private/extensions/signature-providers.ts');
const EXAMPLE_SIGNATURE_PROVIDERS = path.resolve(__dirname, 'src/format-packs/example/extensions/signature-providers.ts');
/** FORMAT_PACK is trimmed and validated the same way next.config.mjs does it. */
function runPrivatePack(): boolean {
  const mode = (process.env.FORMAT_PACK ?? '').trim();
  if (mode !== '' && mode !== 'example' && mode !== 'private') {
    throw new Error(`[format-pack] FORMAT_PACK must be unset, 'example' or 'private' (got '${mode}')`);
  }
  const hasPrivate = existsSync(PRIVATE_PACK);
  if (mode === 'private' && !hasPrivate) {
    throw new Error('[format-pack] FORMAT_PACK=private but src/format-packs/private/index.ts is missing');
  }
  return hasPrivate && mode !== 'example';
}
const RUN_PRIVATE_PACK = runPrivatePack();

/** Only `npm run test:db` (scripts/test-db.mjs) sets this: no other run defines the `db` project. */
const RUN_LOCAL_STACK_DB = process.env.LOCAL_STACK_DB === '1';
/** Suites that talk to a real local stack (docs/supabase-environments.md, "Local-stack suites"): the `db` project only. */
const LOCAL_STACK_SUITES = ['src/**/__tests__/**/*.local.test.{ts,tsx}', 'src/**/__tests__/**/*.live-db.test.{ts,tsx}'];
const LEGACY_FORMAT_SUITES = [
  'src/lib/dev-seed/__tests__/seed.local.test.ts',
  'src/lib/format-studio/__tests__/create-league.local.test.ts',
  'src/lib/league-trash/__tests__/admin-agent-tables.local.test.ts',
  'src/lib/league-trash/__tests__/routes.local.test.ts',
  'src/lib/supabase/queries/__tests__/format-notifications.local.test.ts',
  'src/lib/supabase/queries/__tests__/format-fences.local.test.ts',
  'src/lib/supabase/queries/__tests__/format-runtime-attach.local.test.ts',
  // Drives the legacy streak replay (recomputeStreaks), which refuses outside legacy storage mode (docs/rating.md).
  'src/lib/supabase/queries/__tests__/streaks-replace.local.test.ts',
];
/** Suites that run in the legacy pass and again in the phase pass, each time against the shape the mode allows. */
const BOTH_FORMAT_SUITES = [
  'src/lib/league-trash/__tests__/league-trash.local.test.ts',
  'src/lib/supabase/queries/__tests__/format-substitute.local.test.ts',
];
const FROZEN_FORMAT_SUITES = [
  'src/lib/league-phase/__tests__/legacy-format-freeze.local.test.ts',
  'src/lib/league-phase/__tests__/legacy-write-freeze.local.test.ts',
];
const dbPass = process.env.LOCAL_STACK_FORMAT_TEST_PASS;
const dbSuites = dbPass === 'legacy' ? [...LEGACY_FORMAT_SUITES, ...BOTH_FORMAT_SUITES] : dbPass === 'frozen_legacy' ? FROZEN_FORMAT_SUITES : LOCAL_STACK_SUITES;
const dbExcluded = dbPass === 'phase' ? [...LEGACY_FORMAT_SUITES, ...FROZEN_FORMAT_SUITES] : [];
/** Script tests spawn CLIs (node, bash, git) per case; 5 s is too tight on a cold or loaded runner. */
const SCRIPT_TEST_TIMEOUT_MS = 60_000;

export default defineConfig({
  plugins: [react()],
  test: {
    // Node for the whole suite (fast). A component test that needs a DOM opts in with a `@vitest-environment jsdom`
    // docblock on its first lines (docs/dependencies.md, "DOM tests"); the setup file unmounts what it rendered.
    environment: 'node',
    setupFiles: ['./src/test/dom-setup.ts'],
    sequence: { setupFiles: 'list' },
    coverage: {
      provider: 'v8',
      include: [
        // Gated (see thresholds): library code and API route handlers.
        'src/lib/**/*.ts',
        'src/app/api/**/route.ts',
        // Report-only: components and app pages/layouts are measured, with no floor yet.
        'src/components/**/*.{ts,tsx}',
        'src/app/**/*.{ts,tsx}',
      ],
      exclude: ['src/**/__tests__/**', 'src/types/**'],
      reporter: ['text', 'html', 'clover', 'json', 'json-summary'],
      // Enforced by the ci.yml "Tests and coverage" step (`npm run test:coverage`). Only the gated
      // glob (the include set before components and pages were added) has floors; there is no
      // global floor, so components and app pages stay report-only. Floors = measured minus 1
      // point, rounded down, from the lowest of two 2026-10-18 working-tree runs (lines 88.34,
      // functions 86.93, branches 78.07, statements 86.23; a later run measured 90.38, 89.16, 80.14,
      // 88.34). Recalibrate on the merge commit (`npm run verify:ci -- --keep`) and raise only.
      // Floors only move up; lowering one needs a documented reason in the PR.
      // autoUpdate stays off: it rewrites this file during a run.
      thresholds: {
        '{src/lib/**,src/app/api/**/route.ts}': { lines: 87, functions: 85, branches: 77, statements: 85 },
      },
    },
    projects: [
      {
        extends: true,
        resolve: { alias: { '@format-pack': EXAMPLE_PACK, '@pack-extensions': EXAMPLE_EXTENSIONS, '@pack-format-providers': EXAMPLE_FORMAT_PROVIDERS, '@pack-signature-providers': EXAMPLE_SIGNATURE_PROVIDERS } },
        test: {
          name: 'app',
          setupFiles: ['./src/test/unit-setup.ts', './src/test/dom-setup.ts'],
          include: ['src/**/__tests__/**/*.test.{ts,tsx}'],
          exclude: ['src/format-packs/private/**', ...LOCAL_STACK_SUITES, ...configDefaults.exclude],
        },
      },
      {
        extends: true,
        test: {
          name: 'scripts',
          setupFiles: ['./src/test/unit-setup.ts', './src/test/dom-setup.ts'],
          include: ['scripts/**/__tests__/**/*.test.mjs'],
          exclude: GAUNTLET_STATEFUL,
          testTimeout: SCRIPT_TEST_TIMEOUT_MS,
        },
      },
      // `npm run test:db` (scripts/test-db.mjs sets LOCAL_STACK_DB): the suites that need a real database. The
      // project does not exist in any other run, so `npm run test` and the coverage run can never reach one. It
      // refuses to start unless the stack is on the loopback interface (src/test/local-stack-setup.ts).
      ...(RUN_LOCAL_STACK_DB
        ? [
            {
              extends: true as const,
              resolve: { alias: { '@format-pack': EXAMPLE_PACK, '@pack-extensions': EXAMPLE_EXTENSIONS, '@pack-format-providers': EXAMPLE_FORMAT_PROVIDERS, '@pack-signature-providers': EXAMPLE_SIGNATURE_PROVIDERS } },
              test: {
                name: 'db',
                include: dbSuites,
                exclude: ['src/format-packs/private/**', ...dbExcluded, ...configDefaults.exclude],
                setupFiles: ['./src/test/dom-setup.ts', './src/test/local-stack-setup.ts'],
                // One database: suites that count rows or truncate tables must not overlap.
                fileParallelism: false,
                testTimeout: 60_000,
                hookTimeout: 120_000,
              },
            },
          ]
        : []),
      ...(RUN_GAUNTLET && GAUNTLET_STATEFUL.length > 0
        ? [
            {
              extends: true as const,
              test: {
                name: 'gauntlet-stateful',
                setupFiles: ['./src/test/unit-setup.ts', './src/test/dom-setup.ts'],
                include: GAUNTLET_STATEFUL,
                fileParallelism: false,
                testTimeout: SCRIPT_TEST_TIMEOUT_MS,
              },
            },
          ]
        : []),
      ...(RUN_PRIVATE_PACK
        ? [
            {
              extends: true as const,
              resolve: { alias: { '@format-pack': PRIVATE_PACK, '@pack-extensions': PRIVATE_EXTENSIONS, '@pack-format-providers': PRIVATE_FORMAT_PROVIDERS, '@pack-signature-providers': PRIVATE_SIGNATURE_PROVIDERS } },
              test: {
                name: 'private-pack',
                setupFiles: ['./src/test/unit-setup.ts', './src/test/dom-setup.ts'],
                include: ['src/format-packs/private/__tests__/**/*.test.{ts,tsx}'],
              },
            },
          ]
        : []),
    ],
  },
  resolve: {
    alias: {
      // Before '@' (Vite's string alias matches '@' only as '@' or '@/…', so no collision; kept explicit).
      // Each project overrides it (see PRIVATE_PACK above); the root entry is the example pack.
      '@format-pack': EXAMPLE_PACK,
      '@pack-extensions': EXAMPLE_EXTENSIONS,
      '@pack-format-providers': EXAMPLE_FORMAT_PROVIDERS,
      '@pack-signature-providers': EXAMPLE_SIGNATURE_PROVIDERS,
      '@': path.resolve(__dirname, './src'),
      'server-only': path.resolve(__dirname, './src/test/server-only-stub.ts'),
    },
  },
});
