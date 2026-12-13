import { describe, expect, it } from 'vitest';
import { aggregatesToUsageRows } from '../usage-rows';
import { combinePokemonUsage } from '../combined-statistics';
import { pokemonDetailStats } from '../pokemon-detail';
import { GAMES, SHEETS, TEAM_SHEETS, aggregateOf, sheetAggregates } from './fixtures/team-sheets';

const byName = <T extends { pokemon_name: string }>(rows: readonly T[], name: string) => {
  const row = rows.find((entry) => entry.pokemon_name === name);
  if (!row) throw new Error(`no row for ${name}`);
  return row;
};

describe('usage% is the share of team sheets in scope', () => {
  it('fixture: 18 sheets of six Pokémon, Bronzong on all of them', () => {
    expect(SHEETS).toHaveLength(TEAM_SHEETS);
    for (const sheet of SHEETS) expect(new Set(sheet).size).toBe(6);
    expect(aggregateOf('Bronzong').total_appearances).toBe(TEAM_SHEETS);
  });

  it('aggregatesToUsageRows: a Pokémon on every team is 100%, never 200%', () => {
    const rows = aggregatesToUsageRows(sheetAggregates(), GAMES);
    expect(byName(rows, 'Bronzong').usage_percent).toBeCloseTo(100);
    expect(byName(rows, 'Houndoom').usage_percent).toBeCloseTo(55.6, 1);
    expect(byName(rows, 'Clodsire').usage_percent).toBeCloseTo(33.3, 1);
    for (const row of rows) expect(row.usage_percent).toBeLessThanOrEqual(100);
    expect(rows.reduce((sum, row) => sum + row.usage_percent, 0)).toBeCloseTo(600);
  });

  it('combinePokemonUsage: live plus historical battles keep the same team-sheet denominator', () => {
    const rows = combinePokemonUsage(sheetAggregates('all_time'), GAMES, {
      battleCount: 1, coverage: [],
      pokemon: [{ pokemonName: 'Bronzong', appearances: 2, wins: 1, kos: 0 }],
    });
    expect(byName(rows, 'Bronzong').usage_percent).toBeCloseTo(100);
    expect(byName(rows, 'Houndoom').usage_percent).toBeCloseTo(50);
    for (const row of rows) expect(row.usage_percent ?? 0).toBeLessThanOrEqual(100);
  });

  it('pokemonDetailStats: the detail usage rate uses the same denominator, live and combined', () => {
    const absent = { state: 'absent' as const, coverage: [] };
    expect(pokemonDetailStats('Bronzong', aggregateOf('Bronzong'), GAMES, null, absent).usage_percent).toBeCloseTo(100);
    expect(pokemonDetailStats('Houndoom', aggregateOf('Houndoom'), GAMES, null, absent).usage_percent).toBeCloseTo(55.6, 1);
    const combined = pokemonDetailStats('Bronzong', aggregateOf('Bronzong'), GAMES,
      { battleCount: 1, coverage: [], pokemon: [{ pokemonName: 'Bronzong', appearances: 2, wins: 1, kos: 0 }] }, absent);
    expect(combined.usage_percent).toBeCloseTo(100);
  });

  it('move usage stays per Pokémon used, not per team sheet', () => {
    const stats = pokemonDetailStats('Bronzong', aggregateOf('Bronzong'), GAMES, null, { state: 'absent', coverage: [] });
    expect(stats.moves).toEqual([{ name: 'Protect', count: TEAM_SHEETS, usage_percent: 100 }]);
  });
});
