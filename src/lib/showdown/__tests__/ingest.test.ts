import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  insertShowdownBattleReceived: vi.fn(),
  transitionShowdownBattleStatus: vi.fn(),
  findActivePlayersByShowdownUserids: vi.fn(),
  findOpenMatchesForShowdownBattle: vi.fn(),
  findRecordedShowdownGame: vi.fn(),
  listLiveShowdownFormatSources: vi.fn(),
  recordGameResult: vi.fn(),
  emitMatchResultEffects: vi.fn(),
  recordAdminPhaseReplay: vi.fn(),
  getSeasonById: vi.fn(),
  loadEpbSeasonState: vi.fn(),
  getInitialPoolForPlayer: vi.fn(),
  getPicksByPlayer: vi.fn(),
  logAuditEvent: vi.fn(),
}));

vi.mock('@/lib/supabase/queries/showdown-battles', () => ({
  insertShowdownBattleReceived: mocks.insertShowdownBattleReceived,
  transitionShowdownBattleStatus: mocks.transitionShowdownBattleStatus,
  findActivePlayersByShowdownUserids: mocks.findActivePlayersByShowdownUserids,
  findOpenMatchesForShowdownBattle: mocks.findOpenMatchesForShowdownBattle,
  findRecordedShowdownGame: mocks.findRecordedShowdownGame,
}));

vi.mock('@/lib/supabase/queries/ruleset-definitions', () => ({
  listLiveShowdownFormatSources: mocks.listLiveShowdownFormatSources,
}));

vi.mock('@/lib/pkmn/game-pipeline', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/pkmn/game-pipeline')>();
  return {
    ...actual,
    recordGameResult: mocks.recordGameResult,
  };
});

vi.mock('@/lib/match/result-effects', () => ({
  emitMatchResultEffects: mocks.emitMatchResultEffects,
}));

vi.mock('@/lib/league-phase/admin-replay', () => ({
  recordAdminPhaseReplay: mocks.recordAdminPhaseReplay,
}));

vi.mock('@/lib/supabase/queries/seasons', () => ({
  getSeasonById: mocks.getSeasonById,
}));

vi.mock('@/lib/draft/epb-team-validation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/draft/epb-team-validation')>();
  return {
    ...actual,
    loadEpbSeasonState: mocks.loadEpbSeasonState,
  };
});

vi.mock('@/lib/draft/player-pool', () => ({
  getInitialPoolForPlayer: mocks.getInitialPoolForPlayer,
}));

vi.mock('@/lib/supabase/queries/drafts', () => ({
  getPicksByPlayer: mocks.getPicksByPlayer,
}));

vi.mock('@/lib/audit/log', () => ({
  logAuditEvent: mocks.logAuditEvent,
}));

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  assignShowdownBattleToMatch,
  ingestShowdownBattle,
  ingestShowdownDelivery,
  type ShowdownBattleWebhookPayload,
} from '../ingest';
import { showdownFormatVersionToken } from '../formats';
import { ReplayAlreadyRecordedError } from '@/lib/supabase/queries/games';
import type { ShowdownBattleRow } from '@/lib/supabase/queries/showdown-battles';

const SAMPLE_BATTLE_LOG = [
  '|j|☆Red',
  '|j|☆Blue',
  '|t:|1700000000',
  '|gametype|singles',
  '|player|p1|Red|101|',
  '|player|p2|Blue|102|',
  '|teamsize|p1|1',
  '|teamsize|p2|1',
  '|gen|9',
  '|tier|[PLC] Gen 9 OU v1',
  '|poke|p1|Pikachu, L50, M|',
  '|poke|p2|Eevee, L50, F|',
  '|teampreview',
  '|start',
  '|switch|p1a: Pikachu|Pikachu, L50, M|100/100',
  '|switch|p2a: Eevee|Eevee, L50, F|100/100',
  '|turn|1',
  '|move|p1a: Pikachu|Thunderbolt|p2a: Eevee',
  '|-damage|p2a: Eevee|0 fnt',
  '|faint|p2a: Eevee',
  '|win|Red',
].join('\n');

// A standalone tournament pins `ver-1` ("[PLC] Gen 9 OU v1"); one made-up league has its two formats.
const FORMAT_SOURCES = {
  leagues: [
    {
      seasonId: 'season-1',
      name: 'Fixture League S1',
      formatType: 'singles',
      pointBuyListId: null,
      seasonVersionId: 'ver-2',
      stages: [],
    },
  ],
  tournamentVersionIds: ['ver-1'],
  versions: [
    { id: 'ver-1', version_no: 1, name_text: 'Gen 9 OU', resolved: { v: 1, gen: 9 } },
    { id: 'ver-2', version_no: 4, name_text: 'League rules', resolved: { v: 1, gen: 9 } },
  ],
};

const TIE_BATTLE_LOG = SAMPLE_BATTLE_LOG.replace('|win|Red', '|tie');

// The version each fixture format pins, so a stored battle carries the token the bridge sends for it.
const CURRENT_VERSION_BY_FORMAT: Record<string, string> = { plcgen9ouv1: 'ver-1', plcfixtureleagues1: 'ver-2' };

function makePayload(overrides: Partial<ShowdownBattleWebhookPayload> = {}): ShowdownBattleWebhookPayload {
  const versionId = CURRENT_VERSION_BY_FORMAT[overrides.formatId ?? 'plcgen9ouv1'];
  return {
    ...(versionId ? { formatVersion: showdownFormatVersionToken(versionId) } : {}),
    battleId: 'battle-plcgen9ouv1-42',
    formatId: 'plcgen9ouv1',
    p1: 'Red',
    p2: 'Blue',
    winner: 'Red',
    endedAt: '2026-12-01T18:00:00.000Z',
    log: SAMPLE_BATTLE_LOG,
    rated: false,
    challenge: true,
    ...overrides,
  };
}

function makeRow(overrides: Partial<ShowdownBattleRow> = {}): ShowdownBattleRow {
  const versionId = CURRENT_VERSION_BY_FORMAT[overrides.format_id ?? 'plcgen9ouv1'];
  return {
    id: '00000000-0000-4000-8000-000000000042',
    battle_id: 'battle-plcgen9ouv1-42',
    format_id: 'plcgen9ouv1',
    p1_userid: 'red',
    p2_userid: 'blue',
    winner_userid: 'red',
    ended_at: '2026-12-01T18:00:00.000Z',
    received_at: '2026-12-01T18:00:01.000Z',
    updated_at: '2026-12-01T18:00:01.000Z',
    raw_log: SAMPLE_BATTLE_LOG,
    status: 'received',
    match_id: null,
    game_id: null,
    phase_match_id: null,
    phase_game_id: null,
    error_code: null,
    error_detail: null,
    payload_meta: versionId ? { format_version: showdownFormatVersionToken(versionId) } : {},
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findRecordedShowdownGame.mockResolvedValue(null);

  mocks.transitionShowdownBattleStatus.mockImplementation(
    async (battleId: string, _from: string, to: string, _actor: string, patch: Record<string, unknown>) =>
      makeRow({ battle_id: battleId, status: to, ...patch }),
  );
  mocks.listLiveShowdownFormatSources.mockResolvedValue(FORMAT_SOURCES);
  mocks.findActivePlayersByShowdownUserids.mockResolvedValue(
    new Map([
      ['red', [{ id: 'player-red', name: 'Red', ps_username: 'Red' }]],
      ['blue', [{ id: 'player-blue', name: 'Blue', ps_username: 'Blue' }]],
    ]),
  );
  mocks.findOpenMatchesForShowdownBattle.mockResolvedValue([
    {
      kind: 'match',
      matchId: 'match-1',
      tournamentId: 'tourney-1',
      seasonId: null,
      player1Id: 'player-red',
      player2Id: 'player-blue',
    },
  ]);
  mocks.recordGameResult.mockResolvedValue({
    game_id: 'game-1',
    game_winner_id: 'player-red',
    match_status: 'pending_confirmation',
    match_winner_id: 'player-red',
    bo_reached: true,
    evolution_events: [],
  });
  mocks.emitMatchResultEffects.mockResolvedValue(undefined);
  mocks.getSeasonById.mockResolvedValue(null);
});

describe('ingestShowdownBattle', () => {
  it('records a valid battle into a single open tournament match and emits effects without external replay URL', async () => {
    mocks.insertShowdownBattleReceived.mockResolvedValue({ inserted: true, row: makeRow() });

    const res = await ingestShowdownBattle(makePayload());

    expect(res).toMatchObject({
      battleId: 'battle-plcgen9ouv1-42',
      status: 'recorded',
      duplicate: false,
      matchId: 'match-1',
      gameId: 'game-1',
      errorCode: null,
    });
    expect(mocks.recordGameResult).toHaveBeenCalledWith(
      expect.objectContaining({
        match_id: 'match-1',
        submitter_id: 'player-red',
        is_admin: false,
        source: 'ps_replay',
        side_player_ids: ['player-red', 'player-blue'],
      }),
    );
    expect(mocks.emitMatchResultEffects).toHaveBeenCalledWith('match-1', {
      boReached: true,
      requestCookie: null,
    });
    expect(mocks.transitionShowdownBattleStatus).toHaveBeenCalledWith(
      'battle-plcgen9ouv1-42',
      'received',
      'recorded',
      'system',
      expect.objectContaining({ match_id: 'match-1', game_id: 'game-1' }),
    );
    expect(mocks.logAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        actor_name: 'showdown-webhook',
        action: 'showdown.battle_ingest',
        resource_id: 'battle-plcgen9ouv1-42',
      }),
    );
  });

  it('records a valid battle into a native phase match through recordAdminPhaseReplay', async () => {
    mocks.insertShowdownBattleReceived.mockResolvedValue({ inserted: true, row: makeRow() });
    mocks.findOpenMatchesForShowdownBattle.mockResolvedValue([
      {
        kind: 'phase',
        matchId: 'pmatch-1',
        phaseId: 'phase-1',
        seasonId: 'season-1',
        player1Id: 'player-red',
        player2Id: 'player-blue',
      },
    ]);
    mocks.getSeasonById.mockResolvedValue({ id: 'season-1', format_type: 'standard' });
    mocks.getInitialPoolForPlayer.mockResolvedValue(null);
    mocks.recordAdminPhaseReplay.mockResolvedValue({ game_id: 'pgame-1', bo_reached: true });

    const res = await ingestShowdownBattle(makePayload());

    expect(res.status).toBe('recorded');
    expect(res.matchId).toBe('pmatch-1');
    expect(res.gameId).toBe('pgame-1');
    expect(mocks.recordAdminPhaseReplay).toHaveBeenCalledWith(
      { kind: 'phase', phase_id: 'phase-1', season_id: 'season-1' },
      expect.objectContaining({ match_id: 'pmatch-1', source: 'ps_replay', is_admin: false }),
    );
    expect(mocks.recordGameResult).not.toHaveBeenCalled();
  });

  it('returns duplicate immediately when battle_id was already delivered', async () => {
    mocks.insertShowdownBattleReceived.mockResolvedValue({
      inserted: false,
      existing: makeRow({ status: 'recorded', match_id: 'match-1', game_id: 'game-1' }),
    });

    const res = await ingestShowdownBattle(makePayload());

    expect(res).toMatchObject({
      status: 'recorded',
      duplicate: true,
      matchId: 'match-1',
      gameId: 'game-1',
    });
    expect(mocks.recordGameResult).not.toHaveBeenCalled();
    expect(mocks.transitionShowdownBattleStatus).not.toHaveBeenCalled();
  });

  it('keeps a recorded game recorded when the match result effects fail afterwards', async () => {
    mocks.insertShowdownBattleReceived.mockResolvedValue({ inserted: true, row: makeRow() });
    mocks.emitMatchResultEffects.mockRejectedValue(new Error('discord down'));

    const res = await ingestShowdownBattle(makePayload());

    expect(res).toMatchObject({ status: 'recorded', gameId: 'game-1' });
    expect(mocks.transitionShowdownBattleStatus).toHaveBeenCalledWith(
      'battle-plcgen9ouv1-42',
      'received',
      'recorded',
      'system',
      expect.objectContaining({ game_id: 'game-1' }),
    );
  });

  it('links the committed game when the pipeline fails after the game was written', async () => {
    mocks.insertShowdownBattleReceived.mockResolvedValue({ inserted: true, row: makeRow() });
    mocks.recordGameResult.mockRejectedValue(new Error('confirm step failed'));
    mocks.findRecordedShowdownGame.mockResolvedValue('game-committed');

    const res = await ingestShowdownBattle(makePayload());

    expect(res).toMatchObject({ status: 'recorded', gameId: 'game-committed' });
    expect(mocks.findRecordedShowdownGame).toHaveBeenCalledWith('match', 'match-1', expect.any(String));
  });

  it('parks the battle as failed when evaluation throws, so an admin can retry it', async () => {
    mocks.insertShowdownBattleReceived.mockResolvedValue({ inserted: true, row: makeRow() });
    mocks.listLiveShowdownFormatSources.mockRejectedValue(new Error('read failed'));

    await expect(ingestShowdownBattle(makePayload())).rejects.toThrow('read failed');
    expect(mocks.transitionShowdownBattleStatus).toHaveBeenCalledWith(
      'battle-plcgen9ouv1-42',
      'received',
      'failed',
      'system',
      expect.objectContaining({ error_code: 'evaluation_error' }),
    );
  });

  it('resumes a duplicate delivery whose row was left in received past the lease', async () => {
    mocks.insertShowdownBattleReceived.mockResolvedValue({
      inserted: false,
      existing: makeRow({ status: 'received', received_at: new Date(Date.now() - 11 * 60 * 1000).toISOString() }),
    });

    const res = await ingestShowdownBattle(makePayload());

    expect(res.status).toBe('recorded');
    expect(mocks.recordGameResult).toHaveBeenCalledTimes(1);
  });

  it('answers a retryable 503 for a duplicate delivery whose row is still inside the received lease', async () => {
    mocks.insertShowdownBattleReceived.mockResolvedValue({
      inserted: false,
      existing: makeRow({ status: 'received', received_at: new Date().toISOString() }),
    });

    await expect(ingestShowdownBattle(makePayload())).rejects.toMatchObject({
      code: 'showdown_battle_in_progress',
      statusCode: 503,
    });
    expect(mocks.recordGameResult).not.toHaveBeenCalled();
  });

  it('marks unmatched when no live competition pins the format', async () => {
    mocks.insertShowdownBattleReceived.mockResolvedValue({ inserted: true, row: makeRow() });
    mocks.listLiveShowdownFormatSources.mockResolvedValue({ leagues: [], tournamentVersionIds: [], versions: [] });

    const res = await ingestShowdownBattle(makePayload());

    expect(res.status).toBe('unmatched');
    expect(res.errorCode).toBe('format_not_pinned');
    expect(mocks.recordGameResult).not.toHaveBeenCalled();
  });

  it('marks unmatched when no open match exists for the player pair', async () => {
    mocks.insertShowdownBattleReceived.mockResolvedValue({ inserted: true, row: makeRow() });
    mocks.findOpenMatchesForShowdownBattle.mockResolvedValue([]);

    const res = await ingestShowdownBattle(makePayload());

    expect(res.status).toBe('unmatched');
    expect(res.errorCode).toBe('no_open_match');
    expect(mocks.recordGameResult).not.toHaveBeenCalled();
  });

  it('marks ambiguous on ps_username collision without guessing', async () => {
    mocks.insertShowdownBattleReceived.mockResolvedValue({ inserted: true, row: makeRow() });
    mocks.findActivePlayersByShowdownUserids.mockResolvedValue(
      new Map([
        [
          'red',
          [
            { id: 'player-red-1', name: 'Red 1', ps_username: 'Red' },
            { id: 'player-red-2', name: 'Red 2', ps_username: 'R_ed' },
          ],
        ],
        ['blue', [{ id: 'player-blue', name: 'Blue', ps_username: 'Blue' }]],
      ]),
    );

    const res = await ingestShowdownBattle(makePayload());

    expect(res.status).toBe('ambiguous');
    expect(res.errorCode).toBe('ps_username_collision');
    expect(mocks.recordGameResult).not.toHaveBeenCalled();
  });

  it('marks ambiguous when multiple open matches exist for the player pair', async () => {
    mocks.insertShowdownBattleReceived.mockResolvedValue({ inserted: true, row: makeRow() });
    mocks.findOpenMatchesForShowdownBattle.mockResolvedValue([
      { kind: 'match', matchId: 'm1', tournamentId: 't1', seasonId: null, player1Id: 'player-red', player2Id: 'player-blue' },
      { kind: 'match', matchId: 'm2', tournamentId: 't2', seasonId: null, player1Id: 'player-red', player2Id: 'player-blue' },
    ]);

    const res = await ingestShowdownBattle(makePayload());

    expect(res.status).toBe('ambiguous');
    expect(res.errorCode).toBe('multiple_open_matches');
    expect(mocks.recordGameResult).not.toHaveBeenCalled();
  });

  it('marks roster_violation when a player fields a species outside their draft roster', async () => {
    mocks.insertShowdownBattleReceived.mockResolvedValue({ inserted: true, row: makeRow() });
    mocks.findOpenMatchesForShowdownBattle.mockResolvedValue([
      {
        kind: 'match',
        matchId: 'match-1',
        tournamentId: 'tourney-1',
        seasonId: 'season-draft',
        player1Id: 'player-red',
        player2Id: 'player-blue',
      },
    ]);
    mocks.getSeasonById.mockResolvedValue({ id: 'season-draft', format_type: 'draft' });
    mocks.getInitialPoolForPlayer.mockResolvedValue({ id: 'pool-1' });
    mocks.getPicksByPlayer.mockImplementation(async (_poolId: string, playerId: string) =>
      playerId === 'player-red'
        ? [{ pokemon_name: 'Charizard' }] // Pikachu is NOT drafted!
        : [{ pokemon_name: 'Eevee' }],
    );

    const res = await ingestShowdownBattle(makePayload());

    expect(res.status).toBe('roster_violation');
    expect(res.errorCode).toBe('roster_violation');
    expect(res.errorDetail).toContain('Pikachu');
    expect(mocks.recordGameResult).not.toHaveBeenCalled();
  });

  it('marks failed on tie battle logs and duplicate replay hashes', async () => {
    mocks.insertShowdownBattleReceived.mockResolvedValueOnce({
      inserted: true,
      row: makeRow({ raw_log: TIE_BATTLE_LOG, winner_userid: null }),
    });
    const tieRes = await ingestShowdownBattle(makePayload({ log: TIE_BATTLE_LOG, winner: null }));
    expect(tieRes.status).toBe('failed');
    expect(tieRes.errorCode).toBe('replay_engine_tie');

    mocks.insertShowdownBattleReceived.mockResolvedValueOnce({ inserted: true, row: makeRow() });
    mocks.recordGameResult.mockRejectedValueOnce(new ReplayAlreadyRecordedError());
    const dupHashRes = await ingestShowdownBattle(makePayload());
    expect(dupHashRes.status).toBe('failed');
    expect(dupHashRes.errorCode).toBe('replay_already_recorded');
  });
});

describe('replay link of a game recorded from Showdown', () => {
  const VIEWER_URL = 'https://showdown.plc-toolkit.com/replay/battle-plcgen9ouv1-42';

  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_ENABLE_SHOWDOWN', 'true');
    vi.stubEnv('NEXT_PUBLIC_SHOWDOWN_URL', 'https://showdown.plc-toolkit.com');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('stores the replay viewer URL of the Showdown host on a tournament game', async () => {
    mocks.insertShowdownBattleReceived.mockResolvedValue({ inserted: true, row: makeRow() });

    await ingestShowdownBattle(makePayload());

    const input = mocks.recordGameResult.mock.calls[0][0];
    expect(input.replay.url).toBe(VIEWER_URL);
  });

  it('stores the replay viewer URL of the Showdown host on a league phase game', async () => {
    mocks.insertShowdownBattleReceived.mockResolvedValue({ inserted: true, row: makeRow() });
    mocks.findOpenMatchesForShowdownBattle.mockResolvedValue([
      { kind: 'phase', matchId: 'pmatch-1', phaseId: 'phase-1', seasonId: 'season-1', player1Id: 'player-red', player2Id: 'player-blue' },
    ]);
    mocks.getSeasonById.mockResolvedValue({ id: 'season-1', format_type: 'standard' });
    mocks.getInitialPoolForPlayer.mockResolvedValue(null);
    mocks.recordAdminPhaseReplay.mockResolvedValue({ game_id: 'pgame-1', bo_reached: true });

    await ingestShowdownBattle(makePayload());

    const input = mocks.recordAdminPhaseReplay.mock.calls[0][1];
    expect(input.replay.url).toBe(VIEWER_URL);
  });

  it('stores the replay viewer URL when an admin assigns a battle by hand', async () => {
    await assignShowdownBattleToMatch({
      battle: makeRow({ status: 'unmatched' }),
      candidate: {
        kind: 'match',
        matchId: 'match-1',
        tournamentId: 'tourney-1',
        seasonId: null,
        player1Id: 'player-red',
        player2Id: 'player-blue',
      },
      sidePlayerIds: ['player-red', 'player-blue'],
      actor: { playerId: 'admin-1', name: 'Admin' },
    });

    const input = mocks.recordGameResult.mock.calls[0][0];
    expect(input.replay.url).toBe(VIEWER_URL);
  });
});

describe('ingestShowdownDelivery: the two formats of a league', () => {
  it('drops a battle in a league pool format without storing, matching or recording it', async () => {
    const res = await ingestShowdownDelivery(
      makePayload({ battleId: 'battle-plcfixtureleagues1pool-7', formatId: 'plcfixtureleagues1pool' }),
    );

    expect(res).toEqual({ battleId: 'battle-plcfixtureleagues1pool-7', ignored: 'pool_format' });
    expect(mocks.insertShowdownBattleReceived).not.toHaveBeenCalled();
    expect(mocks.findOpenMatchesForShowdownBattle).not.toHaveBeenCalled();
    expect(mocks.recordGameResult).not.toHaveBeenCalled();
    expect(mocks.recordAdminPhaseReplay).not.toHaveBeenCalled();
    expect(mocks.logAuditEvent).not.toHaveBeenCalled();
  });

  it('records a battle in a league season format into that league, as before', async () => {
    const row = makeRow({ battle_id: 'battle-plcfixtureleagues1-8', format_id: 'plcfixtureleagues1' });
    mocks.insertShowdownBattleReceived.mockResolvedValue({ inserted: true, row });
    mocks.findOpenMatchesForShowdownBattle.mockResolvedValue([
      {
        kind: 'phase',
        matchId: 'pmatch-1',
        phaseId: 'phase-1',
        seasonId: 'season-1',
        player1Id: 'player-red',
        player2Id: 'player-blue',
      },
    ]);
    mocks.getSeasonById.mockResolvedValue({ id: 'season-1', format_type: 'singles' });
    mocks.getInitialPoolForPlayer.mockResolvedValue(null);
    mocks.recordAdminPhaseReplay.mockResolvedValue({ game_id: 'pgame-1', bo_reached: false });

    const res = await ingestShowdownDelivery(
      makePayload({ battleId: 'battle-plcfixtureleagues1-8', formatId: 'plcfixtureleagues1' }),
    );

    expect(res).toMatchObject({ status: 'recorded', matchId: 'pmatch-1', gameId: 'pgame-1' });
    expect(mocks.insertShowdownBattleReceived).toHaveBeenCalledWith(
      expect.objectContaining({ battle_id: 'battle-plcfixtureleagues1-8', format_id: 'plcfixtureleagues1' }),
    );
    expect(mocks.findOpenMatchesForShowdownBattle).toHaveBeenCalledWith({
      playerAId: 'player-red',
      playerBId: 'player-blue',
      scope: { seasonId: 'season-1', rulesetVersionId: 'ver-2' },
    });
    expect(mocks.recordAdminPhaseReplay).toHaveBeenCalledWith(
      { kind: 'phase', phase_id: 'phase-1', season_id: 'season-1' },
      expect.objectContaining({ match_id: 'pmatch-1', source: 'ps_replay', is_admin: false }),
    );
    expect(mocks.listLiveShowdownFormatSources).toHaveBeenCalledTimes(1);
  });

  it('matches a standalone tournament ruleset format by the versions that pin it', async () => {
    mocks.insertShowdownBattleReceived.mockResolvedValue({ inserted: true, row: makeRow() });

    const res = await ingestShowdownDelivery(makePayload());

    expect(res).toMatchObject({ status: 'recorded', matchId: 'match-1' });
    expect(mocks.findOpenMatchesForShowdownBattle).toHaveBeenCalledWith({
      playerAId: 'player-red',
      playerBId: 'player-blue',
      scope: { rulesetVersionId: 'ver-1' },
    });
  });

  it('parks a stored battle whose format became a pool format as unmatched, never recorded', async () => {
    mocks.insertShowdownBattleReceived.mockResolvedValue({
      inserted: true,
      row: makeRow({ format_id: 'plcfixtureleagues1pool' }),
    });

    const res = await ingestShowdownBattle(makePayload({ formatId: 'plcfixtureleagues1pool' }));

    expect(res).toMatchObject({ status: 'unmatched', errorCode: 'format_pool' });
    expect(mocks.recordGameResult).not.toHaveBeenCalled();
  });
});

describe('ingest: the version token of a league format', () => {
  // The bridge sends the token its format carried when the battle started; `Fixture League S1` now pins `ver-2`.
  const leagueBattle = (formatVersion?: string) => {
    const meta = formatVersion === undefined ? {} : { format_version: formatVersion };
    mocks.insertShowdownBattleReceived.mockResolvedValue({
      inserted: true,
      row: makeRow({ battle_id: 'battle-plcfixtureleagues1-9', format_id: 'plcfixtureleagues1', payload_meta: meta }),
    });
    return makePayload({ battleId: 'battle-plcfixtureleagues1-9', formatId: 'plcfixtureleagues1', formatVersion });
  };

  beforeEach(() => {
    mocks.findOpenMatchesForShowdownBattle.mockResolvedValue([
      {
        kind: 'phase',
        matchId: 'pmatch-1',
        phaseId: 'phase-1',
        seasonId: 'season-1',
        player1Id: 'player-red',
        player2Id: 'player-blue',
      },
    ]);
    mocks.getSeasonById.mockResolvedValue({ id: 'season-1', format_type: 'singles' });
    mocks.getInitialPoolForPlayer.mockResolvedValue(null);
    mocks.recordAdminPhaseReplay.mockResolvedValue({ game_id: 'pgame-1', bo_reached: false });
  });

  it('stores the token the bridge delivered with the battle', async () => {
    await ingestShowdownDelivery(leagueBattle(showdownFormatVersionToken('ver-2')));

    expect(mocks.insertShowdownBattleReceived).toHaveBeenCalledWith(
      expect.objectContaining({
        payload_meta: expect.objectContaining({ format_version: showdownFormatVersionToken('ver-2') }),
      }),
    );
  });

  it('parks a battle played under the league\'s previous pin as unmatched format_version_stale, never matched', async () => {
    const res = await ingestShowdownDelivery(leagueBattle(showdownFormatVersionToken('ver-old')));

    expect(res).toMatchObject({ status: 'unmatched', errorCode: 'format_version_stale' });
    expect(mocks.findOpenMatchesForShowdownBattle).not.toHaveBeenCalled();
    expect(mocks.recordAdminPhaseReplay).not.toHaveBeenCalled();
    expect(mocks.recordGameResult).not.toHaveBeenCalled();
  });

  it('parks a standalone tournament battle whose token is not its format\'s version', async () => {
    mocks.insertShowdownBattleReceived.mockResolvedValue({
      inserted: true,
      row: makeRow({ payload_meta: { format_version: showdownFormatVersionToken('ver-2') } }),
    });

    const res = await ingestShowdownDelivery(makePayload({ formatVersion: showdownFormatVersionToken('ver-2') }));

    expect(res).toMatchObject({ status: 'unmatched', errorCode: 'format_version_stale' });
    expect(mocks.recordGameResult).not.toHaveBeenCalled();
  });

  it('records a battle whose token is the league\'s current pin', async () => {
    const res = await ingestShowdownDelivery(leagueBattle(showdownFormatVersionToken('ver-2')));

    expect(res).toMatchObject({ status: 'recorded', matchId: 'pmatch-1' });
    expect(mocks.findOpenMatchesForShowdownBattle).toHaveBeenCalledWith({
      playerAId: 'player-red',
      playerBId: 'player-blue',
      scope: { seasonId: 'season-1', rulesetVersionId: 'ver-2' },
    });
  });

  it('parks a battle without a token (an older bridge, a battle running at deploy) as unmatched format_version_missing', async () => {
    const res = await ingestShowdownDelivery(leagueBattle(undefined));

    expect(res).toMatchObject({ status: 'unmatched', errorCode: 'format_version_missing' });
    expect(mocks.findOpenMatchesForShowdownBattle).not.toHaveBeenCalled();
    expect(mocks.recordAdminPhaseReplay).not.toHaveBeenCalled();
    expect(mocks.recordGameResult).not.toHaveBeenCalled();
  });
});
