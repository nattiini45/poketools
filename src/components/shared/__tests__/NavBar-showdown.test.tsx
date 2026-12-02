/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { withI18n } from '@/test/i18n';

vi.mock('next-auth/react', () => ({
  useSession: () => ({
    data: {
      user: { image: null },
      player: { playerId: 'p1', name: 'Test Player', avatarUrl: null, isAdmin: false, isCreator: false, isResourceAdmin: false },
    },
  }),
}));
vi.mock('next/navigation', () => ({ usePathname: () => '/leagues', useRouter: () => ({ push: () => {} }) }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: React.ReactNode } & Record<string, unknown>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('../DiscordLoginButton', () => ({ default: () => <span data-stub="auth" />, signOutAndClearCaches: () => {} }));
vi.mock('../PwaInstallPrompt', () => ({ default: () => null }));
vi.mock('../PlayerAvatar', () => ({ default: () => <span data-stub="avatar" /> }));
vi.mock('@/components/notifications/NotificationBell', () => ({ default: () => <span data-stub="bell" /> }));

import NavBar from '../NavBar';

describe('NavBar Showdown link (Step 1.9)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('hides the Showdown item when ENABLE_SHOWDOWN is off', async () => {
    vi.stubEnv('NEXT_PUBLIC_ENABLE_SHOWDOWN', 'false');
    vi.stubEnv('NEXT_PUBLIC_SHOWDOWN_URL', 'https://showdown.plc-toolkit.com');
    const user = userEvent.setup();
    render(withI18n(<NavBar />));

    await user.click(screen.getByRole('button', { name: 'More' }));
    expect(screen.queryByRole('link', { name: 'Showdown' })).toBeNull();
  });

  it('hides the Showdown item when NEXT_PUBLIC_SHOWDOWN_URL is unset', async () => {
    vi.stubEnv('NEXT_PUBLIC_ENABLE_SHOWDOWN', 'true');
    vi.stubEnv('NEXT_PUBLIC_SHOWDOWN_URL', '');
    const user = userEvent.setup();
    render(withI18n(<NavBar />));

    await user.click(screen.getByRole('button', { name: 'More' }));
    expect(screen.queryByRole('link', { name: 'Showdown' })).toBeNull();
  });

  it('renders the Showdown link opening in a new tab when both env vars are set (en & de)', async () => {
    vi.stubEnv('NEXT_PUBLIC_ENABLE_SHOWDOWN', 'true');
    vi.stubEnv('NEXT_PUBLIC_SHOWDOWN_URL', 'https://showdown.plc-toolkit.com/');
    const user = userEvent.setup();

    const { unmount } = render(withI18n(<NavBar />, { locale: 'en' }));
    await user.click(screen.getByRole('button', { name: 'More' }));
    const linkEn = screen.getByRole('link', { name: 'Showdown' });
    expect(linkEn.getAttribute('href')).toBe('https://showdown.plc-toolkit.com');
    expect(linkEn.getAttribute('target')).toBe('_blank');
    expect(linkEn.getAttribute('rel')).toContain('noopener');
    unmount();

    render(withI18n(<NavBar />, { locale: 'de' }));
    await user.click(screen.getByRole('button', { name: 'Mehr' }));
    const linkDe = screen.getByRole('link', { name: 'Showdown' });
    expect(linkDe.getAttribute('href')).toBe('https://showdown.plc-toolkit.com');
    expect(linkDe.getAttribute('target')).toBe('_blank');
  });
});
