import { describe, expect, it } from 'vitest';
import { selectSignatureSet } from '../signature-sets';
import type { SignaturePokemon } from '@/types/signature';

const slot = (pokemon_name: string, games_played: number, slot_number = 1): SignaturePokemon => ({
  pokemon_name, games_played, win_rate: 0, total_kos: 0, slot_number, unlocked_at: '2026-12-01T00:00:00.000Z',
});

describe('selectSignatureSet', () => {
  const row = { player_id: 'p1', signatures: [slot('Pikachu', 12)], supplemented_signatures: [slot('Garchomp', 30), slot('Pikachu', 17, 2)] };

  it('switch on: the supplemented set, and the second set leaves the row', () => {
    const view = selectSignatureSet(row, true);
    expect(view).toEqual({ player_id: 'p1', signatures: row.supplemented_signatures });
    expect(view).not.toHaveProperty('supplemented_signatures');
  });

  it('switch off: the live set', () => {
    expect(selectSignatureSet(row, false)).toEqual({ player_id: 'p1', signatures: row.signatures });
  });

  it('switch on without a supplemented set (none for the player): the live set', () => {
    expect(selectSignatureSet({ ...row, supplemented_signatures: null }, true)).toEqual({ player_id: 'p1', signatures: row.signatures });
  });

  it('a row that never carried the second set passes through', () => {
    expect(selectSignatureSet({ player_id: 'p1', signatures: [] }, true)).toEqual({ player_id: 'p1', signatures: [] });
  });
});
