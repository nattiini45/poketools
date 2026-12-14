import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getShowdownBattleReplaySource: vi.fn() }));

vi.mock('@/lib/supabase/queries/showdown-battles', () => ({
  getShowdownBattleReplaySource: mocks.getShowdownBattleReplaySource,
}));

import { loadPublicShowdownReplay, publicReplayLog } from '../replay-log';

const RAW_LOG = [
  '|j|☆Red',
  '|j|☆Blue',
  '|J| Spectator',
  '|t:|1700000000',
  '|player|p1|Red|101|',
  '|player|p2|Blue|102|',
  '|tier|[PLC] Gen 9 OU v1',
  '|start',
  '|c|☆Red|gl hf',
  '|c:|1700000001| Spectator|private remark',
  '|chat| Spectator|another remark',
  '|turn|1',
  '|move|p1a: Pikachu|Thunderbolt|p2a: Eevee',
  '|l| Spectator',
  '|L| Other',
  '|n| Spectator2|spectator',
  '|raw|<div class="broadcast-blue">Timer on</div>',
  '|faint|p2a: Eevee',
  '|win|Red',
].join('\n');

function row(overrides: Record<string, unknown> = {}) {
  return {
    battle_id: 'battle-plcgen9ouv1-42',
    format_id: 'plcgen9ouv1',
    p1_userid: 'red',
    p2_userid: 'blue',
    ended_at: '2026-12-01T18:00:00.000Z',
    status: 'recorded',
    game_id: 'game-1',
    phase_game_id: null,
    raw_log: RAW_LOG,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('publicReplayLog', () => {
  it('keeps the battle and drops chat, joins, leaves and renames', () => {
    const log = publicReplayLog(RAW_LOG);
    expect(log).toContain('|player|p1|Red|101|');
    expect(log).toContain('|move|p1a: Pikachu|Thunderbolt|p2a: Eevee');
    expect(log).toContain('|raw|<div class="broadcast-blue">Timer on</div>');
    expect(log).toContain('|win|Red');
    expect(log).not.toContain('gl hf');
    expect(log).not.toContain('private remark');
    expect(log).not.toContain('another remark');
    expect(log).not.toContain('Spectator');
    expect(log).not.toContain('|j|');
  });
});

describe('loadPublicShowdownReplay', () => {
  it('returns a recorded tournament game in the Showdown replay shape', async () => {
    mocks.getShowdownBattleReplaySource.mockResolvedValue(row());

    const replay = await loadPublicShowdownReplay('battle-plcgen9ouv1-42');

    expect(mocks.getShowdownBattleReplaySource).toHaveBeenCalledWith('battle-plcgen9ouv1-42');
    expect(replay).toEqual({
      id: 'battle-plcgen9ouv1-42',
      format: 'plcgen9ouv1',
      players: ['Red', 'Blue'],
      uploadtime: Date.parse('2026-12-01T18:00:00.000Z') / 1000,
      log: publicReplayLog(RAW_LOG),
    });
  });

  it('returns a recorded league phase game', async () => {
    mocks.getShowdownBattleReplaySource.mockResolvedValue(row({ game_id: null, phase_game_id: 'pgame-1' }));
    expect(await loadPublicShowdownReplay('battle-plcgen9ouv1-42')).not.toBeNull();
  });

  it('hides a battle that is unknown, not recorded, or whose game was deleted', async () => {
    mocks.getShowdownBattleReplaySource.mockResolvedValueOnce(null);
    expect(await loadPublicShowdownReplay('battle-plcgen9ouv1-42')).toBeNull();

    for (const status of ['received', 'unmatched', 'ambiguous', 'roster_violation', 'failed']) {
      mocks.getShowdownBattleReplaySource.mockResolvedValueOnce(row({ status }));
      expect(await loadPublicShowdownReplay('battle-plcgen9ouv1-42')).toBeNull();
    }

    mocks.getShowdownBattleReplaySource.mockResolvedValueOnce(row({ game_id: null, phase_game_id: null }));
    expect(await loadPublicShowdownReplay('battle-plcgen9ouv1-42')).toBeNull();
  });
});
