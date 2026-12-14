/**
 * Guard for docs/rating.md "Storage mode": every module that imports a legacy rating writer resolves the storage mode
 * through `resolveRatingStorageMode` (src/lib/rating/storage-mode.ts), or is a reviewed exemption.
 *
 * player_ratings is one projection over the standalone `matches` and the native `phase_matches`. The legacy writers
 * below read or replay `matches` alone; called in phase mode they overwrite a player's counters, rating and peak with
 * their standalone matches only (the league deletes of 2026-11-28 did that through the league-trash rebuild). The
 * legacy replay also refuses at run time outside legacy mode (`assertLegacyRatingReplayAllowed`); this test catches a
 * new caller before it ships.
 *
 * A new importer fails here until it is added to `CALLERS`: either it picks the mixed storage in phase mode through
 * `resolveRatingStorageMode()` (`resolves`), or it states why a legacy write is right in every mode (`exempt`).
 *
 * The stored mode is read only through the strict entry points: no other module reads `phase_storage_state` for a
 * rating decision, so nothing can turn a failed read into a mode (the phase migrations are a prerequisite).
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../../../..');

/** Module -> exports that write ratings through the legacy (`matches`-only) storage. */
export const LEGACY_RATING_WRITERS: Readonly<Record<string, readonly string[]>> = {
  '@/lib/rating/updateRatings': ['updateRatings', 'rebuildRatingsForPlayers', 'rebuildRatingsForPlayer', 'legacyRatingStorage'],
  '@/lib/supabase/queries/ratings': ['replacePlayerRatingCurve', 'applyMatchRatingResult'],
  '@/lib/pkmn/game-pipeline': ['preflightUncompleteRebuild', 'rebuildGamificationAfterUncomplete'],
  // player_streaks is the same two-stream projection: the legacy streak writers read `matches` alone.
  '@/lib/gamification/streaks': ['recomputeStreaks', 'updateStreaks'],
  '@/lib/supabase/queries/streaks': ['upsertPlayerStreaks'],
};

type Caller = { kind: 'resolves' } | { kind: 'exempt'; reason: string };

/** Every module that imports a legacy rating writer, reviewed. Paths are repository-relative. */
const CALLERS: Readonly<Record<string, Caller>> = {
  'src/lib/reconcile/entity-delete-rebuild.ts': { kind: 'resolves' },
  'src/lib/reconcile/reconcile-season.ts': { kind: 'resolves' },
  'src/lib/rating/test-league-rebuild.ts': { kind: 'resolves' },
  'src/lib/pkmn/game-pipeline.ts': { kind: 'resolves' },
  'src/lib/match/finalize.ts': { kind: 'resolves' },
  'src/lib/match/reopen.ts': { kind: 'resolves' },
  'src/app/api/admin/backfill-gamification/route.ts': { kind: 'resolves' },
  'src/lib/reconcile/reconcile-streaks.ts': { kind: 'resolves' },
  'src/lib/rating/updateRatings.ts': {
    kind: 'exempt',
    reason: 'defines legacyRatingStorage; its replay (rebuildRatingsForPlayers) refuses outside legacy mode (assertLegacyRatingReplayAllowed)',
  },
  'src/lib/gamification/streaks.ts': {
    kind: 'exempt',
    reason: 'defines the legacy streak writers; its replay (recomputeStreaks) refuses outside legacy mode (assertLegacyRatingReplayAllowed)',
  },
  'src/lib/league-phase/rating-streak-streams.ts': {
    kind: 'exempt',
    reason: "the mixed port's standalone live apply (kind 'tournament'): one fenced increment over the stored projection, never a replay",
  },
};

/**
 * Every module that calls the legacy finalize. Each resolves the storage mode (`resolveRatingStorageMode()`, directly or
 * as its core's `resolveStorageMode` port), and in `order[0]` the mode read comes before the completion's first write:
 * finalize never reads the mode after the commit (docs/rating.md, "Storage mode").
 */
const FINALIZE_CALLERS: Readonly<Record<string, { order: readonly [file: string, read: string, firstWrite: string] }>> = {
  'src/lib/match/match-decisions.ts': { order: ['src/lib/match/match-decisions-core.ts', 'storage.resolveStorageMode()', 'storage.updateMatchStatus('] },
  'src/lib/match/auto-confirm.ts': { order: ['src/lib/match/auto-confirm.ts', 'storage.resolveStorageMode()', 'storage.updateMatchStatus('] },
  'src/lib/match/bulk-actions.ts': { order: ['src/lib/match/bulk-actions.ts', 'resolveRatingStorageMode()', 'await updateMatchStatus('] },
  'src/lib/format-engine/runtime/cron.ts': { order: ['src/lib/format-engine/runtime/cron.ts', 'port.resolveStorageMode()', 'port.stageAdminOutcome('] },
  'src/app/api/admin/matches/[id]/result/route.ts': { order: ['src/app/api/admin/matches/[id]/result/route.ts', 'resolveRatingStorageMode()', 'await stageAdminOutcome('] },
  'src/lib/visual-seed/seed.ts': { order: ['src/lib/visual-seed/seed.ts', 'resolveRatingStorageMode()', 'await updateMatchStatus(spec.id'] },
};

const SOURCE_DIRS = ['src', 'scripts'];
const SKIP_DIRS = new Set(['node_modules', '__tests__', '.next', 'private']);

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) out.push(...sourceFiles(rel));
    } else if (/\.(ts|tsx|mts)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      out.push(rel);
    }
  }
  return out;
}

/** The '@/...' module a specifier names, or null when it is a package. */
function moduleOf(file: string, specifier: string): string | null {
  if (specifier.startsWith('@/')) return specifier;
  if (!specifier.startsWith('.')) return null;
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
  return resolved.startsWith('src/') ? `@/${resolved.slice(4)}` : null;
}

/** Value (non-type) names a file imports per module: static named imports and destructured dynamic imports. */
export function valueImports(file: string, source: string): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const add = (specifier: string, names: string) => {
    const mod = moduleOf(file, specifier);
    if (!mod) return;
    const set = out.get(mod) ?? new Set<string>();
    for (const raw of names.split(',')) {
      const name = raw.trim();
      if (!name || name.startsWith('type ')) continue;
      set.add(name.split(/\s+as\s+/)[0].trim());
    }
    out.set(mod, set);
  };
  for (const match of source.matchAll(/import\s+(type\s+)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)) {
    if (!match[1]) add(match[3], match[2]);
  }
  for (const match of source.matchAll(/\{([^}]*)\}\s*=\s*await\s+import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    add(match[2], match[1]);
  }
  return out;
}

export function legacyWriterImports(file: string, source: string): string[] {
  const found: string[] = [];
  for (const [mod, names] of valueImports(file, source)) {
    for (const writer of LEGACY_RATING_WRITERS[mod] ?? []) {
      if (names.has(writer)) found.push(`${mod}#${writer}`);
    }
  }
  return found;
}

function scan(): Map<string, string[]> {
  const importers = new Map<string, string[]>();
  for (const dir of SOURCE_DIRS) {
    for (const file of sourceFiles(dir)) {
      const writers = legacyWriterImports(file, readFileSync(path.join(ROOT, file), 'utf8'));
      if (writers.length > 0) importers.set(file, writers);
    }
  }
  return importers;
}

describe('legacy rating writers are reached only through the storage-mode entry point', () => {
  const importers = scan();

  it('finds the known callers (the scan itself works)', () => {
    expect(importers.get('src/lib/reconcile/entity-delete-rebuild.ts')).toContain('@/lib/rating/updateRatings#rebuildRatingsForPlayers');
  });

  it('every importer of a legacy rating writer is reviewed', () => {
    const unreviewed = [...importers.keys()].filter((file) => !(file in CALLERS)).map((file) => `${file}: ${importers.get(file)!.join(', ')}`);
    expect(unreviewed, 'resolve the storage mode with resolveRatingStorageMode() and add the file to CALLERS').toEqual([]);
  });

  it('every resolving caller calls resolveRatingStorageMode()', () => {
    const missing = Object.entries(CALLERS)
      .filter(([, caller]) => caller.kind === 'resolves')
      .map(([file]) => file)
      .filter((file) => !/\bresolveRatingStorageMode\(\)/.test(readFileSync(path.join(ROOT, file), 'utf8')));
    expect(missing).toEqual([]);
  });

  it('only the strict storage-mode module and the route switch read phase_storage_state', () => {
    const readers = SOURCE_DIRS.flatMap((dir) => sourceFiles(dir))
      .filter((file) => valueImports(file, readFileSync(path.join(ROOT, file), 'utf8')).get('@/lib/supabase/queries/phase-storage')?.has('readPhaseStorageMode'));
    expect(readers.sort(), 'resolve the rating storage mode with resolveRatingStorageMode(), which fails closed on a read error').toEqual([
      'src/lib/league-phase/route-mode.ts',
      'src/lib/rating/storage-mode.ts',
    ]);
  });

  it('every caller of the legacy finalize resolves the storage mode before its first write', () => {
    const callers = SOURCE_DIRS.flatMap((dir) => sourceFiles(dir))
      .filter((file) => valueImports(file, readFileSync(path.join(ROOT, file), 'utf8')).get('@/lib/match/finalize')?.has('finalizeMatchCompletion'));
    expect(callers.sort()).toEqual(Object.keys(FINALIZE_CALLERS).sort());
    const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');
    const late = Object.entries(FINALIZE_CALLERS).filter(([file, { order: [orderFile, modeRead, firstWrite] }]) => {
      const source = read(orderFile);
      const at = source.indexOf(modeRead);
      const written = source.indexOf(firstWrite);
      return !/\bresolveRatingStorageMode\(\)/.test(read(file)) || at < 0 || written < 0 || at > written;
    });
    expect(late, 'resolve the storage mode before the completion is written and pass it to finalizeMatchCompletion').toEqual([]);
  });

  it('lists no caller that no longer imports a legacy writer', () => {
    expect(Object.keys(CALLERS).filter((file) => !importers.has(file))).toEqual([]);
  });

  it('reads value imports only: type imports and packages are not callers', () => {
    const source = [
      "import type { rebuildRatingsForPlayers } from '@/lib/rating/updateRatings';",
      "import { type updateRatings, rebuildRatingsForPlayersWithStorage } from '@/lib/rating/updateRatings';",
      "import { applyMatchRatingResult as apply } from '../queries/ratings';",
      "const { rebuildRatingsForPlayer } = await import('@/lib/rating/updateRatings');",
    ].join('\n');
    expect(legacyWriterImports('src/lib/supabase/x/file.ts', source).sort()).toEqual([
      '@/lib/rating/updateRatings#rebuildRatingsForPlayer',
      '@/lib/supabase/queries/ratings#applyMatchRatingResult',
    ]);
  });
});
