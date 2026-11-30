import { beforeEach, describe, expect, it, vi } from 'vitest';

const chainMethods = [
  'from', 'select', 'insert', 'update', 'delete', 'eq', 'gt', 'lte', 'or', 'order', 'limit',
];

const { mockBuilder } = vi.hoisted(() => {
  const mb: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const method of [
    'from', 'select', 'insert', 'update', 'delete', 'eq', 'gt', 'lte', 'or', 'order', 'limit',
  ]) {
    mb[method] = vi.fn().mockReturnValue(mb);
  }
  mb.single = vi.fn();
  mb.maybeSingle = vi.fn();
  mb.range = vi.fn();
  mb.rpc = vi.fn();
  return { mockBuilder: mb };
});

vi.mock('@/lib/supabase/client', () => ({
  supabase: mockBuilder,
}));

vi.mock('@/lib/utils/uuid', () => ({
  assertValidUuid: vi.fn(),
}));

import {
  acceptMatchProposal,
  cancelPendingMatchProposalsForMatch,
  cancelPendingPhaseMatchProposalsForMatch,
  countOpenPhaseMatchProposals,
  createMatchProposal,
  expireOverdueMatchProposals,
  listMatchProposals,
  listPhaseMatchProposals,
  listPendingMatchProposalsForPlayer,
  overridePhaseMatchSchedule,
} from '../match-proposals';

const proposalRow = {
  id: 'proposal-1',
  match_id: 'match-1',
  proposer_id: 'player-1',
  responder_id: 'player-2',
  proposed_at: '2026-05-21T18:00:00Z',
  message: 'Evening works',
  status: 'pending',
  expires_at: '2026-05-22T18:00:00Z',
  responded_at: null,
  created_at: '2026-05-21T00:00:00Z',
  updated_at: '2026-05-21T00:00:00Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  for (const method of chainMethods) {
    mockBuilder[method].mockReturnValue(mockBuilder);
  }
});

describe('queries/match-proposals', () => {
  it('counts unexpired native pending proposals without transferring rows', async () => {
    const now = '2026-05-22T12:00:00Z';
    mockBuilder.gt.mockResolvedValue({ count: 1100, error: null });
    expect(await countOpenPhaseMatchProposals('match-1', now)).toBe(1100);
    expect(mockBuilder.from).toHaveBeenCalledExactlyOnceWith('phase_match_proposals');
    expect(mockBuilder.select).toHaveBeenCalledExactlyOnceWith('id', { count: 'exact', head: true });
    expect(mockBuilder.eq.mock.calls).toEqual([['match_id', 'match-1'], ['status', 'pending']]);
    expect(mockBuilder.gt).toHaveBeenCalledExactlyOnceWith('expires_at', now);
  });

  it('returns every proposal cancellation in the scoped atomic schedule result, without reading rows', async () => {
    const data = { scheduled_at: null, previous_scheduled_at: '2026-05-22T12:00:00Z', proposals_cancelled: 1100,
      proposals_cancel_failed: false, unchanged: false };
    mockBuilder.rpc.mockResolvedValueOnce({ data, error: null });
    expect(await overridePhaseMatchSchedule('phase-1', 'match-1', null)).toEqual(data);
    expect(mockBuilder.rpc).toHaveBeenCalledExactlyOnceWith('phase_match_schedule_override', {
      p_phase_id: 'phase-1', p_match_id: 'match-1', p_scheduled_at: null,
    });
    expect(mockBuilder.from).not.toHaveBeenCalled();
  });

  it('creates a match proposal', async () => {
    mockBuilder.single.mockResolvedValue({ data: proposalRow, error: null });

    const result = await createMatchProposal({
      match_id: 'match-1',
      proposer_id: 'player-1',
      responder_id: 'player-2',
      proposed_at: '2026-05-21T18:00:00Z',
      expires_at: '2026-05-22T18:00:00Z',
      message: 'Evening works',
    });

    expect(result.id).toBe('proposal-1');
    expect(mockBuilder.from).toHaveBeenCalledWith('match_proposals');
    expect(mockBuilder.insert).toHaveBeenCalledWith(expect.objectContaining({
      match_id: 'match-1',
      proposer_id: 'player-1',
      responder_id: 'player-2',
    }));
  });

  it('lists proposals for a match with proposer and responder names', async () => {
    mockBuilder.order.mockReturnValue({
      data: [{ ...proposalRow, proposer: { name: 'Alice' }, responder: { name: 'Bob' } }],
      error: null,
    });

    const result = await listMatchProposals('match-1');

    expect(result[0].proposer_name).toBe('Alice');
    expect(result[0].responder_name).toBe('Bob');
    expect(mockBuilder.eq).toHaveBeenCalledWith('match_id', 'match-1');
  });

  it('lists pending proposals for either side of a player match', async () => {
    mockBuilder.order.mockReturnValue({ data: [], error: null });

    await listPendingMatchProposalsForPlayer('player-1');

    expect(mockBuilder.eq).toHaveBeenCalledWith('status', 'pending');
    expect(mockBuilder.or).toHaveBeenCalledWith('proposer_id.eq.player-1,responder_id.eq.player-1');
    expect(mockBuilder.order).toHaveBeenCalledWith('expires_at', { ascending: true });
  });

  it('reads phase proposals only for the native match and either seat of the viewing player', async () => {
    mockBuilder.range.mockResolvedValue({
      data: [{ ...proposalRow, proposer: { name: 'Sample One' }, responder: { name: 'Sample Two' } }],
      error: null,
    });

    await expect(listPhaseMatchProposals('match-1', 'player-1')).resolves.toEqual([
      { ...proposalRow, proposer_name: 'Sample One', responder_name: 'Sample Two' },
    ]);

    expect(mockBuilder.from.mock.calls).toEqual([['phase_match_proposals']]);
    expect(mockBuilder.eq).toHaveBeenCalledWith('match_id', 'match-1');
    expect(mockBuilder.or).toHaveBeenCalledWith('proposer_id.eq.player-1,responder_id.eq.player-1');
    expect(mockBuilder.order).toHaveBeenLastCalledWith('id');
    expect(mockBuilder.range).toHaveBeenCalledWith(0, 999);
  });

  it('accepts a pending proposal with responded_at metadata', async () => {
    mockBuilder.maybeSingle.mockResolvedValue({ data: { ...proposalRow, status: 'accepted', responded_at: 'now' }, error: null });

    const result = await acceptMatchProposal('proposal-1');

    expect(result.status).toBe('accepted');
    expect(mockBuilder.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'accepted' }));
    expect(mockBuilder.eq).toHaveBeenCalledWith('id', 'proposal-1');
    expect(mockBuilder.eq).toHaveBeenCalledWith('status', 'pending');
  });

  it('expires only the pending proposals of the match whose expiry has passed', async () => {
    mockBuilder.select.mockReturnValue({ data: [{ ...proposalRow, status: 'expired', responded_at: 'now' }], error: null });

    const result = await expireOverdueMatchProposals('match-1', '2026-05-23T00:00:00.000Z');

    expect(result[0].status).toBe('expired');
    expect(mockBuilder.update).toHaveBeenCalledWith({ status: 'expired', responded_at: '2026-05-23T00:00:00.000Z' });
    expect(mockBuilder.eq).toHaveBeenCalledWith('match_id', 'match-1');
    expect(mockBuilder.eq).toHaveBeenCalledWith('status', 'pending');
    expect(mockBuilder.lte).toHaveBeenCalledWith('expires_at', '2026-05-23T00:00:00.000Z');
  });

  it('answers 409 match_proposal_not_pending when the row left pending before the answer landed', async () => {
    mockBuilder.maybeSingle.mockResolvedValue({ data: null, error: null });

    await expect(acceptMatchProposal('proposal-1')).rejects.toMatchObject({
      message: 'Proposal is no longer pending',
      code: 'match_proposal_not_pending',
      statusCode: 409,
    });
  });

  it('cancels pending proposals for a repaired or reset match', async () => {
    mockBuilder.select.mockReturnValue({ data: [{ ...proposalRow, status: 'cancelled', responded_at: 'now' }], error: null });

    const result = await cancelPendingMatchProposalsForMatch('match-1');

    expect(result).toHaveLength(1);
    expect(result[0].status).toBe('cancelled');
    expect(mockBuilder.eq).toHaveBeenCalledWith('match_id', 'match-1');
    expect(mockBuilder.eq).toHaveBeenCalledWith('status', 'pending');
  });

  it('cancels pending native phase proposals for a repaired phase match', async () => {
    mockBuilder.select.mockReturnValue({ data: [{ ...proposalRow, status: 'cancelled', responded_at: 'now' }], error: null });

    const result = await cancelPendingPhaseMatchProposalsForMatch('match-1');

    expect(result).toHaveLength(1);
    expect(result[0].status).toBe('cancelled');
    expect(mockBuilder.from).toHaveBeenCalledWith('phase_match_proposals');
    expect(mockBuilder.eq).toHaveBeenCalledWith('match_id', 'match-1');
    expect(mockBuilder.eq).toHaveBeenCalledWith('status', 'pending');
  });
});
