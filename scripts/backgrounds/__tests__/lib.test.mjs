import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { alphaBounds, buildPlan, collectInputs, estimateFocus, PLATE_MAX, plateFileName, planMismatch, RENDERER_VERSION, reusableEntry, sha256, speciesFor, TWO_D_ONLY } from '../lib.mjs';

const roots = [];
function tempRoot() {
  const root = mkdtempSync(join(tmpdir(), 'bg-bake-'));
  roots.push(root);
  return root;
}
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

/** A figure folder laid out like the draft-room set; the bytes stand in for GLBs (only hashed here). */
function figureFolder(files) {
  const root = tempRoot();
  const src = join(root, 'figures');
  for (const [path, bytes] of Object.entries(files)) {
    mkdirSync(join(src, path, '..'), { recursive: true });
    writeFileSync(join(src, path), bytes);
  }
  return { root, src };
}

function rgba(width, height, paint) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (paint(x, y)) data[(y * width + x) * 4 + 3] = 255;
  return data;
}

describe('plateFileName', () => {
  it('names a plate by form, dex number and the first 12 hex of its content hash', () => {
    const bytes = Buffer.from('plate');
    expect(plateFileName('alolan', 74, bytes)).toBe(`alolan/74.${sha256(bytes).slice(0, 12)}.webp`);
    expect(plateFileName('regular', 74, Buffer.from('other'))).not.toBe(plateFileName('regular', 74, bytes));
  });
});

describe('speciesFor', () => {
  it('resolves regular and regional forms through @pkmn/dex', () => {
    expect(speciesFor(782, 'regular')).toEqual({ species: 'Jangmo-o', types: ['Dragon'] });
    expect(speciesFor(74, 'alolan')).toEqual({ species: 'Geodude-Alola', types: ['Rock', 'Electric'] });
    expect(speciesFor(1, 'alolan')).toBeNull();
    expect(speciesFor(1, 'shiny')).toBeNull();
  });
});

describe('collectInputs', () => {
  it('reads a <form>/<dexId>.glb folder, sorted, with a sha256 per file', () => {
    const { root, src } = figureFolder({ 'regular/4.glb': 'four', 'alolan/74.glb': 'rock', 'regular/1.glb': 'one', 'regular/notes.txt': 'x' });
    const inputs = collectInputs(root, src);
    expect(inputs.map((i) => i.id)).toEqual(['bulbasaur', 'charmander', 'geodudealola']);
    expect(inputs[2]).toMatchObject({ species: 'Geodude-Alola', dexId: 74, form: 'alolan', src: 'figures/alolan/74.glb', srcSha256: sha256(Buffer.from('rock')) });
  });

  it('reads a world mirror through manifest.v3.json', () => {
    const { root, src } = figureFolder({ 'f/1.abc.glb': 'one' });
    writeFileSync(join(src, 'manifest.v3.json'), JSON.stringify({ figures: [{ species: 'Bulbasaur', dexId: 1, form: 'regular', file: 'f/1.abc.glb' }] }));
    expect(collectInputs(root, src)).toEqual([{ id: 'bulbasaur', species: 'Bulbasaur', dexId: 1, form: 'regular', types: ['Grass', 'Poison'], src: 'figures/f/1.abc.glb', srcSha256: sha256(Buffer.from('one')) }]);
  });

  it('leaves a figure whose file is another form\'s model, and every TWO_D_ONLY species, to the HOME bake', () => {
    const { root, src } = figureFolder({ 'f/1.glb': 'one', 'f/74.glb': 'rock', 'f/23.glb': 'snake', 'regular/133.glb': 'x' });
    writeFileSync(join(src, 'manifest.v3.json'), JSON.stringify({ figures: [
      { species: 'Bulbasaur', dexId: 1, form: 'regular', sourceForm: 'regular', file: 'f/1.glb' },
      { species: 'Geodude-Alola', dexId: 74, form: 'alolan', sourceForm: 'regular', file: 'f/74.glb' },
      { species: 'Ekans', dexId: 23, form: 'regular', sourceForm: 'regular', file: 'f/23.glb' },
    ] }));
    const excluded = [];
    expect(collectInputs(root, src, excluded).map((i) => i.id)).toEqual(['bulbasaur']);
    expect(excluded).toEqual([
      { id: 'geodudealola', reason: 'the file is the regular model, not the alolan form' },
      { id: 'ekans', reason: TWO_D_ONLY.ekans },
    ]);
    const folder = figureFolder({ 'regular/1.glb': 'one', 'regular/24.glb': 'arbok', 'regular/133.glb': 'eevee', 'regular/147.glb': 'dratini', 'regular/148.glb': 'dragonair' });
    expect(collectInputs(folder.root, folder.src).map((i) => i.id)).toEqual(['bulbasaur']);
  });

  it('refuses a manifest that names a missing figure, an unknown dex number and an empty folder', () => {
    const missing = figureFolder({ 'x.txt': '' });
    writeFileSync(join(missing.src, 'manifest.v3.json'), JSON.stringify({ figures: [{ species: 'Mew', dexId: 151, form: 'regular', file: 'nope.glb' }] }));
    expect(() => collectInputs(missing.root, missing.src)).toThrow(/missing figure/);
    const unknown = figureFolder({ 'regular/9999.glb': 'x' });
    expect(() => collectInputs(unknown.root, unknown.src)).toThrow(/no @pkmn species/);
    const empty = figureFolder({ 'x.txt': '' });
    expect(() => collectInputs(empty.root, empty.src)).toThrow(/no figures/);
  });
});

describe('the plan', () => {
  const { root, src } = figureFolder({ 'regular/1.glb': 'one', 'regular/4.glb': 'four' });
  const plan = buildPlan(collectInputs(root, src), { dir: 'figures' });

  it('records the renderer settings and every input', () => {
    expect(plan).toMatchObject({ version: 1, renderer: RENDERER_VERSION, plateMax: PLATE_MAX, source: { dir: 'figures' } });
    expect(plan.inputs).toHaveLength(2);
    expect(planMismatch(JSON.parse(JSON.stringify(plan)), plan)).toBeNull();
  });

  it('refuses a render whose inputs or settings changed since the dry run', () => {
    expect(planMismatch({ ...plan, renderer: plan.renderer + 1 }, plan)).toMatch(/renderer/);
    expect(planMismatch({ ...plan, source: { dir: 'elsewhere' } }, plan)).toMatch(/source/);
    expect(planMismatch({ ...plan, inputs: plan.inputs.slice(1) }, plan)).toMatch(/input count/);
    expect(planMismatch({ ...plan, inputs: [{ ...plan.inputs[0], srcSha256: 'x' }, plan.inputs[1]] }, plan)).toMatch(/bulbasaur changed/);
    expect(planMismatch(null, plan)).toMatch(/version/);
  });
});

describe('alphaBounds and estimateFocus', () => {
  it('finds the opaque box, or null for an empty image', () => {
    expect(alphaBounds(rgba(10, 8, (x, y) => x >= 2 && x < 5 && y >= 1 && y < 7), 10, 8)).toEqual({ x: 2, y: 1, w: 3, h: 6 });
    expect(alphaBounds(rgba(4, 4, () => false), 4, 4)).toBeNull();
  });

  it('puts the focus on the head, not on a thin part above it', () => {
    // A 200x300 figure: a round head (centre 100,110, r 50), a body below, and a thin antenna above.
    const data = rgba(200, 300, (x, y) => (x - 100) ** 2 + (y - 110) ** 2 <= 2500 || ((x - 100) / 80) ** 2 + ((y - 230) / 65) ** 2 <= 1 || (Math.abs(x - 100) < 3 && y < 60));
    const f = estimateFocus(data, 200, 300);
    expect(Math.hypot(f.x - 100, f.y - 110)).toBeLessThan(25);
  });

  it('keeps the focus off a side part as thick as the body', () => {
    // Body centred at 150,150 (r 60) with two clouds on stalks up and to the sides (r 45).
    const data = rgba(300, 260, (x, y) => (x - 150) ** 2 + (y - 150) ** 2 <= 3600 || (x - 50) ** 2 + (y - 50) ** 2 <= 2025 || (x - 250) ** 2 + (y - 50) ** 2 <= 2025);
    const f = estimateFocus(data, 300, 260);
    expect(Math.hypot(f.x - 150, f.y - 150)).toBeLessThan(40);
  });

  it('falls back to the centre of an empty image', () => {
    expect(estimateFocus(rgba(10, 20, () => false), 10, 20)).toEqual({ x: 5, y: 10 });
  });
});

describe('reusableEntry', () => {
  it('reuses a baked plate only when its source, renderer and file are unchanged', () => {
    const outDir = tempRoot();
    mkdirSync(join(outDir, 'regular'));
    writeFileSync(join(outDir, 'regular/1.aaaaaaaaaaaa.webp'), 'w');
    const entry = { id: 'bulbasaur', srcSha256: 's', renderer: RENDERER_VERSION, file: 'regular/1.aaaaaaaaaaaa.webp' };
    const input = { id: 'bulbasaur', srcSha256: 's' };
    expect(reusableEntry({ plates: [entry] }, input, outDir)).toBe(entry);
    expect(reusableEntry({ plates: [entry] }, { ...input, srcSha256: 't' }, outDir)).toBeNull();
    expect(reusableEntry({ plates: [{ ...entry, renderer: RENDERER_VERSION - 1 }] }, input, outDir)).toBeNull();
    expect(reusableEntry({ plates: [{ ...entry, file: 'regular/1.bbbbbbbbbbbb.webp' }] }, input, outDir)).toBeNull();
    expect(reusableEntry(null, input, outDir)).toBeNull();
  });
});
