#!/usr/bin/env node
/**
 * Bakes 2D background plates from Pokémon HOME renders for every species without a 3D plate (README.md in this
 * folder). Run it after the 3D bake: it reads the 3D plates from `<out>/plates.v1.json`.
 *
 *   node scripts/backgrounds/bake-home.mjs [--out <dir>] [--cache <dir>] [--only <id,id,...>]     # dry run: plan only
 *   node scripts/backgrounds/bake-home.mjs --bake --expect-plan <out>/home-plan.json [--out ...] [--cache ...]
 *
 * The dry run (default) lists the targets, how many are cached and how many a bake would fetch, writes
 * `home-plan.json` and fetches nothing. `--bake` refuses unless the targets still equal that plan, fetches each
 * render that is not cached yet exactly once (identifying User-Agent, at most 2 requests in flight, backoff on 429
 * and 5xx), keeps it in the cache (a 404 too, so a re-run fetches nothing), bakes content-hashed plates, writes
 * `home-missing.json` (the species HOME has no render for) and writes `plates.v1.json` last. Nothing is uploaded.
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import {
  buildHomePlan,
  cachedFor,
  estimateHomeFocus,
  CACHE_INDEX,
  HOME_BAKE_VERSION,
  HOME_MISSING_NAME,
  HOME_PLAN_NAME,
  homePlanMismatch,
  homePlateFileName,
  lanes,
  MAX_IN_FLIGHT,
  mergeHomeManifest,
  planSummary,
  politeGet,
  reusableHomeEntry,
  threeDIds,
} from './home.mjs';
import { MANIFEST_NAME, PLATE_MAX, sha256 } from './lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function parseArgs(argv) {
  const args = { out: 'public/models/backgrounds', cache: 'scripts/backgrounds/.cache/home', bake: false, expectPlan: null, only: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--bake') args.bake = true;
    else if (a === '--out') args.out = argv[++i];
    else if (a === '--cache') args.cache = argv[++i];
    else if (a === '--expect-plan') args.expectPlan = argv[++i];
    else if (a === '--only') args.only = String(argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    else throw new Error(`unknown argument ${a}`);
  }
  if (args.only && args.only.length === 0) throw new Error('--only needs at least one species id');
  return args;
}

function insideRoot(path) {
  const p = resolve(ROOT, path);
  if (p !== ROOT && !p.startsWith(ROOT + sep)) throw new Error(`${path} is outside the repository`);
  return p;
}

function readJson(file, fallback) {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback;
}

function writeAtomic(file, bytes) {
  writeFileSync(`${file}.part`, bytes);
  renameSync(`${file}.part`, file);
}

/** Gives every target whose URL another id already fetched that id's cache entry (and PNG), so a URL is fetched once. */
function shareCached(plan, cacheDir, index) {
  for (const t of plan.targets) {
    const hit = cachedFor(index, t);
    if (!hit || hit.id === t.id) continue;
    if (hit.entry.status === 200) copyFileSync(join(cacheDir, `${hit.id}.png`), join(cacheDir, `${t.id}.png`));
    index[t.id] = { ...hit.entry };
  }
}

async function fetchMissing(plan, cacheDir, index) {
  shareCached(plan, cacheDir, index);
  const seen = new Set();
  const todo = plan.targets.filter((t) => index[t.id]?.url !== t.url && !seen.has(t.url) && seen.add(t.url));
  const failed = [];
  let done = 0;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  await lanes(todo, MAX_IN_FLIGHT, async (t) => {
    const got = await politeGet(t.url, { fetchImpl: fetch, sleep });
    done++;
    if (got.status === 200 && got.body.subarray(0, 8).equals(PNG_SIGNATURE)) {
      writeAtomic(join(cacheDir, `${t.id}.png`), got.body);
      index[t.id] = { url: t.url, status: 200, sha256: sha256(got.body), bytes: got.body.length, fetchedAt: new Date().toISOString() };
    } else if (got.status === 404) {
      index[t.id] = { url: t.url, status: 404, fetchedAt: new Date().toISOString() };
    } else {
      failed.push({ id: t.id, url: t.url, error: got.status === 200 ? 'not a PNG' : got.error });
    }
    writeAtomic(join(cacheDir, CACHE_INDEX), JSON.stringify(index, null, 1) + '\n');
    process.stdout.write(`\rfetched ${done}/${todo.length} ${t.id}            `);
  });
  if (todo.length) process.stdout.write('\n');
  shareCached(plan, cacheDir, index);
  writeAtomic(join(cacheDir, CACHE_INDEX), JSON.stringify(index, null, 1) + '\n');
  return { fetched: todo.length - failed.length, failed };
}

async function bakePlates(plan, cacheDir, index, outDir, previous) {
  const plates = [];
  let baked = 0;
  for (const t of plan.targets) {
    const c = index[t.id];
    if (c?.status !== 200 || c.url !== t.url) continue;
    const reuse = reusableHomeEntry(previous, t, c.sha256, outDir);
    if (reuse) {
      plates.push(reuse);
      continue;
    }
    const src = readFileSync(join(cacheDir, `${t.id}.png`));
    const raw = await sharp(src).ensureAlpha().trim({ threshold: 0, lineArt: false }).toBuffer();
    const resized = sharp(raw).resize({ width: PLATE_MAX, height: PLATE_MAX, fit: 'inside', withoutEnlargement: true });
    const { data, info } = await resized.clone().raw().toBuffer({ resolveWithObject: true });
    const webp = await resized.webp({ quality: 90, alphaQuality: 100, effort: 5 }).toBuffer();
    const file = homePlateFileName(t.id, webp);
    mkdirSync(dirname(join(outDir, file)), { recursive: true });
    writeFileSync(join(outDir, file), webp);
    plates.push({
      id: t.id, species: t.species, dexId: t.dexId, form: t.form, types: t.types, file, width: info.width, height: info.height,
      focus: estimateHomeFocus(data, info.width, info.height), source: '2d', srcSha256: c.sha256, renderer: HOME_BAKE_VERSION, kb: Math.round(webp.length / 1024),
    });
    baked++;
  }
  return { plates, baked };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outDir = insideRoot(args.out);
  const cacheDir = insideRoot(args.cache);
  const manifestPath = join(outDir, MANIFEST_NAME);
  const previous = readJson(manifestPath, null);
  if (!previous) throw new Error(`no ${MANIFEST_NAME} in ${args.out}: run the 3D bake (bake-plates.mjs) first`);
  const plan = buildHomePlan(threeDIds(previous), args.only);
  mkdirSync(cacheDir, { recursive: true });
  const index = readJson(join(cacheDir, CACHE_INDEX), {});
  const summary = planSummary(plan, index);

  if (!args.bake) {
    writeFileSync(join(outDir, HOME_PLAN_NAME), JSON.stringify(plan, null, 2) + '\n');
    console.log(`DRY RUN: ${summary.targets} species without a 3D plate (${summary.base} base species, ${summary.forms} forms)${plan.only ? ' (--only)' : ''}.`);
    console.log(`Cached: ${summary.cached}. Known missing on HOME: ${summary.knownMissing}. A bake would fetch ${summary.toFetch} render(s) from ${plan.source}.`);
    console.log(`Plan written to ${join(args.out, HOME_PLAN_NAME)}. Bake with: --bake --expect-plan ${join(args.out, HOME_PLAN_NAME)}${args.only ? ` --only ${args.only.join(',')}` : ''}`);
    return;
  }
  if (!args.expectPlan) throw new Error('--bake needs --expect-plan <home-plan.json> from a dry run');
  const why = homePlanMismatch(readJson(insideRoot(args.expectPlan), null), plan);
  if (why) throw new Error(`refusing to bake: ${why}. Run the dry run again.`);

  const started = Date.now();
  const { fetched, failed } = await fetchMissing(plan, cacheDir, index);
  const { plates, baked } = await bakePlates(plan, cacheDir, index, outDir, previous);
  const missing = plan.targets.filter((t) => index[t.id]?.status === 404).map((t) => ({ id: t.id, species: t.species, url: t.url }));
  writeFileSync(join(outDir, HOME_MISSING_NAME), JSON.stringify({ generatedAt: new Date().toISOString(), source: plan.source, missing }, null, 2) + '\n');
  const keep = args.only ? (previous.plates ?? []).filter((p) => p.source === '2d' && !plan.targets.some((t) => t.id === p.id)) : [];
  const manifest = mergeHomeManifest(previous, [...keep, ...plates], new Date().toISOString());
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  const kb = plates.reduce((n, p) => n + (p.kb ?? 0), 0);
  console.log(`Fetched ${fetched}, baked ${baked}, reused ${plates.length - baked}; ${plates.length} 2D plates (${kb} KB), ${missing.length} missing on HOME (${HOME_MISSING_NAME}); manifest ${join(args.out, MANIFEST_NAME)} (${((Date.now() - started) / 1000).toFixed(1)} s).`);
  if (failed.length) {
    console.error(`${failed.length} fetch(es) failed after retries and were not cached; run the bake again:`);
    for (const f of failed) console.error(`  ${f.id} ${f.url}: ${f.error}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
