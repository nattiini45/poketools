import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { homeSpriteUrl } from '../../../src/lib/pkmn/sprite-styles';
import { backgroundSpeciesId } from '../../../src/lib/backgrounds/species';
import {
  backgroundSpecies,
  buildHomePlan,
  cachedFor,
  estimateHomeFocus,
  HOME_BAKE_VERSION,
  homePlanMismatch,
  homePlateFileName,
  homeRenderUrl,
  lanes,
  MAX_ATTEMPTS,
  MAX_IN_FLIGHT,
  mergeHomeManifest,
  planSummary,
  politeGet,
  reusableHomeEntry,
  threeDIds,
  USER_AGENT,
} from '../home.mjs';
import { sha256 } from '../lib.mjs';

const roots = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

function response(status, { body = 'x', headers = {} } = {}) {
  return { status, ok: status >= 200 && status < 300, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, arrayBuffer: async () => new TextEncoder().encode(body).buffer };
}

describe('homeRenderUrl', () => {
  it('builds the URL the site\'s home sprite style builds, for every background species', () => {
    const species = backgroundSpecies();
    expect(species.length).toBeGreaterThan(1000);
    const differ = species.filter((s) => homeRenderUrl(s.species) !== homeSpriteUrl(s.species));
    expect(differ.map((s) => s.species)).toEqual([]);
    expect(homeRenderUrl('Zoroark-Hisui')).toBe('https://img.pokemondb.net/sprites/home/normal/zoroark-hisuian.png');
  });
});

describe('cachedFor and planSummary', () => {
  it('fetches a URL once: a target reuses another id\'s render of the same URL, and two new targets share one fetch', () => {
    const plan = buildHomePlan(new Set(), ['Raticate-Alola', 'Raticate-Alola-Totem', 'Toxtricity-Gmax', 'Toxtricity-Low-Key-Gmax', 'Clefable-Mega']);
    const url = (id) => plan.targets.find((t) => t.id === id).url;
    expect(url('raticatealolatotem')).toBe(url('raticatealola'));
    expect(url('toxtricitylowkeygmax')).toBe(url('toxtricitygmax'));
    const index = { raticatealola: { url: url('raticatealola'), status: 200 }, clefablemega: { url: url('clefablemega'), status: 404 } };
    expect(cachedFor(index, plan.targets.find((t) => t.id === 'raticatealolatotem'))).toEqual({ id: 'raticatealola', entry: index.raticatealola });
    expect(cachedFor(index, plan.targets.find((t) => t.id === 'toxtricitygmax'))).toBeNull();
    expect(planSummary(plan, index)).toMatchObject({ targets: 5, knownMissing: 1, toFetch: 1, cached: 3 });
  });

  it('refetches a target whose URL changed', () => {
    const plan = buildHomePlan(new Set(), ['Meowstic-F']);
    expect(planSummary(plan, { meowsticf: { url: 'https://img.pokemondb.net/sprites/home/normal/meowstic-f.png', status: 404 } })).toMatchObject({ toFetch: 1, knownMissing: 0 });
  });
});

describe('backgroundSpecies', () => {
  it('is exactly the set a player may put in a background', () => {
    const species = backgroundSpecies();
    expect(species.every((s) => backgroundSpeciesId(s.species) === s.id)).toBe(true);
    expect(species.some((s) => s.id === 'pikachu' && !s.isForm)).toBe(true);
    expect(species.some((s) => s.id === 'zoroarkhisui' && s.isForm)).toBe(true);
    expect(new Set(species.map((s) => s.id)).size).toBe(species.length);
  });
});

describe('buildHomePlan', () => {
  it('targets every species without a 3D plate', () => {
    const all = backgroundSpecies();
    const plan = buildHomePlan(new Set(['litten', 'gible']));
    expect(plan.targets).toHaveLength(all.length - 2);
    expect(plan.targets.some((t) => t.id === 'litten')).toBe(false);
    expect(plan.targets.find((t) => t.id === 'pikachu')?.url).toBe(homeSpriteUrl('Pikachu'));
    expect(plan.bake).toBe(HOME_BAKE_VERSION);
  });
  it('narrows to --only, and refuses an id that is not a target', () => {
    expect(buildHomePlan(new Set(), ['Pikachu', 'onix']).targets.map((t) => t.id)).toEqual(['pikachu', 'onix']);
    expect(() => buildHomePlan(new Set(['pikachu']), ['pikachu'])).toThrow(/not a 2D target/);
    expect(() => buildHomePlan(new Set(), ['pikachoo'])).toThrow(/pikachoo/);
  });
});

describe('homePlanMismatch', () => {
  it('passes an unchanged plan and names what changed', () => {
    const plan = buildHomePlan(new Set(), ['pikachu', 'onix']);
    expect(homePlanMismatch(plan, buildHomePlan(new Set(), ['onix', 'pikachu']))).toBeNull();
    expect(homePlanMismatch(plan, buildHomePlan(new Set(), ['pikachu']))).toMatch(/--only/);
    expect(homePlanMismatch(buildHomePlan(new Set()), buildHomePlan(new Set(['onix'])))).toMatch(/targets differ/);
    expect(homePlanMismatch({ ...plan, bake: HOME_BAKE_VERSION + 1 }, plan)).toMatch(/bake version/);
  });
});

describe('planSummary', () => {
  it('counts cached renders, known misses and what a bake would fetch', () => {
    const plan = buildHomePlan(new Set(), ['pikachu', 'onix', 'zoroarkhisui']);
    const [pikachu, onix] = plan.targets;
    const index = { pikachu: { url: pikachu.url, status: 200 }, onix: { url: onix.url, status: 404 }, zoroarkhisui: { url: 'https://old/url.png', status: 200 } };
    expect(planSummary(plan, index)).toEqual({ targets: 3, base: 2, forms: 1, cached: 1, knownMissing: 1, toFetch: 1 });
  });
});

describe('politeGet', () => {
  it('sends the identifying User-Agent and returns the body', async () => {
    const calls = [];
    const got = await politeGet('https://h/x.png', { fetchImpl: async (u, o) => (calls.push(o.headers), response(200, { body: 'png' })), sleep: async () => {} });
    expect(got.status).toBe(200);
    expect(got.body.toString()).toBe('png');
    expect(calls[0]['User-Agent']).toBe(USER_AGENT);
    expect(USER_AGENT).toContain('https://github.com/nattiini45/poketools');
  });
  it('does not retry a 404', async () => {
    let n = 0;
    expect(await politeGet('u', { fetchImpl: async () => (n++, response(404)), sleep: async () => {} })).toEqual({ status: 404 });
    expect(n).toBe(1);
  });
  it('backs off on 429 (honouring Retry-After) and 5xx, then succeeds', async () => {
    const waits = [];
    const seq = [response(429, { headers: { 'retry-after': '7' } }), response(503), response(200)];
    const got = await politeGet('u', { fetchImpl: async () => seq.shift(), sleep: async (ms) => waits.push(ms), backoffMs: 100 });
    expect(got.status).toBe(200);
    expect(waits).toEqual([7000, 200]);
  });
  it('gives up after MAX_ATTEMPTS', async () => {
    let n = 0;
    const got = await politeGet('u', { fetchImpl: async () => { n++; throw new Error('reset'); }, sleep: async () => {} });
    expect(got).toEqual({ status: 'error', error: 'reset' });
    expect(n).toBe(MAX_ATTEMPTS);
  });
});

describe('lanes', () => {
  it('never runs more than the limit at once', async () => {
    let running = 0;
    let peak = 0;
    const done = [];
    await lanes([1, 2, 3, 4, 5, 6, 7], MAX_IN_FLIGHT, async (i) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      done.push(i);
    });
    expect(MAX_IN_FLIGHT).toBe(2);
    expect(peak).toBe(2);
    expect(done.sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});

describe('manifests', () => {
  const three = { id: 'litten', dexId: 725, file: 'regular/725.aaa.webp' };
  const two = (id, dexId) => ({ id, dexId, file: `2d/${id}.bbb.webp`, source: '2d' });
  it('threeDIds reads the 3D entries only (an untagged entry of a 3D manifest counts as 3D)', () => {
    expect([...threeDIds({ kind: '3d', plates: [three, two('pikachu', 25)] })]).toEqual(['litten']);
  });
  it('merges: keeps the 3D plates, adds the 2D ones, 3D wins on the same species, kind stays 3d', () => {
    const merged = mergeHomeManifest({ version: 1, kind: '3d', renderer: 1, plates: [three, two('onix', 95)] }, [two('pikachu', 25), two('litten', 725)], 'now');
    expect(merged.kind).toBe('3d');
    expect(merged.plates.map((p) => [p.id, p.source])).toEqual([['pikachu', '2d'], ['litten', '3d']]);
  });
  it('reuses a 2D plate only with the same render, bake version and file', () => {
    const root = mkdtempSync(join(tmpdir(), 'bg-home-'));
    roots.push(root);
    mkdirSync(join(root, '2d'));
    writeFileSync(join(root, '2d/pikachu.bbb.webp'), 'x');
    const entry = { ...two('pikachu', 25), srcSha256: 'abc', renderer: HOME_BAKE_VERSION };
    const prev = { plates: [entry] };
    expect(reusableHomeEntry(prev, { id: 'pikachu' }, 'abc', root)).toBe(entry);
    expect(reusableHomeEntry(prev, { id: 'pikachu' }, 'changed', root)).toBeNull();
    expect(reusableHomeEntry({ plates: [{ ...entry, renderer: HOME_BAKE_VERSION + 1 }] }, { id: 'pikachu' }, 'abc', root)).toBeNull();
    expect(reusableHomeEntry({ plates: [{ ...entry, file: '2d/gone.webp' }] }, { id: 'pikachu' }, 'abc', root)).toBeNull();
  });
  it('names a 2D plate by species id and content hash', () => {
    const bytes = Buffer.from('plate');
    expect(homePlateFileName('pikachu', bytes)).toBe(`2d/pikachu.${sha256(bytes).slice(0, 12)}.webp`);
  });
});

function rgba(width, height, alphaAt) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data[(y * width + x) * 4 + 3] = alphaAt(x, y);
  return data;
}
const disc = (cx, cy, r) => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;

describe('estimateHomeFocus', () => {
  it('finds the head of a coiled body: a solid blob up and to the side beats the bigger coil below', () => {
    const head = disc(30, 30, 24);
    const coil = disc(110, 120, 40);
    const f = estimateHomeFocus(rgba(160, 170, (x, y) => (head(x, y) || coil(x, y) ? 255 : 0)), 160, 170);
    expect(Math.hypot(f.x - 30, f.y - 30)).toBeLessThan(12);
  });
  it('ignores a thin spike above the head and a translucent wing beside it', () => {
    const head = disc(80, 70, 18);
    const body = disc(80, 130, 30);
    const spike = (x, y) => Math.abs(x - 80) <= 5 && y >= 2 && y < 55;
    const wing = disc(150, 30, 28);
    const f = estimateHomeFocus(rgba(190, 170, (x, y) => (head(x, y) || body(x, y) || spike(x, y) ? 255 : wing(x, y) ? 150 : 0)), 190, 170);
    expect(Math.hypot(f.x - 80, f.y - 70)).toBeLessThan(10);
  });
  it('centres an empty image', () => {
    expect(estimateHomeFocus(new Uint8ClampedArray(10 * 10 * 4), 10, 10)).toEqual({ x: 5, y: 5 });
  });
});
