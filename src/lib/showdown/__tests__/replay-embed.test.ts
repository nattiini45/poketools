import { describe, expect, it } from 'vitest';
import { replayEmbedSource, replayEmbedUrl, readReplayEmbedMessage } from '../replay-embed';

const ORIGIN = 'https://showdown.plc-toolkit.com';

describe('replayEmbedSource', () => {
  it('plays a game recorded from our Showdown server from its viewer URL or a legacy showdown:// value', () => {
    expect(replayEmbedSource(`${ORIGIN}/replay/battle-plcgen9ouv1-42`, ORIGIN)).toEqual({ kind: 'showdown', id: 'battle-plcgen9ouv1-42' });
    expect(replayEmbedSource('showdown://battle-plcgen9ouv1-42', ORIGIN)).toEqual({ kind: 'showdown', id: 'battle-plcgen9ouv1-42' });
  });

  it('plays a public replay.pokemonshowdown.com replay from its stored URL or bare id, with no data rewrite', () => {
    expect(replayEmbedSource('https://replay.pokemonshowdown.com/gen9ou-2729047757', ORIGIN)).toEqual({ kind: 'ps', id: 'gen9ou-2729047757' });
    expect(replayEmbedSource('http://replay.pokemonshowdown.com/smogtours-gen8bdspou-1001303/', ORIGIN)).toEqual({ kind: 'ps', id: 'smogtours-gen8bdspou-1001303' });
    expect(replayEmbedSource('replay.pokemonshowdown.com/gen8ou-2728999626?p2', ORIGIN)).toEqual({ kind: 'ps', id: 'gen8ou-2728999626' });
    expect(replayEmbedSource('https://replay.pokemonshowdown.com/gen7ou-2729065679.json', ORIGIN)).toEqual({ kind: 'ps', id: 'gen7ou-2729065679' });
    expect(replayEmbedSource('gen9ou-2729047757', ORIGIN)).toEqual({ kind: 'ps', id: 'gen9ou-2729047757' });
    expect(replayEmbedSource(' https://replay.pokemonshowdown.com/Gen9OU-2729047757 ', ORIGIN)).toEqual({ kind: 'ps', id: 'gen9ou-2729047757' });
  });

  it('marks a private PS replay, which is never loaded into the page', () => {
    expect(replayEmbedSource('https://replay.pokemonshowdown.com/gen9ou-2729047757-abcdefghijklmnopqrstuvwxyz012345pw', ORIGIN)).toEqual({ kind: 'private' });
    expect(replayEmbedSource('gen9ou-2729047757-abcdefpw', ORIGIN)).toEqual({ kind: 'private' });
  });

  it('has no embed for anything else', () => {
    expect(replayEmbedSource('', ORIGIN)).toBeNull();
    expect(replayEmbedSource(null, ORIGIN)).toBeNull();
    expect(replayEmbedSource('https://example.com/replay/gen9ou-1', ORIGIN)).toBeNull();
    expect(replayEmbedSource('https://replay.pokemonshowdown.com.evil.test/gen9ou-1', ORIGIN)).toBeNull();
    expect(replayEmbedSource('https://replay.pokemonshowdown.com/search?user=x', ORIGIN)).toBeNull();
    expect(replayEmbedSource('https://other.example/replay/battle-plcgen9ouv1-42', ORIGIN)).toBeNull();
    expect(replayEmbedSource(`${ORIGIN}/replay/../api/x`, ORIGIN)).toBeNull();
    expect(replayEmbedSource('javascript:alert(1)', ORIGIN)).toBeNull();
  });

  it('has no embed without a Showdown host, which serves the player', () => {
    expect(replayEmbedSource('https://replay.pokemonshowdown.com/gen9ou-2729047757', null)).toBeNull();
    expect(replayEmbedSource('showdown://battle-plcgen9ouv1-42', null)).toBeNull();
  });
});

describe('replayEmbedUrl', () => {
  it('opens the viewer in embed mode with the page theme', () => {
    expect(replayEmbedUrl({ kind: 'showdown', id: 'battle-plcgen9ouv1-42' }, 'dark', ORIGIN)).toBe(
      `${ORIGIN}/replay/battle-plcgen9ouv1-42?embed=1&theme=dark`,
    );
    expect(replayEmbedUrl({ kind: 'ps', id: 'gen9ou-2729047757' }, 'light', ORIGIN)).toBe(
      `${ORIGIN}/replay/ps/gen9ou-2729047757?embed=1&theme=light`,
    );
  });
});

describe('readReplayEmbedMessage', () => {
  it('reads the height and errors the viewer posts', () => {
    expect(readReplayEmbedMessage({ source: 'plc-replay', type: 'height', height: 447.6 })).toEqual({ type: 'height', height: 448 });
    expect(readReplayEmbedMessage({ source: 'plc-replay', type: 'error', reason: 'not_found' })).toEqual({ type: 'error', reason: 'not_found' });
  });

  it('ignores anything else', () => {
    expect(readReplayEmbedMessage(null)).toBeNull();
    expect(readReplayEmbedMessage('plc-replay')).toBeNull();
    expect(readReplayEmbedMessage({ source: 'other', type: 'height', height: 400 })).toBeNull();
    expect(readReplayEmbedMessage({ source: 'plc-replay', type: 'height', height: Number.NaN })).toBeNull();
    expect(readReplayEmbedMessage({ source: 'plc-replay', type: 'height', height: 50 })).toBeNull();
    expect(readReplayEmbedMessage({ source: 'plc-replay', type: 'height', height: 100000 })).toBeNull();
    expect(readReplayEmbedMessage({ source: 'plc-replay', type: 'error', reason: 'boom' })).toBeNull();
  });
});
