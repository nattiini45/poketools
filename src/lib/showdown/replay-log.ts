import 'server-only';

import { getShowdownBattleReplaySource } from '@/lib/supabase/queries/showdown-battles';

/** A battle in the shape of a replay.pokemonshowdown.com replay JSON, as the replay viewer reads it. */
export interface PublicShowdownReplay {
  id: string;
  format: string;
  players: [string, string];
  /** Unix seconds of the battle's end. */
  uploadtime: number;
  log: string;
}

/**
 * Lines of the spectator log that name or quote people beyond the two players' battle: chat, joins,
 * leaves and renames. The live room showed them to whoever was there; a public replay does not keep them.
 */
const PRIVATE_LINE = /^\|(?:c|c:|chat|j|J|join|l|L|leave|n|N|name)\|/;

/** The stored spectator log without chat, joins, leaves and renames. */
export function publicReplayLog(rawLog: string): string {
  return rawLog
    .split('\n')
    .filter((line) => !PRIVATE_LINE.test(line))
    .join('\n');
}

function playerName(log: string, side: 'p1' | 'p2', fallback: string): string {
  const match = new RegExp(`^\\|player\\|${side}\\|([^|\\n]+)`, 'm').exec(log);
  return match?.[1]?.trim() || fallback;
}

/**
 * The public replay of a Showdown battle, or null when it is not public.
 * Public means the battle was recorded as a game that still exists: the same game the public match page shows.
 * Unmatched, ambiguous, refused or failed battles, and battles whose game was deleted, stay private.
 */
export async function loadPublicShowdownReplay(battleId: string): Promise<PublicShowdownReplay | null> {
  const row = await getShowdownBattleReplaySource(battleId);
  if (!row || row.status !== 'recorded' || (!row.game_id && !row.phase_game_id)) return null;

  const log = publicReplayLog(row.raw_log);
  const endedAt = Date.parse(row.ended_at);
  return {
    id: row.battle_id,
    format: row.format_id,
    players: [playerName(log, 'p1', row.p1_userid), playerName(log, 'p2', row.p2_userid)],
    uploadtime: Number.isFinite(endedAt) ? Math.floor(endedAt / 1000) : 0,
    log,
  };
}
