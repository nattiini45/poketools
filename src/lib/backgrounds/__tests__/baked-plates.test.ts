import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { ARRANGEMENTS, composeBackground, headCentres, isPlateManifest, measureSpread, measureVisibility, surfaceFamily, type BackgroundFigure } from '../engine';
import { CREAM, SHIPPED_SURFACES, SURFACES, spreadProblems } from './fixtures';

/**
 * Opt-in: the engine against the plates baked from the draft-room figures. Those figures are
 * third-party assets that a public checkout does not have, so this suite runs only when asked:
 *
 *   node scripts/backgrounds/bake-plates.mjs            # dry run, then --render (README.md)
 *   BACKGROUND_PLATES=1 npx vitest run src/lib/backgrounds/__tests__/baked-plates.test.ts
 *
 * Every plate takes every slot of every arrangement on every surface: teams are consecutive runs
 * of the manifest, so each plate appears once per (surface, arrangement, team size).
 */
const DIR = join(process.cwd(), 'public', 'models', 'backgrounds');
const enabled = process.env.BACKGROUND_PLATES === '1';

describe.skipIf(!enabled)('baked plates (BACKGROUND_PLATES=1)', () => {
  it('keeps every Pokémon visible and the team spread on every surface, arrangement and team size', async () => {
    const manifestPath = join(DIR, 'plates.v1.json');
    expect(existsSync(manifestPath), 'bake the plates first (scripts/backgrounds/README.md)').toBe(true);
    const manifest: unknown = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (!isPlateManifest(manifest)) throw new Error('plates.v1.json is not a plate manifest');
    const figures: (BackgroundFigure & { id: string })[] = [];
    for (const e of manifest.plates) {
      const { data, info } = await sharp(join(DIR, e.file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      figures.push({ id: e.id, plate: { width: info.width, height: info.height, data: new Uint8ClampedArray(data), focus: e.focus }, color: [200, 120, 60] });
    }
    const failures: string[] = [];
    let runs = 0;
    for (const [name, surface] of Object.entries(SURFACES)) {
      for (const arrangement of ARRANGEMENTS) {
        for (const n of arrangement === 'single' ? [1] : [1, 2, 3, 4, 5, 6]) {
          for (let k = 0; k < figures.length; k += n) {
            const team = Array.from({ length: n }, (_, j) => figures[(k + j) % figures.length]);
            const result = composeBackground({ kind: 'halftone', figures: team, arrangement, effects: [], ink: 'light', paper: CREAM }, surface, { trackOwner: true });
            runs++;
            for (const v of measureVisibility(result, surface)) {
              if (v.head < 0.6 || v.onCanvas < 0.99) failures.push(`${name} ${arrangement} n${n} ${team[v.figure].id}: head ${v.head.toFixed(2)}, on canvas ${v.onCanvas.toFixed(2)}`);
            }
            if (arrangement !== 'single' && n >= 3 && (SHIPPED_SURFACES as readonly string[]).includes(name)) {
              for (const problem of spreadProblems(measureSpread(headCentres(result, surface), surface.zone), surfaceFamily(surface))) {
                failures.push(`${name} ${arrangement} n${n} ${team.map((f) => f.id).join(',')}: ${problem}`);
              }
            }
          }
        }
      }
    }
    expect(figures.length).toBeGreaterThan(0);
    expect(runs).toBeGreaterThan(figures.length * 4);
    expect(failures).toEqual([]);
  }, 300_000);
});
