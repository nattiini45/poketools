import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

vi.mock('@/lib/auth/helpers', () => ({
  requirePlayer: vi.fn(),
  AuthError: class AuthError extends Error {
    statusCode: number;
    constructor(message: string, statusCode: number) {
      super(message);
      this.statusCode = statusCode;
    }
  },
}));

vi.mock('@/lib/pkmn/replay', () => ({
  fetchReplay: vi.fn(),
  parseReplayLog: vi.fn(),
}));

vi.mock('@/lib/pkmn/game-pipeline', () => ({
  recordGameResult: vi.fn(),
}));

vi.mock('@/lib/supabase/queries/players', () => ({
  getPlayerByPsUsername: vi.fn(),
}));

vi.mock('@/lib/supabase/queries/matches', () => ({
  getMatchById: vi.fn(),
}));

vi.mock('@/lib/supabase/queries/phase-storage', () => ({ readPhaseStorageMode: vi.fn() }));
vi.mock('@/lib/supabase/queries/phase-route-owners', () => ({
  findNativePhaseAliasOwner: vi.fn(),
  findLegacyPhaseAliasOwner: vi.fn(),
  standaloneMatchAliasExists: vi.fn(),
}));

vi.mock('@/lib/revalidation', () => ({
  revalidateMatchPages: vi.fn(),
}));

vi.mock('@/lib/discord/notify', () => ({
  emitDiscordEvent: vi.fn(),
}));

vi.mock('@/lib/social/notify', () => ({
  emitSocialEvent: vi.fn(),
}));

vi.mock('@/lib/supabase/queries/tournaments', () => ({
  getTournamentById: vi.fn(),
}));

vi.mock('@/lib/supabase/queries/rounds', () => ({
  getRoundById: vi.fn(),
}));

vi.mock('@/lib/supabase/queries/games', () => ({
  getBattleStatsByMatch: vi.fn(),
}));

vi.mock('@/lib/discord/helpers', () => ({
  buildGamePokemonStats: vi.fn(),
  computePokemonScoreFromGameStats: vi.fn(),
}));

vi.mock('@/lib/supabase/queries/resource-admins', () => ({
  isResourceAdminFor: vi.fn(),
}));

vi.mock('@/lib/ai/trigger', () => ({
  triggerMatchAnalysis: vi.fn(),
}));

vi.mock('@/lib/match/aggregate-queue', () => ({
  processAggregateJobs: vi.fn(),
}));

vi.mock('@/lib/utils/rate-limit', () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, remaining: 19, retryAfterSeconds: 0 })),
  getClientIp: vi.fn(() => '127.0.0.1'),
}));

import { POST } from '@/app/api/parse-replay/route';
import { requirePlayer } from '@/lib/auth/helpers';
import { fetchReplay, parseReplayLog } from '@/lib/pkmn/replay';
import { recordGameResult } from '@/lib/pkmn/game-pipeline';
import { getPlayerByPsUsername } from '@/lib/supabase/queries/players';
import { getMatchById } from '@/lib/supabase/queries/matches';
import { findLegacyPhaseAliasOwner, findNativePhaseAliasOwner, standaloneMatchAliasExists } from '@/lib/supabase/queries/phase-route-owners';
import { readPhaseStorageMode } from '@/lib/supabase/queries/phase-storage';
import { isResourceAdminFor } from '@/lib/supabase/queries/resource-admins';
import { triggerMatchAnalysis } from '@/lib/ai/trigger';
import { revalidateMatchPages } from '@/lib/revalidation';
import { getTournamentById } from '@/lib/supabase/queries/tournaments';
import { getRoundById } from '@/lib/supabase/queries/rounds';
import { getBattleStatsByMatch } from '@/lib/supabase/queries/games';
import { buildGamePokemonStats, computePokemonScoreFromGameStats } from '@/lib/discord/helpers';
import { computeReplayHash } from '@/lib/pkmn/replay-identity';
import {
  ReplayFetchFailedError,
  ReplayFetchTimeoutError,
  ReplayNotFoundError,
  ReplayUnparseableError,
} from '@/lib/pkmn/replay-reference';

const MATCH_ID = '12345678-1234-4123-8123-123456789abc';
const REPLAY_URL = 'https://replay.pokemonshowdown.com/gen9ou-123456789';
const REPLAY_LOG = ['|player|p1|alice_ps', '|player|p2|bob_ps', '|turn|1', '|win|alice_ps'].join('\n');

const PLAYER = { playerId: 'p1', name: 'Alice', isAdmin: false, isResourceAdmin: false, isCreator: false, psUsername: '', championsUsername: '', avatarUrl: null, status: 'active' } as const;

const fakeMatch = {
  id: MATCH_ID,
  tournament_id: 't1',
  round_id: 'r1',
  player_1_id: 'p1',
  player_2_id: 'p2',
  player_1_name: 'Alice',
  player_2_name: 'Bob',
  winner_name: null,
};

const fakeParsed = {
  winner_ps_username: 'alice_ps',
  players: [
    {
      ps_username: 'alice_ps',
      pokemon: [
        {
          pokemon_name: 'Pikachu',
          was_brought: true,
          was_lead: true,
          kos_dealt: 1,
          was_koed: false,
          moves_used: ['Thunderbolt'],
          turns_active: 5,
        },
      ],
    },
    {
      ps_username: 'bob_ps',
      pokemon: [
        {
          pokemon_name: 'Garchomp',
          was_brought: true,
          was_lead: true,
          kos_dealt: 0,
          was_koed: true,
          moves_used: ['Earthquake'],
          turns_active: 3,
        },
      ],
    },
  ],
};

function makeRequest(body: Record<string, unknown>): NextRequest {
  return {
    json: vi.fn().mockResolvedValue(body),
    headers: { get: vi.fn().mockReturnValue(null) },
  } as unknown as NextRequest;
}

describe('POST /api/parse-replay', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(findLegacyPhaseAliasOwner).mockReset();
    vi.mocked(findNativePhaseAliasOwner).mockReset();
    vi.mocked(standaloneMatchAliasExists).mockReset();
    vi.stubEnv('READ_PHASE_STORAGE_STATE', 'false');
    vi.mocked(requirePlayer).mockResolvedValue(PLAYER);
    vi.mocked(isResourceAdminFor).mockResolvedValue(false);
  });

  afterEach(() => vi.unstubAllEnvs());

  it('records a verified standalone match in phase mode with one body read, one replay parse and unchanged cookie forwarding', async () => {
    vi.stubEnv('READ_PHASE_STORAGE_STATE', 'true');
    vi.mocked(readPhaseStorageMode).mockResolvedValueOnce('phase');
    vi.mocked(findNativePhaseAliasOwner).mockResolvedValueOnce(null);
    vi.mocked(standaloneMatchAliasExists).mockResolvedValueOnce(true);
    vi.mocked(getMatchById).mockResolvedValue(fakeMatch as never);
    vi.mocked(fetchReplay).mockResolvedValue({ log: REPLAY_LOG, id: '1', format: 'gen9', players: ['alice_ps', 'bob_ps'], winner: 'alice_ps' });
    vi.mocked(parseReplayLog).mockReturnValue(fakeParsed);
    vi.mocked(getPlayerByPsUsername).mockImplementation(async username =>
      (username === 'alice_ps' ? { id: 'p1', name: 'Alice' } : { id: 'p2', name: 'Bob' }) as never);
    vi.mocked(recordGameResult).mockResolvedValueOnce({ game_id: 'g1', bo_reached: true } as never);
    vi.mocked(getTournamentById).mockResolvedValueOnce(null);
    const request = makeRequest({ match_id: MATCH_ID, replay_url: REPLAY_URL });
    vi.mocked(request.headers.get).mockReturnValue('fixture=cookie');

    expect((await POST(request)).status).toBe(200);
    expect(standaloneMatchAliasExists).toHaveBeenCalledExactlyOnceWith(MATCH_ID);
    expect(standaloneMatchAliasExists).toHaveBeenCalledBefore(vi.mocked(getMatchById));
    expect(request.json).toHaveBeenCalledOnce();
    expect(fetchReplay).toHaveBeenCalledOnce();
    expect(parseReplayLog).toHaveBeenCalledOnce();
    expect(triggerMatchAnalysis).toHaveBeenCalledExactlyOnceWith(MATCH_ID, 'fixture=cookie');
  });

  it.each([
    ['phase', 404, 'match_not_found'],
    ['frozen_legacy', 503, 'phase_storage_unavailable'],
    ['frozen_phase', 503, 'phase_storage_unavailable'],
  ] as const)('does not fall back to a legacy match lookup in %s when ownership is refused', async (mode, status, code) => {
    vi.stubEnv('READ_PHASE_STORAGE_STATE', 'true');
    vi.mocked(readPhaseStorageMode).mockResolvedValueOnce(mode);
    vi.mocked(standaloneMatchAliasExists).mockResolvedValue(false);
    vi.mocked(findLegacyPhaseAliasOwner).mockResolvedValueOnce(
      mode === 'frozen_legacy' ? { tournament_id: MATCH_ID, season_id: MATCH_ID } : null,
    );
    if (mode !== 'frozen_legacy') {
      vi.mocked(findNativePhaseAliasOwner).mockResolvedValueOnce(
        mode === 'frozen_phase' ? { kind: 'phase', phase_id: MATCH_ID, season_id: MATCH_ID } : null,
      );
    }

    const response = await POST(makeRequest({ match_id: MATCH_ID, replay_url: REPLAY_URL }));
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ success: false, code });
    if (status === 503) expect(standaloneMatchAliasExists).not.toHaveBeenCalled();
    expect(getMatchById).not.toHaveBeenCalled();
    expect(fetchReplay).not.toHaveBeenCalled();
    expect(recordGameResult).not.toHaveBeenCalled();
  });

  // ── Who may submit ────────────────────────────────────────

  describe('submit authority', () => {
    const ORGANIZER = { ...PLAYER, playerId: 'organizer', name: 'Org' };

    beforeEach(() => {
      vi.mocked(fetchReplay).mockResolvedValue({ log: REPLAY_LOG, id: '1', format: 'gen9', players: ['alice_ps', 'bob_ps'] as [string, string], winner: 'alice_ps' });
      vi.mocked(parseReplayLog).mockReturnValue(fakeParsed);
      vi.mocked(getMatchById).mockResolvedValue(fakeMatch as never);
      vi.mocked(getPlayerByPsUsername).mockImplementation(async (username: string) => {
        if (username === 'alice_ps') return { id: 'p1', name: 'Alice' } as never;
        if (username === 'bob_ps') return { id: 'p2', name: 'Bob' } as never;
        return null;
      });
      vi.mocked(recordGameResult).mockResolvedValue({ game_id: 'g1', bo_reached: false } as never);
    });

    it('passes admin authority for a resource admin of the match tournament or league who does not play', async () => {
      vi.mocked(requirePlayer).mockResolvedValue(ORGANIZER);
      vi.mocked(isResourceAdminFor).mockResolvedValue(true);

      const res = await POST(makeRequest({ match_id: MATCH_ID, replay_url: REPLAY_URL }));

      expect(res.status).toBe(200);
      expect(isResourceAdminFor).toHaveBeenCalledWith('organizer', 'tournament', 't1');
      expect(vi.mocked(recordGameResult).mock.calls[0][0]).toMatchObject({ submitter_id: 'organizer', is_admin: true });
    });

    it('does not look up resource roles for a participant', async () => {
      await POST(makeRequest({ match_id: MATCH_ID, replay_url: REPLAY_URL }));

      expect(isResourceAdminFor).not.toHaveBeenCalled();
    });
  });

  // ── Authorize and validate before any fetch ───────────────

  describe('order: validate, authorize, then fetch', () => {
    const STRANGER = { ...PLAYER, playerId: 'stranger', name: 'Stranger' };

    beforeEach(() => {
      vi.mocked(getMatchById).mockResolvedValue(fakeMatch as never);
      vi.mocked(fetchReplay).mockResolvedValue({ log: REPLAY_LOG, id: '1', format: 'gen9', players: ['alice_ps', 'bob_ps'] as [string, string], winner: 'alice_ps' });
      vi.mocked(parseReplayLog).mockReturnValue(fakeParsed);
    });

    it.each(['not-a-replay', 'https://example.invalid/x', 'https://replay.pokemonshowdown.com/', '../gen9ou-1'])(
      'answers 400 replay_url_invalid for %s from an authorized participant, without a fetch',
      async (replayUrl) => {
        const res = await POST(makeRequest({ match_id: MATCH_ID, replay_url: replayUrl }));

        expect(res.status).toBe(400);
        expect((await res.json()).code).toBe('replay_url_invalid');
        expect(fetchReplay).not.toHaveBeenCalled();
        expect(recordGameResult).not.toHaveBeenCalled();
      },
    );

    it.each(['not-a-replay', 'https://example.invalid/x'])(
      'answers 400 replay_url_invalid for %s from a caller with no access to the match, never a 500',
      async (replayUrl) => {
        vi.mocked(requirePlayer).mockResolvedValue(STRANGER);

        const res = await POST(makeRequest({ match_id: MATCH_ID, replay_url: replayUrl }));

        expect(res.status).toBe(400);
        expect((await res.json()).code).toBe('replay_url_invalid');
        expect(fetchReplay).not.toHaveBeenCalled();
      },
    );

    it('answers 403 match_submit_forbidden and never fetches for a non-participant who administers nothing here', async () => {
      vi.mocked(requirePlayer).mockResolvedValue(STRANGER);

      const res = await POST(makeRequest({ match_id: MATCH_ID, replay_url: REPLAY_URL }));

      expect(res.status).toBe(403);
      expect((await res.json()).code).toBe('match_submit_forbidden');
      expect(isResourceAdminFor).toHaveBeenCalledWith('stranger', 'tournament', 't1');
      expect(fetchReplay).not.toHaveBeenCalled();
      expect(parseReplayLog).not.toHaveBeenCalled();
      expect(getPlayerByPsUsername).not.toHaveBeenCalled();
      expect(recordGameResult).not.toHaveBeenCalled();
    });

    it('answers 404 match_not_found without a fetch when the match does not exist', async () => {
      vi.mocked(getMatchById).mockResolvedValue(null);

      const res = await POST(makeRequest({ match_id: MATCH_ID, replay_url: REPLAY_URL }));

      expect(res.status).toBe(404);
      expect((await res.json()).code).toBe('match_not_found');
      expect(fetchReplay).not.toHaveBeenCalled();
    });

    it('fetches only after an organizer of the match passed authorization', async () => {
      vi.mocked(requirePlayer).mockResolvedValue(STRANGER);
      vi.mocked(isResourceAdminFor).mockResolvedValue(true);
      vi.mocked(getPlayerByPsUsername).mockImplementation(async (username: string) =>
        (username === 'alice_ps' ? { id: 'p1', name: 'Alice' } : { id: 'p2', name: 'Bob' }) as never);
      vi.mocked(recordGameResult).mockResolvedValue({ game_id: 'g1', bo_reached: false } as never);

      const res = await POST(makeRequest({ match_id: MATCH_ID, replay_url: REPLAY_URL }));

      expect(res.status).toBe(200);
      expect(fetchReplay).toHaveBeenCalledTimes(1);
    });

    it.each([
      [new ReplayNotFoundError(404, 'Not Found'), 404, 'replay_not_found'],
      [new ReplayFetchFailedError(), 502, 'replay_fetch_failed'],
      [new ReplayFetchTimeoutError(), 504, 'replay_fetch_timeout'],
      [new ReplayUnparseableError(), 422, 'replay_unparseable'],
    ])('answers a distinct coded error for an unreachable or unparseable replay (%s)', async (error, status, code) => {
      vi.mocked(fetchReplay).mockRejectedValue(error);

      const res = await POST(makeRequest({ match_id: MATCH_ID, replay_url: REPLAY_URL }));

      expect(res.status).toBe(status);
      expect((await res.json()).code).toBe(code);
      expect(recordGameResult).not.toHaveBeenCalled();
    });

    it('answers 422 replay_unparseable when the log cannot be parsed, and logs the original error', async () => {
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const cause = new Error('unexpected token in log');
      vi.mocked(parseReplayLog).mockImplementation(() => {
        throw cause;
      });

      const res = await POST(makeRequest({ match_id: MATCH_ID, replay_url: REPLAY_URL }));

      expect(res.status).toBe(422);
      expect((await res.json()).code).toBe('replay_unparseable');
      const replayLines = spy.mock.calls.map((call) => JSON.parse(String(call[0])) as Record<string, unknown>).filter((line) => line.tag === 'replay');
      expect(replayLines).toHaveLength(1);
      expect(replayLines[0]).toMatchObject({ url: REPLAY_URL, error: { message: cause.message } });
      spy.mockRestore();
    });
  });

  // ── Validation ────────────────────────────────────────────

  it('rejects when match_id is missing', async () => {
    const res = await POST(makeRequest({ replay_url: REPLAY_URL }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain('match_id');
    expect(body.code).toBe('validation_failed');
  });

  it('rejects when replay_url is missing', async () => {
    const res = await POST(makeRequest({ match_id: MATCH_ID }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain('replay_url');
  });

  // ── Match not found ───────────────────────────────────────

  it('returns 404 when match not found', async () => {
    vi.mocked(fetchReplay).mockResolvedValue({ log: REPLAY_LOG, id: '1', format: 'gen9', players: ['alice_ps', 'bob_ps'] as [string, string], winner: 'alice_ps' });
    vi.mocked(parseReplayLog).mockReturnValue(fakeParsed);
    vi.mocked(getMatchById).mockResolvedValue(null);

    const res = await POST(
      makeRequest({ match_id: MATCH_ID, replay_url: REPLAY_URL }),
    );
    expect(res.status).toBe(404);
    expect((await res.json()).code).toBe('match_not_found');
  });

  // ── PS username not registered ────────────────────────────

  it('returns 400 when PS username cannot be matched', async () => {
    vi.mocked(fetchReplay).mockResolvedValue({ log: REPLAY_LOG, id: '1', format: 'gen9', players: ['alice_ps', 'bob_ps'] as [string, string], winner: 'alice_ps' });
    vi.mocked(parseReplayLog).mockReturnValue(fakeParsed);
    vi.mocked(getMatchById).mockResolvedValue(fakeMatch as never);
    vi.mocked(getPlayerByPsUsername).mockResolvedValue(null);

    const res = await POST(
      makeRequest({ match_id: MATCH_ID, replay_url: REPLAY_URL }),
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain('Could not match PS username');
    expect(body.code).toBe('name_mismatch');
    expect(body.params).toEqual({ username: 'alice_ps' });
    expect(body.ps_usernames).toEqual(['alice_ps', 'bob_ps']);
  });

  // ── Player not in match ───────────────────────────────────

  it('returns 400 when player is not a match participant', async () => {
    vi.mocked(fetchReplay).mockResolvedValue({ log: REPLAY_LOG, id: '1', format: 'gen9', players: ['alice_ps', 'bob_ps'] as [string, string], winner: 'alice_ps' });
    vi.mocked(parseReplayLog).mockReturnValue(fakeParsed);
    vi.mocked(getMatchById).mockResolvedValue(fakeMatch as never);
    // Return a player that is NOT in the match
    vi.mocked(getPlayerByPsUsername).mockResolvedValue({ id: 'p999', name: 'Stranger' } as never);

    const res = await POST(
      makeRequest({ match_id: MATCH_ID, replay_url: REPLAY_URL }),
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain('not a participant');
    // Dedicated code; ReplaySubmitForm still offers the manual-assign fallback on it.
    expect(body.code).toBe('replay_player_not_in_match');
    expect(body.params).toEqual({ username: 'alice_ps', player: 'Stranger' });
    expect(body.ps_usernames).toEqual(['alice_ps', 'bob_ps']);
  });

  // ── Happy path ────────────────────────────────────────────

  it('processes a valid replay and returns game result', async () => {
    vi.mocked(fetchReplay).mockResolvedValue({ log: REPLAY_LOG, id: '1', format: 'gen9', players: ['alice_ps', 'bob_ps'] as [string, string], winner: 'alice_ps' });
    vi.mocked(parseReplayLog).mockReturnValue(fakeParsed);
    vi.mocked(getMatchById).mockResolvedValue(fakeMatch as never);
    vi.mocked(getPlayerByPsUsername).mockImplementation(async (username: string) => {
      if (username === 'alice_ps') return { id: 'p1', name: 'Alice' } as never;
      if (username === 'bob_ps') return { id: 'p2', name: 'Bob' } as never;
      return null;
    });

    const gameResult = { game_id: 'g1', bo_reached: false } as never;
    vi.mocked(recordGameResult).mockResolvedValue(gameResult);
    vi.mocked(revalidateMatchPages).mockResolvedValue(undefined);
    vi.mocked(getTournamentById).mockResolvedValue(null);

    const res = await POST(
      makeRequest({ match_id: MATCH_ID, replay_url: REPLAY_URL }),
    );
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data).toEqual(gameResult);
    expect(readPhaseStorageMode).not.toHaveBeenCalled();
    expect(findNativePhaseAliasOwner).not.toHaveBeenCalled();
    expect(findLegacyPhaseAliasOwner).not.toHaveBeenCalled();
    expect(standaloneMatchAliasExists).not.toHaveBeenCalled();

    // No winner or stats from the route: the pipeline reads both from the
    // bound replay, whose hash is the hash of the fetched log.
    expect(vi.mocked(recordGameResult)).toHaveBeenCalledTimes(1);
    const input = vi.mocked(recordGameResult).mock.calls[0][0];
    expect(input).toMatchObject({
      match_id: MATCH_ID,
      source: 'ps_replay',
      side_player_ids: ['p1', 'p2'],
      submitter_id: 'p1',
      is_admin: false,
    });
    expect(input).not.toHaveProperty('winner_id');
    expect(input).not.toHaveProperty('battle_stats');
    if (input.source !== 'ps_replay') throw new Error('expected a replay input');
    expect(input.replay.url).toBe(REPLAY_URL);
    expect(input.replay.hash).toBe(computeReplayHash(REPLAY_LOG));
    expect(input.replay.parsed).toEqual(fakeParsed);
  });

  it('passes the sides in replay order when the opponent uploaded the replay', async () => {
    vi.mocked(fetchReplay).mockResolvedValue({ log: REPLAY_LOG, id: '1', format: 'gen9', players: ['bob_ps', 'alice_ps'] as [string, string], winner: 'alice_ps' });
    vi.mocked(parseReplayLog).mockReturnValue({ ...fakeParsed, players: [fakeParsed.players[1], fakeParsed.players[0]] });
    vi.mocked(getMatchById).mockResolvedValue(fakeMatch as never);
    vi.mocked(getPlayerByPsUsername).mockImplementation(async (username: string) => {
      if (username === 'alice_ps') return { id: 'p1', name: 'Alice' } as never;
      if (username === 'bob_ps') return { id: 'p2', name: 'Bob' } as never;
      return null;
    });
    vi.mocked(recordGameResult).mockResolvedValue({ game_id: 'g1', bo_reached: false } as never);

    const res = await POST(makeRequest({ match_id: MATCH_ID, replay_url: REPLAY_URL }));
    expect(res.status).toBe(200);
    expect(vi.mocked(recordGameResult)).toHaveBeenCalledWith(
      expect.objectContaining({ side_player_ids: ['p2', 'p1'] }),
    );
  });

  // ── Discord notification fire-and-forget ──────────────────

  it('fires Discord notification when tournament exists', async () => {
    vi.mocked(fetchReplay).mockResolvedValue({ log: REPLAY_LOG, id: '1', format: 'gen9', players: ['alice_ps', 'bob_ps'] as [string, string], winner: 'alice_ps' });
    vi.mocked(parseReplayLog).mockReturnValue(fakeParsed);
    vi.mocked(getMatchById).mockResolvedValue(fakeMatch as never);
    vi.mocked(getPlayerByPsUsername).mockImplementation(async (username: string) => {
      if (username === 'alice_ps') return { id: 'p1', name: 'Alice' } as never;
      if (username === 'bob_ps') return { id: 'p2', name: 'Bob' } as never;
      return null;
    });
    vi.mocked(recordGameResult).mockResolvedValue({ game_id: 'g1', bo_reached: false } as never);
    vi.mocked(revalidateMatchPages).mockResolvedValue(undefined);
    vi.mocked(getTournamentById).mockResolvedValue({ id: 't1', name: 'Test Cup', season_id: 's1', current_round: 1 } as never);
    vi.mocked(getRoundById).mockResolvedValue({ id: 'r1', name: 'Round 1' } as never);
    vi.mocked(getBattleStatsByMatch).mockResolvedValue([] as never);
    vi.mocked(buildGamePokemonStats).mockReturnValue([]);
    vi.mocked(computePokemonScoreFromGameStats).mockReturnValue({ p1: 3, p2: 1 });

    const res = await POST(
      makeRequest({ match_id: MATCH_ID, replay_url: REPLAY_URL }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
  });

  // ── Auth error ────────────────────────────────────────────

  it('returns safeErrorResponse when auth fails', async () => {
    const AuthError = (await import('@/lib/auth/helpers')).AuthError as unknown as new (
      msg: string,
      code: number,
    ) => Error & { statusCode: number };
    vi.mocked(requirePlayer).mockRejectedValue(new AuthError('Not authenticated', 401));

    const res = await POST(
      makeRequest({ match_id: MATCH_ID, replay_url: REPLAY_URL }),
    );
    expect(res.status).toBe(401);
  });
});
