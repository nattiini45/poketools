import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { StabMultiplierLabel } from '../stab-matrix';
import { STAB_CELL_STYLES } from '@/components/evolution/stab-cell-styles';
import { SITE_PALETTE_IDS, type BaseTokenName } from '@/lib/design/site-palettes';
import { SITE_PALETTE_TOKENS } from '@/lib/design/site-palette-tokens';
import { contrastRatio, over } from '@/lib/design/__tests__/wcag';

/**
 * The STAB matrix cells (matchup page) are small text: every multiplier label meets 4.5:1 on its cell in every site
 * palette, light and dark. A cell takes its ink and fill from site tokens, so the palette and the theme decide both;
 * a fixed Tailwind palette colour would be tuned for one theme only.
 */
function tokenOf(classes: string, prefix: 'text' | 'bg'): BaseTokenName {
  const match = new RegExp(`(?:^|\\s)${prefix}-(poke-[a-z-]+)(?:\\s|$)`).exec(classes);
  if (!match) throw new Error(`no site-token ${prefix} class in "${classes}"`);
  return `--${match[1]}` as BaseTokenName;
}

describe('STAB matrix cell contrast', () => {
  const labels = Object.keys(STAB_CELL_STYLES) as StabMultiplierLabel[];

  it.each(labels)('%s reads at 4.5:1 in every palette and theme', (label) => {
    const classes = STAB_CELL_STYLES[label];
    const ink = tokenOf(classes, 'text');
    const fill = tokenOf(classes, 'bg');
    for (const palette of SITE_PALETTE_IDS) {
      for (const mode of ['light', 'dark'] as const) {
        const tokens = SITE_PALETTE_TOKENS[palette][mode];
        for (const page of ['--poke-base', '--poke-surface'] as const) {
          const cell = over(tokens[fill], tokens[page]);
          const ratio = contrastRatio(tokens[ink], cell);
          expect(ratio, `${label} ${palette} ${mode} on ${page}: ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it('keeps the six labels apart: every label has its own fill and ink pairing or weight', () => {
    expect(new Set(Object.values(STAB_CELL_STYLES)).size).toBe(labels.length);
  });
});

/** Tailwind generates a class only from the folders `globals.css` names with `@source`; a class anywhere else renders as nothing. */
function definingFile(dir: string, needle: string): string | null {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      const hit = definingFile(path, needle);
      if (hit) return hit;
    } else if (/\.tsx?$/.test(entry.name) && readFileSync(path, 'utf8').includes(needle)) {
      return path;
    }
  }
  return null;
}

describe('STAB matrix cell classes', () => {
  it('live in a file Tailwind scans, so every ink, fill and ring is generated', () => {
    const src = resolve(process.cwd(), 'src');
    const file = definingFile(src, 'export const STAB_CELL_STYLES');
    expect(file).not.toBeNull();
    const css = readFileSync(join(src, 'app/globals.css'), 'utf8');
    const sources = [...css.matchAll(/^@source "([^"]+)";/gm)].map((m) => resolve(src, 'app', m[1]));
    const scanned = sources.some((dir) => !relative(dir, file!).startsWith('..'));
    expect(scanned, `${relative(src, file!)} is outside every @source folder: ${sources.map((d) => relative(src, d)).join(', ')}`).toBe(true);
  });
});
