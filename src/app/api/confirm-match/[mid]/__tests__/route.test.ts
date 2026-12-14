import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

// --------------- mocks ---------------

// The stored storage mode (docs/rating.md, "Storage mode"): these cases finalize through the legacy path.
vi.mock('@/lib/supabase/queries/phase-storage', () => ({ readPhaseStorageMode: vi.fn(async () => 'legacy') }));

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

vi.mock('@/lib/supabase/queries/resource-admins', () => ({
  isResourceAdminFor: vi.fn(),
}));

vi.mock('@/lib/supabase/queries/matches', () => ({
  getMatchById: vi.fn(),
  updateMatchStatus: vi.fn(),
  markMatchFinalized: vi.fn(),
}));

vi.mock('@/lib/supabase/queries/tournaments', () => ({
  getTournamentById: vi.fn(),
}));

vi.mock('@/lib/supabase/queries/games', () => ({
  getBattleStatsByMatch: vi.fn(),
}));

vi.mock('@/lib/tournament/match-state', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/tournament/match-state')>()),
  validateTransition: vi.fn(),
}));

vi.mock('@/lib/supabase/queries/match-outcomes', () => ({
  recordMatchOutcome: vi.fn(async () => 'written'),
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

vi.mock('@/lib/discord/helpers', () => ({
  buildGamePokemonStats: vi.fn().mockReturnValue([]),
  computePokemonScoreFromGameStats: vi.fn().mockReturnValue({ p1: 3, p2: 1 }),
}));

vi.mock('@/lib/gamification/achievements', () => ({
  checkAchievements: vi.fn().mockResolvedValue([]),
}));

vi.mock('@/lib/gamification/signatures', () => ({
  updateSignatures: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/lib/gamification/streaks', () => ({
  recomputeStreaks: vi.fn().mockResolvedValue({
    win_streak: { before: 0, after: 1 },
    loss_streak: { before: 0, after: 0 },
    ko_streak: { before: 0, after: 0 },
    flawless_streak: { before: 0, after: 0 },
    new_records: [],
  }),
}));

vi.mock('@/lib/rating/updateRatings', () => ({
  updateRatings: vi.fn().mockResolvedValue({
    status: 'rated',
    winnerRating: 1520,
    loserRating: 1480,
    winnerChange: 20,
    loserChange: -20,
  }),
}));

vi.mock('@/lib/audit/log', () => ({
  logAuditEvent: vi.fn(),
}));

// --------------- imports (after mocks) ---------------

vi.mock('@/lib/utils/rate-limit', () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, remaining: 19, retryAfterSeconds: 0 })),
  getClientIp: vi.fn(() => '127.0.0.1'),
}));

import { POST } from '@/app/api/confirm-match/[mid]/route';
import { requirePlayer, AuthError } from '@/lib/auth/helpers';
import { isResourceAdminFor } from '@/lib/supabase/queries/resource-admins';
import { getMatchById, updateMatchStatus } from '@/lib/supabase/queries/matches';
import { getTournamentById } from '@/lib/supabase/queries/tournaments';
import { getBattleStatsByMatch } from '@/lib/supabase/queries/games';
import { validateTransition } from '@/lib/tournament/match-state';
import { revalidateMatchPages } from '@/lib/revalidation';
import { emitDiscordEvent } from '@/lib/discord/notify';
import { logAuditEvent } from '@/lib/audit/log';
import { markMatchFinalized } from '@/lib/supabase/queries/matches';
import { updateRatings } from '@/lib/rating/updateRatings';
import { readPhaseStorageMode } from '@/lib/supabase/queries/phase-storage';

// --------------- helpers ---------------

const routeParams = (mid: string) => ({ params: Promise.resolve({ mid }) });

function makeRequest(body: Record<string, unknown>): NextRequest {
  return { json: vi.fn().mockResolvedValue(body) } as unknown as NextRequest;
}

// The finalize run re-reads the match and works on the completion that is stored: after the route's status write it is `completed`.
const completedOf = <T extends { status: string }>(match: T, winnerId?: string) =>
  ({ ...match, ...(winnerId ? { winner_id: winnerId } : {}), status: 'completed', confirmed_at: '2026-01-02T00:00:00.000Z' }) as Omit<T, 'status'> & {
    status: 'completed';
    confirmed_at: string;
  };

const pendingMatch = {
  id: '642bef26-17c2-466f-8eca-61a394f687ca',
  tournament_id: 't-1',
  round_id: 'r-1',
  player_1_id: 'p1',
  player_2_id: 'p2',
  player_1_name: 'Alice',
  player_2_name: 'Bob',
  player_1_avatar_url: null,
  player_2_avatar_url: null,
  winner_id: 'p1',
  winner_name: 'Alice',
  status: 'pending_confirmation' as const,
  submitter_id: 'p1',
  social_image_url: null,
  games: [],
};
const completedMatch = completedOf(pendingMatch);

const overridePlayerOneId = '00000000-0000-4000-8000-000000000001';
const overridePlayerTwoId = '00000000-0000-4000-8000-000000000002';

// --------------- tests ---------------

describe('POST /api/confirm-match/[mid]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default: authenticated player p2 (the opponent)
    vi.mocked(requirePlayer).mockResolvedValue({
      playerId: 'p2',
      name: 'Bob',
      isAdmin: false,
    } as never);
    vi.mocked(isResourceAdminFor).mockResolvedValue(false);
    vi.mocked(markMatchFinalized).mockResolvedValue(true);
  });

  // ---- auth ----

  it('returns 401 when not authenticated', async () => {
    vi.mocked(requirePlayer).mockRejectedValue(new AuthError('Unauthorized', 401));

    const response = await POST(makeRequest({ action: 'confirm' }), routeParams('642bef26-17c2-466f-8eca-61a394f687ca'));
    const payload = await response.json();

    expect(response.status).toBe(401);
    expect(payload.success).toBe(false);
  });

  // ---- validation ----

  it('returns 400 for an invalid action value', async () => {
    const response = await POST(
      makeRequest({ action: 'invalid' }),
      routeParams('642bef26-17c2-466f-8eca-61a394f687ca')
    );
    const payload = await response.json();

    expect(response.status).toBe(400);
    expect(payload.error).toContain('confirm');
    expect(payload.code).toBe('validation_failed');
    expect(payload.params).toEqual({ issues: payload.error });
  });

  it('returns 404 when match does not exist', async () => {
    vi.mocked(getMatchById).mockResolvedValue(null as never);

    const response = await POST(makeRequest({ action: 'confirm' }), routeParams('642bef26-17c2-466f-8eca-61a394f687ca'));
    const payload = await response.json();

    expect(response.status).toBe(404);
    expect(payload.error).toContain('not found');
    expect(payload.code).toBe('match_not_found');
  });

  it('returns 400 when transition is invalid', async () => {
    vi.mocked(getMatchById).mockResolvedValueOnce(pendingMatch as never).mockResolvedValue(completedMatch as never);
    vi.mocked(validateTransition).mockReturnValue({
      valid: false,
      error: 'Invalid transition: completed -> completed',
    });

    const response = await POST(makeRequest({ action: 'confirm' }), routeParams('642bef26-17c2-466f-8eca-61a394f687ca'));
    const payload = await response.json();

    expect(response.status).toBe(400);
    expect(payload.success).toBe(false);
  });

  it.each([
    [
      'Invalid transition: completed → completed',
      { code: 'match_transition_invalid', params: { from: 'completed', to: 'completed' } },
    ],
    ['Only admins can reset match state', { code: 'match_reset_admin_only' }],
    ['Only admins can resolve disputed matches', { code: 'match_dispute_resolve_admin_only' }],
    ['Cannot complete a match without a winner', { code: 'match_complete_no_winner' }],
    ['Winner must be one of the match participants', { code: 'match_winner_not_participant' }],
    ['Only match participants or admins can confirm results', { code: 'match_confirm_participants_only' }],
    ['Only match participants or admins can dispute results', { code: 'match_dispute_participants_only' }],
  ] as const)('forwards the transition code with the English error %j', async (message, extra) => {
    vi.mocked(getMatchById).mockResolvedValueOnce(pendingMatch as never).mockResolvedValue(completedMatch as never);
    vi.mocked(validateTransition).mockReturnValue({ valid: false, error: message, ...extra });

    const response = await POST(makeRequest({ action: 'confirm' }), routeParams('642bef26-17c2-466f-8eca-61a394f687ca'));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ success: false, error: message, ...extra });
  });

  it('sends no code when validateTransition gives none', async () => {
    vi.mocked(getMatchById).mockResolvedValueOnce(pendingMatch as never).mockResolvedValue(completedMatch as never);
    vi.mocked(validateTransition).mockReturnValue({ valid: false, error: 'A reason this route does not know' });

    const response = await POST(makeRequest({ action: 'confirm' }), routeParams('642bef26-17c2-466f-8eca-61a394f687ca'));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ success: false, error: 'A reason this route does not know' });
  });

  it('returns 400 when submitter tries to confirm their own submission', async () => {
    // Player is the submitter
    vi.mocked(requirePlayer).mockResolvedValue({
      playerId: 'p1',
      name: 'Alice',
      isAdmin: false,
    } as never);
    vi.mocked(getMatchById).mockResolvedValueOnce(pendingMatch as never).mockResolvedValue(completedMatch as never);
    vi.mocked(validateTransition).mockReturnValue({ valid: true });

    const response = await POST(makeRequest({ action: 'confirm' }), routeParams('642bef26-17c2-466f-8eca-61a394f687ca'));
    const payload = await response.json();

    expect(response.status).toBe(400);
    expect(payload.error).toContain('own submission');
    expect(payload.code).toBe('match_confirm_own_submission');
  });

  it('allows admin to confirm even if they are the submitter', async () => {
    vi.mocked(requirePlayer).mockResolvedValue({
      playerId: 'p1',
      name: 'Alice',
      isAdmin: true,
    } as never);
    vi.mocked(getMatchById).mockResolvedValueOnce(pendingMatch as never).mockResolvedValue(completedMatch as never);
    vi.mocked(validateTransition).mockReturnValue({ valid: true });
    vi.mocked(updateMatchStatus).mockResolvedValue({ ...pendingMatch, status: 'completed' } as never);
    vi.mocked(getTournamentById).mockResolvedValue({ id: 't-1', name: 'League', season_id: 's-1' } as never);
    vi.mocked(getBattleStatsByMatch).mockResolvedValue({} as never);

    const response = await POST(makeRequest({ action: 'confirm' }), routeParams('642bef26-17c2-466f-8eca-61a394f687ca'));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.success).toBe(true);
  });

  it('rejects winner overrides from non-admin players', async () => {
    vi.mocked(getMatchById).mockResolvedValueOnce(pendingMatch as never).mockResolvedValue(completedMatch as never);

    const response = await POST(
      makeRequest({ action: 'confirm', winner_id: overridePlayerTwoId }),
      routeParams('642bef26-17c2-466f-8eca-61a394f687ca')
    );
    const payload = await response.json();

    expect(response.status).toBe(403);
    expect(payload.error).toContain('Only admins');
    expect(payload.code).toBe('match_override_admin_only');
    expect(updateMatchStatus).not.toHaveBeenCalled();
  });

  it('allows admins to override winner and notes while logging the change', async () => {
    vi.mocked(requirePlayer).mockResolvedValue({
      playerId: 'admin-1',
      name: 'Admin',
      isAdmin: true,
    } as never);
    const disputed = {
      ...pendingMatch,
      player_1_id: overridePlayerOneId,
      player_2_id: overridePlayerTwoId,
      winner_id: overridePlayerOneId,
      status: 'disputed' as const,
      notes: 'Needs review',
    };
    vi.mocked(getMatchById).mockResolvedValueOnce(disputed as never).mockResolvedValue(completedOf(disputed, overridePlayerTwoId) as never);
    vi.mocked(validateTransition).mockReturnValue({ valid: true });
    vi.mocked(updateMatchStatus).mockResolvedValue({
      ...pendingMatch,
      status: 'completed',
      winner_id: overridePlayerTwoId,
    } as never);
    vi.mocked(getTournamentById).mockResolvedValue({ id: 't-1', name: 'League', season_id: 's-1' } as never);
    vi.mocked(getBattleStatsByMatch).mockResolvedValue({} as never);

    const response = await POST(
      makeRequest({ action: 'confirm', winner_id: overridePlayerTwoId, notes: 'Resolved by admin' }),
      routeParams('642bef26-17c2-466f-8eca-61a394f687ca')
    );
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.success).toBe(true);
    expect(updateMatchStatus).toHaveBeenCalledWith('642bef26-17c2-466f-8eca-61a394f687ca', 'completed', overridePlayerTwoId, 'p1', 'Resolved by admin', 'disputed');
    expect(logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
      action: 'match.override',
      changes: expect.objectContaining({
        winner_id: { before: overridePlayerOneId, after: overridePlayerTwoId },
        notes: { before: 'Needs review', after: 'Resolved by admin' },
      }),
    }));
  });

  // ---- happy path: confirm ----

  it('confirms a match and returns the updated record', async () => {
    vi.mocked(getMatchById).mockResolvedValueOnce(pendingMatch as never).mockResolvedValue(completedMatch as never);
    vi.mocked(validateTransition).mockReturnValue({ valid: true });
    vi.mocked(updateMatchStatus).mockResolvedValue({
      ...pendingMatch,
      status: 'completed',
    } as never);
    vi.mocked(getTournamentById).mockResolvedValue({
      id: 't-1',
      name: 'League',
      season_id: 's-1',
    } as never);
    vi.mocked(getBattleStatsByMatch).mockResolvedValue({} as never);

    const response = await POST(makeRequest({ action: 'confirm' }), routeParams('642bef26-17c2-466f-8eca-61a394f687ca'));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.success).toBe(true);
    expect(updateMatchStatus).toHaveBeenCalledWith('642bef26-17c2-466f-8eca-61a394f687ca', 'completed', 'p1', 'p1', undefined, 'pending_confirmation');
    expect(revalidateMatchPages).toHaveBeenCalledWith('t-1', '642bef26-17c2-466f-8eca-61a394f687ca');
  });

  it('defaults to confirm action when action is not provided', async () => {
    vi.mocked(getMatchById).mockResolvedValueOnce(pendingMatch as never).mockResolvedValue(completedMatch as never);
    vi.mocked(validateTransition).mockReturnValue({ valid: true });
    vi.mocked(updateMatchStatus).mockResolvedValue({
      ...pendingMatch,
      status: 'completed',
    } as never);
    vi.mocked(getTournamentById).mockResolvedValue({
      id: 't-1',
      name: 'League',
      season_id: 's-1',
    } as never);
    vi.mocked(getBattleStatsByMatch).mockResolvedValue({} as never);

    const response = await POST(makeRequest({}), routeParams('642bef26-17c2-466f-8eca-61a394f687ca'));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.success).toBe(true);
    expect(updateMatchStatus).toHaveBeenCalledWith('642bef26-17c2-466f-8eca-61a394f687ca', 'completed', 'p1', 'p1', undefined, 'pending_confirmation');
  });

  // ---- happy path: dispute ----

  it('disputes a match when action=dispute', async () => {
    vi.mocked(getMatchById).mockResolvedValueOnce(pendingMatch as never).mockResolvedValue(completedMatch as never);
    vi.mocked(validateTransition).mockReturnValue({ valid: true });
    vi.mocked(updateMatchStatus).mockResolvedValue({
      ...pendingMatch,
      status: 'disputed',
    } as never);
    vi.mocked(getTournamentById).mockResolvedValue({
      id: 't-1',
      name: 'League',
      season_id: 's-1',
    } as never);

    const response = await POST(makeRequest({ action: 'dispute' }), routeParams('642bef26-17c2-466f-8eca-61a394f687ca'));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.success).toBe(true);
    // dispute -> no winner_id passed, and the original reporter (p1, not the disputer p2) is kept
    expect(updateMatchStatus).toHaveBeenCalledWith('642bef26-17c2-466f-8eca-61a394f687ca', 'disputed', undefined, 'p1', undefined, 'pending_confirmation');
  });

  it('returns early without finalizing when compare-and-set misses', async () => {
    const alreadyCompleted = { ...pendingMatch, status: 'completed' as const };
    vi.mocked(getMatchById)
      .mockResolvedValueOnce(pendingMatch as never)
      .mockResolvedValueOnce(alreadyCompleted as never);
    vi.mocked(validateTransition).mockReturnValue({ valid: true });
    vi.mocked(updateMatchStatus).mockResolvedValue(null as never);

    const response = await POST(makeRequest({ action: 'confirm' }), routeParams('642bef26-17c2-466f-8eca-61a394f687ca'));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.success).toBe(true);
    expect(payload.data.status).toBe('completed');
    expect(revalidateMatchPages).not.toHaveBeenCalled();
  });

  // ---- compare-and-set misses ----

  const MID = '642bef26-17c2-466f-8eca-61a394f687ca';

  function arrangeMiss(current: Record<string, unknown> | null) {
    vi.mocked(validateTransition).mockReturnValue({ valid: true });
    vi.mocked(updateMatchStatus).mockResolvedValue(null as never);
    vi.mocked(getMatchById)
      .mockResolvedValueOnce(pendingMatch as never)
      .mockResolvedValueOnce(current as never);
  }

  function expectNothingTriggered() {
    expect(revalidateMatchPages).not.toHaveBeenCalled();
    expect(markMatchFinalized).not.toHaveBeenCalled();
    expect(emitDiscordEvent).not.toHaveBeenCalled();
    expect(logAuditEvent).not.toHaveBeenCalled();
  }

  it('answers 409 match_state_changed when the match moved to another status meanwhile', async () => {
    arrangeMiss({ ...pendingMatch, status: 'disputed' });

    const response = await POST(makeRequest({ action: 'confirm' }), routeParams(MID));

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      success: false,
      error: 'The match changed to disputed while you were editing it. Review it and try again.',
      code: 'match_state_changed',
      params: { status: 'disputed' },
    });
    expectNothingTriggered();
  });

  it('answers 409 for a dispute that lost the race to a completion', async () => {
    arrangeMiss({ ...pendingMatch, status: 'completed' });

    const response = await POST(makeRequest({ action: 'dispute' }), routeParams(MID));
    const payload = await response.json();

    expect(response.status).toBe(409);
    expect(payload.code).toBe('match_state_changed');
    expect(payload.params).toEqual({ status: 'completed' });
    expectNothingTriggered();
  });

  it('stays idempotent for a dispute when the match is disputed already', async () => {
    arrangeMiss({ ...pendingMatch, status: 'disputed' });

    const response = await POST(makeRequest({ action: 'dispute' }), routeParams(MID));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.data.status).toBe('disputed');
    expectNothingTriggered();
  });

  it('answers 409 when the match completed with another winner than the requested default', async () => {
    arrangeMiss({ ...pendingMatch, status: 'completed', winner_id: 'p2' });

    const response = await POST(makeRequest({ action: 'confirm' }), routeParams(MID));

    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe('match_state_changed');
  });

  it('answers 404 when the match is gone on the re-read', async () => {
    arrangeMiss(null);

    const response = await POST(makeRequest({ action: 'confirm' }), routeParams(MID));
    const payload = await response.json();

    expect(response.status).toBe(404);
    expect(payload.code).toBe('match_not_found');
    expectNothingTriggered();
  });

  describe('as an admin', () => {
    const adminMatch = {
      ...pendingMatch,
      player_1_id: overridePlayerOneId,
      player_2_id: overridePlayerTwoId,
      winner_id: overridePlayerOneId,
      status: 'disputed' as const,
    };

    beforeEach(() => {
      vi.mocked(requirePlayer).mockResolvedValue({ playerId: 'admin-1', name: 'Admin', isAdmin: true } as never);
      vi.mocked(validateTransition).mockReturnValue({ valid: true });
      vi.mocked(updateMatchStatus).mockResolvedValue(null as never);
    });

    it('answers 409 when the match completed already but the admin note was discarded', async () => {
      vi.mocked(getMatchById)
        .mockResolvedValueOnce(adminMatch as never)
        .mockResolvedValueOnce({ ...adminMatch, status: 'completed' } as never);

      const response = await POST(
        makeRequest({ action: 'confirm', winner_id: overridePlayerOneId, notes: 'Checked the replays' }),
        routeParams(MID)
      );

      expect(response.status).toBe(409);
      expect((await response.json()).params).toEqual({ status: 'completed' });
      expectNothingTriggered();
    });

    it('answers 409 when the match completed with another winner than the one chosen', async () => {
      vi.mocked(getMatchById)
        .mockResolvedValueOnce(adminMatch as never)
        .mockResolvedValueOnce({ ...adminMatch, status: 'completed', winner_id: overridePlayerOneId } as never);

      const response = await POST(
        makeRequest({ action: 'confirm', winner_id: overridePlayerTwoId }),
        routeParams(MID)
      );

      expect(response.status).toBe(409);
      expectNothingTriggered();
    });

    it('stays idempotent when the match completed with the chosen winner and no note was sent', async () => {
      vi.mocked(getMatchById)
        .mockResolvedValueOnce(adminMatch as never)
        .mockResolvedValueOnce({ ...adminMatch, status: 'completed' } as never);

      const response = await POST(
        makeRequest({ action: 'confirm', winner_id: overridePlayerOneId }),
        routeParams(MID)
      );

      expect(response.status).toBe(200);
      expectNothingTriggered();
    });
  });

  // ---- original submitter ----

  it('keeps the original submitter when an admin overrides', async () => {
    vi.mocked(requirePlayer).mockResolvedValue({ playerId: 'admin-1', name: 'Admin', isAdmin: true } as never);
    vi.mocked(getMatchById).mockResolvedValue({ ...pendingMatch, submitter_id: 'reporter-1' } as never);
    vi.mocked(validateTransition).mockReturnValue({ valid: true });
    vi.mocked(updateMatchStatus).mockResolvedValue({ ...pendingMatch, status: 'disputed' } as never);
    vi.mocked(getTournamentById).mockResolvedValue({ id: 't-1', name: 'League', season_id: 's-1' } as never);

    await POST(makeRequest({ action: 'dispute' }), routeParams(MID));

    expect(updateMatchStatus).toHaveBeenCalledWith(MID, 'disputed', undefined, 'reporter-1', undefined, 'pending_confirmation');
  });

  it('never sets the submitter on a dispute, even when the match has none', async () => {
    vi.mocked(requirePlayer).mockResolvedValue({ playerId: 'admin-1', name: 'Admin', isAdmin: true } as never);
    vi.mocked(getMatchById).mockResolvedValue({ ...pendingMatch, submitter_id: null, status: 'in_progress' } as never);
    vi.mocked(validateTransition).mockReturnValue({ valid: true });
    vi.mocked(updateMatchStatus).mockResolvedValue({ ...pendingMatch, status: 'disputed' } as never);
    vi.mocked(getTournamentById).mockResolvedValue({ id: 't-1', name: 'League', season_id: 's-1' } as never);

    await POST(makeRequest({ action: 'dispute' }), routeParams(MID));

    expect(updateMatchStatus).toHaveBeenCalledWith(MID, 'disputed', undefined, undefined, undefined, 'in_progress');
  });

  it('never sets the submitter when a participant disputes a match with none', async () => {
    vi.mocked(getMatchById).mockResolvedValue({ ...pendingMatch, submitter_id: null, status: 'in_progress' } as never);
    vi.mocked(validateTransition).mockReturnValue({ valid: true });
    vi.mocked(updateMatchStatus).mockResolvedValue({ ...pendingMatch, status: 'disputed' } as never);
    vi.mocked(getTournamentById).mockResolvedValue({ id: 't-1', name: 'League', season_id: 's-1' } as never);

    await POST(makeRequest({ action: 'dispute' }), routeParams(MID));

    expect(updateMatchStatus).toHaveBeenCalledWith(MID, 'disputed', undefined, undefined, undefined, 'in_progress');
  });

  it('records the confirming admin as submitter when a completion has none', async () => {
    vi.mocked(requirePlayer).mockResolvedValue({ playerId: 'admin-1', name: 'Admin', isAdmin: true } as never);
    vi.mocked(getMatchById).mockResolvedValue({
      ...pendingMatch,
      player_1_id: overridePlayerOneId,
      player_2_id: overridePlayerTwoId,
      winner_id: overridePlayerOneId,
      submitter_id: null,
      status: 'in_progress',
    } as never);
    vi.mocked(validateTransition).mockReturnValue({ valid: true });
    vi.mocked(updateMatchStatus).mockResolvedValue({ ...pendingMatch, status: 'completed' } as never);

    await POST(makeRequest({ action: 'confirm' }), routeParams(MID));

    expect(updateMatchStatus).toHaveBeenCalledWith(MID, 'completed', overridePlayerOneId, 'admin-1', undefined, 'in_progress');
  });

  it('refuses to complete a scheduled match here: the settle route asks for the reason and audits it', async () => {
    vi.mocked(requirePlayer).mockResolvedValue({ playerId: 'admin-1', name: 'Admin', isAdmin: true } as never);
    vi.mocked(getMatchById).mockResolvedValue({
      ...pendingMatch,
      player_1_id: overridePlayerOneId,
      player_2_id: overridePlayerTwoId,
      winner_id: null,
      submitter_id: null,
      status: 'scheduled',
    } as never);
    vi.mocked(validateTransition).mockReturnValue({ valid: true });

    const response = await POST(makeRequest({ action: 'confirm', winner_id: overridePlayerOneId }), routeParams(MID));

    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe('match_settle_use_result_route');
    expect(updateMatchStatus).not.toHaveBeenCalled();
  });

  it('audits an admin dispute as match.dispute, with or without notes', async () => {
    vi.mocked(requirePlayer).mockResolvedValue({ playerId: 'admin-1', name: 'Admin', isAdmin: true } as never);
    vi.mocked(getMatchById).mockResolvedValueOnce(pendingMatch as never).mockResolvedValue(completedMatch as never);
    vi.mocked(validateTransition).mockReturnValue({ valid: true });
    vi.mocked(updateMatchStatus).mockResolvedValue({ ...pendingMatch, status: 'disputed' } as never);
    vi.mocked(getTournamentById).mockResolvedValue({ id: 't-1', name: 'League', season_id: 's-1' } as never);

    await POST(makeRequest({ action: 'dispute' }), routeParams(MID));

    expect(logAuditEvent).toHaveBeenCalledTimes(1);
    expect(logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
      actor_id: 'admin-1',
      action: 'match.dispute',
      resource_type: 'match',
      resource_id: MID,
      changes: expect.objectContaining({
        status: { before: 'pending_confirmation', after: 'disputed' },
      }),
    }));

    vi.mocked(logAuditEvent).mockClear();
    await POST(makeRequest({ action: 'dispute', notes: 'Replay missing' }), routeParams(MID));

    expect(logAuditEvent).toHaveBeenCalledTimes(1);
    expect(logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ action: 'match.dispute' }));
  });

  it('audits a participant dispute as match.dispute and never as an override', async () => {
    vi.mocked(getMatchById).mockResolvedValueOnce(pendingMatch as never).mockResolvedValue(completedMatch as never);
    vi.mocked(validateTransition).mockReturnValue({ valid: true });
    vi.mocked(updateMatchStatus).mockResolvedValue({ ...pendingMatch, status: 'disputed' } as never);
    vi.mocked(getTournamentById).mockResolvedValue({ id: 't-1', name: 'League', season_id: 's-1' } as never);

    await POST(makeRequest({ action: 'dispute' }), routeParams(MID));

    expect(logAuditEvent).toHaveBeenCalledTimes(1);
    expect(logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ actor_id: 'p2', action: 'match.dispute' }));
  });

  it('keeps the original submitter when the opponent disputes', async () => {
    vi.mocked(getMatchById).mockResolvedValueOnce(pendingMatch as never).mockResolvedValue(completedMatch as never);
    vi.mocked(validateTransition).mockReturnValue({ valid: true });
    vi.mocked(updateMatchStatus).mockResolvedValue({ ...pendingMatch, status: 'disputed' } as never);
    vi.mocked(getTournamentById).mockResolvedValue({ id: 't-1', name: 'League', season_id: 's-1' } as never);

    await POST(makeRequest({ action: 'dispute' }), routeParams(MID));

    expect(updateMatchStatus).toHaveBeenCalledWith(MID, 'disputed', undefined, 'p1', undefined, 'pending_confirmation');
  });

  it('still blocks notes from non-admin players', async () => {
    vi.mocked(getMatchById).mockResolvedValueOnce(pendingMatch as never).mockResolvedValue(completedMatch as never);

    const response = await POST(makeRequest({ action: 'dispute', notes: 'Not fair' }), routeParams(MID));

    expect(response.status).toBe(403);
    expect(updateMatchStatus).not.toHaveBeenCalled();
  });

  it('passes an updated winner onto finalize for in_progress force-complete', async () => {
    const inProgress = {
      ...pendingMatch,
      player_1_id: overridePlayerOneId,
      player_2_id: overridePlayerTwoId,
      status: 'in_progress' as const,
      winner_id: null,
      submitter_id: null,
    };
    vi.mocked(requirePlayer).mockResolvedValue({
      playerId: 'admin-1',
      name: 'Admin',
      isAdmin: true,
    } as never);
    vi.mocked(getMatchById).mockResolvedValueOnce(inProgress as never).mockResolvedValue(completedOf(inProgress, overridePlayerOneId) as never);
    vi.mocked(validateTransition).mockReturnValue({ valid: true });
    vi.mocked(updateMatchStatus).mockResolvedValue({
      ...inProgress,
      status: 'completed',
      winner_id: overridePlayerOneId,
    } as never);
    vi.mocked(getTournamentById).mockResolvedValue({ id: 't-1', name: 'League', season_id: 's-1' } as never);
    vi.mocked(getBattleStatsByMatch).mockResolvedValue({} as never);

    const response = await POST(
      makeRequest({ action: 'confirm', winner_id: overridePlayerOneId }),
      routeParams('642bef26-17c2-466f-8eca-61a394f687ca')
    );

    expect(response.status).toBe(200);
    expect(revalidateMatchPages).toHaveBeenCalledWith('t-1', '642bef26-17c2-466f-8eca-61a394f687ca');
  });

  it('answers 409 match_state_changed when the match was reset after the status flip (finalize rates nothing)', async () => {
    vi.mocked(getMatchById).mockResolvedValueOnce(pendingMatch as never).mockResolvedValue({ ...pendingMatch, status: 'scheduled' } as never);
    vi.mocked(validateTransition).mockReturnValue({ valid: true });
    vi.mocked(updateMatchStatus).mockResolvedValue({ ...pendingMatch, status: 'completed' } as never);
    vi.mocked(getTournamentById).mockResolvedValue({ id: 't-1', name: 'League', season_id: 's-1' } as never);
    vi.mocked(getBattleStatsByMatch).mockResolvedValue({} as never);

    const response = await POST(makeRequest({ action: 'confirm' }), routeParams('642bef26-17c2-466f-8eca-61a394f687ca'));
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.code).toBe('match_state_changed');
    expect(body.params).toEqual({ status: 'scheduled' });
  });

  // ---- finalize outcome (code review C2) ----

  function arrangeConfirm() {
    vi.mocked(getMatchById).mockResolvedValueOnce(pendingMatch as never).mockResolvedValue(completedMatch as never);
    vi.mocked(validateTransition).mockReturnValue({ valid: true });
    vi.mocked(updateMatchStatus).mockResolvedValue({ ...pendingMatch, status: 'completed' } as never);
    vi.mocked(getTournamentById).mockResolvedValue({ id: 't-1', name: 'League', season_id: 's-1' } as never);
    vi.mocked(getBattleStatsByMatch).mockResolvedValue({} as never);
  }

  it('stamps finalized_at and returns 200 when every finalize step succeeded', async () => {
    arrangeConfirm();

    const response = await POST(makeRequest({ action: 'confirm' }), routeParams('642bef26-17c2-466f-8eca-61a394f687ca'));

    expect(response.status).toBe(200);
    // Bound to the completion the run started from (the confirmed_at the status write stamped).
    expect(markMatchFinalized).toHaveBeenCalledWith('642bef26-17c2-466f-8eca-61a394f687ca', undefined, { confirmedAt: completedMatch.confirmed_at });
  });

  it('returns 500 match_finalize_incomplete when a finalize step fails, keeping the completion', async () => {
    arrangeConfirm();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(updateRatings).mockRejectedValueOnce(new Error('rating write failed'));

    const response = await POST(makeRequest({ action: 'confirm' }), routeParams('642bef26-17c2-466f-8eca-61a394f687ca'));
    const payload = await response.json();

    expect(response.status).toBe(500);
    expect(payload).toEqual({
      success: false,
      error: 'The result was confirmed, but 1 follow-up step failed.',
      code: 'match_finalize_incomplete',
      params: { count: 1 },
    });
    // The completion is not rolled back and the marker stays unset.
    expect(updateMatchStatus).toHaveBeenCalledTimes(1);
    expect(markMatchFinalized).not.toHaveBeenCalled();
    expect(logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
      action: 'match.finalize_failed',
      metadata: expect.objectContaining({ failed_steps: ['ratings'] }),
    }));
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining('step "ratings" failed for match 642bef26-17c2-466f-8eca-61a394f687ca'),
      expect.any(Error)
    );
    consoleError.mockRestore();
  });

  it('returns 503 match_finalize_deferred, keeping the completion, when the storage-mode read fails after the status write', async () => {
    arrangeConfirm();
    const missing = { code: 'PGRST205', message: "Could not find the table 'public.phase_storage_state' in the schema cache" };
    vi.mocked(readPhaseStorageMode).mockRejectedValueOnce(missing);

    const response = await POST(makeRequest({ action: 'confirm' }), routeParams('642bef26-17c2-466f-8eca-61a394f687ca'));
    const payload = await response.json();

    expect(response.status).toBe(503);
    expect(payload.code).toBe('match_finalize_deferred');
    expect(payload.error).toContain('The result was confirmed');
    expect(payload.error).not.toContain('Nothing was written');
    // The completion stays; no follow-up step ran and the marker stays unset, so the heal retries the match.
    expect(updateMatchStatus).toHaveBeenCalledTimes(1);
    expect(updateRatings).not.toHaveBeenCalled();
    expect(markMatchFinalized).not.toHaveBeenCalled();
    expect(logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
      action: 'match.finalize_failed',
      resource_id: '642bef26-17c2-466f-8eca-61a394f687ca',
      metadata: expect.objectContaining({ failed_steps: ['storage_mode'], storage_mode_error: 'phase_schema_missing' }),
    }));
  });

  it('counts every failed step in match_finalize_incomplete', async () => {
    arrangeConfirm();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    // battle_stats fails, so neither the outcome (it tallies the faints) nor the announcement
    // (streaks read their own history) can run.
    vi.mocked(getBattleStatsByMatch).mockRejectedValueOnce(new Error('stats read failed'));

    const response = await POST(makeRequest({ action: 'confirm' }), routeParams('642bef26-17c2-466f-8eca-61a394f687ca'));
    const payload = await response.json();

    expect(response.status).toBe(500);
    expect(payload.code).toBe('match_finalize_incomplete');
    expect(payload.params).toEqual({ count: 3 });
    consoleError.mockRestore();
  });

  it('does not run finalize for a dispute', async () => {
    vi.mocked(getMatchById).mockResolvedValueOnce(pendingMatch as never).mockResolvedValue(completedMatch as never);
    vi.mocked(validateTransition).mockReturnValue({ valid: true });
    vi.mocked(updateMatchStatus).mockResolvedValue({ ...pendingMatch, status: 'disputed' } as never);
    vi.mocked(getTournamentById).mockResolvedValue({ id: 't-1', name: 'League', season_id: 's-1' } as never);

    const response = await POST(makeRequest({ action: 'dispute' }), routeParams('642bef26-17c2-466f-8eca-61a394f687ca'));

    expect(response.status).toBe(200);
    expect(updateRatings).not.toHaveBeenCalled();
    expect(markMatchFinalized).not.toHaveBeenCalled();
  });

  // ---- dispute details, admin dispute audit, 409 on a changed match ----

  describe('dispute audit and match_state_changed', () => {
    const MID = '642bef26-17c2-466f-8eca-61a394f687ca';
    const adminPlayer = { playerId: 'admin-1', name: 'Admin', isAdmin: true };

    function disputeAudits() {
      return vi.mocked(logAuditEvent).mock.calls.filter(([event]) => event.action === 'match.dispute');
    }

    beforeEach(() => {
      vi.mocked(validateTransition).mockReturnValue({ valid: true });
      vi.mocked(getTournamentById).mockResolvedValue({ id: 't-1', name: 'League', season_id: 's-1' } as never);
    });

    it('audits a participant dispute with its reason and never stores the reason as notes', async () => {
      vi.mocked(getMatchById).mockResolvedValueOnce(pendingMatch as never).mockResolvedValue(completedMatch as never);
      vi.mocked(updateMatchStatus).mockResolvedValue({ ...pendingMatch, status: 'disputed' } as never);

      const response = await POST(makeRequest({ action: 'dispute', reason: 'Score was 2-1' }), routeParams(MID));

      expect(response.status).toBe(200);
      // the original reporter (p1) stays; the disputer (p2) is only in the audit event
      expect(updateMatchStatus).toHaveBeenCalledWith(MID, 'disputed', undefined, 'p1', undefined, 'pending_confirmation');
      expect(logAuditEvent).toHaveBeenCalledTimes(1);
      expect(logAuditEvent).toHaveBeenCalledWith({
        actor_id: 'p2',
        actor_name: 'Bob',
        action: 'match.dispute',
        resource_type: 'match',
        resource_id: MID,
        resource_name: 'Alice vs Bob',
        changes: { status: { before: 'pending_confirmation', after: 'disputed' } },
        metadata: { tournament_id: 't-1', reason: 'Score was 2-1', by_admin: false },
      });
    });

    it('audits a participant dispute without a reason and omits the reason key', async () => {
      vi.mocked(getMatchById).mockResolvedValueOnce(pendingMatch as never).mockResolvedValue(completedMatch as never);
      vi.mocked(updateMatchStatus).mockResolvedValue({ ...pendingMatch, status: 'disputed' } as never);

      await POST(makeRequest({ action: 'dispute' }), routeParams(MID));

      expect(disputeAudits()).toHaveLength(1);
      expect(disputeAudits()[0][0].metadata).toEqual({ tournament_id: 't-1', by_admin: false });
    });

    it('still refuses notes from a participant', async () => {
      vi.mocked(getMatchById).mockResolvedValueOnce(pendingMatch as never).mockResolvedValue(completedMatch as never);

      const response = await POST(makeRequest({ action: 'dispute', notes: 'my side' }), routeParams(MID));

      expect(response.status).toBe(403);
      expect((await response.json()).code).toBe('match_override_admin_only');
      expect(updateMatchStatus).not.toHaveBeenCalled();
      expect(logAuditEvent).not.toHaveBeenCalled();
    });

    it('rejects a reason together with action confirm', async () => {
      const response = await POST(makeRequest({ action: 'confirm', reason: 'nope' }), routeParams(MID));
      const payload = await response.json();

      expect(response.status).toBe(400);
      expect(payload.code).toBe('validation_failed');
      expect(updateMatchStatus).not.toHaveBeenCalled();
    });

    it('writes exactly one audit event for an admin dispute and takes the reason from the notes', async () => {
      vi.mocked(requirePlayer).mockResolvedValue(adminPlayer as never);
      vi.mocked(getMatchById).mockResolvedValue({ ...pendingMatch, notes: '' } as never);
      vi.mocked(updateMatchStatus).mockResolvedValue({ ...pendingMatch, status: 'disputed' } as never);

      const response = await POST(makeRequest({ action: 'dispute', notes: 'Replay missing' }), routeParams(MID));

      expect(response.status).toBe(200);
      expect(logAuditEvent).toHaveBeenCalledTimes(1);
      expect(logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
        action: 'match.dispute',
        metadata: { tournament_id: 't-1', reason: 'Replay missing', by_admin: true },
      }));
    });

    it('prefers an explicit reason over the notes for an admin dispute', async () => {
      vi.mocked(requirePlayer).mockResolvedValue(adminPlayer as never);
      vi.mocked(getMatchById).mockResolvedValueOnce(pendingMatch as never).mockResolvedValue(completedMatch as never);
      vi.mocked(updateMatchStatus).mockResolvedValue({ ...pendingMatch, status: 'disputed' } as never);

      await POST(makeRequest({ action: 'dispute', reason: 'Wrong winner', notes: 'long note' }), routeParams(MID));

      expect(disputeAudits()[0][0].metadata).toEqual({ tournament_id: 't-1', reason: 'Wrong winner', by_admin: true });
    });

    it('does not write a dispute event when the compare-and-set misses', async () => {
      vi.mocked(getMatchById).mockResolvedValueOnce(pendingMatch as never).mockResolvedValue(completedMatch as never);
      vi.mocked(updateMatchStatus).mockResolvedValue(null as never);

      await POST(makeRequest({ action: 'dispute', reason: 'x' }), routeParams(MID));

      expect(logAuditEvent).not.toHaveBeenCalled();
    });

    it('answers 409 match_state_changed when an admin override finds the match changed', async () => {
      vi.mocked(requirePlayer).mockResolvedValue(adminPlayer as never);
      vi.mocked(getMatchById)
        .mockResolvedValueOnce(pendingMatch as never)
        .mockResolvedValueOnce({ ...pendingMatch, status: 'completed', winner_id: 'p2' } as never);
      vi.mocked(updateMatchStatus).mockResolvedValue(null as never);

      const response = await POST(makeRequest({ action: 'confirm' }), routeParams(MID));
      const payload = await response.json();

      expect(response.status).toBe(409);
      expect(payload).toEqual({
        success: false,
        error: 'The match changed to completed while you were editing it. Review it and try again.',
        code: 'match_state_changed',
        params: { status: 'completed' },
      });
      expect(getMatchById).toHaveBeenCalledTimes(2);
      expect(logAuditEvent).not.toHaveBeenCalled();
      expect(markMatchFinalized).not.toHaveBeenCalled();
    });

    it('answers 409 for a resource admin whose update missed too', async () => {
      vi.mocked(isResourceAdminFor).mockResolvedValue(true);
      vi.mocked(getMatchById).mockResolvedValueOnce(pendingMatch as never).mockResolvedValue(completedMatch as never);
      vi.mocked(updateMatchStatus).mockResolvedValue(null as never);

      const response = await POST(makeRequest({ action: 'dispute' }), routeParams(MID));

      expect(response.status).toBe(409);
      expect((await response.json()).code).toBe('match_state_changed');
    });

    it('keeps the idempotent success for a non-admin whose update missed', async () => {
      vi.mocked(getMatchById)
        .mockResolvedValueOnce(pendingMatch as never)
        .mockResolvedValueOnce({ ...pendingMatch, status: 'completed' } as never);
      vi.mocked(updateMatchStatus).mockResolvedValue(null as never);

      const response = await POST(makeRequest({ action: 'confirm' }), routeParams(MID));
      const payload = await response.json();

      expect(response.status).toBe(200);
      expect(payload.success).toBe(true);
      expect(payload.data.status).toBe('completed');
    });
  });

  // ---- error handling ----

  it('returns 500 on unexpected error', async () => {
    vi.mocked(getMatchById).mockRejectedValue(new Error('db'));

    const response = await POST(makeRequest({ action: 'confirm' }), routeParams('642bef26-17c2-466f-8eca-61a394f687ca'));
    const payload = await response.json();

    expect(response.status).toBe(500);
    expect(payload.success).toBe(false);
  });
});
