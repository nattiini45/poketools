/**
 * Client-safe sources for the replay player on match pages and the replay library.
 *
 * The player is the client fork's replay viewer in embed mode (`?embed=1`), served by our Showdown
 * host. It plays a game recorded from our server (`/replay/<battleId>`, log from PokéTools) and a
 * public replay.pokemonshowdown.com replay (`/replay/ps/<replayId>`, the viewer reads the PS JSON).
 * The source is derived from the stored `replay_url` at render time, so no stored row changes.
 * Private PS replays (`-<password>pw`) are never loaded into the page.
 */
import { normalizeReplayUrlOrId } from '@/lib/pkmn/replay-reference';
import { isShowdownBattleId } from './replay-link';

export type ReplayEmbedSource =
  | { kind: 'showdown'; id: string }
  | { kind: 'ps'; id: string }
  | { kind: 'private' };

export type ReplayEmbedTheme = 'light' | 'dark';

export type ReplayEmbedErrorReason = 'invalid' | 'not_found' | 'unavailable';

export type ReplayEmbedMessage =
  | { type: 'height'; height: number }
  | { type: 'error'; reason: ReplayEmbedErrorReason };

const SHOWDOWN_REPLAY_SCHEME = 'showdown://';
const PS_REPLAY_HOST = 'replay.pokemonshowdown.com';
/** The ids the viewer accepts under `/replay/ps/` (client fork `plc-replay.ts`): `[server-]format-number`. */
const PS_PUBLIC_REPLAY_ID = /^(?:[a-z0-9]+-)?[a-z0-9]+-[0-9]{1,15}$/;
const PS_PRIVATE_REPLAY_ID = /^(?:[a-z0-9]+-)+[0-9]+-[a-z0-9]+pw$/;
const PS_REPLAY_ID_MAX_LENGTH = 100;
const MIN_HEIGHT = 100;
const MAX_HEIGHT = 4000;
const ERROR_REASONS: ReadonlySet<string> = new Set<ReplayEmbedErrorReason>(['invalid', 'not_found', 'unavailable']);

function psReplayId(value: string): string | null {
  const bare = !value.includes('/') && !value.includes(':');
  if (!bare) {
    let parsed: URL;
    try {
      parsed = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    } catch {
      return null;
    }
    if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.hostname.toLowerCase() !== PS_REPLAY_HOST) {
      return null;
    }
  }
  const id = normalizeReplayUrlOrId(value).toLowerCase();
  return id.length <= PS_REPLAY_ID_MAX_LENGTH ? id : null;
}

/** What the player can play for a stored `replay_url`, or null when it has no embed (the ↗ link stays). */
export function replayEmbedSource(
  replayUrl: string | null | undefined,
  showdownOrigin: string | null,
): ReplayEmbedSource | null {
  const value = (replayUrl ?? '').trim();
  if (!value || !showdownOrigin) return null;
  if (value.startsWith(SHOWDOWN_REPLAY_SCHEME)) {
    const id = value.slice(SHOWDOWN_REPLAY_SCHEME.length);
    return isShowdownBattleId(id) ? { kind: 'showdown', id } : null;
  }
  const viewerPrefix = `${showdownOrigin}/replay/`;
  if (value.startsWith(viewerPrefix)) {
    const id = value.slice(viewerPrefix.length);
    return isShowdownBattleId(id) ? { kind: 'showdown', id } : null;
  }
  const id = psReplayId(value);
  if (!id) return null;
  if (PS_PRIVATE_REPLAY_ID.test(id)) return { kind: 'private' };
  return PS_PUBLIC_REPLAY_ID.test(id) ? { kind: 'ps', id } : null;
}

/** The viewer URL in embed mode for a playable source. */
export function replayEmbedUrl(
  source: Exclude<ReplayEmbedSource, { kind: 'private' }>,
  theme: ReplayEmbedTheme,
  showdownOrigin: string,
): string {
  const path = source.kind === 'ps' ? `/replay/ps/${source.id}` : `/replay/${source.id}`;
  return `${showdownOrigin}${path}?embed=1&theme=${theme}`;
}

/** A message the viewer posted, or null for anything that is not one. The caller checks its origin and source window. */
export function readReplayEmbedMessage(data: unknown): ReplayEmbedMessage | null {
  if (!data || typeof data !== 'object') return null;
  const message = data as { source?: unknown; type?: unknown; height?: unknown; reason?: unknown };
  if (message.source !== 'plc-replay') return null;
  if (message.type === 'height') {
    if (typeof message.height !== 'number' || !Number.isFinite(message.height)) return null;
    const height = Math.ceil(message.height);
    return height >= MIN_HEIGHT && height <= MAX_HEIGHT ? { type: 'height', height } : null;
  }
  if (message.type === 'error' && typeof message.reason === 'string' && ERROR_REASONS.has(message.reason)) {
    return { type: 'error', reason: message.reason as ReplayEmbedErrorReason };
  }
  return null;
}
