#!/usr/bin/env node
/**
 * Publishes the baked background plates to Supabase Storage: the public bucket `world-assets`, under the prefix
 * `backgrounds/`. README.md in this folder.
 *
 *   node scripts/backgrounds/publish-plates.mjs [--from public/models/backgrounds]                      # dry run
 *   node scripts/backgrounds/publish-plates.mjs --live --expect-plan public/models/backgrounds/publish-plan.json
 *
 * DRY RUN BY DEFAULT: it checks the bake (every plate the manifest lists exists, and its name carries the sha256 of
 * its bytes), lists the objects, writes `publish-plan.json` beside the manifest, reads no env and creates no client.
 * `--live` runs only with a maintainer's approval (AGENTS.md: automation never spends the Supabase quota) and refuses
 * unless the recomputed plan equals the dry run's, entry by entry and by sha256.
 *
 * Plates go up first under their content-hashed names with a one-year cache and are never overwritten (an object
 * that already exists under a hashed name holds the same bytes). `plates.v1.json` goes last, with max-age=0, so it
 * never names a plate that is not there yet.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MANIFEST_NAME, sha256 } from './lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const BUCKET = 'world-assets';
export const PREFIX = 'backgrounds';
export const PUBLISH_PLAN_NAME = 'publish-plan.json';
export const PLATE_CACHE = '31536000';
export const MANIFEST_CACHE = '0';
const IN_FLIGHT = 4;
const HASHED = /^[a-z0-9-]+\/[a-z0-9-]+\.([0-9a-f]{12})\.webp$/;

export function parseArgs(argv) {
  const args = { from: 'public/models/backgrounds', live: false, expectPlan: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--live') args.live = true;
    else if (a === '--from') args.from = argv[++i];
    else if (a === '--expect-plan') args.expectPlan = argv[++i];
    else throw new Error(`unknown argument ${a}`);
  }
  if (args.live && !args.expectPlan) throw new Error('--live needs --expect-plan <the dry run\'s publish-plan.json>');
  return args;
}

/**
 * The objects to publish: every plate the manifest lists, then the manifest. Throws when the manifest is not a
 * plate manifest, a plate is missing, a name is not `<dir>/<name>.<sha256[:12]>.webp` or the hash does not match.
 */
export function buildPublishPlan(manifestBytes, readPlate) {
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  if (manifest?.version !== 1 || !Array.isArray(manifest.plates)) throw new Error(`${MANIFEST_NAME} is not a plate manifest`);
  if (manifest.plates.length === 0) throw new Error(`${MANIFEST_NAME} lists no plates`);
  const seen = new Set();
  const entries = [];
  for (const p of manifest.plates) {
    const m = HASHED.exec(p.file ?? '');
    if (!m) throw new Error(`${p.id}: ${p.file} is not a content-hashed plate name`);
    if (seen.has(p.file)) continue;
    seen.add(p.file);
    const bytes = readPlate(p.file);
    if (!bytes) throw new Error(`${p.id}: ${p.file} is missing`);
    const hash = sha256(bytes);
    if (!hash.startsWith(m[1])) throw new Error(`${p.id}: ${p.file} does not hold the bytes its name hashes`);
    entries.push({ kind: 'plate', path: `${PREFIX}/${p.file}`, file: p.file, bytes: bytes.length, sha256: hash, contentType: 'image/webp', cacheControl: PLATE_CACHE });
  }
  entries.sort((a, b) => a.path.localeCompare(b.path));
  entries.push({ kind: 'manifest', path: `${PREFIX}/${MANIFEST_NAME}`, file: MANIFEST_NAME, bytes: manifestBytes.length, sha256: sha256(manifestBytes), contentType: 'application/json', cacheControl: MANIFEST_CACHE });
  const sources = manifest.plates.reduce((acc, p) => ({ ...acc, [p.source ?? '3d']: (acc[p.source ?? '3d'] ?? 0) + 1 }), {});
  return { version: 1, bucket: BUCKET, prefix: PREFIX, plates: manifest.plates.length, sources, entries };
}

/** Why a recomputed plan differs from the dry run's, or null when they match. */
export function publishPlanMismatch(expected, actual) {
  if (!expected || expected.version !== actual.version) return 'plan version differs';
  if (expected.bucket !== actual.bucket || expected.prefix !== actual.prefix) return 'bucket or prefix differs';
  if (!Array.isArray(expected.entries) || expected.entries.length !== actual.entries.length) return `${actual.entries.length} objects now, ${expected.entries?.length ?? 0} in the plan`;
  for (let i = 0; i < actual.entries.length; i++) {
    const a = actual.entries[i];
    const e = expected.entries[i];
    if (e.path !== a.path || e.sha256 !== a.sha256 || e.cacheControl !== a.cacheControl) return `${a.path} differs from the plan`;
  }
  return null;
}

export function summary(plan) {
  const plates = plan.entries.filter((e) => e.kind === 'plate');
  const bytes = plates.reduce((s, e) => s + e.bytes, 0);
  const by = Object.entries(plan.sources).map(([k, n]) => `${n} ${k}`).join(', ');
  return `${plates.length} plate objects (${by} manifest entries), ${(bytes / 1024 / 1024).toFixed(1)} MB, then ${MANIFEST_NAME} -> bucket ${plan.bucket}, prefix ${plan.prefix}/`;
}

function insideRoot(path) {
  const p = resolve(ROOT, path);
  if (p !== ROOT && !p.startsWith(ROOT + sep)) throw new Error(`${path} is outside the repository`);
  return p;
}

function loadEnvLocal() {
  for (const name of ['.env', '.env.local']) {
    const file = join(ROOT, name);
    if (!existsSync(file)) continue;
    for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const line = raw.trim();
      const eq = line.indexOf('=');
      if (!line || line.startsWith('#') || eq === -1) continue;
      const key = line.slice(0, eq).trim();
      const value = line.slice(eq + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
      if (process.env[key] === undefined) process.env[key] = value;
    }
  }
}

/** Uploads plates (never overwriting a hashed name), then the manifest. Returns the failed paths. */
export async function uploadPlan(storage, plan, readBody, log = console.log) {
  const plates = plan.entries.filter((e) => e.kind === 'plate');
  const failed = [];
  let next = 0;
  let uploaded = 0;
  let present = 0;
  const lane = async () => {
    while (next < plates.length) {
      const e = plates[next++];
      const { error } = await storage.upload(e.path, readBody(e), { contentType: e.contentType, cacheControl: e.cacheControl, upsert: false });
      if (!error) uploaded++;
      else if (/already exists|duplicate/i.test(error.message ?? '') || String(error.statusCode ?? '') === '409') present++;
      else {
        failed.push(e.path);
        log(`  FAILED ${e.path}: ${error.message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(IN_FLIGHT, plates.length) }, lane));
  log(`plates: ${uploaded} uploaded, ${present} already there, ${failed.length} failed`);
  if (failed.length) {
    log(`${MANIFEST_NAME} NOT published: it would name plates that are not there`);
    return failed;
  }
  const m = plan.entries.find((e) => e.kind === 'manifest');
  const { error } = await storage.upload(m.path, readBody(m), { contentType: m.contentType, cacheControl: m.cacheControl, upsert: true });
  if (error) {
    log(`  FAILED ${m.path}: ${error.message}`);
    return [m.path];
  }
  log(`${m.path} published (max-age=${m.cacheControl})`);
  return [];
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const fromDir = insideRoot(args.from);
  const manifestPath = join(fromDir, MANIFEST_NAME);
  if (!existsSync(manifestPath)) throw new Error(`no ${MANIFEST_NAME} in ${args.from}: bake the plates first (README.md)`);
  const manifestBytes = readFileSync(manifestPath);
  const readPlate = (file) => {
    const p = join(fromDir, file);
    return existsSync(p) ? readFileSync(p) : null;
  };
  const plan = buildPublishPlan(manifestBytes, readPlate);
  console.log(summary(plan));
  if (!args.live) {
    const out = join(fromDir, PUBLISH_PLAN_NAME);
    writeFileSync(out, `${JSON.stringify(plan, null, 2)}\n`);
    console.log(`DRY RUN: nothing uploaded. Plan written to ${join(args.from, PUBLISH_PLAN_NAME)}. Publish with: --live --expect-plan ${join(args.from, PUBLISH_PLAN_NAME)}`);
    return 0;
  }
  const why = publishPlanMismatch(JSON.parse(readFileSync(insideRoot(args.expectPlan), 'utf8')), plan);
  if (why) throw new Error(`REFUSED: the bake differs from the dry run's plan (${why}); run the dry run again`);
  loadEnvLocal();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required (.env.local) for --live');
  const { createClient } = await import('@supabase/supabase-js');
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const failed = await uploadPlan(client.storage.from(BUCKET), plan, (e) => (e.kind === 'manifest' ? manifestBytes : readPlate(e.file)));
  if (failed.length) return 1;
  console.log(`NEXT_PUBLIC_BACKGROUND_PLATES_URL=${url.replace(/\/+$/, '')}/storage/v1/object/public/${BUCKET}/${PREFIX}`);
  return 0;
}

const invokedDirectly = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      console.error(`publish-plates: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    },
  );
}
