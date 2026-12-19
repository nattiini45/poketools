import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/i18n/server', async () => {
  const { createTranslator } = await import('@/i18n/core');
  return {
    getLocale: async () => 'en',
    getDataLocale: async () => 'en',
    getT: async (ns: Parameters<typeof createTranslator>[0]) => createTranslator(ns, 'en'),
  };
});
vi.mock('@/lib/auth/helpers', () => ({ getSession: vi.fn() }));
vi.mock('@/lib/cache/public-reads', () => ({ publicReads: {} }));
vi.mock('@/lib/cache/phase-public-reads', () => ({ phasePublicReads: {} }));
vi.mock('@/lib/league-phase/route-mode', () => ({ getPhaseRouteMode: vi.fn() }));
vi.mock('@/lib/supabase/queries/wiki-entity-notes', () => ({ getApprovedEntityNotes: vi.fn() }));
vi.mock('@/lib/stats/historical-statistics', () => ({ historicalCompetitionOptions: vi.fn(), readHistoricalUsage: vi.fn() }));

import { generateMetadata } from '../page';

/**
 * Next hands generateMetadata the decoded segment and the page the percent-encoded one
 * (observed on 16.4.6). /pokemon/Zygarde-10%25 threw "URI malformed" in generateMetadata.
 */
describe('/pokemon/[name] metadata', () => {
  it.each([
    ['decoded, as Next hands it to generateMetadata', 'Zygarde-10%'],
    ['still percent-encoded, as Next hands it to the page', 'Zygarde-10%25'],
  ])('titles the 10 percent Zygarde from the segment %s', async (_label, name) => {
    const meta = await generateMetadata({ params: Promise.resolve({ name }) });
    expect(meta.title).toBe('Zygarde-10%');
  });

  it.each(['Mr. Mime', 'Mr.%20Mime'])('titles Mr. Mime from %s', async (name) => {
    const meta = await generateMetadata({ params: Promise.resolve({ name }) });
    expect(meta.title).toBe('Mr. Mime');
  });
});
