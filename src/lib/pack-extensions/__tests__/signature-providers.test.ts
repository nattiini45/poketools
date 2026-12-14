/**
 * The lightweight signature-provider seam (`@pack-signature-providers`): absent providers run nothing, a provider is
 * called by player id without a viewer context, and its errors propagate (the signature write fails as a whole).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PackSignatureProviders } from '../types';

const mocks = vi.hoisted(() => ({ providers: {} as Record<string, unknown>, getSessionPlayer: vi.fn() }));

vi.mock('@pack-signature-providers', () => ({ default: mocks.providers }));
vi.mock('@/lib/auth/helpers', () => ({ getSessionPlayer: mocks.getSessionPlayer }));

import { listSignatureSupplementPlayers, loadSignatureSupplement } from '../signature-providers';
import exampleSignatureProviders from '@/format-packs/example/extensions/signature-providers';

function setProviders(next: PackSignatureProviders): void {
  for (const key of Object.keys(mocks.providers)) delete mocks.providers[key];
  Object.assign(mocks.providers, next);
}

beforeEach(() => {
  setProviders({});
  vi.clearAllMocks();
});

describe('signature providers', () => {
  it('the example pack has none', () => {
    expect(exampleSignatureProviders).toEqual({});
  });

  it('without providers: no appearances (null), no players, nothing read', async () => {
    await expect(loadSignatureSupplement('player-1')).resolves.toBeNull();
    await expect(listSignatureSupplementPlayers()).resolves.toEqual([]);
    expect(mocks.getSessionPlayer).not.toHaveBeenCalled();
  });

  it('reads the appearances by player id, without a viewer context', async () => {
    const appearances = vi.fn().mockResolvedValue([{ pokemonName: 'Garchomp', appearances: 14 }]);
    setProviders({ supplementarySignatureAppearances: appearances, supplementarySignaturePlayers: vi.fn().mockResolvedValue(['player-1']) });
    await expect(loadSignatureSupplement('player-1')).resolves.toEqual([{ pokemonName: 'Garchomp', appearances: 14 }]);
    expect(appearances).toHaveBeenCalledWith('player-1');
    await expect(listSignatureSupplementPlayers()).resolves.toEqual(['player-1']);
    expect(mocks.getSessionPlayer).not.toHaveBeenCalled();
  });

  it('propagates a failed appearance read', async () => {
    setProviders({ supplementarySignatureAppearances: vi.fn().mockRejectedValue(new Error('archive down')) });
    await expect(loadSignatureSupplement('player-1')).rejects.toThrow('archive down');
  });
});
