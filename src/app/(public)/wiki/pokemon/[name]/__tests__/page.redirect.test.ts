import { redirect } from 'next/navigation';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PublicPage from '../page';
import BroadcastPage from '@/app/(broadcast)/broadcast/wiki/pokemon/[name]/page';

vi.mock('next/navigation', () => ({ redirect: vi.fn() }));

/**
 * Next hands a page the segment still percent-encoded (see `decodeRouteParam`), so encoding it
 * again sent /wiki/pokemon/Mr.%20Mime to /pokemon/Mr.%2520Mime, a 404 (issue #439).
 */
describe.each([
  ['/wiki/pokemon/[name]', PublicPage],
  ['/broadcast/wiki/pokemon/[name]', BroadcastPage],
])('%s redirect', (_route, Page) => {
  beforeEach(() => vi.mocked(redirect).mockClear());

  it.each([
    ['Pikachu', '/pokemon/Pikachu'],
    ['Mr.%20Mime', '/pokemon/Mr.%20Mime'],
    ['Zygarde-10%25', '/pokemon/Zygarde-10%25'],
    ['Flab%C3%A9b%C3%A9', '/pokemon/Flab%C3%A9b%C3%A9'],
  ])('sends the segment %s to %s', async (name, target) => {
    await Page({ params: Promise.resolve({ name }) });
    expect(redirect).toHaveBeenCalledExactlyOnceWith(target);
  });
});
