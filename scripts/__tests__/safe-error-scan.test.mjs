import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, it, expect } from 'vitest';
import { isScannedFile, listScannedFiles } from '../safe-error-files.mjs';
import { scanSource, findCatchBlocks } from '../safe-error-scan.mjs';
import { rmTree } from './temp-repo.mjs';

// Regression fixtures for the two bypass holes found in code review, plus the
// documented exemptions. Each fixture is a minimal route-shaped source string.

describe('scanSource', () => {
  it('flags a raw return even when safeErrorResponse appears later in the block (Hole 1)', () => {
    const src = `
export async function PATCH() {
  try {
    return ok();
  } catch (err) {
    if (err instanceof SpecificError) {
      return NextResponse.json({ success: false, error: 'generic' }, { status: 400 });
    }
    return safeErrorResponse(err, 'Failed');
  }
}`;
    const offenders = scanSource(src);
    expect(offenders).toHaveLength(1);
  });

  it('flags a raw return in a rethrowing block (Hole 2)', () => {
    const src = `
try {
  work();
} catch (err) {
  if (err instanceof SpecificError) {
    return NextResponse.json({ success: false }, { status: 400 });
  }
  throw err;
}`;
    expect(scanSource(src)).toHaveLength(1);
  });

  it('does not flag a pure rethrow block', () => {
    const src = `
try {
  work();
} catch (err) {
  cleanup();
  throw err;
}`;
    expect(scanSource(src)).toHaveLength(0);
  });

  it('does not flag a block whose only return is safeErrorResponse', () => {
    const src = `
try {
  work();
} catch (err) {
  return safeErrorResponse(err, 'Failed to work');
}`;
    expect(scanSource(src)).toHaveLength(0);
  });

  it('does not flag a raw return preceded by console.error of the caught error', () => {
    const src = `
try {
  work();
} catch (err) {
  if (isFkViolation(err)) {
    console.error('[players] delete blocked:', err);
    return NextResponse.json({ success: false, error: 'Referenced elsewhere.' }, { status: 409 });
  }
  return safeErrorResponse(err, 'Failed to delete');
}`;
    expect(scanSource(src)).toHaveLength(0);
  });

  it('still flags when console.error logs something other than the caught error', () => {
    const src = `
try {
  work();
} catch (err) {
  console.error('something happened');
  return NextResponse.json({ success: false }, { status: 500 });
}`;
    expect(scanSource(src)).toHaveLength(1);
  });

  it('does not flag a return annotated with the allow marker', () => {
    const src = `
try {
  work();
} catch (err) {
  // safe-error-response-allow: intentional raw 204, nothing to log
  return new Response(null, { status: 204 });
}`;
    expect(scanSource(src)).toHaveLength(0);
  });

  it('accepts any console.error in a bare catch (no identifier to reference)', () => {
    const src = `
try {
  work();
} catch {
  console.error('stream closed early');
  return new Response(null, { status: 499 });
}`;
    expect(scanSource(src)).toHaveLength(0);
  });

  it('attributes returns in nested catches to the inner block', () => {
    const src = `
try {
  try {
    inner();
  } catch (innerErr) {
    if (innerErr instanceof X) {
      return NextResponse.json({ success: false }, { status: 400 });
    }
    throw innerErr;
  }
} catch (err) {
  console.error('[outer]', err);
  return safeErrorResponse(err, 'Failed');
}`;
    // The outer block's console.error must NOT excuse the inner raw return.
    expect(scanSource(src)).toHaveLength(1);
  });

  it('reports 1-based line numbers of the offending return', () => {
    const src = `line1\ntry {\n  work();\n} catch (err) {\n  return NextResponse.json({}, { status: 500 });\n}`;
    const offenders = scanSource(src);
    expect(offenders).toHaveLength(1);
    expect(offenders[0].line).toBe(5);
  });
});

describe('findCatchBlocks', () => {
  it('captures the caught identifier and handles bare catch', () => {
    const src = `try {} catch (err) { a(); } try {} catch { b(); }`;
    const blocks = findCatchBlocks(src);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].param).toBe('err');
    expect(blocks[1].param).toBeNull();
  });

  it('ignores braces inside strings and comments', () => {
    const src = 'try {} catch (e) { const s = "}"; // }\n /* } */ return safeErrorResponse(e, "f"); }';
    const blocks = findCatchBlocks(src);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].body).toContain('safeErrorResponse');
  });
});

describe('scanSource with the structured logger', () => {
  const wrap = (body) => `
try {
  work();
} catch (err) {
${body}
}`;

  it('does not flag a raw return preceded by logger.error of the caught error', () => {
    const src = wrap(`  logger.error('players', 'delete blocked', { error: err });
  return NextResponse.json({ success: false, error: 'Referenced elsewhere.' }, { status: 409 });`);
    expect(scanSource(src)).toHaveLength(0);
  });

  it('accepts logger.warn and a multi-line logger.error call', () => {
    const warn = wrap(`  logger.warn('auth', 'refused', { error: err });
  return NextResponse.json({ success: false }, { status: 403 });`);
    const multiline = wrap(`  logger.error('players', 'delete blocked', {
    playerId,
    error: err,
  });
  return NextResponse.json({ success: false }, { status: 409 });`);
    expect(scanSource(warn)).toHaveLength(0);
    expect(scanSource(multiline)).toHaveLength(0);
  });

  it('flags a raw return when the logger call does not mention the caught error', () => {
    const src = wrap(`  logger.error('players', 'delete blocked');
  return NextResponse.json({ success: false }, { status: 500 });`);
    expect(scanSource(src)).toHaveLength(1);
  });

  it('flags a raw return when the logged error belongs to another identifier', () => {
    const src = wrap(`  logger.error('players', 'delete blocked', { error: otherErr });
  return NextResponse.json({ success: false }, { status: 500 });`);
    expect(scanSource(src)).toHaveLength(1);
  });

  it('flags a raw 500 with no log call at all (the planted-violation case)', () => {
    const src = wrap(`  return NextResponse.json({ success: false, error: 'Something broke' }, { status: 500 });`);
    expect(scanSource(src)).toHaveLength(1);
  });

  it('flags a raw return when the caught name only appears inside a string literal of the log call', () => {
    const single = wrap(`  logger.error('players', 'delete failed: err', { playerId });
  return NextResponse.json({ success: false }, { status: 500 });`);
    const template = wrap("  logger.error('players', `delete failed: err`, { playerId });\n  return NextResponse.json({ success: false }, { status: 500 });");
    const comment = wrap(`  logger.error('players', 'delete failed', { playerId /* err */ });
  return NextResponse.json({ success: false }, { status: 500 });`);
    expect(scanSource(single)).toHaveLength(1);
    expect(scanSource(template)).toHaveLength(1);
    expect(scanSource(comment)).toHaveLength(1);
  });

  it('flags a raw return when the caught name is used after the log call, not inside it', () => {
    const src = wrap(`  logger.error('players', 'delete failed')
  const reason = err
  return NextResponse.json({ success: false, reason }, { status: 500 });`);
    expect(scanSource(src)).toHaveLength(1);
  });

  it('accepts the caught error as a shorthand property, a member access or a template expression', () => {
    const shorthand = wrap(`  logger.error('players', 'delete failed', { err });
  return NextResponse.json({ success: false }, { status: 500 });`);
    const member = wrap(`  logger.error('players', 'delete failed', { message: err.message });
  return NextResponse.json({ success: false }, { status: 500 });`);
    const template = wrap("  logger.error('players', `delete failed: ${err}`);\n  return NextResponse.json({ success: false }, { status: 500 });");
    expect(scanSource(shorthand)).toHaveLength(0);
    expect(scanSource(member)).toHaveLength(0);
    expect(scanSource(template)).toHaveLength(0);
  });

  it('does not accept a logger.info call as the error log', () => {
    const src = wrap(`  logger.info('players', 'note', { error: err });
  return NextResponse.json({ success: false }, { status: 500 });`);
    expect(scanSource(src)).toHaveLength(1);
  });
});

describe('scanSource return forms', () => {
  const wrap = (ret) => `
try {
  work();
} catch (err) {
  ${ret}
}`;

  it.each([
    ['the static Response.json factory', "return Response.json({ success: false }, { status: 500 });"],
    ['the static Response.redirect factory', "return Response.redirect(url, 303);"],
    ['an awaited NextResponse', "return await NextResponse.json({ success: false }, { status: 500 });"],
    ['a parenthesised NextResponse', "return (NextResponse.json({ success: false }, { status: 500 }));"],
    ['an awaited, parenthesised new Response', "return await (new Response('x', { status: 500 }));"],
  ])('flags %s', (_name, ret) => {
    expect(scanSource(wrap(ret))).toHaveLength(1);
  });

  it('does not flag safeErrorResponse or a helper whose name only starts like a response', () => {
    expect(scanSource(wrap("return safeErrorResponse(err, 'Failed');"))).toHaveLength(0);
    expect(scanSource(wrap('return ResponseCache.get(key);'))).toHaveLength(0);
    expect(scanSource(wrap('return responseJson(body);'))).toHaveLength(0);
  });
});

describe('the scanned file list', () => {
  const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const files = new Set(listScannedFiles(REPO));

  it('is derived from the tree: route handlers, src/lib helpers and components alike', () => {
    for (const rel of [
      'src/app/api/players/route.ts',
      'src/lib/match/auto-confirm.ts',
      'src/lib/match/process-aggregates.ts',
      'src/lib/match/match-decisions-core.ts',
      'src/lib/match/match-children.ts',
      'src/lib/match/epb-matchday.ts',
      'src/app/layout.tsx',
    ]) {
      expect(files.has(rel), rel).toBe(true);
    }
    expect([...files].some((rel) => rel.startsWith('src/components/'))).toBe(true);
  });

  it('skips tests, declaration files and anything outside src/', () => {
    expect(isScannedFile('src/lib/match/__tests__/auto-confirm.test.ts')).toBe(false);
    expect(isScannedFile('src/lib/match/auto-confirm.test.ts')).toBe(false);
    expect(isScannedFile('src/lib/match/auto-confirm.spec.tsx')).toBe(false);
    expect(isScannedFile('src/types/global.d.ts')).toBe(false);
    expect(isScannedFile('scripts/check-safe-error-response.mjs')).toBe(false);
    expect(isScannedFile('src/lib/showdown/ingest.ts')).toBe(true);
    expect(isScannedFile('src/proxy.ts')).toBe(true);
    expect([...files].every((rel) => isScannedFile(rel))).toBe(true);
  });
});

describe('check-safe-error-response CLI', () => {
  const CLI = resolve(dirname(fileURLToPath(import.meta.url)), '../check-safe-error-response.mjs');
  let root = null;
  afterEach(() => {
    if (root) rmTree(root);
    root = null;
  });

  const run = (tree) => {
    root = mkdtempSync(join(tmpdir(), 'safe-error-'));
    for (const [rel, text] of Object.entries(tree)) {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      writeFileSync(join(root, rel), text);
    }
    return spawnSync(process.execPath, [CLI], { cwd: root, encoding: 'utf8', env: { ...process.env, ENFORCE: '1' } });
  };
  const offending = "export function f() {\n  try {\n    return work();\n  } catch (err) {\n    return NextResponse.json({ success: false }, { status: 500 });\n  }\n}\n";

  it('fails on an offender in a non-route file under src/lib', () => {
    const res = run({ 'src/lib/showdown/zz-plant.ts': offending, 'src/app/api/ok/route.ts': 'export const GET = () => null;\n' });
    expect(res.status).toBe(1);
    expect(res.stdout).toContain('src/lib/showdown/zz-plant.ts:5');
  });

  it.skipIf(process.platform === 'win32')('still scans when the script is reached through a symlinked path', () => {
    const link = mkdtempSync(join(tmpdir(), 'safe-error-link-'));
    try {
      symlinkSync(dirname(CLI), join(link, 'scripts'), 'dir');
      run({ 'src/lib/showdown/zz-plant.ts': offending });
      const res = spawnSync(process.execPath, [join(link, 'scripts', 'check-safe-error-response.mjs')], { cwd: root, encoding: 'utf8', env: { ...process.env, ENFORCE: '1' } });
      expect(res.status).toBe(1);
      expect(res.stdout).toContain('src/lib/showdown/zz-plant.ts:5');
    } finally {
      rmTree(link);
    }
  });

  it('passes a clean tree and ignores test files', () => {
    const res = run({ 'src/lib/showdown/__tests__/zz.test.ts': offending, 'src/app/api/ok/route.ts': 'export const GET = () => null;\n' });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('across 1 source files');
  });
});
