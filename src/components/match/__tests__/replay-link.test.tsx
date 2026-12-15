/**
 * A game recorded from our Showdown server once stored `showdown://<battleId>`, a link no browser opens.
 * The match components link such a game to the replay viewer on the Showdown host, or show no link at all.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithI18n } from '@/test/i18n';
import type { GameSummary } from '@/types/match';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

import GameList from '../GameList';
import GameDetailCard from '../GameDetailCard';

const VIEWER_URL = 'https://showdown.plc-toolkit.com/replay/battle-plcgen9ouv1-42';

function game(replayUrl: string): GameSummary {
  return { id: 'g1', game_number: 1, winner_id: 'p1', replay_url: replayUrl, source: 'ps_replay', stats_locked: false };
}

function card(replayUrl: string) {
  return renderWithI18n(
    <GameDetailCard game={game(replayUrl)} stats={[]} player1Id="p1" player2Id="p2" player1Name="Mara" player2Name="Cilan" />,
  );
}

function list(replayUrl: string) {
  return renderWithI18n(
    <GameList games={[game(replayUrl)]} player1Name="Mara" player2Name="Cilan" player1Id="p1" player2Id="p2" />,
  );
}

function showdownHost(url: string | null) {
  vi.stubEnv('NEXT_PUBLIC_ENABLE_SHOWDOWN', url ? 'true' : 'false');
  vi.stubEnv('NEXT_PUBLIC_SHOWDOWN_URL', url ?? '');
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe.each([
  ['GameDetailCard', card, 'View Replay ↗', 'aria-label="Open the replay in a new tab"'],
  ['GameList', list, 'Replay', '>Replay<'],
] as const)('%s replay link', (_name, render, label, viewerLinkMarker) => {
  it('links a stored showdown:// game to the replay viewer on the Showdown host', () => {
    showdownHost('https://showdown.plc-toolkit.com');
    const html = render('showdown://battle-plcgen9ouv1-42');
    expect(html).not.toContain('showdown://');
    expect(html).toContain(`href="${VIEWER_URL}"`);
    expect(html).toContain(viewerLinkMarker);
  });

  it('shows no replay link for a showdown:// game when no Showdown host is configured', () => {
    showdownHost(null);
    const html = render('showdown://battle-plcgen9ouv1-42');
    expect(html).not.toContain('showdown://');
    expect(html).not.toContain(`>${label}<`);
  });

  it('keeps the https replay link of a game ingested from Showdown', () => {
    showdownHost(null);
    expect(render(VIEWER_URL)).toContain(`href="${VIEWER_URL}"`);
  });
});
