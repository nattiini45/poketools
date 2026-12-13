// File list of the safe-error-response guard (scripts/check-safe-error-response.mjs):
// every non-test source file under src/, derived from the tree on each run.
// Unit-tested in scripts/__tests__/safe-error-scan.test.mjs.

import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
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
