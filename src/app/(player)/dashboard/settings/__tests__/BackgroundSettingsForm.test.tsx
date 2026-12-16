/** @vitest-environment jsdom */
/**
 * The settings "Background" card (docs/backgrounds.md): starts from the stored row or the default, offers the four
 * kinds and the halftone's options, and saves the whole choice through PUT /api/players/me/background.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { withI18n } from '@/test/i18n';
import BackgroundSettingsForm from '../BackgroundSettingsForm';
import type { BackgroundPreference } from '@/lib/backgrounds/preference';

/** jsdom has no Web Animations; UI SDK's radio indicator waits on them when it animates out. */
Element.prototype.getAnimations = () => [];
/** jsdom has no ResizeObserver; the preview canvas only needs it to exist. */
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const checked = (el: HTMLElement) => el.getAttribute('aria-checked') === 'true';
const disabled = (el: HTMLElement) => (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true' || el.hasAttribute('data-disabled');

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

function stubFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => handler(url, init));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function show(props: Partial<Parameters<typeof BackgroundSettingsForm>[0]> = {}, locale: 'en' | 'de' = 'en') {
  return render(
    withI18n(
      <BackgroundSettingsForm stored={null} readFailed={false} signatureSpecies={['litten', 'froakie']} speciesNames={{ litten: 'Litten', froakie: 'Froakie' }} {...props} />,
      { locale },
    ),
  );
}

const STORED: BackgroundPreference = {
  kind: 'halftone',
  nativeArt: null,
  source: 'pick',
  species: ['gible'],
  figureCount: 6,
  arrangement: 'cards',
  effects: ['rays'],
};

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_BACKGROUND_PLATES_URL', '');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('BackgroundSettingsForm', () => {
  it('starts a player with signatures on the signature pattern, marked as the default', () => {
    show();
    expect(checked(screen.getByRole('radio', { name: /Signature pattern/ }))).toBe(true);
    expect(screen.getByText('You are on the default. Save a choice to keep it.')).toBeTruthy();
    expect(screen.getByText('Shows all 2 of your signature Pokémon.')).toBeTruthy();
    expect(disabled(screen.getByRole('button', { name: 'Save background' }))).toBe(true);
  });

  it('previews the profile header at its real desktop and phone proportions', () => {
    const { container } = show();
    const arts = [...container.querySelectorAll<HTMLElement>('[data-slot="background-art"]')];
    expect(arts.map((el) => el.style.aspectRatio)).toEqual(['1368 / 326', '354 / 741']);
    expect(screen.getByText('Your profile on a computer')).toBeTruthy();
    expect(screen.getByText('On a phone')).toBeTruthy();
    expect(container.querySelectorAll('[data-bg-cover]').length).toBe(10);
  });

  it('starts a player without signatures on the plain ground', () => {
    show({ signatureSpecies: [], speciesNames: {} });
    expect(checked(screen.getByRole('radio', { name: /^Off/ }))).toBe(true);
  });

  it('saves a halftone from signatures with the default C arrangement and rings', async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch((_url, init) => json(200, { success: true, data: { stored: JSON.parse(String(init?.body)), resolved: { kind: 'off', isDefault: false } } }));
    show();
    await user.click(screen.getByRole('radio', { name: /^Halftone/ }));
    expect(checked(screen.getByRole('radio', { name: /C · Edge peeks/ }))).toBe(true);
    expect(checked(screen.getByRole('checkbox', { name: 'Rings' }))).toBe(true);
    expect(checked(screen.getByRole('radio', { name: '2' }))).toBe(true);
    await user.click(screen.getByRole('radio', { name: '1' }));
    await user.click(screen.getByRole('checkbox', { name: 'Rays' }));
    await user.click(screen.getByRole('button', { name: 'Save background' }));

    await waitFor(() => expect(screen.getByText('Background saved.')).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/players/me/background');
    expect(init?.method).toBe('PUT');
    expect(JSON.parse(String(init?.body))).toEqual({
      kind: 'halftone',
      nativeArt: null,
      source: 'signatures',
      species: [],
      figureCount: 1,
      arrangement: 'peek',
      effects: ['rays', 'rings'],
    });
    expect(screen.queryByText('You are on the default. Save a choice to keep it.')).toBeNull();
    expect(disabled(screen.getByRole('button', { name: 'Save background' }))).toBe(true);
  });

  it('switches a player without signatures to picking, and refuses to save an empty pick', async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch(() => json(200, { success: true, data: [] }));
    show({ signatureSpecies: [], speciesNames: {} });
    await user.click(screen.getByRole('radio', { name: /^Halftone/ }));
    expect(checked(screen.getByRole('radio', { name: 'Pick freely' }))).toBe(true);
    expect(disabled(screen.getByRole('radio', { name: 'My signatures' }))).toBe(true);
    expect(screen.getByText(/You have no signature Pokémon yet/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save background' }));
    expect(screen.getByText('Pick at least one Pokémon.')).toBeTruthy();
    expect(fetchMock.mock.calls.filter(([u]) => String(u).startsWith('/api/players/me/background'))).toHaveLength(0);
  });

  it('shows stored picks as removable chips and restores the stored row after a removal is discarded', async () => {
    const user = userEvent.setup();
    show({ stored: STORED, speciesNames: { gible: 'Gible' } });
    expect(checked(screen.getByRole('radio', { name: /B · Slanted cards/ }))).toBe(true);
    expect(checked(screen.getByRole('checkbox', { name: 'Rays' }))).toBe(true);
    expect(checked(screen.getByRole('checkbox', { name: 'Rings' }))).toBe(false);
    expect(screen.getByText('Pokémon (1 of 6)')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Remove Gible' }));
    expect(screen.getByText('Pokémon (0 of 6)')).toBeTruthy();
    expect(disabled(screen.getByRole('button', { name: 'Save background' }))).toBe(false);
  });

  it('picks the first Showdown artwork and says it shows in Showdown only', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('radio', { name: /^Showdown art/ }));
    expect(checked(screen.getByRole('radio', { name: 'Horizon' }))).toBe(true);
    expect(screen.getByText('Showdown’s art shows in Showdown only.')).toBeTruthy();
  });

  it('renders an API error in the viewer’s language', async () => {
    const user = userEvent.setup();
    stubFetch(() => json(400, { success: false, error: 'Unknown Pokémon: missingno.', code: 'background_species_unknown', params: { species: 'missingno' } }));
    show({ stored: STORED, speciesNames: { gible: 'Gible' } }, 'de');
    await user.click(screen.getByRole('radio', { name: /A · Team-Poster/ }));
    await user.click(screen.getByRole('button', { name: 'Hintergrund speichern' }));
    await waitFor(() => expect(screen.getByText('Unbekanntes Pokémon: missingno.')).toBeTruthy());
    expect(checked(screen.getByRole('radio', { name: /A · Team-Poster/ }))).toBe(true);
  });

  it('discloses a failed read', () => {
    show({ readFailed: true });
    expect(screen.getByText(/Your saved background could not be loaded/)).toBeTruthy();
  });

  it('marks picked Pokémon without art and keeps them in the choice', async () => {
    vi.stubEnv('NEXT_PUBLIC_BACKGROUND_PLATES_URL', '/plates-test');
    const manifest = {
      version: 1,
      kind: '3d',
      generatedAt: '2026-12-16T00:00:00.000Z',
      plates: [{ id: 'gible', species: 'Gible', dexId: 443, form: 'regular', types: ['Dragon', 'Ground'], file: 'regular/443.webp', width: 10, height: 10, focus: { x: 5, y: 3 } }],
    };
    const fetchMock = stubFetch((url) => (url === '/plates-test/plates.v1.json' ? json(200, manifest) : json(404, {})));
    show({ stored: { ...STORED, species: ['gible', 'pikachu'] }, speciesNames: { gible: 'Gible', pikachu: 'Pikachu' } });

    await waitFor(() => expect(screen.getByText('Art coming soon for Pikachu. They show once it lands; the rest show now.')).toBeTruthy());
    const marks = screen.getAllByText('Art coming soon');
    expect(marks).toHaveLength(1);
    expect(marks[0].parentElement?.textContent).toContain('Pikachu');
    expect(screen.getByText('Pokémon (2 of 6)')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith('/plates-test/plates.v1.json');
  });
});
