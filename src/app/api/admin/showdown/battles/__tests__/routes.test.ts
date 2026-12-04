import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  requireAnyAdmin: vi.fn(),
  listShowdownBattles: vi.fn(),
  getShowdownBattleById: vi.fn(),
  transitionShowdownBattleStatus: vi.fn(),
  evaluateShowdownBattle: vi.fn(),
  assignShowdownBattleToMatch: vi.fn(),
  resolveAdminReplayMatch: vi.fn(),
  canAdministerReplayMatch: vi.fn(),
  getTournamentById: vi.fn(),
  logAuditEvent: vi.fn(),
}));

vi.mock('@/lib/auth/helpers', () => ({
  requireAdmin: mocks.requireAdmin,
  requireAnyAdmin: mocks.requireAnyAdmin,
}));

vi.mock('@/lib/supabase/queries/showdown-battles', () => ({
  listShowdownBattles: mocks.listShowdownBattles,
  getShowdownBattleById: mocks.getShowdownBattleById,
  transitionShowdownBattleStatus: mocks.transitionShowdownBattleStatus,
}));

vi.mock('@/lib/showdown/ingest', () => ({
  evaluateShowdownBattle: mocks.evaluateShowdownBattle,
  assignShowdownBattleToMatch: mocks.assignShowdownBattleToMatch,
}));

vi.mock('@/lib/league-phase/admin-replay', () => ({
  resolveAdminReplayMatch: mocks.resolveAdminReplayMatch,
  canAdministerReplayMatch: mocks.canAdministerReplayMatch,
}));

vi.mock('@/lib/supabase/queries/tournaments', () => ({
  getTournamentById: mocks.getTournamentById,
}));

vi.mock('@/lib/audit/log', () => ({
  logAuditEvent: mocks.logAuditEvent,
}));

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { GET as listBattles } from '../route';
import { POST as retryBattle } from '../[battleId]/retry/route';
import { POST as assignBattle } from '../[battleId]/assign/route';

const ADMIN_PLAYER = {
  playerId: '11111111-1111-4111-8111-111111111111',
  name: 'Site Admin',
  isAdmin: true,
};

const MATCH_UUID = '22222222-2222-4222-8222-222222222222';
const P1_UUID = '33333333-3333-4333-8333-333333333333';
const P2_UUID = '44444444-4444-4444-8444-444444444444';

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_ENABLE_SHOWDOWN', 'true');
  mocks.requireAdmin.mockResolvedValue(ADMIN_PLAYER);
  mocks.requireAnyAdmin.mockResolvedValue(ADMIN_PLAYER);
  mocks.listShowdownBattles.mockResolvedValue({ rows: [], total: 0 });
  mocks.getTournamentById.mockResolvedValue({ id: 't1', season_id: null });
});

describe('GET /api/admin/showdown/battles', () => {
  it('answers 404 showdown_not_configured while the integration is disabled', async () => {
    vi.stubEnv('NEXT_PUBLIC_ENABLE_SHOWDOWN', 'false');
    const res = await listBattles(new NextRequest('http://localhost/api/admin/showdown/battles'));
    expect(res.status).toBe(404);
    expect((await res.json()).code).toBe('showdown_not_configured');
    expect(mocks.listShowdownBattles).not.toHaveBeenCalled();
  });

  it('lists unresolved battles by default with live requireAdmin', async () => {
    mocks.listShowdownBattles.mockResolvedValue({
      rows: [{ battle_id: 'battle-plcgen9ouv1-1', status: 'unmatched' }],
      total: 1,
    });

    const req = new NextRequest('http://localhost:3000/api/admin/showdown/battles');
    const res = await listBattles(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data.total).toBe(1);
    expect(mocks.requireAdmin).toHaveBeenCalledTimes(1);
    expect(mocks.listShowdownBattles).toHaveBeenCalledWith(
      expect.objectContaining({
        statuses: ['received', 'unmatched', 'ambiguous', 'roster_violation', 'failed'],
        limit: 50,
        offset: 0,
      }),
    );
  });

  it('rejects unknown status values with 400 validation_failed', async () => {
    const req = new NextRequest('http://localhost:3000/api/admin/showdown/battles?status=bogus');
    const res = await listBattles(req);
    const json = await res.json();
    expect(res.status).toBe(400);
    expect(json.code).toBe('validation_failed');
  });
});

describe('POST /api/admin/showdown/battles/[battleId]/retry', () => {
  it('transitions an unmatched battle back to received and re-evaluates it', async () => {
    mocks.getShowdownBattleById.mockResolvedValue({
      battle_id: 'battle-plcgen9ouv1-1',
      status: 'unmatched',
    });
    mocks.transitionShowdownBattleStatus.mockResolvedValue({
      battle_id: 'battle-plcgen9ouv1-1',
      status: 'received',
    });
    mocks.evaluateShowdownBattle.mockResolvedValue({
      battleId: 'battle-plcgen9ouv1-1',
      status: 'recorded',
      duplicate: false,
      matchId: MATCH_UUID,
      gameId: 'game-1',
      errorCode: null,
      errorDetail: null,
    });

    const req = new NextRequest('http://localhost:3000/api/admin/showdown/battles/battle-plcgen9ouv1-1/retry', {
      method: 'POST',
    });
    const res = await retryBattle(req, { params: Promise.resolve({ battleId: 'battle-plcgen9ouv1-1' }) });
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.data.status).toBe('recorded');
    expect(mocks.transitionShowdownBattleStatus).toHaveBeenCalledWith(
      'battle-plcgen9ouv1-1',
      'unmatched',
      'received',
      'admin',
      { error_code: null, error_detail: null },
    );
    expect(mocks.logAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'showdown.battle_retry', resource_id: 'battle-plcgen9ouv1-1' }),
    );
  });

  it('returns 409 showdown_battle_invalid_state when retrying an already recorded battle', async () => {
    mocks.getShowdownBattleById.mockResolvedValue({
      battle_id: 'battle-plcgen9ouv1-1',
      status: 'recorded',
    });

    const req = new NextRequest('http://localhost:3000/api/admin/showdown/battles/battle-plcgen9ouv1-1/retry', {
      method: 'POST',
    });
    const res = await retryBattle(req, { params: Promise.resolve({ battleId: 'battle-plcgen9ouv1-1' }) });
    const json = await res.json();

    expect(res.status).toBe(409);
    expect(json.code).toBe('showdown_battle_invalid_state');
    expect(mocks.transitionShowdownBattleStatus).not.toHaveBeenCalled();
  });
});

describe('POST /api/admin/showdown/battles/[battleId]/assign', () => {
  it('assigns an ambiguous battle to a target match when authorized', async () => {
    mocks.getShowdownBattleById.mockResolvedValue({
      battle_id: 'battle-plcgen9ouv1-2',
      status: 'ambiguous',
    });
    mocks.resolveAdminReplayMatch.mockResolvedValue({
      kind: 'legacy',
      match: {
        id: MATCH_UUID,
        tournament_id: 'tourney-1',
        player_1_id: P1_UUID,
        player_2_id: P2_UUID,
      },
    });
    mocks.canAdministerReplayMatch.mockResolvedValue(true);
    mocks.assignShowdownBattleToMatch.mockResolvedValue({
      battleId: 'battle-plcgen9ouv1-2',
      status: 'recorded',
      duplicate: false,
      matchId: MATCH_UUID,
      gameId: 'game-9',
      errorCode: null,
      errorDetail: null,
    });

    const req = new NextRequest('http://localhost:3000/api/admin/showdown/battles/battle-plcgen9ouv1-2/assign', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ matchId: MATCH_UUID, overrideRoster: true }),
    });
    const res = await assignBattle(req, { params: Promise.resolve({ battleId: 'battle-plcgen9ouv1-2' }) });
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.data).toMatchObject({ status: 'recorded', matchId: MATCH_UUID, gameId: 'game-9' });
    expect(mocks.assignShowdownBattleToMatch).toHaveBeenCalledWith(
      expect.objectContaining({
        overrideRoster: true,
        actor: { playerId: ADMIN_PLAYER.playerId, name: ADMIN_PLAYER.name },
      }),
    );
  });

  it('returns 403 forbidden when resource admin cannot administer the target match', async () => {
    mocks.getShowdownBattleById.mockResolvedValue({
      battle_id: 'battle-plcgen9ouv1-2',
      status: 'unmatched',
    });
    mocks.resolveAdminReplayMatch.mockResolvedValue({
      kind: 'legacy',
      match: {
        id: MATCH_UUID,
        tournament_id: 'tourney-1',
        player_1_id: P1_UUID,
        player_2_id: P2_UUID,
      },
    });
    mocks.canAdministerReplayMatch.mockResolvedValue(false);

    const req = new NextRequest('http://localhost:3000/api/admin/showdown/battles/battle-plcgen9ouv1-2/assign', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ matchId: MATCH_UUID }),
    });
    const res = await assignBattle(req, { params: Promise.resolve({ battleId: 'battle-plcgen9ouv1-2' }) });
    const json = await res.json();

    expect(res.status).toBe(403);
    expect(json.code).toBe('forbidden');
    expect(mocks.assignShowdownBattleToMatch).not.toHaveBeenCalled();
  });

  it('returns 409 when trying to assign a failed battle (must retry first)', async () => {
    mocks.getShowdownBattleById.mockResolvedValue({
      battle_id: 'battle-plcgen9ouv1-3',
      status: 'failed',
    });

    const req = new NextRequest('http://localhost:3000/api/admin/showdown/battles/battle-plcgen9ouv1-3/assign', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ matchId: MATCH_UUID }),
    });
    const res = await assignBattle(req, { params: Promise.resolve({ battleId: 'battle-plcgen9ouv1-3' }) });
    const json = await res.json();

    expect(res.status).toBe(409);
    expect(json.code).toBe('showdown_battle_invalid_state');
  });
});
