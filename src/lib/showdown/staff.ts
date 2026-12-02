import 'server-only';

import { validateShowdownUsername } from './assertion';

/**
 * Pokémon Showdown global staff group symbols (upstream PS server/user-groups.ts):
 * - `~`: Administrator (PokéTools superadmin)
 * - `@`: Moderator (PokéTools site admin `is_admin`)
 * - `%`: Driver (PokéTools resource admin of any league or tournament)
 */
export type ShowdownStaffGroup = '~' | '@' | '%';

export interface ShowdownStaffEntry {
  userid: string;
  group: ShowdownStaffGroup;
}

export interface StaffCandidatePlayer {
  id: string;
  ps_username: string;
  is_admin: boolean;
  discord_id: string | null;
  status: string;
}

export interface BuildStaffResult {
  staff: ShowdownStaffEntry[];
  collidingUserids: string[];
}

const GROUP_RANK: Record<ShowdownStaffGroup, number> = {
  '~': 3,
  '@': 2,
  '%': 1,
};

/**
 * Compute the Showdown staff list from live PokéTools players and resource_admins.
 * Excludes non-active players, invalid/missing ps_usernames, and any userid claimed
 * by more than one distinct active player (collision defense-in-depth).
 * Output contains ONLY `{ userid, group }` (no player IDs, display names, or Discord IDs).
 */
export function buildShowdownStaffList(
  candidates: readonly StaffCandidatePlayer[],
  superadminDiscordId: string | null,
  resourceAdminPlayerIds: ReadonlySet<string>,
): BuildStaffResult {
  const byUserid = new Map<string, { playerIds: Set<string>; group: ShowdownStaffGroup | null }>();

  for (const player of candidates) {
    if (player.status !== 'active') continue;
    const valid = validateShowdownUsername(player.ps_username);
    if (!valid.ok) continue;

    let group: ShowdownStaffGroup | null = null;
    if (superadminDiscordId && player.discord_id === superadminDiscordId) {
      group = '~';
    } else if (player.is_admin) {
      group = '@';
    } else if (resourceAdminPlayerIds.has(player.id)) {
      group = '%';
    }

    const entry = byUserid.get(valid.userid) ?? { playerIds: new Set<string>(), group: null };
    entry.playerIds.add(player.id);
    if (group && (!entry.group || GROUP_RANK[group] > GROUP_RANK[entry.group])) {
      entry.group = group;
    }
    byUserid.set(valid.userid, entry);
  }

  const staff: ShowdownStaffEntry[] = [];
  const collidingUserids: string[] = [];

  for (const [userid, entry] of byUserid.entries()) {
    if (!entry.group) continue;
    if (entry.playerIds.size > 1) {
      collidingUserids.push(userid);
      continue;
    }
    staff.push({ userid, group: entry.group });
  }

  staff.sort((a, b) => a.userid.localeCompare(b.userid));
  collidingUserids.sort();
  return { staff, collidingUserids };
}
