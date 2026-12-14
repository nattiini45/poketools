/** @vitest-environment jsdom */
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { withI18n } from '@/test/i18n';
import { comparisonPokemon, superEffectiveStabs, type SeasonRosterComparison } from '@/lib/team-comparison';
import MatchRosterComparison from '../MatchRosterComparison';

beforeAll(() => {
  Element.prototype.getAnimations = () => [];
});

afterEach(() => vi.unstubAllGlobals());

const first = comparisonPokemon(['Charmeleon']);
const second = comparisonPokemon(['Wartortle']);
const data: SeasonRosterComparison = {
  first: { hidden: false, pokemon: first },
  second: { hidden: false, pokemon: second },
  firstHits: superEffectiveStabs(first, second),
  secondHits: superEffectiveStabs(second, first),
};
const HREF = '/api/seasons/league/roster-comparison?player_1_id=one&player_2_id=two';

function ok(body: unknown) {
  return { ok: true, json: async () => body };
}

it('reads nothing until a viewer opens it, then shows both named rosters and both directions', async () => {
  const fetcher = vi.fn().mockResolvedValue(ok({ success: true, data }));
  vi.stubGlobal('fetch', fetcher);
  const user = userEvent.setup();
  render(withI18n(<MatchRosterComparison href={HREF} firstName="Aria" secondName="Cleo" />));
  expect(screen.getByRole('heading', { name: 'Compare rosters' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Aria’s roster' })).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();

  await user.click(screen.getByRole('button', { name: 'Show rosters' }));
  expect(await screen.findByRole('heading', { name: 'Aria’s roster' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Cleo’s roster' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Cleo’s super-effective STAB hits' })).toBeTruthy();
  expect(screen.getByText('Wartortle → Charmeleon: Water ×2')).toBeTruthy();
  expect(screen.getByText('No super-effective STAB hits.')).toBeTruthy();
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(HREF, expect.objectContaining({ signal: expect.any(AbortSignal) }));

  await user.click(screen.getByRole('button', { name: 'Hide rosters' }));
  await user.click(screen.getByRole('button', { name: 'Show rosters' }));
  expect(await screen.findByRole('heading', { name: 'Aria’s roster' })).toBeTruthy();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('renders German copy', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(ok({ success: true, data })));
  const user = userEvent.setup();
  render(withI18n(<MatchRosterComparison href={HREF} firstName="Aria" secondName="Cleo" />, { locale: 'de' }));
  await user.click(screen.getByRole('button', { name: 'Kader anzeigen' }));
  expect(await screen.findByRole('heading', { name: 'Kader von Aria' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Sehr effektive STAB-Treffer von Cleo' })).toBeTruthy();
});

it('says when a seat has no roster yet and lists no coverage', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(ok({ success: true, data: { ...data, second: { hidden: false, pokemon: [] }, firstHits: [], secondHits: [] } })));
  const user = userEvent.setup();
  render(withI18n(<MatchRosterComparison href={HREF} firstName="Aria" secondName="Cleo" />));
  await user.click(screen.getByRole('button', { name: 'Show rosters' }));
  expect(await screen.findByText('No current roster registered.')).toBeTruthy();
  expect(screen.getAllByText('Coverage is unavailable while a roster is hidden or empty.')).toHaveLength(2);
});

it('shows a refused read by its code and retries on request', async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(ok({ success: false, error: 'This league has no rosters to compare', code: 'roster_comparison_unsupported' }))
    .mockResolvedValueOnce(ok({ success: true, data }));
  vi.stubGlobal('fetch', fetcher);
  const user = userEvent.setup();
  render(withI18n(<MatchRosterComparison href={HREF} firstName="Aria" secondName="Cleo" />));
  await user.click(screen.getByRole('button', { name: 'Show rosters' }));
  expect((await screen.findByRole('alert')).textContent).toContain('This league has no rosters to compare');
  await user.click(screen.getByRole('button', { name: 'Retry comparison' }));
  expect(await screen.findByRole('heading', { name: 'Aria’s roster' })).toBeTruthy();
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('renders a refused read in the viewer’s language from the seasons error catalog', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(ok({
    success: false, error: 'Player p-2 is not a participant of this league', code: 'roster_comparison_not_participant', params: { player_id: 'p-2' },
  })));
  const user = userEvent.setup();
  render(withI18n(<MatchRosterComparison href={HREF} firstName="Aria" secondName="Cleo" />, { locale: 'de' }));
  await user.click(screen.getByRole('button', { name: 'Kader anzeigen' }));
  expect((await screen.findByRole('alert')).textContent).toContain('Spieler p-2 nimmt nicht an dieser Liga teil.');
});
