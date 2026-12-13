// CI guard: flags raw response returns inside `catch` blocks that bypass
// `safeErrorResponse`. Runs in two modes controlled by the `ENFORCE` env var:
//   - report-only (default): prints offenders, exits 0
//   - enforce (ENFORCE=1): prints offenders, exits 1 if any remain
//
// Scope: every production source file under src/ (.ts/.tsx/.mts/.mjs/.js), so
// route handlers, the helpers they call (src/lib/**) and any other file that
// builds a response are covered. Test files (`__tests__/`, `*.test.*`,
// `*.spec.*`) and declaration files are skipped. The list is derived from the
// tree on every run (`listScannedFiles`), never hand-maintained.
//
// Per-occurrence semantics (see scripts/safe-error-scan.mjs): EVERY
// `return NextResponse...` / `return new Response...` / `return Response.json(...)`
// inside a catch block is an offender unless the block first logs the caught
// error (`logger.error` / `logger.warn` from src/lib/logger.ts, or
// `console.error`), or the preceding line carries
// `// safe-error-response-allow: <reason>`. There is no block-level exemption —
// a `safeErrorResponse` call elsewhere in the block or a trailing `throw` does
// NOT excuse a raw return branch.
//
// Usage:
//   node scripts/check-safe-error-response.mjs          # report-only
//   ENFORCE=1 node scripts/check-safe-error-response.mjs # enforce

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { scanSource } from './safe-error-scan.mjs';

export const SCAN_ROOT = 'src';
const SOURCE_FILE = /\.(?:ts|tsx|mts|mjs|js)$/;
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const SKIP_DIRS = new Set(['__tests__', 'node_modules']);

/** Whether a file (path relative to the repo root, `/`-separated) is one the guard scans. */
export function isScannedFile(rel) {
  const parts = rel.split('/');
  if (parts[0] !== SCAN_ROOT) return false;
  if (parts.some((part) => SKIP_DIRS.has(part))) return false;
  const name = parts[parts.length - 1];
  return SOURCE_FILE.test(name) && !TEST_FILE.test(name) && !name.endsWith('.d.ts');
}

/** Every file the guard scans under `root`/src, relative to `root` and `/`-separated, sorted. */
export function listScannedFiles(root = '.') {
  const acc = [];
  const walk = (dir) => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(rel);
      } else if (entry.isFile() && isScannedFile(rel)) {
        acc.push(rel);
      }
    }
  };
  walk(SCAN_ROOT);
  return acc.sort();
}

/** Raw response returns inside catch blocks across `files` (paths relative to `root`). */
export function findOffenders(files, root = '.') {
  const offenders = [];
  for (const file of files) {
    const src = readFileSync(join(root, file), 'utf8');
    for (const o of scanSource(src)) offenders.push({ file: file.split(sep).join('/'), line: o.line });
  }
  return offenders;
}

function main() {
  const enforce = process.env.ENFORCE === '1';
  const files = listScannedFiles();
  const offenders = findOffenders(files);

  if (offenders.length === 0) {
    console.log(`[safe-error-response] OK: no raw response returns inside catch blocks across ${files.length} source files under ${SCAN_ROOT}/.`);
    process.exit(0);
  }

  console.log(`[safe-error-response] ${offenders.length} raw response return(s) inside catch blocks bypassing safeErrorResponse:`);
  for (const o of offenders) {
    console.log(`  ${o.file}:${o.line}`);
  }
  console.log(`[safe-error-response] mode: ${enforce ? 'ENFORCE' : 'report-only'}`);
  if (enforce) {
    console.error(`[safe-error-response] ENFORCE mode: failing CI.`);
    process.exit(1);
  }
  process.exit(0);
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(resolve(entry)).href) main();
