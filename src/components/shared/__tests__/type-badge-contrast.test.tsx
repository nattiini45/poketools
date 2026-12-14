import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import TypeBadgeView from '../TypeBadgeView';
import { SITE_PALETTE_IDS } from '@/lib/design/site-palettes';
import { SITE_PALETTE_TOKENS } from '@/lib/design/site-palette-tokens';
import { contrastRatio } from '@/lib/design/__tests__/wcag';

/**
 * A type badge's fill is the type colour, the same in light and dark, so its label ink must not follow the theme:
 * the light-fill types (Electric, Ice, Flying, Fairy) read in a dark ink at 4.5:1 in every palette and theme.
 */
const css = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf8');

function typeFill(type: string): string {
  const match = new RegExp(`--color-poke-type-${type.toLowerCase()}: hsl\\((\\d+), (\\d+)%, (\\d+)%\\)`).exec(css);
  if (!match) throw new Error(`no fill for ${type}`);
  const [h, s, l] = [Number(match[1]), Number(match[2]) / 100, Number(match[3]) / 100];
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
  return `rgb(${f(0)}, ${f(8)}, ${f(4)})`;
}

const TIER_INK = /--tier-ink: (#[0-9A-Fa-f]{6});/.exec(css)?.[1];

function inkOf(type: string, palette: (typeof SITE_PALETTE_IDS)[number], mode: 'light' | 'dark'): string {
  const html = renderToStaticMarkup(<TypeBadgeView type={type} label={type} />);
  const ink = /\btext-(white|tier-ink|poke-[a-z-]+)\b/.exec(html)?.[1];
  if (ink === 'white') return '#FFFFFF';
  if (ink === 'tier-ink' && TIER_INK) return TIER_INK;
  if (ink?.startsWith('poke-')) return SITE_PALETTE_TOKENS[palette][mode][`--${ink}` as keyof (typeof SITE_PALETTE_TOKENS)['plaza']['light']];
  throw new Error(`unresolved badge ink for ${type}: ${ink}`);
}

describe('type badge label contrast', () => {
  it.each(['Electric', 'Ice', 'Flying', 'Fairy'])('%s reads at 4.5:1 in every palette, light and dark', (type) => {
    for (const palette of SITE_PALETTE_IDS) {
      for (const mode of ['light', 'dark'] as const) {
        const ratio = contrastRatio(inkOf(type, palette, mode), typeFill(type));
        expect(ratio, `${type} ${palette} ${mode}: ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('resolves the tier ink once, the same for both themes', () => {
    expect(css.match(/--tier-ink: #/g)).toHaveLength(1);
  });
});
