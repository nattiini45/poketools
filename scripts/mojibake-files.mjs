// File list of the mojibake guard (scripts/check-mojibake.mjs): every tracked
// text file, whatever its extension, plus untracked-but-not-ignored files
// outside SKIP_DIRS. Unit-tested in scripts/__tests__/mojibake-scan.test.mjs.

import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

// Binary formats the repo tracks or may track. Anything else is read as text;
// a file whose content holds a NUL byte is treated as binary as well.
export const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.avif',
  '.ico',
  '.bmp',
  '.ttf',
  '.otf',
  '.woff',
  '.woff2',
  '.eot',
  '.glb',
  '.ktx2',
  '.basis',
  '.hdr',
  '.wasm',
  '.mp3',
  '.mp4',
  '.ogg',
  '.wav',
  '.webm',
  '.pdf',
  '.zip',
  '.gz',
  '.br',
  '.tgz',
]);
// Untracked local tool, build and dependency dirs. They never hold tracked
// source, so they are skipped for untracked files only; every tracked file is
// read. The file list comes from `git ls-files` (tracked plus
// untracked-but-not-ignored), so gitignored scratch output (profiles, captures,
// build trees) is never read; the walk below is only the fallback when git is
// unavailable.
export const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.next',
  '.vercel',
  '.turbo',
  'coverage',
  'dist',
  'build',
  '.claude',
]);
function extname(name) {
  const base = name.slice(name.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  return dot <= 0 ? '' : base.slice(dot).toLowerCase();
}

/** Whether a path (`/`-separated) names a file the guard reads as text, judged by its name alone. */
export function isTextCandidate(rel) {
  return !BINARY_EXTENSIONS.has(extname(rel));
}

/** Every text candidate under `dir` (the fallback when git is unavailable). */
export function walk(dir, acc = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(join(dir, entry.name), acc);
    } else if (entry.isFile() && isTextCandidate(entry.name)) {
      acc.push(join(dir, entry.name));
    }
  }
  return acc;
}

function lsFiles(cwd, args) {
  const res = spawnSync('git', ['ls-files', '-z', ...args], { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (res.status !== 0 || typeof res.stdout !== 'string') return null;
  return res.stdout.split('\0').filter(Boolean);
}

/** Tracked and untracked-not-ignored text candidates under `cwd`, or null when git cannot list them. */
export function gitFiles(cwd = '.') {
  const tracked = lsFiles(cwd, ['--cached']);
  const untracked = lsFiles(cwd, ['--others', '--exclude-standard']);
  if (tracked === null || untracked === null) return null;
  const seen = new Set(tracked.filter(isTextCandidate));
  for (const rel of untracked) {
    if (rel.split('/').some((part) => SKIP_DIRS.has(part))) continue;
    if (isTextCandidate(rel)) seen.add(rel);
  }
  return [...seen].sort();
}
