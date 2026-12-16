/**
 * The settings "Background" card is shown only where plates are served: elsewhere nothing would draw the choice.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ session: vi.fn(), stored: vi.fn(), signatures: vi.fn() }));
vi.mock('@/lib/auth/helpers', () => ({ getSessionPlayer: h.session }));
vi.mock('@/lib/backgrounds/load.server', () => ({ loadSignatureSpecies: h.signatures }));
vi.mock('@/lib/supabase/queries/player-backgrounds', () => ({ getPlayerBackground: h.stored }));

import BackgroundSettingsSection from '../BackgroundSettingsSection';
import BackgroundSettingsForm from '../BackgroundSettingsForm';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('BackgroundSettingsSection', () => {
  it('renders nothing and reads nothing where no plates are served', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKGROUND_PLATES_URL', '');
    await expect(BackgroundSettingsSection()).resolves.toBeNull();
    expect(h.session).not.toHaveBeenCalled();
    expect(h.stored).not.toHaveBeenCalled();
  });

  it('hands the stored row, the signatures and their names to the form where plates are served', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKGROUND_PLATES_URL', '/models/backgrounds');
    h.session.mockResolvedValue({ playerId: 'player-pebble' });
    h.stored.mockResolvedValue(null);
    h.signatures.mockResolvedValue(['gible', 'litten']);
    const el = await BackgroundSettingsSection();
    expect(el?.type).toBe(BackgroundSettingsForm);
    expect(el?.props).toEqual({ stored: null, readFailed: false, signatureSpecies: ['gible', 'litten'], speciesNames: { gible: 'Gible', litten: 'Litten' } });
    expect(h.stored).toHaveBeenCalledWith('player-pebble');
  });
});
