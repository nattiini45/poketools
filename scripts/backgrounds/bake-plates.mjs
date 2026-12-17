#!/usr/bin/env node
/**
 * Bakes background plates (one toon-rendered PNG per 3D figure, trimmed, max 512 px, WebP with
 * alpha) for the background engine (src/lib/backgrounds/engine). README.md in this folder.
 *
 *   node scripts/backgrounds/bake-plates.mjs [--src <dir>] [--out <dir>]          # dry run: plan only
 *   node scripts/backgrounds/bake-plates.mjs --render --expect-plan <out>/bake-plan.json [--chrome <path>]
 *
 * Dry run (default) lists the inputs with their sha256 and writes `bake-plan.json`; it renders
 * nothing. `--render` refuses unless the inputs still equal that plan, renders in headless Chrome,
 * writes content-hashed plates and writes `plates.v1.json` last. Nothing is uploaded: publishing
 * plates is a separate, owner-approved step (publish-plates.mjs).
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { BAKE_ORIGIN, BAKE_PAGE } from './bake-page.mjs';
import { buildPlan, collectInputs, estimateFocus, MANIFEST_NAME, PLAN_NAME, planMismatch, PLATE_MAX, plateFileName, RENDERER_VERSION, reusableEntry } from './lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function parseArgs(argv) {
  const args = { src: 'public/models/draft-room', out: 'public/models/backgrounds', render: false, expectPlan: null, chrome: process.env.CHROME_PATH ?? null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--render') args.render = true;
    else if (a === '--src') args.src = argv[++i];
    else if (a === '--out') args.out = argv[++i];
    else if (a === '--expect-plan') args.expectPlan = argv[++i];
    else if (a === '--chrome') args.chrome = argv[++i];
    else throw new Error(`unknown argument ${a}`);
  }
  return args;
}

function insideRoot(path) {
  const p = resolve(ROOT, path);
  if (p !== ROOT && !p.startsWith(ROOT + sep)) throw new Error(`${path} is outside the repository`);
  return p;
}

async function render(plan, srcRoot, outDir, chromePath) {
  const { chromium } = await import('playwright');
  const previous = existsSync(join(outDir, MANIFEST_NAME)) ? JSON.parse(readFileSync(join(outDir, MANIFEST_NAME), 'utf8')) : null;
  const browser = await chromium.launch({ executablePath: chromePath ?? undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const plates = [];
  let rendered = 0;
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 800 } });
    await page.route(`${BAKE_ORIGIN}/**`, async (route) => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname);
      if (path === '/') return route.fulfill({ body: BAKE_PAGE, contentType: 'text/html' });
      const [, top, ...rest] = path.split('/');
      const base = top === 'three' ? join(ROOT, 'node_modules', 'three') : top === 'src' ? srcRoot : null;
      const file = base ? resolve(base, ...rest) : null;
      if (!file || !file.startsWith(base) || !existsSync(file)) return route.fulfill({ status: 404, body: '' });
      const type = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream';
      return route.fulfill({ body: readFileSync(file), contentType: type });
    });
    await page.goto(`${BAKE_ORIGIN}/`);
    await page.waitForFunction(() => globalThis.bakeReady === true, null, { timeout: 60_000 });
    for (const input of plan.inputs) {
      const reuse = reusableEntry(previous, input, outDir);
      if (reuse) {
        plates.push({ ...reuse, source: '3d' });
        continue;
      }
      const url = `${BAKE_ORIGIN}/src/${input.src.split('/').slice(plan.source.dir.split('/').length).join('/')}`;
      const { png, posed } = await page.evaluate((u) => globalThis.renderPlate(u), url);
      const raw = await sharp(Buffer.from(png.split(',')[1], 'base64')).ensureAlpha().trim({ threshold: 0, lineArt: false }).toBuffer();
      const resized = sharp(raw).resize({ width: PLATE_MAX, height: PLATE_MAX, fit: 'inside', withoutEnlargement: true });
      const { data, info } = await resized.clone().raw().toBuffer({ resolveWithObject: true });
      const webp = await resized.webp({ quality: 90, alphaQuality: 100, effort: 5 }).toBuffer();
      const file = plateFileName(input.form, input.dexId, webp);
      mkdirSync(dirname(join(outDir, file)), { recursive: true });
      writeFileSync(join(outDir, file), webp);
      plates.push({ id: input.id, species: input.species, dexId: input.dexId, form: input.form, types: input.types, file, width: info.width, height: info.height, focus: estimateFocus(data, info.width, info.height), posed, source: '3d', srcSha256: input.srcSha256, renderer: RENDERER_VERSION, kb: Math.round(webp.length / 1024) });
      rendered++;
      process.stdout.write(`\r${rendered + plates.length - rendered}/${plan.inputs.length} ${input.species}            `);
    }
  } finally {
    await browser.close();
  }
  process.stdout.write('\n');
  // 2D plates (bake-home.mjs) stay unless a 3D plate now covers the species: the 3D figure is the primary source.
  const taken = new Set(plates.map((p) => p.id));
  const kept2d = (previous?.plates ?? []).filter((p) => p.source === '2d' && !taken.has(p.id));
  const all = [...plates, ...kept2d].sort((a, b) => a.dexId - b.dexId || a.id.localeCompare(b.id));
  const manifest = { version: 1, kind: '3d', generatedAt: new Date().toISOString(), renderer: RENDERER_VERSION, plates: all };
  writeFileSync(join(outDir, MANIFEST_NAME), JSON.stringify(manifest, null, 2) + '\n');
  return { rendered, reused: plates.length - rendered };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const srcRoot = insideRoot(args.src);
  const outDir = insideRoot(args.out);
  const source = { dir: args.src.replace(/\\/g, '/').replace(/\/+$/, '') };
  const excluded = [];
  const plan = buildPlan(collectInputs(ROOT, srcRoot, excluded), source);
  if (!args.render) {
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, PLAN_NAME), JSON.stringify(plan, null, 2) + '\n');
    console.log(`DRY RUN: ${plan.inputs.length} figures from ${source.dir} -> ${args.out} (renderer v${RENDERER_VERSION}, max ${PLATE_MAX} px).`);
    if (excluded.length) console.log(`Left to the HOME bake (no 3D plate): ${excluded.map((e) => e.id).join(', ')}.`);
    console.log(`Plan written to ${join(args.out, PLAN_NAME)}. Render with: --render --expect-plan ${join(args.out, PLAN_NAME)}`);
    return;
  }
  if (!args.expectPlan) throw new Error('--render needs --expect-plan <bake-plan.json> from a dry run');
  const expected = JSON.parse(readFileSync(insideRoot(args.expectPlan), 'utf8'));
  const why = planMismatch(expected, plan);
  if (why) throw new Error(`refusing to render: ${why}. Run the dry run again.`);
  const started = Date.now();
  const { rendered, reused } = await render(plan, srcRoot, outDir, args.chrome);
  console.log(`Rendered ${rendered}, reused ${reused}; manifest ${join(args.out, MANIFEST_NAME)} (${((Date.now() - started) / 1000).toFixed(1)} s).`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
