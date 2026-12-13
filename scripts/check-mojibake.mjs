// CI guard: flags double-encoding ("mojibake") artifacts in tracked text files.
// On 2026-07-08 a remediation pass double-encoded 14 markdown files (UTF-8 read
// as cp1252, re-saved as UTF-8) -- "Poke" gained an "A-tilde + copyright" and
// em-dashes gained an "a-circumflex + euro" prefix. This guard prevents
// recurrence by scanning every tracked text file for those patterns, whatever
// its extension: Markdown, the TS/JS family, JSON, SQL, YAML, TOML, CSV, shell,
// snapshots, dotfiles, LICENSE and the rest. A file is skipped only when it is
// binary: its extension is in BINARY_EXTENSIONS (images, fonts, models, wasm,
// archives), or its content holds a NUL byte. Untracked-but-not-ignored files
// are read too, except under SKIP_DIRS (local tool and build directories). The
// file list lives in scripts/mojibake-files.mjs.
//
// Runs in two modes controlled by the `ENFORCE` env var:
//   - report-only (default): prints offenders, exits 0
//   - enforce (ENFORCE=1): prints offenders, exits 1 if any remain
//
// Scan/exempt semantics live in scripts/mojibake-scan.mjs (pure, unit-tested).
// A file, line, or the line above an offender may carry `mojibake-allow` to
// exempt a legitimate occurrence (e.g. an incident postmortem quoting the bug).
//
// Usage:
//   node scripts/check-mojibake.mjs           # report-only
//   ENFORCE=1 node scripts/check-mojibake.mjs # enforce

import { closeSync, fstatSync, openSync, readFileSync } from 'node:fs';
import { sep } from 'node:path';
import { gitFiles, walk } from './mojibake-files.mjs';
import { scanText } from './mojibake-scan.mjs';

// No hand-written text file comes near this; anything bigger is generated data
// and reading it whole can exceed V8's maximum string length (ERR_STRING_TOO_LONG).
const MAX_BYTES = 8 * 1024 * 1024;

const enforce = process.env.ENFORCE === '1';
const files = gitFiles() ?? walk('.');
const skipped = [];
const binary = [];
const offenders = [];

let scanned = 0;
for (const file of files) {
  const rel = file.split(sep).join('/').replace(/^\.\//, '');
  // Stat and read through one descriptor, so the size check covers the bytes actually read.
  let fd;
  try {
    fd = openSync(file, 'r');
  } catch (err) {
    // Listed by git but deleted (or a parent replaced) in the work tree; any other read failure must not shrink the scan.
    if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') continue;
    throw err;
  }
  let text;
  // Every exit from this block, the `continue`s included, runs the finally that closes fd.
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) continue; // replaced by a directory or other non-file in the work tree
    if (st.size > MAX_BYTES) {
      skipped.push(rel);
      continue;
    }
    text = readFileSync(fd, 'utf8');
  } finally {
    closeSync(fd);
  }
  if (text.includes('\0')) {
    binary.push(rel);
    continue;
  }
  scanned += 1;
  for (const o of scanText(text)) {
    offenders.push({ file: rel, ...o });
  }
}

if (skipped.length > 0) {
  console.log(`[mojibake] skipped ${skipped.length} file(s) over ${MAX_BYTES} bytes: ${skipped.join(', ')}`);
}

if (binary.length > 0) {
  console.log(`[mojibake] skipped ${binary.length} file(s) with a NUL byte (binary): ${binary.join(', ')}`);
}

if (offenders.length === 0) {
  console.log(
    `[mojibake] OK: no double-encoding markers across ${scanned} text files.`
  );
  process.exit(0);
}

console.log(`[mojibake] ${offenders.length} double-encoding marker(s) found:`);
for (const o of offenders) {
  console.log(`  ${o.file}:${o.line}:${o.column}  [${o.marker}]  ${JSON.stringify(o.match)}`);
}
console.log(`[mojibake] mode: ${enforce ? 'ENFORCE' : 'report-only'}`);
if (enforce) {
  console.error('[mojibake] ENFORCE mode: failing CI.');
  process.exit(1);
}
process.exit(0);
