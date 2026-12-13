// CI guard: flags raw response returns inside `catch` blocks that bypass
// `safeErrorResponse`. Runs in two modes controlled by the `ENFORCE` env var:
//   - report-only (default): prints offenders, exits 0
//   - enforce (ENFORCE=1): prints offenders, exits 1 if any remain
//
// Scope: every production source file under src/ (.ts/.tsx/.mts/.mjs/.js), so
// route handlers, the helpers they call (src/lib/**) and any other file that
// builds a response are covered. Test files (`__tests__/`, `*.test.*`,
// `*.spec.*`) and declaration files are skipped. The list is derived from the
// tree on every run (`listScannedFiles` in scripts/safe-error-files.mjs), never
// hand-maintained.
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

import { SCAN_ROOT, findOffenders, listScannedFiles } from './safe-error-files.mjs';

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
