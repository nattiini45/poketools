import { afterEach, describe, expect, it, vi } from 'vitest';
import { getShowdownPublicUrl, normalizeShowdownUrl } from '../public-url';

describe('normalizeShowdownUrl', () => {
  it('accepts valid https and http origins and strips paths or trailing slashes', () => {
    expect(normalizeShowdownUrl('https://showdown.plc-toolkit.com/')).toBe('https://showdown.plc-toolkit.com');
    expect(normalizeShowdownUrl('  https://showdown.plc-toolkit.com/lobby  ')).toBe('https://showdown.plc-toolkit.com');
    expect(normalizeShowdownUrl('http://127.0.0.1:8080/')).toBe('http://127.0.0.1:8080');
  });

  it('rejects empty, malformed, or non-http(s) URLs', () => {
    expect(normalizeShowdownUrl(undefined)).toBeNull();
    expect(normalizeShowdownUrl('')).toBeNull();
    expect(normalizeShowdownUrl('   ')).toBeNull();
    expect(normalizeShowdownUrl('not-a-url')).toBeNull();
    expect(normalizeShowdownUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeShowdownUrl('ftp://showdown.example.com')).toBeNull();
  });
});

describe('getShowdownPublicUrl', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns null unless both flag and valid URL are set', () => {
    expect(getShowdownPublicUrl(false, 'https://showdown.plc-toolkit.com')).toBeNull();
    expect(getShowdownPublicUrl(true, '')).toBeNull();
    expect(getShowdownPublicUrl(true, undefined)).toBeNull();
    expect(getShowdownPublicUrl(true, 'javascript:void(0)')).toBeNull();
  });

  it('returns the normalized origin when both flag and URL are set', () => {
    expect(getShowdownPublicUrl(true, 'https://showdown.plc-toolkit.com/')).toBe('https://showdown.plc-toolkit.com');
  });

  it('reads defaults from NEXT_PUBLIC_ENABLE_SHOWDOWN and NEXT_PUBLIC_SHOWDOWN_URL', () => {
    vi.stubEnv('NEXT_PUBLIC_ENABLE_SHOWDOWN', 'false');
    vi.stubEnv('NEXT_PUBLIC_SHOWDOWN_URL', 'https://showdown.plc-toolkit.com');
    expect(getShowdownPublicUrl()).toBeNull();

    vi.stubEnv('NEXT_PUBLIC_ENABLE_SHOWDOWN', 'true');
    expect(getShowdownPublicUrl()).toBe('https://showdown.plc-toolkit.com');
  });
});
