import { describe, expect, it } from 'vitest';
import { TEAM_SHEETS_PER_GAME, teamSheetPercent, teamSheetShare, teamSheetsInGames } from '../team-sheet-share';

describe('team-sheet share', () => {
  it('counts two team sheets per game', () => {
    expect(TEAM_SHEETS_PER_GAME).toBe(2);
    expect(teamSheetsInGames(9)).toBe(18);
    expect(teamSheetsInGames(0)).toBe(0);
  });

  it('divides a per-sheet counter by the sheets, not the games', () => {
    expect(teamSheetShare(18, 9)).toBe(1);
    expect(teamSheetPercent(10, 9)).toBeCloseTo(55.56, 2);
  });

  it('never exceeds 100% and is 0 without games', () => {
    expect(teamSheetShare(25, 9)).toBe(1);
    expect(teamSheetPercent(25, 9)).toBe(100);
    expect(teamSheetShare(3, 0)).toBe(0);
    expect(teamSheetShare(3, -1)).toBe(0);
  });
});
