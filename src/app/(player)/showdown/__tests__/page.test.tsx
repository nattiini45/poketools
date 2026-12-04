import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionPlayer } from '@/types/auth';

const mockNotFound = vi.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});
const mockGetLiveSessionPlayer = vi.fn<() => Promise<SessionPlayer | null>>();

vi.mock('next/navigation', () => ({
  notFound: () => mockNotFound(),
}));

vi.mock('@/lib/auth/helpers', () => ({
  getLiveSessionPlayer: () => mockGetLiveSessionPlayer(),
}));

vi.mock('@/i18n/server', async () => {
  const { createTranslator } = await import('@/i18n/core');
  return {
    getT: async <M extends Record<string, unknown>>(ns: { en: M; de: M; id: string }) =>
      createTranslator(ns as never, 'en'),
  };
});

import ShowdownPage from '../page';

const originalEnv = { ...process.env };

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NEXT_PUBLIC_ENABLE_SHOWDOWN = 'true';
  process.env.NEXT_PUBLIC_SHOWDOWN_URL = 'https://showdown.plc-toolkit.com';
  mockGetLiveSessionPlayer.mockResolvedValue({
    playerId: 'p1',
    name: 'Red',
    isAdmin: false,
    isResourceAdmin: false,
    isCreator: false,
    psUsername: 'Red_Champion',
    championsUsername: '',
    avatarUrl: null,
    status: 'active',
  });
});

afterEach(() => {
  process.env = { ...originalEnv };
});

describe('/showdown page', () => {
  it('calls notFound() when ENABLE_SHOWDOWN or NEXT_PUBLIC_SHOWDOWN_URL is unset', async () => {
    delete process.env.NEXT_PUBLIC_SHOWDOWN_URL;
    await expect(ShowdownPage()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mockNotFound).toHaveBeenCalledTimes(1);

    process.env.NEXT_PUBLIC_SHOWDOWN_URL = 'https://showdown.plc-toolkit.com';
    process.env.NEXT_PUBLIC_ENABLE_SHOWDOWN = 'false';
    await expect(ShowdownPage()).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('renders the full-height iframe, Open in new tab link, Source link, and linked username badge', async () => {
    const element = await ShowdownPage();
    const html = renderToStaticMarkup(element);

    expect(html).toContain('<iframe');
    expect(html).toContain('src="https://showdown.plc-toolkit.com"');
    expect(html).toContain('Open in new tab');
    expect(html).toContain('https://github.com/nattiini45/pokemon-showdown-client');
    expect(html).toContain('Signed in as Red_Champion');
    expect(html).not.toContain('Link your Showdown username');
  });

  it('renders a settings prompt when the signed-in player has no psUsername yet', async () => {
    mockGetLiveSessionPlayer.mockResolvedValue({
      playerId: 'p2',
      name: 'Blue',
      isAdmin: false,
      isResourceAdmin: false,
      isCreator: false,
      psUsername: '',
      championsUsername: '',
      avatarUrl: null,
      status: 'active',
    });

    const element = await ShowdownPage();
    const html = renderToStaticMarkup(element);

    expect(html).toContain('Link your Showdown username');
    expect(html).toContain('/dashboard/settings');
    expect(html).toContain('<iframe');
  });
});
