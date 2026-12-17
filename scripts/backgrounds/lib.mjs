/**
 * Pure helpers of the background plate bake (README.md in this folder). Node only; the app never
 * imports this file.
 */

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { Dex } from '@pkmn/dex';

/** Bumped whenever the render (camera, lights, toon ramp, size, trim) or the focus estimate changes: every plate re-bakes. */
export const RENDERER_VERSION = 1;
/** Longest side of a baked plate, in pixels. */
export const PLATE_MAX = 512;
export const MANIFEST_NAME = 'plates.v1.json';
export const PLAN_NAME = 'bake-plan.json';
const FORMS = { regular: '', alolan: 'Alola', galarian: 'Galar', hisuian: 'Hisui', paldean: 'Paldea' };

export function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

export function toID(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/** Content-hashed plate name: `<form>/<dexId>.<sha256[:12]>.webp`. */
export function plateFileName(form, dexId, bytes) {
  return `${form}/${dexId}.${sha256(bytes).slice(0, 12)}.webp`;
}

/** The @pkmn species for a figure file (`<form>/<dexId>.glb`), or null when the dex has none. */
export function speciesFor(dexId, form) {
  const forme = FORMS[form];
  if (forme === undefined) return null;
  const s = Dex.species.all().find((x) => x.num === dexId && (x.forme || '') === forme && !x.isNonstandard?.includes?.('CAP'));
  return s ? { species: form === 'regular' ? s.baseSpecies : s.name, types: [...s.types] } : null;
}

function rel(root, path) {
  return relative(root, path).split(sep).join('/');
}

/**
 * Species whose 3D figure does not make a usable plate, by the GLB's own fault (reviewed bake of 2026-12-17). They
 * get no 3D plate, so the HOME bake (bake-home.mjs) gives them a 2D one. Remove an id once its GLB is fixed.
 */
export const TWO_D_ONLY = {
  ekans: 'bind pose without an idle clip: a straight vertical stick',
  arbok: 'bind pose without an idle clip: a straight vertical stick',
  dratini: 'bind pose without an idle clip: a straight vertical stick',
  dragonair: 'bind pose without an idle clip: a straight vertical stick',
  serperior: 'bind pose without an idle clip: a straight vertical stick',
  eelektrik: 'bind pose without an idle clip: a straight vertical stick',
  quaquaval: 'bind pose: a tiny head on a long line',
  skeledirge: 'a detached stick below the body',
  floragato: 'untextured: renders all white',
  quaxwell: 'untextured: renders all white',
  scatterbug: 'renders as a grey disc',
  snivy: 'bind pose: tail straight up, figure in the bottom third of the plate',
  servine: 'bind pose: tail straight up, figure in the bottom third of the plate',
  florges: 'bind pose: stalks straight up, figure small in the plate',
  wingull: 'bind pose: wings straight out, a 512x66 strip',
  eevee: 'idle pose shows no face',
  voltorbhisui: 'idle pose shows the back of the ball',
  trapinch: 'idle pose shows no face',
  luxio: 'idle pose shows no face',
  beldum: 'idle pose shows no face',
};

/**
 * Why a world-manifest figure gets no 3D plate, or null: a species in TWO_D_ONLY, or a figure whose file is another
 * form's model (`sourceForm` differs from `form`: the world set lacks the form and falls back, so the plate would
 * show the wrong form).
 */
export function threeDExclusion(id, figure) {
  if (TWO_D_ONLY[id]) return TWO_D_ONLY[id];
  if (figure?.sourceForm && figure.sourceForm !== figure.form) return `the file is the ${figure.sourceForm} model, not the ${figure.form} form`;
  return null;
}

/**
 * The bake inputs. A figure folder laid out `<form>/<dexId>.glb` (the draft-room set), or a world
 * mirror with `manifest.v3.json` (`figures[].file`). Figures with a `threeDExclusion` are left out and pushed onto
 * `excluded` ({ id, reason }) when given.
 */
export function collectInputs(root, src, excluded = []) {
  const inputs = [];
  const manifestPath = join(src, 'manifest.v3.json');
  if (existsSync(manifestPath)) {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    for (const f of manifest.figures ?? []) {
      const file = join(src, f.file);
      if (!existsSync(file)) throw new Error(`manifest names a missing figure: ${f.file}`);
      const resolved = speciesFor(f.dexId, f.form);
      const reason = threeDExclusion(toID(f.species), f);
      if (reason) {
        excluded.push({ id: toID(f.species), reason });
        continue;
      }
      inputs.push({ id: toID(f.species), species: f.species, dexId: f.dexId, form: f.form, types: resolved?.types ?? [], src: rel(root, file), srcSha256: sha256(readFileSync(file)) });
    }
  } else {
    for (const form of Object.keys(FORMS)) {
      const dir = join(src, form);
      if (!existsSync(dir)) continue;
      for (const name of readdirSync(dir).sort()) {
        const m = /^(\d+)\.glb$/.exec(name);
        if (!m) continue;
        const dexId = Number(m[1]);
        const resolved = speciesFor(dexId, form);
        if (!resolved) throw new Error(`no @pkmn species for ${form}/${name}`);
        const reason = threeDExclusion(toID(resolved.species), null);
        if (reason) {
          excluded.push({ id: toID(resolved.species), reason });
          continue;
        }
        const file = join(dir, name);
        inputs.push({ id: toID(resolved.species), species: resolved.species, dexId, form, types: resolved.types, src: rel(root, file), srcSha256: sha256(readFileSync(file)) });
      }
    }
  }
  const seen = new Set();
  for (const i of inputs) {
    if (seen.has(i.id)) throw new Error(`two figures resolve to the same species id: ${i.id}`);
    seen.add(i.id);
  }
  if (inputs.length === 0) throw new Error(`no figures found under ${src}`);
  return inputs.sort((a, b) => a.dexId - b.dexId || a.form.localeCompare(b.form));
}

export function buildPlan(inputs, source) {
  return { version: 1, renderer: RENDERER_VERSION, plateMax: PLATE_MAX, source, inputs };
}

/** Why a recomputed plan differs from the one a dry run wrote, or null when they match. */
export function planMismatch(expected, actual) {
  if (expected?.version !== actual.version) return 'plan version differs';
  if (expected.renderer !== actual.renderer || expected.plateMax !== actual.plateMax) return 'renderer settings differ';
  if (JSON.stringify(expected.source) !== JSON.stringify(actual.source)) return 'source differs';
  const a = new Map(expected.inputs.map((i) => [i.id, i.srcSha256]));
  const b = new Map(actual.inputs.map((i) => [i.id, i.srcSha256]));
  if (a.size !== b.size) return `input count differs (${a.size} planned, ${b.size} now)`;
  for (const [id, sha] of b) if (a.get(id) !== sha) return `input ${id} changed since the dry run`;
  return null;
}

/** Bounding box of pixels with alpha >= 8, or null for an empty image. */
export function alphaBounds(data, width, height) {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] < 8) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * Estimated head centre (the point layouts keep on screen when they crop a figure at an edge): the
 * centre of the widest solid part of the silhouette, weighted toward the top and toward the
 * horizontal centre of mass. A distance transform
 * finds it, so thin parts that stick out above the head (leaves, antennae, ears, clouds on stalks)
 * do not pull it off the body, which a plain centroid of the top band did.
 */
export function estimateFocus(data, width, height) {
  const b = alphaBounds(data, width, height);
  if (!b) return { x: width / 2, y: height / 2 };
  const step = Math.max(1, Math.round(Math.max(b.w, b.h) / 160));
  const w = Math.ceil(b.w / step);
  const h = Math.ceil(b.h / step);
  const INF = 1e9;
  const d = new Float64Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = b.x + Math.min(b.w - 1, x * step);
      const py = b.y + Math.min(b.h - 1, y * step);
      d[y * w + x] = data[(py * width + px) * 4 + 3] >= 128 ? INF : 0;
    }
  }
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x]);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (d[i] === 0) continue;
      d[i] = Math.min(d[i], at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + Math.SQRT2, at(x + 1, y - 1) + Math.SQRT2);
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (d[i] === 0) continue;
      d[i] = Math.min(d[i], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + Math.SQRT2, at(x - 1, y + 1) + Math.SQRT2);
    }
  }
  let mass = 0;
  let mx = 0;
  for (let i = 0; i < w * h; i++) {
    if (d[i] === 0) continue;
    mass++;
    mx += i % w;
  }
  const cx = mass ? mx / mass : w / 2;
  let best = -1;
  let bx = w / 2;
  let by = h / 2;
  for (let y = 0; y < h; y++) {
    const lift = 1.25 - 0.75 * (y / h);
    for (let x = 0; x < w; x++) {
      const off = (x - cx) / (w / 2);
      const s = d[y * w + x] * lift * (1 - 0.6 * off * off);
      if (s > best) {
        best = s;
        bx = x;
        by = y;
      }
    }
  }
  return { x: b.x + bx * step + step / 2, y: b.y + by * step + step / 2 };
}

/** Reuses a baked entry when its source and renderer are unchanged and the file is still there. */
export function reusableEntry(previous, input, outDir) {
  const e = previous?.plates?.find((p) => p.id === input.id && p.source !== '2d');
  if (!e || e.srcSha256 !== input.srcSha256 || e.renderer !== RENDERER_VERSION) return null;
  return existsSync(join(outDir, e.file)) ? e : null;
}
