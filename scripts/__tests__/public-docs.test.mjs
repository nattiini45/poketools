/**
 * Drift guards for the public documentation.
 *
 * The spec (docs/poketools-spec.md) is canonical, so its route map, table index and env list must
 * name things that exist. The checks run forward only (doc -> code): a doc may leave things out,
 * but what it names must be real. Files are enumerated through git (tracked plus untracked files
 * that are not ignored), so the gitignored companion overlay and its mirrored outputs never count:
 * a path that only a private overlay provides is not part of the public app.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => readFileSync(join(REPO_ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

/** Tracked files plus untracked, non-ignored ones (the public view of the working tree). */
function publicFiles(...pathspecs) {
  const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', ...pathspecs], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  return out.split('\0').filter((f) => f !== '' && existsSync(join(REPO_ROOT, f)));
}

/**
 * A doc section: from its heading line to the next heading of the same or a higher level. Lines
 * inside fenced code blocks are never headings (a `# comment` in a bash block is not one).
 */
function section(text, heading) {
  const lines = text.split('\n');
  const start = lines.indexOf(heading);
  if (start < 0) throw new Error(`heading not found: ${heading}`);
  const level = heading.match(/^#+/)[0].length;
  let fenced = false;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i].startsWith('```')) fenced = !fenced;
    const m = fenced ? null : lines[i].match(/^(#+) /);
    if (m && m[1].length <= level) {
      end = i;
      break;
    }
  }
  return lines.slice(start + 1, end).join('\n');
}

// ── Route resolution ─────────────────────────────────────────────────────────────────────────────

const isDynamic = (seg) => /^\[.*\]$/.test(seg);
const isCatchAll = (seg) => /^\[\[?\.\.\.[^\]]+\]\]?$/.test(seg);
const segmentMatches = (docSeg, routeSeg) => (isDynamic(docSeg) ? isDynamic(routeSeg) : docSeg === routeSeg);

/** App Router route entries: URL segments (route groups dropped) of every page.tsx / route.ts. */
export function appRoutes(files) {
  return files
    .filter((f) => /^src\/app\/.*\/(page\.tsx|route\.ts)$/.test(f) || /^src\/app\/(page\.tsx|route\.ts)$/.test(f))
    .map((f) => {
      const parts = f.replace(/^src\/app\//, '').split('/');
      const file = parts.pop();
      return {
        kind: file === 'route.ts' ? 'route' : 'page',
        segments: parts.filter((p) => !/^\(.*\)$/.test(p)),
        file: f,
      };
    });
}

/**
 * Does a documented path match a route entry? A literal segment matches only the same literal
 * folder; a dynamic doc segment (`[id]`) matches only a dynamic folder, whatever its name. So
 * `/teams/library` never falls through to `/teams/[id]`. A catch-all folder (`[...nextauth]`)
 * takes one or more trailing segments, an optional one (`[[...rest]]`) zero or more (issue #383:
 * `/api/auth/session` is served by `api/auth/[...nextauth]`).
 */
export function pathMatches(docPath, route) {
  const segs = docPath.split('/').filter(Boolean);
  const last = route.segments.at(-1);
  if (last !== undefined && isCatchAll(last)) {
    const fixed = route.segments.slice(0, -1);
    const min = last.startsWith('[[') ? 0 : 1;
    return segs.length >= fixed.length + min && fixed.every((s, i) => segmentMatches(segs[i], s));
  }
  if (segs.length !== route.segments.length) return false;
  return segs.every((s, i) => segmentMatches(s, route.segments[i]));
}

const resolves = (docPath, routes, kinds) => routes.some((r) => kinds.includes(r.kind) && pathMatches(docPath, r));

/**
 * The routes one written path stands for (issue #383): `{a,b}` braces and `a|b` segment
 * alternatives expand, a one-name brace (`{seasonId}`) or an angle placeholder (`<id>`) is a
 * dynamic segment. Null when an alternative is a glob or shorthand, which names no single route.
 */
export function expandApiPath(path) {
  const brace = path.match(/\{([^{}]*)\}/);
  if (brace) {
    const head = path.slice(0, brace.index);
    const tail = path.slice(brace.index + brace[0].length);
    const alts = brace[1].includes(',') ? brace[1].split(',') : [`[${brace[1]}]`];
    const expanded = alts.map((alt) => expandApiPath(head + alt + tail));
    return expanded.includes(null) ? null : [...new Set(expanded.flat())];
  }
  if (/\*|…|\.\.\./.test(path)) return null;
  let paths = [''];
  for (const seg of path.replace(/<([\w-]+)>/g, '[$1]').split('/').filter(Boolean)) {
    const alts = seg.split('|').filter(Boolean);
    paths = paths.flatMap((p) => alts.map((alt) => `${p}/${alt}`));
  }
  return paths;
}

/**
 * Literal `/api/...` paths in a text, braces, alternatives and placeholders expanded
 * (`expandApiPath`); shorthand (`…`, `...`), globs and query strings are skipped.
 */
export function apiPaths(text) {
  const found = new Set();
  for (const m of text.matchAll(/(?<![\w/.])\/api(?:\/(?:[A-Za-z0-9_\-[\]|]|\{[^{}\s`]*\}|<[\w-]+>)+)+/g)) {
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 4).replace(/^\//, '');
    // A glob (`/api/cron/*`) or shorthand (`/api/x/…`, `/api/x/...`) names no single route.
    if (after.startsWith('*') || after.startsWith('…') || after.startsWith('...')) continue;
    for (const p of expandApiPath(m[0]) ?? []) found.add(p);
  }
  return [...found];
}

/** Page paths at the start of a line inside the section's code blocks (`/leagues/[id]   …`). */
export function pagePaths(text) {
  const found = new Set();
  for (const block of text.matchAll(/```[a-z]*\n([\s\S]*?)```/g)) {
    for (const m of block[1].matchAll(/^(\/[A-Za-z0-9_\-/[\]]*)(?=\s|$)/gm)) {
      if (!m[1].startsWith('/api/')) found.add(m[1]);
    }
  }
  return [...found];
}

describe('route matcher', () => {
  const routes = appRoutes([
    'src/app/(player)/teambuilder/[tid]/page.tsx',
    'src/app/(public)/teams/library/page.tsx',
    'src/app/api/teams/share/route.ts',
    'src/app/api/teams/shared/[token]/route.ts',
  ]);

  it('never lets a literal segment fall through to a dynamic folder', () => {
    expect(resolves('/teambuilder/library', routes, ['page'])).toBe(false);
    expect(resolves('/teambuilder/[x]', routes, ['page'])).toBe(true);
    expect(resolves('/teams/library', routes, ['page'])).toBe(true);
  });

  it('matches dynamic segments by position, not by name, and drops route groups', () => {
    expect(resolves('/api/teams/shared/[t]', routes, ['route'])).toBe(true);
    expect(resolves('/api/teams/share/[token]', routes, ['route'])).toBe(false);
    expect(resolves('/api/teams/[id]/share', routes, ['route'])).toBe(false);
  });

  it('extracts literal api paths and skips shorthand and globs', () => {
    const text = 'GET /api/a/[id] x; POST …/b; `/api/cron/*` and /api/c/… and POST /api/d/route.';
    expect(apiPaths(text).sort()).toEqual(['/api/a/[id]', '/api/d/route']);
  });

  it('expands braces, alternatives and placeholders, and skips a glob inside a brace (issue #383)', () => {
    const text = '`/api/x/{a,b/[id]}`, `/api/teams/[id]/share|fork`, `/api/m/<id>`, `/api/s/{seasonId}/t`, `/api/{p,q}/**`, `/api/r/{c,d/**}`';
    expect(apiPaths(text).sort()).toEqual([
      '/api/m/[id]',
      '/api/s/[seasonId]/t',
      '/api/teams/[id]/fork',
      '/api/teams/[id]/share',
      '/api/x/a',
      '/api/x/b/[id]',
    ]);
  });

  it('lets a catch-all folder take the trailing segments (issue #383)', () => {
    const auth = appRoutes(['src/app/api/auth/[...nextauth]/route.ts', 'src/app/creator/wiki/[[...rest]]/page.tsx']);
    expect(resolves('/api/auth/session', auth, ['route'])).toBe(true);
    expect(resolves('/api/auth/callback/discord', auth, ['route'])).toBe(true);
    expect(resolves('/api/auth', auth, ['route'])).toBe(false);
    expect(resolves('/api/other/session', auth, ['route'])).toBe(false);
    expect(resolves('/creator/wiki', auth, ['page'])).toBe(true);
    expect(resolves('/creator/wiki/pokemon/x', auth, ['page'])).toBe(true);
  });
});

// ── The spec ─────────────────────────────────────────────────────────────────────────────────────

const SPEC = read('docs/poketools-spec.md');
const ROUTES = appRoutes(publicFiles('src/app'));

describe('docs/poketools-spec.md section 5 (route map)', () => {
  const s5 = section(SPEC, '## 5. Route Map');

  it('every literal /api path in the spec resolves to a route.ts', () => {
    const missing = apiPaths(SPEC).filter((p) => !resolves(p, ROUTES, ['route']));
    expect(missing).toEqual([]);
  });

  it('every page path in the section 5 code blocks resolves to a page.tsx or route.ts', () => {
    const pages = pagePaths(s5);
    expect(pages.length).toBeGreaterThan(30);
    const missing = pages.filter((p) => !resolves(p, ROUTES, ['page', 'route']));
    expect(missing).toEqual([]);
  });

  it('lists every vercel.json cron, and every cron route checks CRON_SECRET', () => {
    const { crons } = JSON.parse(read('vercel.json'));
    expect(crons.length).toBeGreaterThan(0);
    for (const { path } of crons) {
      expect(s5).toContain(path);
      expect(read(`src/app${path}/route.ts`)).toContain('CRON_SECRET');
    }
  });

  it('documents no co-pilot route (struck: never built)', () => {
    expect(SPEC).not.toMatch(/\/api\/teams\/co-pilot/);
    expect(SPEC).not.toMatch(/AI_SLOT_COACH_DAILY_LIMIT|TEAM_LIBRARY_ENABLED/);
  });
});

/**
 * Paths a doc names as the namespace of a family of routes, not as one route (`/api/admin`
 * routes, "the routes under `…/wiki/moderation`"). Each must still be the prefix of a route.
 */
export const API_NAMESPACES = [
  { path: '/api/admin', reason: 'the admin API as a whole (docs/admin.md: "all other `/api/admin` routes")' },
  { path: '/api/seasons/[id]/phases/[phaseId]/wiki/moderation', reason: 'docs/wiki.md: the moderation routes sit under it' },
  { path: '/api/seasons/[id]/format/actions', reason: 'docs/season.md: live-format routes under `format/{…,actions,…}`' },
  { path: '/api/seasons/[id]/format/relations', reason: 'docs/season.md: live-format routes under `format/{…,relations}`' },
];

/** Routes a doc names only to say they are gone. Each must still be cited by its doc and still not resolve. */
export const REMOVED_API_MENTIONS = [
  { doc: 'docs/teambuilder-reference.md', path: '/api/pkmn/format-defaults', reason: 'the doc says it was removed with the old ruleset builder' },
  { doc: 'docs/insights.md', path: '/api/matches', reason: 'the doc says the head-to-head card used to call it and it does not exist' },
];

const prefixesRoute = (docPath, routes) => {
  const segs = docPath.split('/').filter(Boolean);
  return routes.some(
    (r) => r.kind === 'route' && r.segments.length > segs.length && segs.every((s, i) => segmentMatches(s, r.segments[i])),
  );
};

describe('live docs name only api routes that exist (issue #383)', () => {
  it('every literal /api path in a live doc resolves to a route.ts', () => {
    const namespaces = new Set(API_NAMESPACES.map((n) => n.path));
    const dead = [];
    for (const f of citingDocs()) {
      for (const p of apiPaths(read(f))) {
        if (resolves(p, ROUTES, ['route'])) continue;
        if (namespaces.has(p) && prefixesRoute(p, ROUTES)) continue;
        if (REMOVED_API_MENTIONS.some((e) => e.doc === f && e.path === p)) continue;
        dead.push(`${f}: ${p}`);
      }
    }
    expect(dead).toEqual([]);
  });

  it('scans every live doc, the instruction files included', () => {
    expect(citingDocs()).toEqual(expect.arrayContaining(['docs/teambuilder-editor.md', 'src/app/AGENTS.md', 'README.md', 'openwiki/quickstart.md']));
  });

  it('keeps every tolerance live: a namespace prefixes a route and is none, a removed route is still cited and still gone', () => {
    for (const { path, reason } of API_NAMESPACES) {
      expect(reason.length).toBeGreaterThan(10);
      expect(prefixesRoute(path, ROUTES)).toBe(true);
      expect(resolves(path, ROUTES, ['route'])).toBe(false);
    }
    for (const { doc, path, reason } of REMOVED_API_MENTIONS) {
      expect(reason.length).toBeGreaterThan(10);
      expect(apiPaths(read(doc))).toContain(path);
      expect(resolves(path, ROUTES, ['route'])).toBe(false);
    }
  });

  it('a tolerance covers only its own doc and path (a planted dead route elsewhere fails)', () => {
    const planted = apiPaths('see `/api/admin/zz-gone` and `/api/pkmn/format-defaults`');
    expect(planted.filter((p) => !resolves(p, ROUTES, ['route']))).toEqual(['/api/admin/zz-gone', '/api/pkmn/format-defaults']);
    expect(REMOVED_API_MENTIONS.some((e) => e.doc === 'docs/ai.md')).toBe(false);
  });
});

describe('docs/poketools-spec.md section 4 (schema)', () => {
  const index = section(SPEC, '### 4.13 Table index');
  const types = read('src/types/database.ts');
  const publicStart = types.indexOf('public: {');
  const tablesStart = types.indexOf('Tables: {', publicStart);
  const tablesEnd = types.indexOf('Views: {', tablesStart);
  const tables = [...types.slice(tablesStart, tablesEnd).matchAll(/^ {6}([a-z_0-9]+): \{$/gm)].map((m) => m[1]);
  const indexed = [...index.matchAll(/^\| `([a-z_0-9]+)` \|/gm)].map((m) => m[1]);

  it('reads the table list from src/types/database.ts', () => {
    expect(tables.length).toBeGreaterThan(50);
    expect(tables).toContain('players');
  });

  it('section 4.13 names every table exactly once', () => {
    expect(tables.filter((t) => !indexed.includes(t))).toEqual([]);
    expect(indexed.filter((t, i) => indexed.indexOf(t) !== i)).toEqual([]);
  });

  it('section 4.13 names no table that does not exist', () => {
    expect(indexed.filter((t) => !tables.includes(t))).toEqual([]);
  });

  it('carries no stale "Phase 2" label on shipped draft tables', () => {
    expect(section(SPEC, '## 4. Database Schema (Supabase / Postgres)')).not.toMatch(/Phase 2/);
  });
});

describe('docs/poketools-spec.md section 13 (environment)', () => {
  const s13 = section(SPEC, '## 13. Environment Variables');
  const example = read('.env.example');
  const exampleKeys = new Set([...example.matchAll(/^(?:#\s*)?([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]));
  const block = s13.match(/```bash\n([\s\S]*?)```/);

  it('has a variable block', () => {
    expect(block).not.toBeNull();
  });

  it('every variable it names is an .env.example key', () => {
    const vars = [...block[1].matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]);
    expect(vars.length).toBeGreaterThan(8);
    expect(vars.filter((v) => !exampleKeys.has(v))).toEqual([]);
  });

  it('includes the variables the code requires to run its core flows', () => {
    for (const v of ['NEXT_PUBLIC_SUPABASE_ANON_KEY', 'CRON_SECRET', 'BOOTSTRAP_SECRET', 'FORMAT_PACK']) {
      expect(block[1]).toMatch(new RegExp(`^${v}=`, 'm'));
    }
  });
});

// ── Setup docs ───────────────────────────────────────────────────────────────────────────────────

describe('setup docs', () => {
  const readme = read('README.md');
  const quickstart = read('openwiki/quickstart.md');

  it('the wiki quick start includes the database steps the README has', () => {
    for (const doc of [readme, quickstart]) {
      expect(doc).toContain('npx supabase start');
      expect(doc).toContain('npx supabase db reset');
    }
    expect(quickstart).toContain('../README.md');
  });

  it('every variable the README marks Required is an .env.example key', () => {
    const required = readme.slice(readme.indexOf('\nRequired:\n'), readme.indexOf('\nRecommended:\n'));
    const names = [...required.matchAll(/`([A-Z][A-Z0-9_]+)`/g)].map((m) => m[1]);
    const example = read('.env.example');
    expect(names.length).toBeGreaterThan(5);
    for (const n of names) expect(example).toMatch(new RegExp(`^(#\\s*)?${n}=`, 'm'));
  });

  it('the README explains the example format pack and links the pack guide', () => {
    expect(readme).toContain('FORMAT_PACK');
    expect(readme).toContain('docs/format-packs.md#writing-your-own-pack');
    expect(read('docs/format-packs.md')).toMatch(/^## Writing Your Own Pack$/m);
  });

  it('the README links the backup guide, which exists', () => {
    expect(readme).toContain('docs/operations-backup.md');
    expect(existsSync(join(REPO_ROOT, 'docs/operations-backup.md'))).toBe(true);
  });
});

describe('docs/operations-backup.md', () => {
  const doc = read('docs/operations-backup.md');

  it('every migration it cites exists', () => {
    const cited = [...doc.matchAll(/(\d{14}_[a-z0-9_]+\.sql)/g)].map((m) => m[1]);
    expect(cited.length).toBeGreaterThan(0);
    for (const f of cited) expect(existsSync(join(REPO_ROOT, 'supabase/migrations', f))).toBe(true);
  });

  it('every table it names in backticks is a real table', () => {
    const types = read('src/types/database.ts');
    const named = [...doc.matchAll(/`([a-z]+_[a-z_]+)`/g)].map((m) => m[1]).filter((n) => !n.includes('session_replication'));
    const tableLike = named.filter((n) => types.includes(`      ${n}: {`) || /(_log|_stats|_history|aggregates)$/.test(n));
    for (const t of tableLike) expect(types).toContain(`      ${t}: {`);
  });

  it('documents CONCURRENTLY and a lock timeout for migrations', () => {
    expect(doc).toContain('CREATE INDEX CONCURRENTLY');
    expect(doc).toContain('lock_timeout');
  });

  it('cites the Supabase pages its plan table and restore command come from', () => {
    expect(doc).toContain('https://supabase.com/docs/guides/platform/backups');
    expect(doc).toContain('https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore');
  });
});

describe('AGENTS.md hard rules', () => {
  it('names no exception to the no-masking rule', () => {
    const agents = read('AGENTS.md');
    expect(agents).not.toMatch(/known exceptions?/i);
    expect(agents).not.toMatch(/log the error and return `null`/);
  });
});

// ── Naming and ownership ─────────────────────────────────────────────────────────────────────────

describe('product name and glossary', () => {
  it('docs/challonge-mapping.md does not name the community', () => {
    expect(read('docs/challonge-mapping.md')).not.toMatch(/\bPLC\b/);
  });

  it('PRODUCT.md names the product PokéTools, never the community', () => {
    const product = read('PRODUCT.md');
    expect(product).not.toMatch(/\bPLC\b/);
    expect(product).toMatch(/^PokéTools — /m);
  });

  it('CONTEXT.md is the route-world glossary and its Colossal threshold matches the code', () => {
    const context = read('CONTEXT.md');
    expect(context.split('\n')[0]).toBe('# Route World Glossary');
    const doc = context.match(/\*\*Colossal rule\*\*[^\n]*\n[^\n]*taller than (\d+(?:\.\d+)?) m/);
    const code = read('src/lib/route-world/teams-formation.ts').match(/export const TEAMS_COLOSSAL_M = (\d+(?:\.\d+)?);/);
    expect(doc).not.toBeNull();
    expect(code).not.toBeNull();
    expect(Number(doc[1])).toBe(Number(code[1]));
  });

  it("CONTEXT.md's Focus panel names every focus URL parameter of the plaza theme", () => {
    const focus = read('CONTEXT.md').match(/\*\*Focus panel\*\*:\n([^\n]*)/)[1];
    const params = read('src/components/world/themes/plaza/theme.ts').match(/panelParams: \[([^\]]*)\]/)[1];
    const names = [...params.matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
    expect(names.length).toBeGreaterThan(0);
    for (const n of names) expect(focus).toContain(`?${n}=`);
  });
});

/**
 * Ids that only resolve in the maintainer's private notes: audit leads, review critiques, private
 * design-spec sections, deferred-work rows and dated owner rulings. Applied migrations keep theirs
 * (they are never edited), so the source scan skips `supabase/migrations/`.
 */
const INTERNAL_REF = /audit lead|\bCF-\d{2}\b|critique [A-Z]?\d|draft-backend|\bD-\d{3}\b|owner decision (\d{4}|pending|on)|\bcard C-\d{3}\b/i;

describe('public source (internal references)', () => {
  const files = publicFiles('src', 'scripts', 'openwiki', ':(glob)*.md', 'docs').filter(
    (f) => /\.(c?m?[jt]sx?|md|json|css|sql|py)$/.test(f) && f !== 'scripts/__tests__/public-docs.test.mjs'
  );

  it('scans the public source', () => {
    expect(files).toContain('src/lib/draft/snapshot.ts');
  });

  it('cites no private review, audit or spec ids', () => {
    expect(files.filter((f) => INTERNAL_REF.test(read(f)))).toEqual([]);
  });
});

describe('public docs (owner rulings)', () => {
  const docs = publicFiles(':(glob)*.md', 'docs', 'openwiki').filter(
    (f) => f.endsWith('.md') && !f.startsWith('docs/format-pack-private/') && !f.startsWith('docs/superpowers/')
  );

  it('scans the public markdown', () => {
    expect(docs).toContain('README.md');
    expect(docs).toContain('docs/poketools-spec.md');
  });

  it('never point at the removed co-pilot doc (only the deprecation record names it)', () => {
    const hits = docs.filter((f) => f !== 'docs/deprecations.md' && read(f).includes('teambuilder-ai-copilot.md'));
    expect(hits).toEqual([]);
  });

  it('carry no stale query-module count', () => {
    const hits = docs.filter((f) => /~\s?29 (query |table)?[a-z/-]*\s?modules/i.test(read(f)));
    expect(hits).toEqual([]);
  });

  it('carry no internal review or decision IDs', () => {
    const hits = docs.filter((f) => /code review [A-Z]\d|owner decision D\d/i.test(read(f)));
    expect(hits).toEqual([]);
  });

  it('relative links resolve', () => {
    const broken = [];
    for (const f of docs) {
      for (const m of read(f).matchAll(/\]\(([^)\s]+)\)/g)) {
        const target = m[1].split('#')[0];
        if (target === '' || /^[a-z]+:/i.test(target)) continue;
        const rel = posix.normalize(posix.join(posix.dirname(f), target));
        if (!existsSync(join(REPO_ROOT, rel))) broken.push(`${f} -> ${m[1]}`);
      }
    }
    expect(broken).toEqual([]);
  });

  it('the anchor of a relative .md link names a heading of the target file (issue #146)', () => {
    // GitHub's heading slugger (verified against the rendered anchors): lowercase, drop
    // punctuation except - and _ (keeps accented letters like é and combining marks), THEN map
    // each whitespace character to its own hyphen - no collapsing, so `A & B` -> `a--b` while
    // `control (`x`) and` -> `control-x-and` (the parens leave single spaces).
    const slug = (heading) =>
      heading
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\p{M}_ -]/gu, '')
        .replace(/\s/g, '-');
    const anchorsOf = new Map();
    const headings = (rel) => {
      if (!anchorsOf.has(rel)) {
        anchorsOf.set(
          rel,
          new Set(
            (read(rel).replace(/```[\s\S]*?```/g, '').match(/^#{1,6}\s+.+$/gm) ?? [])
              .map((h) => slug(h.replace(/^#{1,6}\s+/, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'))),
          ),
        );
      }
      return anchorsOf.get(rel);
    };
    const dead = [];
    for (const f of docs) {
      for (const m of read(f).matchAll(/\]\(([^)\s#]+)#([^)\s]+)\)/g)) {
        const target = m[1];
        if (target === '' || /^[a-z]+:/i.test(target) || !target.endsWith('.md')) continue;
        const rel = posix.normalize(posix.join(posix.dirname(f), target));
        if (!existsSync(join(REPO_ROOT, rel))) continue;
        let fragment;
        try {
          fragment = decodeURIComponent(m[2]);
        } catch {
          fragment = m[2];
        }
        if (!headings(rel).has(fragment.toLowerCase())) dead.push(`${f} -> ${m[0]}`);
      }
    }
    expect(dead).toEqual([]);
  });
});

// ── Source paths cited by the docs ───────────────────────────────────────────────────────────────

/**
 * Docs that may name paths that no longer exist, each with its reason. Anything else that cites
 * a missing `src/...` path fails.
 */
export const DEAD_PATH_EXEMPT = [
  { match: (f) => f.startsWith('docs/archive/'), reason: 'archived records describe the tree as it was' },
  { match: (f) => f.startsWith('docs/superpowers/'), reason: 'dated plans and specs describe the tree as it was' },
  { match: (f) => f === 'docs/deprecations.md', reason: 'its job is to name files that were deleted' },
];

/** Backticked repo paths of a markdown text with their 1-based line numbers (issue #147: `src/` used to be the only scanned root). */
export function citedSrcPaths(text) {
  const found = [];
  text.split('\n').forEach((line, i) => {
    for (const m of line.matchAll(/`((?:src|scripts|supabase|public|e2e|openwiki|docs)\/[^`\s]+)`/g)) {
      const path = m[1]
        .replace(/(?::\d+(?:-\d+)?|#L\d+(?:-L\d+)?)$/, '')
        .replace(/#.*$/, '') // `file.sql#function_name` names a symbol inside the file
        .replace(/[.,;:]+$/, '');
      // `a|b` alternations, placeholders and ellipses name no single path.
      if (/[|<>{}$…]|\.\.\./.test(path)) continue;
      found.push({ line: i + 1, path });
    }
  });
  return found;
}

/** The gitignored companion overlay: its files exist on a maintainer's machine only, and the docs name them on purpose. */
export const OVERLAY_PATH_PREFIX = 'src/format-packs/private/';

/**
 * Paths the docs legitimately cite that are not in the tree (issue #147): runtime cache directories
 * the generators create, the private overlay's migration folder and the third-party art the README
 * says is not part of this repository.
 */
export const CITED_PATH_EXEMPT_PREFIXES = [
  OVERLAY_PATH_PREFIX,
  'scripts/pkmn-i18n/',
  'scripts/world-assets/',
  'scripts/sprites/',
  'supabase/migrations-private/',
  'public/avatar/',
  'public/models/',
];

/** A cited path resolves to a file or directory; a glob resolves when the directory before its first star does. */
export function srcPathExists(path, exists = (p) => existsSync(join(REPO_ROOT, p))) {
  if (CITED_PATH_EXEMPT_PREFIXES.some((prefix) => path.startsWith(prefix))) return true;
  const star = path.indexOf('*');
  if (star < 0) return exists(path.replace(/\/+$/, ''));
  const dir = path.slice(0, star).replace(/[^/]*$/, '').replace(/\/+$/, '');
  return dir === '' || exists(dir);
}

const citingDocs = () =>
  publicFiles('docs', 'openwiki', ':(glob)*.md', ':(glob)**/AGENTS.md').filter(
    (f) =>
      f.endsWith('.md') &&
      (f.startsWith('docs/') || f.startsWith('openwiki/') || /(^|\/)AGENTS\.md$/.test(f) || ['CONTRIBUTING.md', 'README.md'].includes(f)) &&
      !DEAD_PATH_EXEMPT.some((e) => e.match(f))
  );

describe('docs hold no control characters', () => {
  // A "\a" in a replacement string (a "\a" escape turned into BEL) corrupts a link label or a name.
  const CONTROL = {
    test: (text) => [...text].some((ch) => {
      const code = ch.charCodeAt(0);
      return (code < 32 && ![9, 10, 13].includes(code)) || code === 127;
    }),
  };

  it('no markdown file under docs/, openwiki/ or the root carries one', () => {
    const bad = publicFiles('docs', 'openwiki', ':(glob)*.md', ':(glob)**/AGENTS.md')
      .filter((f) => f.endsWith('.md') && CONTROL.test(read(f)));
    expect(bad).toEqual([]);
  });

  // Issue #145: a stray control character corrupts a source comment the same way it corrupts a doc
  // (real cases: a raw backspace for a word-boundary, a form feed inside a comment). Deliberate
  // fixtures (a file whose point is to feed a raw control character to the code under test) go on
  // the exempt list with their reason; a `\u0007` escape in source is ASCII text and never matches.
  const CONTROL_SOURCE_EXEMPT = [
    // { match: (f) => f === 'path/to/fixture.test.ts', reason: 'why the raw character is the fixture' },
  ];
  it('no source file carries one (comments, regexes, strings alike)', () => {
    // Git pathspec globs do not expand {a,b} braces: one pattern per extension.
    const bad = publicFiles(
      ':(glob)src/**/*.ts',
      ':(glob)src/**/*.tsx',
      ':(glob)src/**/*.mts',
      ':(glob)scripts/**/*.ts',
      ':(glob)scripts/**/*.mjs',
      ':(glob)e2e/**/*.ts',
      ':(glob)supabase/migrations/*.sql',
    ).filter((f) => !CONTROL_SOURCE_EXEMPT.some((e) => e.match(f)) && CONTROL.test(read(f)));
    expect(bad).toEqual([]);
  });

  it('flags a planted BEL character', () => {
    expect(CONTROL.test('[\u0007i-agent.md](./ai-agent.md)')).toBe(true);
    expect(CONTROL.test('line one\r\nline two\tcolumn')).toBe(false);
  });
});
describe('docs cite source paths that exist', () => {
  it('scans the canonical instruction files and the module docs', () => {
    const docs = citingDocs();
    for (const f of ['AGENTS.md', 'README.md', 'CONTRIBUTING.md', 'docs/utils.md', 'openwiki/domain/core-modules.md']) {
      expect(docs).toContain(f);
    }
    expect(docs).not.toContain('docs/deprecations.md');
  });

  it('every backticked src/ path in a live doc resolves', () => {
    const dead = [];
    for (const f of citingDocs()) {
      for (const { line, path } of citedSrcPaths(read(f))) if (!srcPathExists(path)) dead.push(`${f}:${line} ${path}`);
    }
    expect(dead).toEqual([]);
  });

  it('fails on a path that was deleted (a planted date.ts), and ignores :line suffixes and globs', () => {
    const planted = citedSrcPaths('see `src/lib/utils/date.ts` and `src/lib/utils/cn.ts:12` and `src/lib/utils/*.ts`');
    expect(planted.map((p) => p.path)).toEqual(['src/lib/utils/date.ts', 'src/lib/utils/cn.ts', 'src/lib/utils/*.ts']);
    expect(planted.filter((p) => !srcPathExists(p.path)).map((p) => p.path)).toEqual(['src/lib/utils/date.ts']);
  });

  it('scans backticked paths outside src/ too; a planted missing scripts/ file fails (issue #147)', () => {
    const planted = citedSrcPaths('run `scripts/lib/xlsx.ts` after `scripts/import-point-buy.ts` and `scripts/pkmn-i18n/cache/`');
    expect(planted.map((p) => p.path)).toEqual(['scripts/lib/xlsx.ts', 'scripts/import-point-buy.ts', 'scripts/pkmn-i18n/cache/']);
    expect(planted.filter((p) => !srcPathExists(p.path)).map((p) => p.path)).toEqual(['scripts/lib/xlsx.ts']);
    // Runtime caches, the private overlay and third-party art are exempt by design.
    for (const p of [
      'scripts/world-assets/out',
      'scripts/sprites/cache',
      'supabase/migrations-private/0001.sql',
      'public/avatar/x.png',
      'public/models/draft-room/x.glb',
    ]) {
      expect(srcPathExists(p, () => false)).toBe(true);
    }
  });

  it('accepts a path of the private overlay, which a public checkout does not hold', () => {
    expect(srcPathExists('src/format-packs/private/index.ts', () => false)).toBe(true);
    expect(srcPathExists('src/format-packs/example-gone/index.ts', () => false)).toBe(false);
  });

  it('keeps every exemption reasoned', () => {
    expect(DEAD_PATH_EXEMPT.map((e) => e.reason).every((r) => r.length > 10)).toBe(true);
    expect(DEAD_PATH_EXEMPT).toHaveLength(3);
  });
});

// ── Feature-flag registry ────────────────────────────────────────────────────────────────────────

/** `NEXT_PUBLIC_*` keys a flag module reads from `process.env`. */
export function flagKeys(source) {
  return [...new Set([...source.matchAll(/process\.env\.(NEXT_PUBLIC_[A-Z0-9_]+)/g)].map((m) => m[1]))].sort();
}

/** Flag keys that open a row of the `## Flags` table. */
export function flagRows(doc) {
  const rows = section(doc, '## Flags')
    .split('\n')
    .map((l) => l.match(/^\|\s*`(NEXT_PUBLIC_[A-Z0-9_]+)`/))
    .filter(Boolean)
    .map((m) => m[1]);
  return [...new Set(rows)].sort();
}

describe('docs/feature-flags.md', () => {
  const code = flagKeys(read('src/lib/feature-flags.ts'));
  const rows = flagRows(read('docs/feature-flags.md'));

  it('has a row for every flag of src/lib/feature-flags.ts and none for a flag it does not define', () => {
    expect(code.length).toBeGreaterThan(0);
    expect(rows).toEqual(code);
  });

  it('every flag is an .env.example key', () => {
    const keys = new Set([...read('.env.example').matchAll(/^#?\s*([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]));
    expect(code.filter((k) => !keys.has(k))).toEqual([]);
  });

  it('notices a flag that was added to the code without a row', () => {
    const planted = flagKeys(`${read('src/lib/feature-flags.ts')}\nexport const ZZ = process.env.NEXT_PUBLIC_ZZ_TEST === 'true';`);
    expect(planted).not.toEqual(rows);
    expect(planted).toContain('NEXT_PUBLIC_ZZ_TEST');
  });
});

// ── Module doc trees and test-file claims ────────────────────────────────────────────────────────

/**
 * The first fenced block under a `File Structure` heading of any level (`##` or `###`;
 * issue #128 — a `###` heading used to hide the whole doc from the guard), or null.
 */
export function fileStructureBlock(doc) {
  const heading = doc.split('\n').find((l) => /^#+ File Structure\s*$/.test(l));
  if (!heading) return null;
  let body;
  try {
    body = section(doc, heading);
  } catch {
    return null;
  }
  return body.match(/```[a-z]*\n([\s\S]*?)```/)?.[1] ?? null;
}

/**
 * Modules whose trees a doc owns: its own name, plus every module its tree claims by rooting it
 * (issue #153 — a rooted-but-unowned module was checked by nobody). A doc must cover every module
 * it roots; `SUMMARIZED_MODULES` is the opt-out for deliberate overviews.
 */
const DOC_MODULES = {
  'ruleset-studio': ['ruleset-kit', 'ruleset-studio', 'studio-core'],
  'draft-room': ['draft-room', 'draft-ui', 'draft-finder'],
  'format-packs': ['format-pack', 'pack-extensions'],
  'season': ['season', 'league-trash'],
  'visual-harness': ['visual-seed'],
  'security-patterns': ['security'],
};

/**
 * Modules a doc summarizes instead of covering: it may root them without naming every top-level
 * file (worlds.md's route-world tree is an intentional overview of a 50+ file module).
 */
const SUMMARIZED_MODULES = { worlds: ['route-world'], 'format-kit': ['format-engine', 'format-studio'] };

/** Directory roots of a tree: lines that start at column 0 with `src/lib/<module>/` and name no file. */
export function treeRoots(block) {
  return block
    .split('\n')
    .map((l) => l.match(/^src\/lib\/([\w-]+)\/?(?:[\s#].*)?$/)?.[1])
    .filter(Boolean);
}

/**
 * The modules a doc is answerable for: its own name, or the ones DOC_MODULES lists, when its tree
 * has their roots. A doc whose tree roots nothing at all falls back to its own candidate list
 * (issue #358 — docs/design.md's tree lists only non-module lines, so without the fallback the
 * file-structure check dropped the doc while the testing check still held it answerable; the two
 * halves of the guard now agree on which docs are module docs).
 */
export function ownedModules(docName, block) {
  const candidates = DOC_MODULES[docName] ?? [docName];
  const roots = new Set(treeRoots(block));
  if (roots.size === 0) return candidates;
  return candidates.filter((m) => roots.has(m));
}

const globToRegExp = (g) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[\\w.-]*')}$`);

/** Top-level files a tree names, directly or through a `*` pattern (`epb-*.ts`), as matchers. */
export function treeMatchers(block) {
  const tokens = block.match(/[\w.*-]*[\w*]\.(?:tsx?|mjs|json)\b/g) ?? [];
  return tokens.map(globToRegExp);
}

export function uncoveredFiles(block, files) {
  const matchers = treeMatchers(block);
  // A .json file counts only as an entry of its own: a comment naming the data a module reads lists nothing.
  const entries = treeEntries(block)
    .flatMap(({ path }) => expandTreePath(path.split('/').pop()))
    .map(globToRegExp);
  return files.filter((f) => !(f.endsWith('.json') ? entries : matchers).some((re) => re.test(f)));
}

const isTreeName = (word) => /^[\w.\-[\]()*{},@+/]+$/.test(word) && (word.endsWith('/') || /\.[A-Za-z0-9]+$/.test(word));

/**
 * The paths a tree names, each resolved against the directory it sits under (issue #374): a line
 * at column 0 is a repo path, a `├── ` / `└── ` entry nests four columns per level. An entry may
 * name several files (`a.ts b.ts`, `a.ts / b.ts`); the names end at two spaces, at a `#` comment
 * (glued to the name or not) or at the first word that is not a name, and a line without a branch (a
 * continued description) names nothing.
 * `dir` is the directory the entry sits in ('' for a root).
 */
export function treeEntries(block) {
  const entries = [];
  const dirs = [];
  block.split('\n').forEach((line, i) => {
    const branch = line.match(/^((?:[│ ] {3})*)[├└]── (.*)$/);
    let depth;
    let text;
    if (branch) {
      depth = branch[1].length / 4 + 1;
      text = branch[2];
    } else if (/^[^\s│├└]/.test(line)) {
      depth = 0;
      text = line;
    } else return;
    dirs.length = depth;
    const parent = depth === 0 ? '' : dirs[depth - 1];
    const names = [];
    for (const word of text.split(/\s{2,}/)[0].split(' ')) {
      const comment = word.indexOf('#');
      const name = (comment === -1 ? word : word.slice(0, comment)).replace(/[,;:]+$/, '');
      if (name === '/') continue;
      if (!isTreeName(name)) break;
      names.push(name);
      if (comment !== -1) break;
    }
    if (parent === undefined) return;
    dirs[depth] = names.length === 1 && names[0].endsWith('/') ? parent + names[0] : undefined;
    for (const name of names) entries.push({ line: i + 1, dir: parent, path: parent + name });
  });
  return entries;
}

/**
 * The paths a tree path stands for: `{a,b}` braces expand, and so does the two-file shorthand
 * `name(.server).ts` (both files). A `(group)` that is a whole segment is a route group and stays.
 */
export function expandTreePath(path) {
  const brace = path.match(/\{([^{}]*)\}/);
  if (brace) {
    return brace[1].split(',').flatMap((alt) => expandTreePath(path.slice(0, brace.index) + alt + path.slice(brace.index + brace[0].length)));
  }
  const optional = path.match(/(?<=[^/])\(([^()/]+)\)/);
  if (optional) {
    const before = path.slice(0, optional.index);
    const after = path.slice(optional.index + optional[0].length);
    return [...expandTreePath(before + after), ...expandTreePath(before + optional[1] + after)];
  }
  return [path];
}

/** Tree paths only the gitignored companion overlay provides: a public checkout holds none of them. */
export const TREE_OVERLAY_PREFIXES = [OVERLAY_PATH_PREFIX, 'supabase/migrations-private/', 'docs/format-pack-private/'];

/** Every public file, and every directory above one (with its trailing slash). */
function publicPathSet() {
  const known = new Set();
  for (const f of publicFiles()) {
    known.add(f);
    const parts = f.split('/');
    for (let i = 1; i < parts.length; i++) known.add(`${parts.slice(0, i).join('/')}/`);
  }
  return known;
}

/** Does every path a tree path stands for exist in the public tree? A `*` pattern needs one match. */
export function treePathExists(path, known) {
  if (TREE_OVERLAY_PREFIXES.some((prefix) => path.startsWith(prefix))) return true;
  return expandTreePath(path).every((p) => {
    if (!p.includes('*')) return known.has(p);
    const re = new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')}$`);
    return [...known].some((k) => re.test(k));
  });
}

/** Directories a tree lists only in part, said by an `…` (or `...`) entry under them. */
export function partialDirs(block) {
  const marker = '__elided__.ts';
  const marked = block.replace(/^((?:[│ ] {3})*[├└]── )(?:…|\.\.\.)(?=\s|$)/gm, `$1${marker}`);
  return new Set(treeEntries(marked).filter(({ path }) => path.endsWith(marker)).map(({ dir }) => dir));
}

/**
 * Files missing from the directories a tree opens outside `src/lib` (issue #419): a directory whose
 * files the tree lists by name lists every one of them, unless an `…` entry says the list is partial.
 * Root lines name single files and claim no directory, and `__tests__` belongs to the Testing check.
 * `filesIn(dir)` returns the file names directly in `dir`.
 */
export function unlistedOutsideLib(block, filesIn) {
  const listed = new Map();
  for (const { dir, path } of treeEntries(block)) {
    const name = path.slice(dir.length);
    if (!dir || dir.startsWith('src/lib/') || dir.split('/').includes('__tests__') || name.includes('/')) continue;
    listed.set(dir, [...(listed.get(dir) ?? []), ...expandTreePath(name)]);
  }
  const partial = partialDirs(block);
  const missing = [];
  for (const [dir, names] of listed) {
    if (partial.has(dir)) continue;
    const matchers = names.map(globToRegExp);
    for (const real of expandTreePath(dir)) {
      for (const file of filesIn(real)) if (!matchers.some((re) => re.test(file))) missing.push(`${real}${file}`);
    }
  }
  return missing;
}

/** Docs whose tree is not a map of the repo. */
export const TREE_EXEMPT_DOCS = [
  { match: (f) => f === 'docs/module-documentation-template.md', reason: 'the template tree is placeholders (src/lib/[module-name]/)' },
];

// The file kinds both sides of the tree comparison cover: sources and data files (issue #363 — a
// .tsx?-only enumeration hid src/lib/security/csp-policy.mjs; issue #434 — .json hid
// src/lib/pkmn/home-names.json).
const TREE_FILE = /\.(tsx?|mjs|json)$/;

// Top-level files of a module, in the extensions treeMatchers can cover.
const topLevelFiles = (name) =>
  publicFiles(`src/lib/${name}`)
    .filter((f) => f.split('/').length === 4 && TREE_FILE.test(f))
    .map((f) => f.split('/').pop());

// Every test file under the directory, recursively (issue #364 — direct children only used to hide a
// nested suite: 8 files under src/lib/ruleset-studio/__tests__/editor/ were counted and named by
// nobody). Deliberate scope: a sub-package's own suite directory (src/lib/<module>/<sub>/__tests__/)
// sits outside the module's own __tests__ tree and is not reached — whether one belongs in its
// module doc is a documentation decision per module, not this enumerator's.
// The source files directly in a sub-directory, in the extensions treeMatchers can cover.
const filesDirectlyIn = (dir) =>
  publicFiles(dir)
    .filter((f) => f.startsWith(dir) && !f.slice(dir.length).includes('/') && TREE_FILE.test(f))
    .map((f) => f.slice(dir.length));

const testFilesIn = (dir) =>
  publicFiles(dir).filter((f) => f.startsWith(`${dir}/`) && /\.test\.(tsx?|mjs)$/.test(f));

describe('module docs: file structure trees', () => {
  const allDocFiles = publicFiles('docs')
    .filter((f) => /^docs\/[^/]+\.md$/.test(f))
    .map((f) => {
      const block = fileStructureBlock(read(f));
      return { f, block, name: posix.basename(f, '.md') };
    });
  const docsWithTrees = allDocFiles.filter(({ block }) => block !== null);
  // A doc whose name is a populated module with no tree is a module doc that names nothing
  // (issue #128 — docs/push.md used to slip through this way); its block is treated as empty.
  const docsWithoutTrees = allDocFiles
    .filter(({ block, name }) => block === null && topLevelFiles(name).length > 0)
    .map((entry) => ({ ...entry, block: '' }));
  const moduleDocs = docsWithTrees
    .map(({ f, block, name }) => ({ f, block, modules: ownedModules(name, block) }))
    .filter(({ modules }) => modules.length > 0);

  it('finds the module docs', () => {
    const names = moduleDocs.map(({ f }) => f);
    for (const f of ['docs/ai.md', 'docs/admin.md', 'docs/auth.md', 'docs/draft.md', 'docs/match.md', 'docs/profile.md', 'docs/ruleset-studio.md', 'docs/utils.md']) {
      expect(names).toContain(f);
    }
  });

  it('names every top-level file of its module, directly or through a pattern', () => {
    const missing = [];
    for (const { f, block, modules } of moduleDocs) {
      for (const name of modules) {
        for (const file of uncoveredFiles(block, topLevelFiles(name))) missing.push(`${f}: src/lib/${name}/${file}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('names only paths that exist (issue #374)', () => {
    // The checks above start from the live files, so a tree entry for a file that was renamed or
    // never existed passed: a path bare inside a fence is not backticked, so the dead-path scan
    // missed it too. Globs, braces, the `name(.x).ts` shorthand and the overlay are accepted.
    const known = publicPathSet();
    const dead = [];
    for (const { f, block } of docsWithTrees) {
      if (TREE_EXEMPT_DOCS.some((e) => e.match(f))) continue;
      for (const { path } of treeEntries(block)) if (!treePathExists(path, known)) dead.push(`${f}: ${path}`);
    }
    expect(dead).toEqual([]);
  });

  it('resolves tree entries against their directory and accepts the tree notations (issue #374)', () => {
    const block = [
      'src/lib/x/           # root',
      '├── a.ts b.ts  # two files',
      '├── c.ts / d.ts      # slash list',
      '├── sub/             # a sub-directory',
      '│   ├── e.ts',
      '│   │                  continued description naming f.ts',
      '│   └── deep/',
      '│       └── g.ts',
      '└── h.ts — prose after one space',
      '',
      'src/app/(public)/x/page.tsx   a root file',
    ].join('\n');
    expect(treeEntries(block).map((e) => e.path)).toEqual([
      'src/lib/x/',
      'src/lib/x/a.ts',
      'src/lib/x/b.ts',
      'src/lib/x/c.ts',
      'src/lib/x/d.ts',
      'src/lib/x/sub/',
      'src/lib/x/sub/e.ts',
      'src/lib/x/sub/deep/',
      'src/lib/x/sub/deep/g.ts',
      'src/lib/x/h.ts',
      'src/app/(public)/x/page.tsx',
    ]);
    expect(expandTreePath('src/lib/pkmn/catalog-index(.server).ts')).toEqual(['src/lib/pkmn/catalog-index.ts', 'src/lib/pkmn/catalog-index.server.ts']);
    expect(expandTreePath('src/i18n/{a,b}/')).toEqual(['src/i18n/a/', 'src/i18n/b/']);
    expect(expandTreePath('src/app/(public)/wiki/')).toEqual(['src/app/(public)/wiki/']);
    const known = new Set(['src/', 'src/lib/', 'src/lib/p/', 'src/lib/p/a.ts', 'src/lib/p/a.server.ts', 'src/lib/p/t/', 'src/lib/p/t/x.ts']);
    expect(treePathExists('src/lib/p/a(.server).ts', known)).toBe(true);
    expect(treePathExists('src/lib/p/b(.server).ts', known)).toBe(false);
    expect(treePathExists('src/lib/p/t/*.ts', known)).toBe(true);
    expect(treePathExists('src/lib/p/u/*.ts', known)).toBe(false);
    expect(treePathExists('src/lib/p/{a.ts,t/}', known)).toBe(true);
    expect(treePathExists('src/lib/p/{a.ts,gone.ts}', known)).toBe(false);
    expect(treePathExists('src/format-packs/private/extensions/', known)).toBe(true);
    expect(treePathExists('docs/format-pack-private/', known)).toBe(true);
    expect(TREE_EXEMPT_DOCS.every((e) => e.reason.length > 10)).toBe(true);
  });

  it('a sub-directory a module doc lists by filename lists every file in it (issue #373)', () => {
    // The top-level check stops at the module's own directory. Where the module's own tree opens
    // one of its sub-directories and lists files under it (format-kit's engine/ and expr/,
    // social's providers/), that listing claims the directory and must be complete. A
    // sub-directory described in prose only (`schema/   zod schemas`) claims nothing, and
    // __tests__ directories belong to the Testing check.
    const missing = [];
    for (const { f, block, modules } of moduleDocs) {
      const listed = new Map();
      for (const { dir, path } of treeEntries(block)) {
        if (path.endsWith('/') || dir.split('/').includes('__tests__')) continue;
        if (!modules.some((m) => dir.startsWith(`src/lib/${m}/`) && dir !== `src/lib/${m}/`)) continue;
        listed.set(dir, [...(listed.get(dir) ?? []), ...expandTreePath(path.slice(dir.length))]);
      }
      for (const [dir, names] of listed) {
        const matchers = names.map(globToRegExp);
        for (const file of filesDirectlyIn(dir)) if (!matchers.some((re) => re.test(file))) missing.push(`${f}: ${dir}${file}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('a directory a tree lists by filename outside src/lib lists every file in it (issue #419)', () => {
    const missing = [];
    for (const { f, block } of docsWithTrees) {
      if (TREE_EXEMPT_DOCS.some((e) => e.match(f))) continue;
      missing.push(...unlistedOutsideLib(block, filesDirectlyIn).map((file) => `${f}: ${file}`));
    }
    expect(missing).toEqual([]);
  });

  it('notices an unlisted file outside src/lib, and leaves an `…` listing alone (issue #419)', () => {
    const files = {
      'src/app/x/': ['a.tsx', 'b.tsx'],
      'src/components/y/': ['c.tsx', 'd.tsx'],
      'src/components/z/': ['e.tsx', 'f.tsx'],
      'src/lib/q/': ['g.ts'],
    };
    const block = [
      'src/app/x/',
      '└── a.tsx  # listed',
      '',
      'src/components/',
      '├── y/',
      '│   ├── c.tsx',
      '│   └── …   (the rest)',
      '└── z/',
      '    ├── e.tsx',
      '    └── sub/deeper.tsx',
      '',
      'src/lib/q/',
      '└── other.ts',
      'src/app/root-line.tsx   a file on its own line',
    ].join('\n');
    expect(unlistedOutsideLib(block, (dir) => files[dir] ?? [])).toEqual(['src/app/x/b.tsx', 'src/components/z/f.tsx']);
    expect([...partialDirs(block)]).toEqual(['src/components/y/']);
  });

  it('reads a name glued to its comment marker (issue #420)', () => {
    const block = ['src/lib/x/# root', '├── a.ts# glued', '└── b.ts,# glued after a comma'].join('\n');
    expect(treeEntries(block).map((e) => e.path)).toEqual(['src/lib/x/', 'src/lib/x/a.ts', 'src/lib/x/b.ts']);
    expect(treeRoots(block)).toEqual(['x']);
  });

  it('counts .json data files on both sides of the comparison (issue #434)', () => {
    expect(uncoveredFiles('src/lib/x/\n└── names.json  # data', ['names.json', 'other.json'])).toEqual(['other.json']);
    expect(uncoveredFiles('src/lib/x/\n└── a.ts  # reads names.json', ['a.ts', 'names.json'])).toEqual(['names.json']);
    expect(uncoveredFiles('src/lib/x/\n└── a.ts reads names.json', ['a.ts', 'names.json'])).toEqual(['names.json']);
    expect(topLevelFiles('pkmn')).toContain('home-names.json');
    expect(filesDirectlyIn('src/lib/pkmn/')).toContain('home-names.json');
  });

  it('checks the sub-directory listings the module docs make (issue #373)', () => {
    const subDirs = moduleDocs.flatMap(({ block, modules }) =>
      treeEntries(block)
        .filter(({ dir, path }) => !path.endsWith('/') && modules.some((m) => dir.startsWith(`src/lib/${m}/`) && dir !== `src/lib/${m}/`))
        .map(({ dir }) => dir),
    );
    expect(subDirs).toEqual(expect.arrayContaining(['src/lib/format-kit/engine/', 'src/lib/format-kit/expr/', 'src/lib/social/providers/']));
  });

  it('has a tree for every doc that names a populated module (issue #128)', () => {
    // Without this the tree-less module doc is invisible to every check above.
    const missing = docsWithoutTrees.flatMap(({ f, name }) => topLevelFiles(name).map((file) => `${f}: src/lib/${name}/${file}`));
    expect(missing).toEqual([]);
  });

  it('roots only modules some doc owns or the doc itself summarizes (issue #153)', () => {
    // A root a doc does not own used to be silently dropped: `ownedModules` filtered the roots by a
    // doc-name-driven candidate list, so e.g. `src/lib/studio-core/` in ruleset-studio.md's tree was
    // never compared to anything. Every root must now be owned by some doc, or be an entry of the
    // rooting doc's SUMMARIZED_MODULES list (the worlds.md route-world overview).
    const owned = new Set(moduleDocs.flatMap(({ modules }) => modules));
    const unowned = [];
    for (const { f, block, name } of docsWithTrees) {
      const summarized = new Set(SUMMARIZED_MODULES[name] ?? []);
      for (const root of treeRoots(block)) {
        if (!owned.has(root) && !summarized.has(root)) unowned.push(`${f}: src/lib/${root}/`);
      }
    }
    expect(unowned).toEqual([]);
  });

  it('notices a new top-level file that no tree line covers (a planted zz-scratch.ts)', () => {
    const profile = fileStructureBlock(read('docs/profile.md'));
    expect(uncoveredFiles(profile, [...topLevelFiles('profile'), 'zz-scratch.ts'])).toEqual(['zz-scratch.ts']);
    expect(uncoveredFiles('src/lib/x/\n├── epb-*.ts  # EPB\n└── a.ts', ['epb-matchday.ts', 'a.ts', 'b.ts'])).toEqual(['b.ts']);
  });

  it('every module directory under src/lib is owned by a doc (issue #359)', () => {
    // The module-to-doc direction: the checks above all start from a doc, so a module no doc
    // claims could reach main undocumented (src/lib/fluid/ and src/lib/league-phase/ both did).
    // Every module directory must be owned by some doc's tree — or sit in a doc's
    // SUMMARIZED_MODULES list — so a new undocumented module fails here instead of passing
    // silently. `src/lib/__tests__/` is the shared test root, not a module.
    const moduleDirs = new Set(
      publicFiles('src/lib')
        .map((f) => f.split('/'))
        .filter((parts) => parts.length >= 4 && parts[2] !== '__tests__')
        .map((parts) => parts[2]),
    );
    const owned = new Set([
      ...moduleDocs.flatMap(({ modules }) => modules),
      ...Object.values(SUMMARIZED_MODULES).flat(),
    ]);
    const undocumented = [...moduleDirs].filter((m) => !owned.has(m)).sort();
    expect(undocumented).toEqual([]);
  });
});
/** Lines that say a module has no dedicated test directory, with the module the doc describes. */
export function noDedicatedClaims(doc, docName = '') {
  const block = fileStructureBlock(doc);
  const owner = block ? (ownedModules(docName, block)[0] ?? null) : null;
  return doc
    .split('\n')
    .map((line, i) => ({ line: i + 1, text: line, module: owner }))
    .filter((c) => /no dedicated/i.test(c.text));
}

describe('module docs: test-file claims', () => {
  const docs = publicFiles('docs', 'openwiki').filter((f) => f.endsWith('.md') && !f.startsWith('docs/archive/') && !f.startsWith('docs/superpowers/'));

  it('never says a module has no dedicated tests while its __tests__ directory is populated', () => {
    const stale = [];
    for (const f of docs) {
      for (const c of noDedicatedClaims(read(f), posix.basename(f, '.md'))) {
        const cited = c.text.match(/`(src\/lib\/[\w-]+\/__tests__)\/?`/)?.[1];
        const dir = cited ?? (c.module ? `src/lib/${c.module}/__tests__` : null);
        if (dir && testFilesIn(dir).length > 0) stale.push(`${f}:${c.line}`);
      }
    }
    expect(stale).toEqual([]);
  });

  it('notices the claim when it is planted in a module doc', () => {
    const doc = '# Profile\n\n## File Structure\n```\nsrc/lib/profile/\n└── a.ts\n```\n\n- **Test Files**: No dedicated test files; see `__tests__`.\n';
    expect(noDedicatedClaims(doc, 'profile')).toHaveLength(1);
    expect(noDedicatedClaims(doc, 'profile')[0].module).toBe('profile');
    expect(testFilesIn('src/lib/profile/__tests__').length).toBeGreaterThan(0);
  });

  it('every "(N test files)" count after a __tests__ path equals the files in that directory', () => {
    const wrong = [];
    for (const f of docs) {
      for (const m of read(f).matchAll(/`(src\/[\w\-/[\]]+\/__tests__)\/?`\s*\((\d+) test files?\b/g)) {
        const actual = testFilesIn(m[1]).length;
        if (actual !== Number(m[2])) wrong.push(`${f}: ${m[1]} says ${m[2]}, has ${actual}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  // Issue #128: a module doc whose module has a populated __tests__ directory needs a
  // `## Testing` section that names every one of those files — a reader looks there
  // for the suite; a doc that points at another module's tests (or none) hides it.
  describe('testing sections name the module\'s own suite', () => {
    // Issue #371: a module a doc only summarizes still has its suite named there, so the two module
    // tables agree. The file-structure half lets the summary skip files; the suite is not skipped.
    const moduleTestDirs = (docName) =>
      [...(DOC_MODULES[docName] ?? [docName]), ...(SUMMARIZED_MODULES[docName] ?? [])]
        .map((m) => `src/lib/${m}/__tests__`)
        .filter((dir) => testFilesIn(dir).length > 0);

    const moduleDocs = publicFiles('docs')
      .filter((f) => /^docs\/[^/]+\.md$/.test(f))
      .map((f) => ({ f, name: posix.basename(f, '.md'), dirs: moduleTestDirs(posix.basename(f, '.md')) }))
      .filter(({ dirs }) => dirs.length > 0);

    it('names every test file of its module in a `## Testing` section', () => {
      const missing = [];
      for (const { f, dirs } of moduleDocs) {
        let body;
        try {
          body = section(read(f), '## Testing');
        } catch {
          missing.push(`${f}: no ## Testing section`);
          continue;
        }
        for (const dir of dirs) {
          for (const tf of testFilesIn(dir).map((t) => posix.basename(t))) {
            if (!body.includes(tf)) missing.push(`${f}: ${dir}/${tf}`);
          }
        }
      }
      expect(missing).toEqual([]);
    });

    it('reaches the suites of the modules a doc summarizes (issue #371)', () => {
      const dirsOf = (name) => moduleDocs.find((d) => d.name === name)?.dirs ?? [];
      expect(dirsOf('worlds')).toContain('src/lib/route-world/__tests__');
      expect(dirsOf('format-kit')).toEqual(expect.arrayContaining(['src/lib/format-engine/__tests__', 'src/lib/format-studio/__tests__']));
    });

    it('notices a planted omission', () => {
      // Build the doc a file short: the check must name exactly that file.
      const { f, dirs } = moduleDocs.find(({ name }) => name === 'validation');
      const files = testFilesIn(dirs[0]).map((t) => posix.basename(t));
      const doc = `# V\n\n## Testing\n\n- **Test Files**: ${files.slice(1).map((t) => `\`${t}\``).join(', ')}\n`;
      const dropped = files[0];
      const misses = files.filter((tf) => !doc.includes(tf));
      expect(misses).toEqual([dropped]);
      expect(f).toBe('docs/validation.md');
    });
  });
});

// ── Visual harness ───────────────────────────────────────────────────────────────────────────────

/**
 * Rows of docs/visual-harness.md's frozen-surface table: the surface, the backticked path that
 * reaches it (null when the row says it in words) and its root selector, `full page`, or null for a
 * surface outside the manifest (the social card PNG).
 */
export function frozenTableRows(doc) {
  return section(doc, '## What it captures')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('|') && !/^\|\s*(Surface\s*\||-)/.test(l))
    .map((l) => {
      const cells = l.split('|').slice(1, -1).map((c) => c.trim());
      const reach = cells[1]?.match(/`(\/[^`]*)`/)?.[1] ?? null;
      const root = cells[2]?.match(/`([^`]+)`/)?.[1] ?? (/full page/i.test(cells[2] ?? '') ? 'full page' : null);
      return { surface: cells[0], reach, root };
    });
}

/** Does a frozen.json target fit a table row? Same root (or a full-page capture) and, when the row names one, the same path. */
export function rowCoversTarget(row, target) {
  const rootFits = row.root === 'full page' ? target.fullPage === true : (target.roots ?? []).includes(row.root);
  if (!rootFits) return false;
  if (row.reach === null) return true;
  const pattern = row.reach.split('?')[0].replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/<[^>]*>/g, '[^/]+').replace(/…/g, '.*');
  return new RegExp(`^${pattern}$`).test(target.url.split('?')[0]);
}

describe('docs/visual-harness.md frozen-surface table (issue #382)', () => {
  const rows = frozenTableRows(read('docs/visual-harness.md')).filter((r) => r.root !== null);
  const { targets } = JSON.parse(read('scripts/visual/frozen.json'));

  it('reads the table and the manifest', () => {
    expect(rows.length).toBeGreaterThan(4);
    expect(targets.length).toBeGreaterThan(4);
  });

  it('every row names a surface the manifest still freezes', () => {
    expect(rows.filter((r) => !targets.some((t) => rowCoversTarget(r, t))).map((r) => r.surface)).toEqual([]);
  });

  it('every frozen target has a row', () => {
    expect(targets.filter((t) => !rows.some((r) => rowCoversTarget(r, t))).map((t) => t.id)).toEqual([]);
  });

  it('notices a row whose targets were removed (the old themed-world league pages)', () => {
    const planted = { surface: 'Themed world league pages', reach: '/leagues/<seeded id>', root: '[data-world]' };
    expect(targets.some((t) => rowCoversTarget(planted, t))).toBe(false);
    expect(rowCoversTarget(planted, { url: '/leagues/{leagueSakura}?tier=lite', roots: ['[data-world]'] })).toBe(true);
  });
});

// ── Validation catalogue ─────────────────────────────────────────────────────────────────────────

/** Exported `z.enum` schemas of a schemas source, and those inside its Database Enums block. */
export function enumSchemas(source) {
  const all = [...source.matchAll(/^export const (\w+Schema) = z\.enum\(/gm)].map((m) => m[1]);
  const start = source.indexOf('// ─── Database Enums');
  const end = source.indexOf('// ─── Domain Enums');
  const block = start >= 0 && end > start ? source.slice(start, end) : '';
  const database = [...block.matchAll(/^export const (\w+Schema) = z\.enum\(/gm)].map((m) => m[1]);
  return { all, database };
}

describe('docs/validation.md', () => {
  const schemas = enumSchemas(read('src/lib/validation/schemas.ts'));
  const doc = read('docs/validation.md');
  const rowOf = (name) => doc.split('\n').find((l) => l.startsWith(`| \`${name}\` |`));

  it('lists every database-enum schema in its catalogue table', () => {
    expect(schemas.database).toContain('draftPickOrderSchema');
    expect(schemas.database.filter((n) => !rowOf(n))).toEqual([]);
  });

  it('names every exported enum schema somewhere', () => {
    expect(schemas.all.filter((n) => !doc.includes(`\`${n}\``))).toEqual([]);
  });

  it('notices a new enum schema that the doc does not name (a planted zzTestSchema)', () => {
    const planted = enumSchemas(`${read('src/lib/validation/schemas.ts')}\nexport const zzTestSchema = z.enum(['a', 'b']);\n`);
    expect(planted.all.filter((n) => !doc.includes(`\`${n}\``))).toEqual(['zzTestSchema']);
  });

  it('every migration the catalogue cites exists', () => {
    const missing = [...doc.matchAll(/`(\d{14}_[\w]+\.sql)`/g)].map((m) => m[1]).filter((m) => !existsSync(join(REPO_ROOT, 'supabase/migrations', m)));
    expect(missing).toEqual([]);
  });

  it('its Testing section names every test file of the module, and the count it states', () => {
    const testing = section(doc, '## Testing');
    const actual = testFilesIn('src/lib/validation/__tests__').map((f) => posix.basename(f));
    expect(actual.filter((n) => !testing.includes(`\`${n}\``))).toEqual([]);
    expect(testing).toContain(`the ${actual.length} files of`);
  });
});