/**
 * Pure helpers of the 2D plate bake from Pokémon HOME renders (README.md in this folder). Node only; the app never
 * imports this file.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Dex } from '@pkmn/dex';
import homeNames from '../../src/lib/pkmn/home-names.json' with { type: 'json' };
import { sha256, toID } from './lib.mjs';

/** The HOME renders the site's `home` sprite style shows (`SPRITE_SOURCES.home` in src/lib/pkmn/sprite-styles.ts). */
export const HOME_BASE = 'https://img.pokemondb.net/sprites/home';
export const USER_AGENT = 'PokeTools-background-bake/1.0 (one fetch per species, cached; https://github.com/nattiini45/poketools)';
/** Requests in flight at once. */
export const MAX_IN_FLIGHT = 2;
export const MAX_ATTEMPTS = 5;
/** Bumped whenever the 2D bake (trim, size, focus estimate) changes: every 2D plate re-bakes from the cache. */
export const HOME_BAKE_VERSION = 1;
export const HOME_PLAN_NAME = 'home-plan.json';
export const HOME_MISSING_NAME = 'home-missing.json';
export const CACHE_INDEX = 'index.json';
const NON_STANDARD = new Set(['CAP', 'Custom', 'LGPE', 'Pokestar']);

/**
 * The URL `homeSpriteUrl(name)` builds (src/lib/pkmn/sprite-styles.ts: `homeRenderName` and `normalizeName` in
 * src/lib/pkmn/sprites.ts, with the same `home-names.json`), restated here because a plain Node script cannot import
 * TypeScript; __tests__/home.test.mjs checks that the two agree for every species.
 */
export function homeRenderUrl(name) {
  return `${HOME_BASE}/normal/${homeRenderName(name)}.png`;
}

function normalizeName(name) {
  let n = String(name).toLowerCase();
  n = n.replace(/nidoran\s*[♀f]/i, 'nidoran-f').replace(/nidoran\s*[♂m]/i, 'nidoran-m');
  n = n.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  n = n.replace(/[.'\u2018\u2019]+/g, '').replace(/[^a-z0-9-]/g, '-').replace(/-{2,}/g, '-').replace(/^-|-$/g, '');
  for (const [abbrev, expanded] of [['-galar', '-galarian'], ['-alola', '-alolan'], ['-hisui', '-hisuian'], ['-paldea', '-paldean']]) {
    if (n.endsWith(abbrev)) {
      n = n.slice(0, -abbrev.length) + expanded;
      break;
    }
  }
  return n;
}

function homeRenderName(name) {
  let n = normalizeName(name);
  if (n.endsWith('-totem')) n = normalizeName(n.slice(0, -'-totem'.length));
  if (homeNames[n]) return homeNames[n];
  return n.endsWith('-gmax') ? `${n.slice(0, -'-gmax'.length)}-gigantamax` : n;
}

/** Every species a player may put in a background (`backgroundSpeciesId` in src/lib/backgrounds/species.ts). */
export function backgroundSpecies() {
  return Dex.species
    .all()
    .filter((s) => s.num > 0 && !(s.isNonstandard && NON_STANDARD.has(s.isNonstandard)))
    .map((s) => ({ id: s.id, species: s.name, dexId: s.num, form: s.forme ? toID(s.forme) : 'regular', types: [...s.types], isForm: !!s.forme }))
    .sort((a, b) => a.dexId - b.dexId || a.id.localeCompare(b.id));
}

/** Ids that already have a 3D plate: the entries of a manifest whose `source` is not '2d'. */
export function threeDIds(manifest) {
  return new Set((manifest?.plates ?? []).filter((p) => (p.source ?? manifest.kind) !== '2d').map((p) => p.id));
}

/**
 * The 2D targets: every background species without a 3D plate, each with its HOME URL. `only` (ids) narrows the set
 * for a trial run; an id it names that is not a target is an error, so a typo cannot pass silently.
 */
export function buildHomePlan(threeD, only = null) {
  let targets = backgroundSpecies().filter((s) => !threeD.has(s.id));
  if (only) {
    const want = new Set(only.map(toID));
    const unknown = [...want].filter((id) => !targets.some((t) => t.id === id));
    if (unknown.length) throw new Error(`not a 2D target (unknown, or it has a 3D plate): ${unknown.join(', ')}`);
    targets = targets.filter((t) => want.has(t.id));
  }
  return {
    version: 1,
    bake: HOME_BAKE_VERSION,
    source: HOME_BASE,
    only: only ? [...new Set(only.map(toID))].sort() : null,
    targets: targets.map(({ isForm, ...t }) => ({ ...t, isForm, url: homeRenderUrl(t.species) })),
  };
}

/** Why a recomputed plan differs from the one a dry run wrote, or null when they match. */
export function homePlanMismatch(expected, actual) {
  if (expected?.version !== actual.version) return 'plan version differs';
  if (expected.bake !== actual.bake) return 'bake version differs';
  if (expected.source !== actual.source) return 'source differs';
  if (JSON.stringify(expected.only) !== JSON.stringify(actual.only)) return '--only differs';
  const a = expected.targets.map((t) => `${t.id} ${t.url}`).join('\n');
  const b = actual.targets.map((t) => `${t.id} ${t.url}`).join('\n');
  if (a !== b) return `targets differ (${expected.targets.length} planned, ${actual.targets.length} now)`;
  return null;
}

/**
 * The cache entry for a target: its own, or another id's entry for the same URL (two species that share one render,
 * such as a totem and its form, fetch it once). Returns { id, entry } or null.
 */
export function cachedFor(index, target) {
  const own = index[target.id];
  if (own?.url === target.url) return { id: target.id, entry: own };
  for (const [id, entry] of Object.entries(index)) if (entry?.url === target.url && entry.status === 200) return { id, entry };
  for (const [id, entry] of Object.entries(index)) if (entry?.url === target.url) return { id, entry };
  return null;
}

/** Counts for the dry run and the report. `index` is the cache index: id -> { url, status: 200 | 404, ... }. */
export function planSummary(plan, index) {
  const s = { targets: plan.targets.length, base: 0, forms: 0, cached: 0, knownMissing: 0, toFetch: 0 };
  const planned = new Set();
  for (const t of plan.targets) {
    if (t.isForm) s.forms++;
    else s.base++;
    const c = cachedFor(index, t)?.entry;
    if (c?.status === 200) s.cached++;
    else if (c?.status === 404) s.knownMissing++;
    else if (!planned.has(t.url)) {
      planned.add(t.url);
      s.toFetch++;
    } else s.cached++;
  }
  return s;
}

function retryAfterMs(res) {
  const raw = res.headers?.get?.('retry-after');
  const seconds = raw ? Number(raw) : NaN;
  return Number.isFinite(seconds) && seconds >= 0 ? Math.min(seconds, 120) * 1000 : null;
}

/**
 * GET with the identifying User-Agent. 429, 5xx and network errors retry with exponential backoff (honouring
 * Retry-After) up to MAX_ATTEMPTS; a 404 is a definite "HOME has no render" and is not retried.
 * Returns { status: 200, body } | { status: 404 } | { status: 'error', error }.
 */
export async function politeGet(url, { fetchImpl, sleep, backoffMs = 2000 }) {
  let lastError = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let res = null;
    try {
      res = await fetchImpl(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'image/png' } });
      if (res.status === 404) return { status: 404 };
      if (res.status !== 429 && res.status < 500) {
        if (!res.ok) return { status: 'error', error: `HTTP ${res.status}` };
        return { status: 200, body: Buffer.from(await res.arrayBuffer()) };
      }
      lastError = `HTTP ${res.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      res = null;
    }
    if (attempt < MAX_ATTEMPTS) await sleep((res && retryAfterMs(res)) ?? backoffMs * 2 ** (attempt - 1));
  }
  return { status: 'error', error: lastError ?? 'unknown error' };
}

/** Runs `worker` over `items` with at most `limit` running at once. */
export async function lanes(items, limit, worker) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const item = items[next++];
        await worker(item);
      }
    }),
  );
}

/**
 * Estimated head centre of a HOME render, in plate pixels. HOME renders are posed (tails up, wings spread, coiled
 * bodies), so the 3D bake's estimate (`estimateFocus`), which favours the widest part near the centre of mass, lands
 * on coils and chests. Here only the solid core counts (alpha >= 200, so translucent wings and effects drop out, and
 * at least half as thick as the thickest part, so spikes, tails and antennae drop out), and of that core the point
 * highest up wins, weighted by the square root of its thickness, then climbs to the thickest point of that part: the
 * centre of the head of a coiled serpent, a flier or a biped.
 */
export function estimateHomeFocus(data, width, height) {
  const INF = 1e9;
  const d = new Float64Array(width * height);
  for (let i = 0; i < width * height; i++) d[i] = data[i * 4 + 3] >= 200 ? INF : 0;
  const at = (x, y) => (x < 0 || y < 0 || x >= width || y >= height ? 0 : d[y * width + x]);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (d[i] === 0) continue;
      d[i] = Math.min(d[i], at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + Math.SQRT2, at(x + 1, y - 1) + Math.SQRT2);
    }
  }
  let max = 0;
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      const i = y * width + x;
      if (d[i] === 0) continue;
      d[i] = Math.min(d[i], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + Math.SQRT2, at(x - 1, y + 1) + Math.SQRT2);
      if (d[i] > max) max = d[i];
    }
  }
  if (max === 0) return { x: width / 2, y: height / 2 };
  let best = -1;
  let fx = 0;
  let fy = 0;
  for (let y = 0; y < height; y++) {
    const lift = Math.pow(1 - y / height, 1.5);
    for (let x = 0; x < width; x++) {
      const v = d[y * width + x];
      if (v < max / 2) continue;
      const score = Math.sqrt(v) * lift;
      if (score > best) {
        best = score;
        fx = x;
        fy = y;
      }
    }
  }
  // The winner sits near the top of the head; climb the distance field to the head's centre.
  for (;;) {
    let nx = fx;
    let ny = fy;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (at(fx + dx, fy + dy) > at(nx, ny)) {
          nx = fx + dx;
          ny = fy + dy;
        }
      }
    }
    if (nx === fx && ny === fy) break;
    fx = nx;
    fy = ny;
  }
  return { x: fx + 0.5, y: fy + 0.5 };
}

/** Content-hashed 2D plate name: `2d/<species id>.<sha256[:12]>.webp`. */
export function homePlateFileName(id, bytes) {
  return `2d/${id}.${sha256(bytes).slice(0, 12)}.webp`;
}

/** Reuses a baked 2D entry when its source render and bake version are unchanged and the file is still there. */
export function reusableHomeEntry(previous, target, srcSha256, outDir) {
  const e = previous?.plates?.find((p) => p.id === target.id && p.source === '2d');
  if (!e || e.srcSha256 !== srcSha256 || e.renderer !== HOME_BAKE_VERSION) return null;
  return existsSync(join(outDir, e.file)) ? e : null;
}

/**
 * The manifest after a 2D bake: every 3D plate of `previous` (tagged `source: '3d'`) plus the new 2D plates, sorted
 * by dex number. `kind` stays '3d', the primary source, so a reader that predates `source` still accepts it.
 */
export function mergeHomeManifest(previous, homePlates, generatedAt) {
  const three = (previous?.plates ?? []).filter((p) => (p.source ?? previous.kind) !== '2d').map((p) => ({ ...p, source: '3d' }));
  const taken = new Set(three.map((p) => p.id));
  const plates = [...three, ...homePlates.filter((p) => !taken.has(p.id))].sort((a, b) => a.dexId - b.dexId || a.id.localeCompare(b.id));
  return { version: 1, kind: '3d', generatedAt, renderer: previous?.renderer, plates };
}
