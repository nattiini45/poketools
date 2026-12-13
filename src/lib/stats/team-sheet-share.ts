/**
 * Usage% is the share of team sheets in scope that carry a Pokémon.
 *
 * Aggregate counters (`total_appearances`, `total_led`, …) and the historical
 * pack's `appearances` count one per team sheet: each game adds one sheet per
 * player, in singles and doubles alike, whether or not the Pokémon was brought.
 * The scope totals (`get_total_games_in_scope`, the phase game total, the
 * historical `battleCount`) count games. A game therefore holds two sheets,
 * and dividing a sheet count by games would let a Pokémon on every team reach 200%.
 */
export const TEAM_SHEETS_PER_GAME = 2;

export function teamSheetsInGames(games: number): number {
  return games > 0 ? games * TEAM_SHEETS_PER_GAME : 0;
}

/**
 * Fraction (0–1) of the team sheets in `games` games that a per-sheet counter
 * covers. Capped at 1: a counter can only exceed the sheets when it includes a
 * game the total leaves out, and a share above every team is never shown.
 */
export function teamSheetShare(sheetCount: number, games: number): number {
  const sheets = teamSheetsInGames(games);
  return sheets > 0 ? Math.min(1, sheetCount / sheets) : 0;
}

/** `teamSheetShare` as a 0–100 percentage. */
export function teamSheetPercent(sheetCount: number, games: number): number {
  return teamSheetShare(sheetCount, games) * 100;
}
