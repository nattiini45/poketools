import type { Aggregate } from '@/types/game';

/**
 * Nine games, so eighteen team sheets (one per player per game) of six Pokémon each.
 * Bronzong is on every sheet, Houndoom on ten (the Winter Cup table: 10 teams in 9 games),
 * Clodsire on six; fillers rotate through the remaining slots.
 */
export const GAMES = 9;
export const TEAM_SHEETS = GAMES * 2;

const FILLERS = ['Garchomp', 'Corviknight', 'Rillaboom', 'Toxapex', 'Dragapult', 'Kingambit', 'Gholdengo', 'Great Tusk'];

export const SHEETS: readonly (readonly string[])[] = Array.from({ length: TEAM_SHEETS }, (_, sheet) => {
  const team = ['Bronzong'];
  if (sheet < 10) team.push('Houndoom');
  if (sheet < 6) team.push('Clodsire');
  for (let k = 0; team.length < 6; k++) {
    const filler = FILLERS[(sheet + k) % FILLERS.length];
    if (!team.includes(filler)) team.push(filler);
  }
  return team;
});

/** The aggregate rows the queue would write for SHEETS: one appearance per sheet a Pokémon is on. */
export function sheetAggregates(scope: Aggregate['scope_type'] = 'tournament'): Aggregate[] {
  const counts = new Map<string, number>();
  for (const sheet of SHEETS) for (const name of sheet) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].map(([pokemon_name, appearances], i) => ({
    id: `agg-${i}`, scope_type: scope, scope_id: scope === 'all_time' ? null : 'scope-1', pokemon_name,
    total_appearances: appearances, total_brought: appearances, total_led: Math.floor(appearances / 3),
    total_kos_dealt: appearances, total_koed: Math.floor(appearances / 2), total_wins: Math.ceil(appearances / 2),
    total_games: appearances, move_counts: { Protect: appearances }, last_updated: '2026-01-01T00:00:00Z',
  }));
}

export function aggregateOf(name: string, scope: Aggregate['scope_type'] = 'tournament'): Aggregate {
  const row = sheetAggregates(scope).find((agg) => agg.pokemon_name === name);
  if (!row) throw new Error(`no aggregate for ${name}`);
  return row;
}
