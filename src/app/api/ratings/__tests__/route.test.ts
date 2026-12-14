import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';
import type { RatingLeaderboardEntry, RatingLeaderboardRow } from '@/types/rating';
import type { SignaturePokemon } from '@/types/signature';

vi.mock('@/lib/supabase/queries/ratings', () => ({
  getLeaderboardEntries: vi.fn(),
}));

vi.mock('@/lib/cache/public-reads', () => ({
  publicReads: { hiddenPlayerIds: vi.fn(async () => ['banned-1']) },
}));

vi.mock('@/lib/pack-extensions', () => ({
  hasSignatureSupplement: vi.fn(() => false),
  signaturesIncludeSupplement: vi.fn(async () => false),
}));

import { GET } from '@/app/api/ratings/route';
import { getLeaderboardEntries } from '@/lib/supabase/queries/ratings';
import { hasSignatureSupplement, signaturesIncludeSupplement } from '@/lib/pack-extensions';

const mockEntry: RatingLeaderboardEntry = {
  id: 'rating-1',
  player_id: 'player-1',
  rating: 1500,
  rd: 350,
  volatility: 0.06,
  peak_rating: 1500,
  peak_date: null,
  wins: 7,
  losses: 3,
  draws: 0,
  last_match_at: null,
  player_name: 'Ash',
  player_avatar_url: null,
  signatures: [],
};

/** The row as the server reads it: the entry plus the supplemented signature set (none here). */
const mockRow: RatingLeaderboardRow = { ...mockEntry, supplemented_signatures: null };

describe('GET /api/ratings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(hasSignatureSupplement).mockReturnValue(false);
    vi.mocked(signaturesIncludeSupplement).mockResolvedValue(false);
  });

  it('returns leaderboard without min_games (public, no auth)', async () => {
    vi.mocked(getLeaderboardEntries).mockResolvedValue([mockRow]);

    const url = new URL('http://localhost:3000/api/ratings');
    const request = { url: url.toString() } as unknown as NextRequest;

    const response = await GET(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data).toEqual([mockEntry]);
    expect(vi.mocked(getLeaderboardEntries)).toHaveBeenCalledWith(undefined);
  });

  it('leaves out players the public directory hides', async () => {
    vi.mocked(getLeaderboardEntries).mockResolvedValue([mockRow, { ...mockRow, id: 'rating-2', player_id: 'banned-1' }]);

    const response = await GET({ url: 'http://localhost:3000/api/ratings' } as unknown as NextRequest);
    const body = await response.json();

    expect(body.data).toEqual([mockEntry]);
  });

  it('passes valid min_games param', async () => {
    vi.mocked(getLeaderboardEntries).mockResolvedValue([mockRow]);

    const url = new URL('http://localhost:3000/api/ratings?min_games=5');
    const request = { url: url.toString() } as unknown as NextRequest;

    const response = await GET(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(vi.mocked(getLeaderboardEntries)).toHaveBeenCalledWith(5);
  });

  it('ignores invalid min_games param', async () => {
    vi.mocked(getLeaderboardEntries).mockResolvedValue([mockRow]);

    const url = new URL('http://localhost:3000/api/ratings?min_games=abc');
    const request = { url: url.toString() } as unknown as NextRequest;

    const response = await GET(request);

    expect(response.status).toBe(200);
    expect(vi.mocked(getLeaderboardEntries)).toHaveBeenCalledWith(undefined);
  });

  it('ignores negative min_games param', async () => {
    vi.mocked(getLeaderboardEntries).mockResolvedValue([mockRow]);

    const url = new URL('http://localhost:3000/api/ratings?min_games=-5');
    const request = { url: url.toString() } as unknown as NextRequest;

    const response = await GET(request);

    expect(response.status).toBe(200);
    expect(vi.mocked(getLeaderboardEntries)).toHaveBeenCalledWith(undefined);
  });

  it('accepts min_games=0', async () => {
    vi.mocked(getLeaderboardEntries).mockResolvedValue([]);

    const url = new URL('http://localhost:3000/api/ratings?min_games=0');
    const request = { url: url.toString() } as unknown as NextRequest;

    const response = await GET(request);

    expect(response.status).toBe(200);
    expect(vi.mocked(getLeaderboardEntries)).toHaveBeenCalledWith(0);
  });

  it('sets Cache-Control header', async () => {
    vi.mocked(getLeaderboardEntries).mockResolvedValue([]);

    const url = new URL('http://localhost:3000/api/ratings');
    const request = { url: url.toString() } as unknown as NextRequest;

    const response = await GET(request);

    expect(response.headers.get('Cache-Control')).toBe(
      'public, s-maxage=300, stale-while-revalidate=60',
    );
  });

  it('returns 500 on unexpected error', async () => {
    vi.mocked(getLeaderboardEntries).mockRejectedValue(new Error('DB error'));

    const url = new URL('http://localhost:3000/api/ratings');
    const request = { url: url.toString() } as unknown as NextRequest;

    const response = await GET(request);
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body.success).toBe(false);
    expect(body.error).toBe('Failed to fetch rating leaderboard');
  });

  describe('signature sets (supplementary records switch)', () => {
    const live: SignaturePokemon[] = [
      { pokemon_name: 'Pikachu', games_played: 12, win_rate: 0.5, total_kos: 4, slot_number: 1, unlocked_at: '2026-11-01T00:00:00.000Z' },
    ];
    const supplemented: SignaturePokemon[] = [
      { pokemon_name: 'Garchomp', games_played: 31, win_rate: 0, total_kos: 0, slot_number: 1, unlocked_at: '2026-12-01T00:00:00.000Z' },
      { pokemon_name: 'Pikachu', games_played: 17, win_rate: 0.5, total_kos: 4, slot_number: 2, unlocked_at: '2026-12-01T00:00:00.000Z' },
    ];
    const row: RatingLeaderboardRow = { ...mockRow, signatures: live, supplemented_signatures: supplemented };

    it('shows the supplemented set when the records count for the viewer, and keeps it out of shared caches', async () => {
      vi.mocked(hasSignatureSupplement).mockReturnValue(true);
      vi.mocked(signaturesIncludeSupplement).mockResolvedValue(true);
      vi.mocked(getLeaderboardEntries).mockResolvedValue([row]);

      const response = await GET({ url: 'http://localhost:3000/api/ratings' } as unknown as NextRequest);
      const body = await response.json();

      expect(body.data).toEqual([{ ...mockEntry, signatures: supplemented }]);
      expect(body.data[0]).not.toHaveProperty('supplemented_signatures');
      expect(response.headers.get('Cache-Control')).toBe('no-store');
    });

    it('shows the live set when the records do not count for the viewer', async () => {
      vi.mocked(hasSignatureSupplement).mockReturnValue(true);
      vi.mocked(signaturesIncludeSupplement).mockResolvedValue(false);
      vi.mocked(getLeaderboardEntries).mockResolvedValue([row]);

      const response = await GET({ url: 'http://localhost:3000/api/ratings' } as unknown as NextRequest);
      const body = await response.json();

      expect(body.data).toEqual([{ ...mockEntry, signatures: live }]);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
    });

    it('shows the live set for a player without a supplemented set even when the records count', async () => {
      vi.mocked(hasSignatureSupplement).mockReturnValue(true);
      vi.mocked(signaturesIncludeSupplement).mockResolvedValue(true);
      vi.mocked(getLeaderboardEntries).mockResolvedValue([{ ...row, supplemented_signatures: null }]);

      const response = await GET({ url: 'http://localhost:3000/api/ratings' } as unknown as NextRequest);
      const body = await response.json();

      expect(body.data).toEqual([{ ...mockEntry, signatures: live }]);
    });
  });
});
