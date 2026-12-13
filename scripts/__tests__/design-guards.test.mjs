import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { QUIET_GIT_CONFIG, rmTree } from './temp-repo.mjs';

// Runs the real design guard (scripts/design/check-design-guards.mts) in a throwaway git repository, so the file list
// it derives from `git ls-files` is the thing under test (issue #397: the root files of src/app were never read).
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const GUARD = join(REPO, 'scripts', 'design', 'check-design-guards.mts');
const TSX = join(REPO, 'node_modules', 'tsx', 'dist', 'cli.mjs');

describe('design guard file list', () => {
  let root = null;
  afterEach(() => {
    if (root) rmTree(root);
    root = null;
  });

  const run = (tree) => {
    root = mkdtempSync(join(tmpdir(), 'design-guards-'));
    for (const [rel, text] of Object.entries({ 'scripts/design/guard-exceptions.json': '[]\n', ...tree })) {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      writeFileSync(join(root, rel), text);
    }
    spawnSync('git', [...QUIET_GIT_CONFIG, 'init', '-q'], { cwd: root });
    spawnSync('git', [...QUIET_GIT_CONFIG, 'add', '-A'], { cwd: root });
    return spawnSync(process.execPath, [TSX, GUARD], { cwd: root, encoding: 'utf8' });
  };
  const clean = 'export default function Page() {\n  return <main className="p-4" />;\n}\n';
  const violating = 'export default function Root() {\n  return <main className="uppercase" />;\n}\n';

  it.each(['src/app/layout.tsx', 'src/app/not-found.tsx', 'src/app/(player)/dashboard/page.tsx', 'src/components/ui/Card.tsx', 'src/components/x.ts'])(
    'reads %s',
    (rel) => {
      const res = run({ 'src/app/(public)/page.tsx': clean, [rel]: violating });
      expect(res.status).toBe(1);
      expect(res.stdout).toContain(`${rel}:2`);
    },
    30_000
  );

  it('passes a clean tree and counts the root files of src/app', () => {
    const res = run({ 'src/app/layout.tsx': clean, 'src/app/error.tsx': clean, 'src/app/(public)/page.tsx': clean });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('design-guards: 3 files checked');
  }, 30_000);
});
