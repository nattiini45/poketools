import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PackExtensions } from '@/lib/pack-extensions/types';
import type { CachedPlayerProfile } from '@/types/profile';
import type { HistoricalProfileContribution } from '@/lib/pack-extensions/historical-statistics-types';

const h = vi.hoisted(() => {
  const extensions: PackExtensions = {};
  return { extensions, readProfile: vi.fn(), loadSupplement: vi.fn(), signaturesIncludeSupplement: vi.fn(), playerBackground: vi.fn() };
});

vi.mock('@/lib/pack-extensions', () => ({
  packExtensions: h.extensions, loadSupplement: h.loadSupplement, signaturesIncludeSupplement: h.signaturesIncludeSupplement,
}));
vi.mock('@/lib/seo/page-reads', () => ({ readPlayerProfile: h.readProfile }));
vi.mock('@/lib/seo/page-metadata', () => ({ playerMetadata: vi.fn() }));
vi.mock('@/lib/cache/public-reads', () => ({ publicReads: {
  playerRatingHistory: async () => [], achievementDefinitions: async () => [], playerBackground: h.playerBackground,
} }));
vi.mock('@/lib/auth/helpers', () => ({ getSessionPlayer: async () => null }));
vi.mock('@/lib/auth/redirect-to-sign-in', () => ({ currentSignInPath: async () => '/auth/signin' }));
vi.mock('@/i18n/server', () => ({ getT: async () => (key: string) => key }));

import PlayerProfilePage from '../page';
import ProfileHeader from '@/components/profile/ProfileHeader';
import ProfilePokemonSpotlight from '@/components/profile/ProfilePokemonSpotlight';
import SupplementaryRecordSection from '@/components/supplementary/SupplementaryRecordSection';

function CareerSection() { return null; }

interface ElementProps {
  children?: ReactNode;
  signatures?: unknown;
  background?: unknown;
  headline?: unknown;
  mostUsed?: unknown;
  playerId?: string;
}

function descendants(node: ReactNode): ReactElement<ElementProps>[] {
  if (Array.isArray(node)) return node.flatMap(descendants);
  if (!isValidElement<ElementProps>(node)) return [];
  return [node, ...descendants(node.props.children)];
}

function profile(): CachedPlayerProfile {
  return {
    player: { id: 'trainer-orbit', name: 'Trainer Orbit', avatar_url: null, ps_username: 'orbit_ps', champions_username: 'orbit_champs', joined_date: '2025-01-01', is_creator: false, is_guest: false },
    headline: { total_matches: 2, total_wins: 1, total_losses: 1, win_rate: 50, total_kos_dealt: 4, unique_pokemon_used: 1, tournaments_entered: 0, tournaments_won: 0 },
    current_participations: [], past_participations: [], upcoming_matches: [], recent_matches: [],
    most_used_pokemon: [], best_kill_pokemon: [], recent_form: [], trophies: [], rating: null, streaks: null, signatures: [], achievements: [],
    live_pokemon_counters: [{ pokemon_name: 'Mew', total_games: 2, total_wins: 1, total_kos_dealt: 4, total_koed: 1 }],
  };
}

const historical: HistoricalProfileContribution = {
  record: { played: 3, wins: 2, draws: 1, losses: 0 },
  pokemon: [{ pokemonName: 'Mew', appearances: 3, wins: 2, kos: 8 }],
  honors: [], participations: [], coverage: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  h.signaturesIncludeSupplement.mockResolvedValue(false);
  h.readProfile.mockResolvedValue(profile());
  h.extensions.historicalProfile = undefined;
  h.extensions.supplementaryPlayerRecord = vi.fn(async () => null);
  h.extensions.ProfileSection = CareerSection;
});

describe('profile historical section composition', () => {
  it('keeps the generic supplementary section for a legacy-only provider and preserves the independent career extension', async () => {
    const tree = descendants(await PlayerProfilePage({ params: Promise.resolve({ id: 'trainer-orbit' }) }));
    expect(tree.find((element) => element.type === SupplementaryRecordSection)?.props.playerId).toBe('trainer-orbit');
    expect(tree.find((element) => element.type === CareerSection)?.props.playerId).toBe('trainer-orbit');
    expect(tree.find((element) => element.type === ProfileHeader)?.props.headline).toEqual(profile().headline);
    expect(h.loadSupplement).not.toHaveBeenCalled();
  });

  it('suppresses the contradictory generic section for a combined provider while passing the actual combined statistics and career extension', async () => {
    h.extensions.historicalProfile = vi.fn(async () => ({ state: 'ready' as const, data: historical }));
    h.loadSupplement.mockResolvedValue({ state: 'ready', value: { state: 'ready', data: historical } });
    const tree = descendants(await PlayerProfilePage({ params: Promise.resolve({ id: 'trainer-orbit' }) }));
    expect(tree.some((element) => element.type === SupplementaryRecordSection)).toBe(false);
    expect(tree.find((element) => element.type === CareerSection)?.props.playerId).toBe('trainer-orbit');
    expect(tree.find((element) => element.type === ProfileHeader)?.props.headline).toMatchObject({
      total_matches: 5, total_wins: 3, total_losses: 1, total_draws: 1, total_kos_dealt: 12,
    });
    expect(tree.find((element) => element.type === ProfilePokemonSpotlight)?.props.mostUsed).toEqual([
      expect.objectContaining({ pokemon_name: 'Mew', total_games: 5, total_kos_dealt: 12 }),
    ]);
    expect(h.loadSupplement).toHaveBeenCalledWith('historicalProfile', expect.any(Function));
  });
});

describe('profile signature set (supplementary records switch)', () => {
  const live = [{ pokemon_name: 'Mew', games_played: 12, win_rate: 0.5, total_kos: 4, slot_number: 1, unlocked_at: '2026-11-01T00:00:00.000Z' }];
  const supplemented = [
    { pokemon_name: 'Garchomp', games_played: 30, win_rate: 0, total_kos: 0, slot_number: 1, unlocked_at: '2026-12-01T00:00:00.000Z' },
    { pokemon_name: 'Mew', games_played: 17, win_rate: 0.5, total_kos: 4, slot_number: 2, unlocked_at: '2026-12-01T00:00:00.000Z' },
  ];

  async function headerSignatures(): Promise<unknown> {
    h.readProfile.mockResolvedValue({ ...profile(), signatures: live, supplemented_signatures: supplemented });
    const tree = descendants(await PlayerProfilePage({ params: Promise.resolve({ id: 'trainer-orbit' }) }));
    return tree.find((element) => element.type === ProfileHeader)?.props.signatures;
  }

  it('switch on: the header shows the supplemented set', async () => {
    h.signaturesIncludeSupplement.mockResolvedValue(true);
    await expect(headerSignatures()).resolves.toEqual(supplemented);
  });

  it('switch off: the header shows the live set', async () => {
    h.signaturesIncludeSupplement.mockResolvedValue(false);
    await expect(headerSignatures()).resolves.toEqual(live);
  });
});

describe('profile header background', () => {
  const signatures = [
    { pokemon_name: 'Litten', games_played: 12, win_rate: 0.5, total_kos: 4, slot_number: 2, unlocked_at: '2026-11-01T00:00:00.000Z' },
    { pokemon_name: 'Gible', games_played: 9, win_rate: 0.5, total_kos: 2, slot_number: 1, unlocked_at: '2026-11-01T00:00:00.000Z' },
  ];

  async function headerBackground(): Promise<unknown> {
    h.readProfile.mockResolvedValue({ ...profile(), signatures });
    const tree = descendants(await PlayerProfilePage({ params: Promise.resolve({ id: 'trainer-orbit' }) }));
    return tree.find((element) => element.type === ProfileHeader)?.props.background;
  }

  it('reads nothing and draws nothing where no plates are served', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKGROUND_PLATES_URL', '');
    await expect(headerBackground()).resolves.toBeNull();
    expect(h.playerBackground).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it('resolves the stored row (or the default) against the signatures the page shows, in slot order', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKGROUND_PLATES_URL', '/models/backgrounds');
    h.playerBackground.mockResolvedValue(null);
    await expect(headerBackground()).resolves.toEqual({ kind: 'pattern', isDefault: true, species: ['gible', 'litten'] });
    expect(h.playerBackground).toHaveBeenCalledWith('trainer-orbit');

    h.playerBackground.mockResolvedValue({ kind: 'halftone', nativeArt: null, source: 'signatures', species: [], figureCount: 1, arrangement: 'poster', effects: ['rays'] });
    await expect(headerBackground()).resolves.toEqual({ kind: 'halftone', isDefault: false, species: ['gible'], arrangement: 'poster', effects: ['rays'] });
    vi.unstubAllEnvs();
  });
});
