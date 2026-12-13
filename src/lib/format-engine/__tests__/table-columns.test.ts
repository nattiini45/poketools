/**
 * `kitTableColumns`: the columns a standings table of a kit league shows. A league that ranks with the kit and whose
 * table stages define columns shows those (stage order, each once); everything else keeps the generic table (null).
 */
import { describe, expect, it } from 'vitest';
import { kitTableColumns, kitTableValue, type KitStandingsData } from '../context';
import type { Standing } from '@/lib/tournament/types';

const KIT: KitStandingsData = {
  engine: 'kit',
  stages: {
    swiss: {
      key: 'swiss',
      scoring: { win: 30, loss: 10, bye: 0, per_opponent_faint: 1 },
      rank: [{ kind: 'metric', metric: 'points', direction: 'desc' }, { kind: 'decision_match' }],
      columns: ['points', 'wins', 'losses', 'faints_dealt'],
    },
    playoff: { key: 'playoff', scoring: { win: 1, loss: 0, bye: 0 }, rank: [], columns: [] },
    extra: { key: 'extra', scoring: { win: 3, loss: 0, bye: 0 }, rank: [], columns: ['wins', 'seed', 'faints_taken'] },
  },
  stageOfMatch: {},
  outcomes: {},
  coinFlips: {},
};

describe('kitTableColumns', () => {
  it('a phase table shows its stage columns', () => {
    expect(kitTableColumns('custom', KIT, ['swiss'])).toEqual(['points', 'wins', 'losses', 'faints_dealt']);
  });

  it('a season table shows the columns of its stages, each once, and only those a row carries', () => {
    expect(kitTableColumns('custom', KIT, ['swiss', 'playoff', 'extra'])).toEqual(['points', 'wins', 'losses', 'faints_dealt', 'faints_taken']);
  });

  it('keeps the generic table without spec columns, outside the kit engine or outside a custom league', () => {
    expect(kitTableColumns('custom', KIT, ['playoff'])).toBeNull();
    expect(kitTableColumns('custom', KIT, ['missing'])).toBeNull();
    expect(kitTableColumns('custom', { ...KIT, engine: 'shadow' }, ['swiss'])).toBeNull();
    expect(kitTableColumns('singles', KIT, ['swiss'])).toBeNull();
    expect(kitTableColumns('custom', undefined, ['swiss'])).toBeNull();
    // Data cached before stages carried their columns.
    expect(kitTableColumns('custom', { ...KIT, stages: { swiss: { ...KIT.stages.swiss, columns: undefined } } }, ['swiss'])).toBeNull();
  });

  it('keeps the generic table when no column a stage names can be shown (seed, rating, a custom metric)', () => {
    const onlyHidden: KitStandingsData = {
      ...KIT,
      stages: { pool: { key: 'pool', scoring: { win: 3, loss: 0, bye: 0 }, rank: [], columns: ['seed', 'rating', 'style_score'] } },
    };
    expect(kitTableColumns('custom', onlyHidden, ['pool'])).toBeNull();
  });

  it('reads a column value from a row, 0 for a KO tally the row does not carry', () => {
    const row = { points: 36, wins: 1, losses: 0, faints_dealt: 6 } as unknown as Standing;
    expect(kitTableValue(row, 'points')).toBe(36);
    expect(kitTableValue(row, 'faints_dealt')).toBe(6);
    expect(kitTableValue(row, 'faints_taken')).toBe(0);
  });
});
