/**
 * The Swiss table of a phase page (`SwissStandings`). A kit stage that defines its own columns shows exactly those, in
 * the order the server ranked the rows (the stage's chain), with no Buchholz column unless the spec names it. Without
 * spec columns the table keeps its generic columns. Rendered through react-dom/server (vitest 'node' env).
 */
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import SwissStandings from '../SwissStandings';
import type { KitStanding } from '@/lib/format-engine/standings';

function row(id: string, name: string, fields: Partial<KitStanding>): KitStanding {
  return {
    player_id: id,
    player_name: name,
    player_avatar_url: null,
    gym_type: null,
    wins: 0,
    losses: 0,
    draws: 0,
    points: 0,
    buchholz: 0,
    games_played: 0,
    kill_differential: 0,
    eliminated: false,
    rank: 0,
    faints_dealt: 0,
    faints_taken: 0,
    forfeit_wins: 0,
    forfeit_losses: 0,
    needs_decision_match: false,
    tie_group: null,
    ...fields,
  };
}

// Tied on points: the stage's chain ends in a decision match, so the server's order (seed, then id) stands. A Buchholz
// sort would put Tamsin first (her opponent scored more).
const ROWS = [
  row('p-1', 'Orrin Vale', { rank: 1, points: 40, wins: 1, losses: 1, faints_dealt: 6, buchholz: 36 }),
  row('p-2', 'Tamsin Holt', { rank: 2, points: 40, wins: 1, losses: 1, faints_dealt: 4, buchholz: 70 }),
];

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const headers = (html: string) =>
  [...html.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map(([, cell]) => text(cell));

describe('SwissStandings with spec columns', () => {
  it('shows only the spec columns, no Buchholz', () => {
    const html = renderToStaticMarkup(<SwissStandings standings={ROWS} columns={['points', 'wins', 'losses', 'faints_dealt']} />);
    expect(headers(html)).toEqual(['#', 'Player', 'Pts', 'W', 'L', 'KOs']);
    expect(html).not.toContain('Buchholz');
    expect(html).not.toContain('>70<');
  });

  it('keeps the order the stage chain ranked, never re-sorting by points', () => {
    // A chain that ranks wins before points: the row with fewer points stays first.
    const byWins = [
      row('p-3', 'Wren Calloway', { rank: 1, points: 40, wins: 2 }),
      row('p-4', 'Yara Penhallow', { rank: 2, points: 50, wins: 1 }),
    ];
    const html = renderToStaticMarkup(<SwissStandings standings={byWins} columns={['wins', 'points']} />);
    expect(html.indexOf('Wren Calloway')).toBeLessThan(html.indexOf('Yara Penhallow'));
  });
});
