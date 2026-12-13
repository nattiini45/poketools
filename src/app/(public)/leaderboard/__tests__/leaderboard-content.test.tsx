import { describe, expect, it } from 'vitest';
import { renderWithI18n } from '@/test/i18n';
import type { RatingLeaderboardEntry } from '@/types/rating';
import LeaderboardContent from '../LeaderboardContent';

function row(id: string, name: string, rating: number, rd: number, wins: number, losses: number, draws = 0): RatingLeaderboardEntry {
  return {
    id: `r-${id}`, player_id: id, rating, rd, volatility: 0.06, peak_rating: rating, peak_date: null,
    wins, losses, draws, last_match_at: null, player_name: name, player_avatar_url: null, signatures: [],
  };
}

/** The table row of one player, as rendered markup. */
function rowOf(html: string, name: string): string {
  const start = html.indexOf(`>${name}<`);
  expect(start).toBeGreaterThan(-1);
  const end = html.indexOf('</tr>', start);
  return html.slice(start, end);
}

describe('Global Ratings table', () => {
  const rows = [
    row('p1', 'Newcomer Nova', 1650, 60, 5, 3, 1),
    row('p2', 'Veteran Vale', 1650, 140, 14, 9, 1),
    row('p3', 'Edge Ember', 1520, 120, 6, 4),
  ];

  it('shows Provisional only for players with fewer than 10 rated games', () => {
    const html = renderWithI18n(<LeaderboardContent initialRows={rows} />);
    expect(rowOf(html, 'Newcomer Nova')).toContain('Provisional');
    expect(rowOf(html, 'Veteran Vale')).not.toContain('Provisional');
    expect(rowOf(html, 'Edge Ember')).not.toContain('Provisional');
  });

  it('explains under the table where signatures come from', () => {
    expect(renderWithI18n(<LeaderboardContent initialRows={rows} />)).toContain(
      'Signatures come from submitted replays: a Pokémon brought at least 10 times in replay games.'
    );
    expect(renderWithI18n(<LeaderboardContent initialRows={rows} />, { locale: 'de' })).toContain(
      'Signature-Pokémon kommen aus eingereichten Replays: ein Pokémon, das du in Replay-Spielen mindestens 10-mal eingesetzt hast.'
    );
  });
});
