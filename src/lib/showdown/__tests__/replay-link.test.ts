import { afterEach, describe, expect, it, vi } from 'vitest';
import { isShowdownBattleId, replayLinkHref, showdownReplayViewerUrl } from '../replay-link';

const ORIGIN = 'https://showdown.plc-toolkit.com';

describe('isShowdownBattleId', () => {
  it('accepts Showdown battle room ids', () => {
    expect(isShowdownBattleId('battle-plcgen9ouv1-42')).toBe(true);
    expect(isShowdownBattleId('battle-plcevoligas1-7-abc123pw')).toBe(true);
  });

  it('refuses anything that could leave the replay path', () => {
    expect(isShowdownBattleId('')).toBe(false);
    expect(isShowdownBattleId('battle')).toBe(false);
    expect(isShowdownBattleId('../api/showdown/staff')).toBe(false);
    expect(isShowdownBattleId('battle-plc/../x-1')).toBe(false);
    expect(isShowdownBattleId('Battle-PLC-1')).toBe(false);
    expect(isShowdownBattleId(`battle-${'a'.repeat(200)}-1`)).toBe(false);
  });
});

describe('showdownReplayViewerUrl', () => {
  it('points at the replay viewer on the Showdown host', () => {
    expect(showdownReplayViewerUrl('battle-plcgen9ouv1-42', ORIGIN)).toBe(
      'https://showdown.plc-toolkit.com/replay/battle-plcgen9ouv1-42',
    );
  });

  it('is null without a Showdown host or for an invalid battle id', () => {
    expect(showdownReplayViewerUrl('battle-plcgen9ouv1-42', null)).toBeNull();
    expect(showdownReplayViewerUrl('../secret', ORIGIN)).toBeNull();
  });
});

describe('replayLinkHref', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('turns a stored showdown:// reference into the replay viewer URL', () => {
    expect(replayLinkHref('showdown://battle-plcgen9ouv1-42', ORIGIN)).toBe(
      'https://showdown.plc-toolkit.com/replay/battle-plcgen9ouv1-42',
    );
  });

  it('never returns a showdown:// link: no Showdown host means no link', () => {
    expect(replayLinkHref('showdown://battle-plcgen9ouv1-42', null)).toBeNull();
    expect(replayLinkHref('showdown://../../evil', ORIGIN)).toBeNull();
  });

  it('reads the Showdown host from NEXT_PUBLIC_ENABLE_SHOWDOWN and NEXT_PUBLIC_SHOWDOWN_URL by default', () => {
    vi.stubEnv('NEXT_PUBLIC_ENABLE_SHOWDOWN', 'true');
    vi.stubEnv('NEXT_PUBLIC_SHOWDOWN_URL', ORIGIN);
    expect(replayLinkHref('showdown://battle-plcgen9ouv1-42')).toBe(
      'https://showdown.plc-toolkit.com/replay/battle-plcgen9ouv1-42',
    );
    vi.stubEnv('NEXT_PUBLIC_ENABLE_SHOWDOWN', 'false');
    expect(replayLinkHref('showdown://battle-plcgen9ouv1-42')).toBeNull();
  });

  it('keeps http(s) replay links as they are', () => {
    expect(replayLinkHref('https://replay.pokemonshowdown.com/gen9ou-1', ORIGIN)).toBe(
      'https://replay.pokemonshowdown.com/gen9ou-1',
    );
    expect(replayLinkHref('https://showdown.plc-toolkit.com/replay/battle-plcgen9ouv1-42', null)).toBe(
      'https://showdown.plc-toolkit.com/replay/battle-plcgen9ouv1-42',
    );
  });

  it('links a bare Showdown replay id to replay.pokemonshowdown.com', () => {
    expect(replayLinkHref('gen9ou-2255712345', ORIGIN)).toBe('https://replay.pokemonshowdown.com/gen9ou-2255712345');
  });

  it('renders no link for empty, unknown or script URLs', () => {
    expect(replayLinkHref('', ORIGIN)).toBeNull();
    expect(replayLinkHref(null, ORIGIN)).toBeNull();
    expect(replayLinkHref(undefined, ORIGIN)).toBeNull();
    expect(replayLinkHref('javascript:alert(1)', ORIGIN)).toBeNull();
    expect(replayLinkHref('ftp://example.com/x', ORIGIN)).toBeNull();
    expect(replayLinkHref('just some text', ORIGIN)).toBeNull();
  });
});
