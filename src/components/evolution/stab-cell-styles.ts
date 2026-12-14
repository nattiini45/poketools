import type { StabMultiplierLabel } from '@/lib/evolution/stab-matrix';

/**
 * Ink and fill of each STAB matrix cell, from site tokens so the palette and the theme decide both. The map lives under
 * src/components because Tailwind generates classes only from the folders `globals.css` names with `@source`.
 */
export const STAB_CELL_STYLES: Record<StabMultiplierLabel, string> = {
  '4x': 'bg-poke-green-light text-poke-green font-bold ring-1 ring-inset ring-poke-green',
  '2x': 'bg-poke-green-light text-poke-green',
  '1x': 'bg-poke-elevated text-poke-text-secondary',
  '½x': 'bg-poke-yellow-light text-poke-amber-ink',
  '¼x': 'bg-poke-yellow-light text-poke-amber-ink font-bold ring-1 ring-inset ring-poke-amber-ink',
  '0x': 'bg-poke-danger-light text-poke-danger-tint-ink',
};
