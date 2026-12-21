/** @vitest-environment jsdom */
/**
 * The replay player on match pages and in the replay library: a Watch button folds out the Showdown
 * viewer in embed mode for that game only. Nothing is framed before the click, one player is open at a
 * time, and a replay that can't play shows a calm fallback with the ↗ link instead of a broken frame.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withI18n } from '@/test/i18n';
import type { GameSummary } from '@/types/match';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

// jsdom has no Web Animations; the UI SDK collapsible waits on them while closing.
Element.prototype.getAnimations = () => [];

import GameDetailCard from '../GameDetailCard';
import GameList from '../GameList';
import { ReplayGroup } from '../replay/ReplayGroup';
import { REPLAY_PLAYER_TIMEOUT_MS } from '../replay/ReplayPlayer';
import { ReplayLibraryRowGroup, ReplayLibraryWatch } from '@/app/(public)/replays/ReplayLibraryRow';

const ORIGIN = 'https://showdown.plc-toolkit.com';
const PS_URL = 'https://replay.pokemonshowdown.com/gen8bdspou-1001303';
const VIEWER_URL = `${ORIGIN}/replay/battle-plcgen9ouv1-42`;

function game(id: string, n: number, replayUrl: string): GameSummary {
  return { id, game_number: n, winner_id: 'p1', replay_url: replayUrl, source: 'ps_replay', stats_locked: false };
}

function card(g: GameSummary) {
  return <GameDetailCard key={g.id} game={g} stats={[]} player1Id="p1" player2Id="p2" player1Name="Mara" player2Name="Cilan" defaultCollapsed />;
}

function showdownHost(url: string | null) {
  vi.stubEnv('NEXT_PUBLIC_ENABLE_SHOWDOWN', url ? 'true' : 'false');
  vi.stubEnv('NEXT_PUBLIC_SHOWDOWN_URL', url ?? '');
}

const RESULTS = 'No detailed stats available for this game.';

function gameHeader() {
  return document.querySelector('[aria-expanded][role="button"]') as HTMLElement;
}

function frames() {
  return document.querySelectorAll('iframe');
}

function post(frame: HTMLIFrameElement, data: unknown, origin = ORIGIN) {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data, origin, source: frame.contentWindow }));
  });
}

beforeEach(() => showdownHost(ORIGIN));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('GameDetailCard replay player', () => {
  it('frames nothing until Watch is pressed, then plays that game from turn 0 in embed mode', async () => {
    const user = userEvent.setup();
    render(withI18n(card(game('g1', 1, PS_URL))));
    expect(frames()).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Watch replay' }));

    const frame = screen.getByTitle('Replay of game 1') as HTMLIFrameElement;
    expect(frame.getAttribute('src')).toBe(`${ORIGIN}/replay/ps/gen8bdspou-1001303?embed=1&theme=light`);
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox');
    expect(screen.getByText('Starts at turn 0. The result shows only when you play it.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close replay' })).toBeTruthy();
  });

  it('keeps the ↗ link to the replay in a new tab', () => {
    render(withI18n(card(game('g1', 1, PS_URL))));
    const link = screen.getByRole('link', { name: 'Open the replay in a new tab' });
    expect(link.getAttribute('href')).toBe(PS_URL);
    expect(link.getAttribute('target')).toBe('_blank');
  });

  it('unfolds a folded card when Watch is pressed, and closes only the replay again', async () => {
    const user = userEvent.setup();
    render(withI18n(card(game('g1', 1, VIEWER_URL))));
    const header = gameHeader();
    expect(header.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText(RESULTS)).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Watch replay' }));
    expect(header.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTitle('Replay of game 1').getAttribute('src')).toBe(`${VIEWER_URL}?embed=1&theme=light`);
    expect(screen.getByText(RESULTS)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Close replay' }));
    expect(frames()).toHaveLength(0);
    expect(header.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(RESULTS)).toBeTruthy();
  });

  it('folds the open replay away with the results, and shows both again on unfold', async () => {
    const user = userEvent.setup();
    render(withI18n(card(game('g1', 1, PS_URL))));
    const header = gameHeader();
    await user.click(screen.getByRole('button', { name: 'Watch replay' }));
    expect(frames()).toHaveLength(1);

    await user.click(header);
    expect(header.getAttribute('aria-expanded')).toBe('false');
    await waitFor(() => expect(frames()).toHaveLength(0));
    expect(screen.queryByText(RESULTS)).toBeNull();
    expect(screen.queryByText('Starts at turn 0. The result shows only when you play it.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Watch replay' })).toBeTruthy();

    await user.click(header);
    expect(header.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTitle('Replay of game 1')).toBeTruthy();
    expect(screen.getByText(RESULTS)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close replay' })).toBeTruthy();
  });

  it('unfolds a card folded with its replay open when Watch is pressed, and plays it', async () => {
    const user = userEvent.setup();
    render(withI18n(card(game('g1', 1, PS_URL))));
    const header = gameHeader();
    await user.click(screen.getByRole('button', { name: 'Watch replay' }));
    await user.click(header);
    await waitFor(() => expect(frames()).toHaveLength(0));

    await user.click(screen.getByRole('button', { name: 'Watch replay' }));
    expect(header.getAttribute('aria-expanded')).toBe('true');
    expect(frames()).toHaveLength(1);
    expect(screen.getByText(RESULTS)).toBeTruthy();
  });

  it('unfolds with Watch from the keyboard', async () => {
    const user = userEvent.setup();
    render(withI18n(card(game('g1', 1, PS_URL))));
    screen.getByRole('button', { name: 'Watch replay' }).focus();
    await user.keyboard('{Enter}');
    expect(gameHeader().getAttribute('aria-expanded')).toBe('true');
    expect(frames()).toHaveLength(1);
  });

  it('closes the open player when another game is watched', async () => {
    const user = userEvent.setup();
    render(withI18n(<ReplayGroup>{[card(game('g1', 1, PS_URL)), card(game('g2', 2, VIEWER_URL))]}</ReplayGroup>));
    const [first, second] = screen.getAllByRole('button', { name: 'Watch replay' });

    await user.click(first);
    expect(screen.getByTitle('Replay of game 1')).toBeTruthy();
    await user.click(second);

    expect(frames()).toHaveLength(1);
    expect(screen.getByTitle('Replay of game 2')).toBeTruthy();
    expect(screen.queryByTitle('Replay of game 1')).toBeNull();
  });

  it('sizes the frame from the viewer, counting only messages from the Showdown origin and this frame', async () => {
    const user = userEvent.setup();
    render(withI18n(card(game('g1', 1, PS_URL))));
    await user.click(screen.getByRole('button', { name: 'Watch replay' }));
    const frame = screen.getByTitle('Replay of game 1') as HTMLIFrameElement;

    post(frame, { source: 'plc-replay', type: 'height', height: 512 }, 'https://evil.example');
    expect(frame.style.height).toBe('');
    act(() => {
      window.dispatchEvent(new MessageEvent('message', { data: { source: 'plc-replay', type: 'height', height: 512 }, origin: ORIGIN, source: window }));
    });
    expect(frame.style.height).toBe('');

    post(frame, { source: 'plc-replay', type: 'height', height: 512 });
    expect(frame.style.height).toBe('512px');
  });

  it('shows a calm fallback with the ↗ link when the viewer reports the replay missing', async () => {
    const user = userEvent.setup();
    render(withI18n(card(game('g1', 1, PS_URL))));
    await user.click(screen.getByRole('button', { name: 'Watch replay' }));
    post(screen.getByTitle('Replay of game 1') as HTMLIFrameElement, { source: 'plc-replay', type: 'error', reason: 'not_found' });

    expect(frames()).toHaveLength(0);
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('This replay isn’t available any more.');
    expect(within(status).getByRole('link', { name: 'Open on Showdown ↗' }).getAttribute('href')).toBe(PS_URL);
  });

  it('falls back when the viewer never answers', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(withI18n(card(game('g1', 1, PS_URL))));
    await user.click(screen.getByRole('button', { name: 'Watch replay' }));
    expect(frames()).toHaveLength(1);

    act(() => {
      vi.advanceTimersByTime(REPLAY_PLAYER_TIMEOUT_MS + 1);
    });
    expect(frames()).toHaveLength(0);
    expect(screen.getByRole('status').textContent).toContain('The replay couldn’t be loaded right now.');
  });

  it('never frames a private PS replay', async () => {
    const user = userEvent.setup();
    const privateUrl = 'https://replay.pokemonshowdown.com/gen9ou-2729047757-abcdefghijklmnopqrstuvwxyz012345pw';
    render(withI18n(card(game('g1', 1, privateUrl))));
    await user.click(screen.getByRole('button', { name: 'Watch replay' }));

    expect(frames()).toHaveLength(0);
    expect(screen.getByRole('status').textContent).toContain('This replay is private on Showdown');
  });

  it('shows no Watch button for a game without a replay, or without a Showdown host', () => {
    render(withI18n(card(game('g1', 1, ''))));
    expect(screen.queryByRole('button', { name: 'Watch replay' })).toBeNull();
    document.body.innerHTML = '';

    showdownHost(null);
    render(withI18n(card(game('g2', 2, PS_URL))));
    expect(screen.queryByRole('button', { name: 'Watch replay' })).toBeNull();
    expect(screen.getByRole('link', { name: 'View Replay ↗' }).getAttribute('href')).toBe(PS_URL);
  });

  it('labels the player in German', async () => {
    const user = userEvent.setup();
    render(withI18n(card(game('g1', 1, PS_URL)), { locale: 'de' }));
    await user.click(screen.getByRole('button', { name: 'Replay abspielen' }));
    expect(screen.getByTitle('Replay von Partie 1')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Replay schließen' })).toBeTruthy();
  });
});

describe('GameList replay player', () => {
  it('folds the player out under its row, one row at a time', async () => {
    const user = userEvent.setup();
    render(withI18n(<GameList games={[game('g1', 1, PS_URL), game('g2', 2, VIEWER_URL)]} player1Name="Mara" player2Name="Cilan" player1Id="p1" player2Id="p2" />));
    expect(frames()).toHaveLength(0);
    const [first, second] = screen.getAllByRole('button', { name: 'Watch' });

    await user.click(first);
    expect(screen.getByTitle('Replay of game 1')).toBeTruthy();
    await user.click(second);
    expect(frames()).toHaveLength(1);
    expect(screen.getByTitle('Replay of game 2')).toBeTruthy();
  });
});

describe('Replay library row', () => {
  function table(urls: string[]) {
    return (
      <table>
        <ReplayGroup>
          {urls.map((url, i) => (
            <ReplayLibraryRowGroup key={i} rowId={`row-${i}`} replayUrl={url} title={`Row ${i + 1}`} linkHref={url} rowClassName="row">
              <td>
                <a href="/match">Match page</a>
                <ReplayLibraryWatch replayUrl={url} />
              </td>
            </ReplayLibraryRowGroup>
          ))}
        </ReplayGroup>
      </table>
    );
  }

  it('folds the player out under a row when the row is clicked, one at a time', async () => {
    const user = userEvent.setup();
    render(withI18n(table([PS_URL, VIEWER_URL])));
    expect(frames()).toHaveLength(0);
    const rows = document.querySelectorAll('tr.row');

    await user.click(rows[0].querySelector('td')!);
    expect(screen.getByTitle('Row 1')).toBeTruthy();
    await user.click(screen.getAllByRole('button', { name: 'Watch' })[0]);

    expect(frames()).toHaveLength(1);
    expect(screen.getByTitle('Row 2').getAttribute('src')).toBe(`${VIEWER_URL}?embed=1&theme=light`);
  });

  it('opens only the clicked row when two games share a replay link', async () => {
    const user = userEvent.setup();
    render(withI18n(table([PS_URL, PS_URL])));

    await user.click(document.querySelectorAll('tr.row')[1].querySelector('td')!);

    expect(frames()).toHaveLength(1);
    expect(screen.getByTitle('Row 2')).toBeTruthy();
  });

  it('leaves the row closed when one of its links is clicked', () => {
    render(withI18n(table([PS_URL])));
    fireEvent.click(screen.getByRole('link', { name: 'Match page' }));
    expect(frames()).toHaveLength(0);
  });

  it('keeps a row without a playable replay a plain row', () => {
    render(withI18n(table(['https://example.com/not-a-replay'])));
    expect(screen.queryByRole('button', { name: 'Watch' })).toBeNull();
    fireEvent.click(document.querySelector('tr.row td')!);
    expect(frames()).toHaveLength(0);
  });
});

describe('keeping an opened player clear of the sticky nav', () => {
  const NAV_CLEARANCE = /\bscroll-mt-20\b/;
  let scrolled: Element[] = [];
  const realRect = Element.prototype.getBoundingClientRect;

  function placeEverythingAt(top: number) {
    Element.prototype.getBoundingClientRect = function () {
      return { top, bottom: top + 40, left: 0, right: 100, width: 100, height: 40, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
    };
  }

  beforeEach(() => {
    scrolled = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
  });
  afterEach(() => {
    Element.prototype.getBoundingClientRect = realRect;
  });

  function letPendingRevealRun() {
    return new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  }

  async function expectRevealOf(trigger: HTMLElement) {
    await letPendingRevealRun();
    expect(scrolled).toHaveLength(1);
    expect(scrolled[0].contains(trigger)).toBe(true);
    expect(scrolled[0].className).toMatch(NAV_CLEARANCE);
  }

  it('scrolls a game card back below the nav when the closing player above pushed it up', async () => {
    const user = userEvent.setup();
    render(withI18n(<ReplayGroup>{[card(game('g1', 1, PS_URL)), card(game('g2', 2, VIEWER_URL))]}</ReplayGroup>));
    const [first, second] = screen.getAllByRole('button', { name: 'Watch replay' });
    await user.click(first);
    await letPendingRevealRun();
    placeEverythingAt(-120);

    await user.click(second);

    await expectRevealOf(second);
  });

  it('scrolls a game list row back below the nav', async () => {
    const user = userEvent.setup();
    render(withI18n(<GameList games={[game('g1', 1, PS_URL), game('g2', 2, VIEWER_URL)]} player1Name="Mara" player2Name="Cilan" player1Id="p1" player2Id="p2" />));
    const [first, second] = screen.getAllByRole('button', { name: 'Watch' });
    await user.click(first);
    await letPendingRevealRun();
    placeEverythingAt(-120);

    await user.click(second);

    await expectRevealOf(second);
  });

  it('scrolls a library row back below the nav', async () => {
    const user = userEvent.setup();
    render(withI18n(
      <table>
        <ReplayGroup>
          {[PS_URL, VIEWER_URL].map((url, i) => (
            <ReplayLibraryRowGroup key={i} rowId={`row-${i}`} replayUrl={url} title={`Row ${i + 1}`} linkHref={url} rowClassName="row">
              <td><ReplayLibraryWatch replayUrl={url} /></td>
            </ReplayLibraryRowGroup>
          ))}
        </ReplayGroup>
      </table>,
    ));
    const [first, second] = screen.getAllByRole('button', { name: 'Watch' });
    await user.click(first);
    await letPendingRevealRun();
    placeEverythingAt(-120);

    await user.click(second);

    await expectRevealOf(second);
  });

  it('leaves the page where it is when the opened card is already in view', async () => {
    const user = userEvent.setup();
    placeEverythingAt(300);
    render(withI18n(<ReplayGroup>{[card(game('g1', 1, PS_URL))]}</ReplayGroup>));

    await user.click(screen.getByRole('button', { name: 'Watch replay' }));
    await letPendingRevealRun();

    expect(frames()).toHaveLength(1);
    expect(scrolled).toHaveLength(0);
  });
});
