import { describe, expect, it } from 'vitest';
import { backgroundSpeciesId, signatureSpeciesIds } from '../species';
import type { SignaturePokemon } from '@/types/signature';

describe('backgroundSpeciesId', () => {
  it('returns the canonical @pkmn id of a real species, regional forms included', () => {
    expect(backgroundSpeciesId('Jangmo-o')).toBe('jangmoo');
    expect(backgroundSpeciesId('geodudealola')).toBe('geodudealola');
    expect(backgroundSpeciesId('mrmime')).toBe('mrmime');
  });

  it('refuses names the Dex does not know and made-up entries', () => {
    expect(backgroundSpeciesId('notapokemon')).toBeNull();
    expect(backgroundSpeciesId('syclant')).toBeNull();
    expect(backgroundSpeciesId('')).toBeNull();
  });
});

describe('signatureSpeciesIds', () => {
  const sig = (pokemon_name: string, slot_number: number): SignaturePokemon => ({ pokemon_name, slot_number, games_played: 10, win_rate: 0.5, total_kos: 3, unlocked_at: '2026-01-01' });

  it('lists ids in slot order, dropping unknown and repeated names', () => {
    expect(signatureSpeciesIds([sig('Froakie', 2), sig('Litten', 1), sig('Nobody', 3), sig('litten', 4), sig('Great Tusk', 5)])).toEqual(['litten', 'froakie', 'greattusk']);
  });
});
