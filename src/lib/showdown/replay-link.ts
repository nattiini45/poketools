/**
 * Client-safe links to replays of games recorded from our Showdown server.
 *
 * The replay viewer is a static page of the client fork (`replay.html`), served by the Showdown host under
 * `/replay/<battleId>` (Caddy rewrite, docs/showdown/ops.md "Replay viewer"). It reads the battle log from
 * `GET /api/showdown/battles/[battleId]/log`. Games ingested before the viewer existed stored
 * `showdown://<battleId>`, which no browser opens; `replayLinkHref` maps those to the viewer, or to no link.
 */
import { getShowdownPublicUrl } from './public-url';

const SHOWDOWN_REPLAY_SCHEME = 'showdown://';
const SHOWDOWN_REPLAY_PATH = '/replay/';

/** A Showdown battle room id: lowercase `battle-<format>-<n>`, with the `-<token>pw` suffix of a hidden room. */
const SHOWDOWN_BATTLE_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)+$/;
const SHOWDOWN_BATTLE_ID_MAX_LENGTH = 128;

/** A replay id of replay.pokemonshowdown.com (`gen9ou-2255712345`), as a replay submission may store it. */
const PS_REPLAY_ID_PATTERN = /^(?:[a-z0-9]+-)+\d+(?:-[a-z0-9]+pw)?$/i;

/** Whether `value` is a Showdown battle room id that is safe to put in a URL path. */
export function isShowdownBattleId(value: string): boolean {
  return value.length <= SHOWDOWN_BATTLE_ID_MAX_LENGTH && SHOWDOWN_BATTLE_ID_PATTERN.test(value);
}

/** The replay viewer URL of a battle on the Showdown host, or null without a host or for an invalid id. */
export function showdownReplayViewerUrl(
  battleId: string,
  showdownOrigin: string | null = getShowdownPublicUrl(),
): string | null {
  if (!showdownOrigin || !isShowdownBattleId(battleId)) return null;
  return `${showdownOrigin}${SHOWDOWN_REPLAY_PATH}${battleId}`;
}

/**
 * The `href` for a stored `replay_url`, or null when the game has no replay a browser can open.
 * http(s) links pass unchanged; `showdown://<battleId>` becomes the replay viewer URL; a bare
 * replay.pokemonshowdown.com id becomes its replay page. Anything else renders no link.
 */
export function replayLinkHref(
  replayUrl: string | null | undefined,
  showdownOrigin: string | null = getShowdownPublicUrl(),
): string | null {
  const value = (replayUrl ?? '').trim();
  if (!value) return null;
  if (value.startsWith(SHOWDOWN_REPLAY_SCHEME)) {
    return showdownReplayViewerUrl(value.slice(SHOWDOWN_REPLAY_SCHEME.length), showdownOrigin);
  }
  if (PS_REPLAY_ID_PATTERN.test(value)) return `https://replay.pokemonshowdown.com/${value}`;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? value : null;
  } catch {
    return null;
  }
}
