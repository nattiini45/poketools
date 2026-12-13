/**
 * The docs that describe CI name every gate the workflow runs, including the ones that are not visible
 * as workflow steps (the repo-wide guards inside the Vitest run), and the local pre-flight is the same
 * set. The wiki page lists the workflow's `build-and-test` commands one for one.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ciRunSteps } from '../verify-ci.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (file) => readFileSync(join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');

const remediation = read('docs/review-remediation.md');
const i18nDoc = read('docs/i18n.md');
const wiki = read('openwiki/operations/testing-and-ci.md');
const ci = read('.github/workflows/ci.yml');

const I18N_CHECK = 'ENFORCE=1 node scripts/check-i18n-strings.mjs --all';

/**
 * The status-check contexts the `main-protection` ruleset requires (GitHub: Settings > Rules; read with
 * `gh api repos/<owner>/<repo>/rules/branches/main`). Every one but the external review app is a workflow job.
 */
const REQUIRED_CONTEXTS = ['build-and-test', 'security / gitleaks', 'security / workflow-lint', 'title / pr-title', 'pawcommit-review'];
const EXTERNAL_CONTEXTS = new Set(['pawcommit-review']);

/** Every job of every workflow file as { file, context }: the job's `name:` (matrix values expanded) or its id. */
function workflowJobs(root = ROOT) {
  const dir = join(root, '.github', 'workflows');
  const jobs = [];
  for (const name of readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort()) {
    const file = `.github/workflows/${name}`;
    const text = readFileSync(join(dir, name), 'utf8').replace(/\r\n/g, '\n');
    const body = text.slice(text.search(/^jobs:\n/m));
    const starts = [...body.matchAll(/^ {2}([A-Za-z0-9_-]+):\n/gm)];
    starts.forEach((start, i) => {
      const job = body.slice(start.index, i + 1 < starts.length ? starts[i + 1].index : undefined);
      const named = /^ {4}name:\s*(.+?)\s*$/m.exec(job);
      const context = named ? named[1].replace(/^(['"])(.*)\1$/, '$2') : start[1];
      const matrix = /\$\{\{\s*matrix\.([\w-]+)\s*\}\}/.exec(context);
      if (!matrix) {
        jobs.push({ file, context });
        return;
      }
      const values = new RegExp(`^\\s+${matrix[1]}:\\s*\\[([^\\]]*)\\]`, 'm').exec(job);
      if (!values) throw new Error(`${file}: matrix.${matrix[1]} has no inline value list`);
      for (const value of values[1].split(',').map((v) => v.trim()).filter(Boolean)) {
        jobs.push({ file, context: context.replace(matrix[0], value) });
      }
    });
  }
  return jobs;
}

/** The fenced code block that follows the heading "4. Implement and validate". */
function preFlightBlock() {
  const section = remediation.slice(remediation.indexOf('## 4. Implement and validate'));
  const match = /```bash\n([\s\S]*?)```/.exec(section);
  if (!match) throw new Error('no pre-flight block under "4. Implement and validate"');
  return match[1];
}

describe('docs/review-remediation.md', () => {
  it('points at ci.yml for the step list and at verify:ci for the local mirror', () => {
    expect(remediation).toContain('.github/workflows/ci.yml');
    expect(remediation).toContain('npm run verify:ci');
  });

  it('names the guards that are not visible as workflow steps', () => {
    for (const name of [
      'source-line-endings',
      'check-i18n-strings',
      'typecheck:example',
      'check-safe-error-response',
      'check-mojibake',
      'npm audit',
    ]) {
      expect(remediation, name).toContain(name);
    }
    expect(remediation).toMatch(/NUL/);
  });

  it('runs the same enforcing commands CI runs in its local pre-flight', () => {
    const block = preFlightBlock();
    for (const command of [
      'npm run lint',
      'npm run typecheck:example',
      'npm run build',
      'npm test',
      'ENFORCE=1 node scripts/check-safe-error-response.mjs',
      'ENFORCE=1 node scripts/check-mojibake.mjs',
      I18N_CHECK,
    ]) {
      expect(block, command).toContain(command);
    }
  });

  it('does not freeze a step list that a new CI job would make stale', () => {
    expect(remediation).not.toMatch(/\bruns:\s*`npm audit/);
    expect(remediation).not.toMatch(/\bcoverage - a red step/);
  });
});

describe('the required status checks', () => {
  const jobs = workflowJobs();

  it('reads every workflow file', () => {
    expect(new Set(jobs.map((j) => j.file))).toEqual(
      new Set(['.github/workflows/ci.yml', '.github/workflows/codeql.yml', '.github/workflows/pr-title.yml', '.github/workflows/security.yml'])
    );
  });

  it('each required context but the external review app is a job of some workflow', () => {
    const contexts = new Set(jobs.map((j) => j.context));
    for (const context of REQUIRED_CONTEXTS.filter((c) => !EXTERNAL_CONTEXTS.has(c))) expect(contexts.has(context), context).toBe(true);
  });

  it('docs/review-remediation.md names every required context and the workflow file behind it', () => {
    for (const context of REQUIRED_CONTEXTS) expect(remediation, context).toContain(`\`${context}\``);
    for (const { file, context } of jobs.filter((j) => REQUIRED_CONTEXTS.includes(j.context))) expect(remediation, `${context}: ${file}`).toContain(file);
  });

  it('the wiki names every workflow job and its file', () => {
    for (const { file, context } of jobs) {
      expect(wiki, file).toContain(file === '.github/workflows/ci.yml' ? 'ci.yml' : `\`${file}\``);
      expect(wiki, context).toContain(`\`${context}\``);
    }
    for (const context of EXTERNAL_CONTEXTS) expect(wiki, context).toContain(`\`${context}\``);
  });
});

describe('docs/i18n.md', () => {
  it('says CI enforces the hard-coded string check and how to reproduce a failure', () => {
    expect(i18nDoc).toContain(I18N_CHECK);
    expect(i18nDoc).not.toMatch(/report-only/i);
    expect(i18nDoc).not.toMatch(/sweep flips/);
  });
});

describe('openwiki/operations/testing-and-ci.md', () => {
  it("lists every command of ci.yml's build-and-test job", () => {
    for (const { cmd } of ciRunSteps(ci)) expect(wiki, cmd).toContain(cmd);
  });

  it('describes the single Vitest run, the timeout and the in-suite guard', () => {
    expect(wiki).not.toMatch(/\*\*Tests\*\* — `npm test`/);
    expect(wiki).toContain('source-line-endings');
    expect(wiki).toMatch(/timeout/i);
    expect(wiki).toContain('CI_SKIP_BUILD_TYPECHECK');
  });
});
