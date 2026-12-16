import { createElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithI18n } from '@/test/i18n';

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children?: ReactNode }) => createElement('a', { href, ...props }, children),
}));

import ProfileHeader from '../ProfileHeader';
import type { ResolvedBackground } from '@/lib/backgrounds/preference';
import type { PublicPlayer } from '@/types/player';
import type { ProfileHeadlineStats } from '@/types/profile';

const PLAYER = { id: 'p1', name: 'Pebble Sample', avatar_url: null, ps_username: null, champions_username: null, joined_date: null } as unknown as PublicPlayer;
const HEADLINE: ProfileHeadlineStats = {
  total_matches: 2,
  total_wins: 1,
  total_losses: 1,
  win_rate: 50,
  total_kos_dealt: 3,
  unique_pokemon_used: 4,
  tournaments_entered: 1,
  tournaments_won: 0,
};
const HALFTONE: ResolvedBackground = { kind: 'halftone', isDefault: false, species: ['litten', 'froakie'], arrangement: 'peek', effects: ['rings'] };

const header = (background: ResolvedBackground | null, signatures: boolean = true) =>
  renderWithI18n(<ProfileHeader player={PLAYER} headline={HEADLINE} recentForm={[]} signatures={signatures ? [] : undefined} background={background} />);
const artCount = (html: string) => html.split('data-slot="background-art"').length - 1;

describe('ProfileHeader background', () => {
  it('keeps the plain two-column card without a background', () => {
    const html = header(null);
    expect(artCount(html)).toBe(0);
    expect(html).toContain('lg:grid-cols-[minmax(0,1fr)_minmax(0,27rem)]');
    expect(html).not.toContain('xl:grid-cols-');
  });

  it('draws nothing for the plain ground or Showdown art (that art shows in Showdown only)', () => {
    expect(artCount(header({ kind: 'off', isDefault: true }))).toBe(0);
    expect(artCount(header({ kind: 'native', isDefault: false, nativeArt: 'charizards' }))).toBe(0);
    expect(artCount(header({ kind: 'pattern', isDefault: true, species: [] }))).toBe(0);
  });

  it('covers the whole card on every width, behind the UI', () => {
    const html = header(HALFTONE);
    expect(artCount(html)).toBe(1);
    expect(html).toMatch(/data-slot="background-art" class="[^"]*absolute inset-0 -z-10/);
    expect(html).not.toContain('h-[168px]');
    expect(html).not.toContain('xl:grid-cols-');
    expect(html).toMatch(/<section class="[^"]*relative isolate/);
    expect(html.indexOf('data-slot="background-art"')).toBeLessThan(html.indexOf('Pebble Sample'));
  });

  it('marks the blocks that carry text, so heads stay off them', () => {
    expect(header(HALFTONE).split('data-bg-cover=""').length - 1).toBe(4);
    expect(header(null)).not.toContain('data-bg-cover');
  });

  it('puts the UI on see-through plates by default, and drops the solid signature side and the slash', () => {
    const html = header(HALFTONE);
    expect(html).toContain('bg-[color-mix(in_oklab,var(--surface)_55%,transparent)] backdrop-blur-[3px]');
    expect(html).toContain('[&amp;_.skew-plate-bg.bg-surface]:bg-[color-mix(in_oklab,var(--surface)_55%,transparent)]');
    expect(html).not.toContain('bg-accent-fill');
    expect(html).not.toContain('bg-elevated');
    expect(html).not.toContain('bg-[linear-gradient');
  });

  it('lays a theme-coloured scrim over the art instead of plates when asked', () => {
    const html = renderWithI18n(
      <ProfileHeader player={PLAYER} headline={HEADLINE} recentForm={[]} signatures={[]} background={HALFTONE} readability="scrim" />,
    );
    expect(html).toMatch(/aria-hidden="true" class="pointer-events-none absolute inset-0 -z-\[5\] bg-\[linear-gradient/);
    expect(html).not.toContain('backdrop-blur');
  });

  it('covers a card without the signature panel too', () => {
    const html = header({ kind: 'pattern', isDefault: true, species: ['gible'] }, false);
    expect(artCount(html)).toBe(1);
    expect(html).toMatch(/data-slot="background-art" class="[^"]*absolute inset-0/);
  });
});
