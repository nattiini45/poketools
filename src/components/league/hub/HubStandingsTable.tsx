import Link from 'next/link';
import GymTypedName from '@/components/shared/GymTypedName';
import { FOCUS_RING } from '@/components/world/panel';
import SkewChip from '@/components/ui/SkewChip';
import { HUB_TABLE_HEAD } from './hub-style';
import type { Standing } from '@/lib/tournament/types';
import { kitTableValue, type KitTableColumn } from '@/lib/format-engine/context';
import type { LeagueHubCopy } from '@/lib/league-hub/copy';
import { matchesPlayed, pointsPerMatch } from '@/lib/tournament/group-standings';

/** Optional columns; rank, trainer, W, L, D and points are always shown. */
export interface HubStandingsColumns {
  /** Rank movement against the previous matchday (season table). */
  movement?: boolean;
  games?: boolean;
  killDiff?: boolean;
  /** Evolution points (EPB). */
  evolution?: boolean;
  /**
   * The EPB decision-match tie marker. Only for tables computed with battle
   * stats: without them kill difference cannot split a tie, so the flag would
   * mark ties the phase page resolves.
   */
  decisionTie?: boolean;
  buchholz?: boolean;
  /** Matches played (the combined table of a league with groups). */
  matches?: boolean;
  /** Points per match, two decimals (the combined table while match counts differ). */
  pointsPerMatch?: boolean;
}

interface HubStandingsTableProps {
  rows: readonly Standing[];
  copy: LeagueHubCopy;
  columns?: HubStandingsColumns;
  /** The top rows inside the advancement zone; a divider follows the last one. */
  advanceCount?: number | null;
  /** Gym bands for rows computed without them (the season table). */
  gymTypes?: Readonly<Record<string, string | null>>;
  /** Accessible table caption. */
  caption: string;
  /**
   * The stat columns a kit stage defines for its table (`kitTableColumns`), in its order. They replace the generic
   * stat columns (games, W, L, D, evolution points, KO difference, Buchholz, points); rank, trainer and the optional
   * movement, matches and points-per-match columns stay.
   */
  specColumns?: readonly KitTableColumn[] | null;
}

/** The top four ranks sit on the tier plates. */
const RANK_TONE = ['tier-1', 'tier-2', 'tier-3', 'tier-4'] as const;

function rankChange(row: Standing): number | null {
  return 'rank_change' in row && typeof row.rank_change === 'number' ? row.rank_change : null;
}

function evolution(row: Standing): { points: number; tie: boolean } | null {
  if (!('evolution_points' in row) || typeof row.evolution_points !== 'number') return null;
  const tie = 'needs_decision_match' in row && row.needs_decision_match === true;
  return { points: row.evolution_points, tie };
}

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

/**
 * A standings table in the world's palette. Server component: plain table
 * markup, no client sorting, so it renders inside any world section.
 * Rows link to the player's profile.
 */
export default function HubStandingsTable({
  rows,
  copy,
  columns = {},
  advanceCount = null,
  gymTypes,
  caption,
  specColumns = null,
}: HubStandingsTableProps) {
  if (rows.length === 0) {
    return <p className="text-sm text-arena-ink-secondary">{copy.noResults}</p>;
  }
  const cut = advanceCount !== null && advanceCount > 0 && advanceCount < rows.length ? advanceCount : null;
  const cell = 'px-2 py-2 text-right tabular-nums';
  const specHeader: Record<KitTableColumn, string> = {
    points: copy.table.points,
    wins: copy.table.wins,
    losses: copy.table.losses,
    games_played: copy.table.games,
    kill_differential: copy.table.killDiff,
    buchholz: copy.table.buchholz,
    faints_dealt: copy.table.faintsDealt,
    faints_taken: copy.table.faintsTaken,
  };
  const specTone = (column: KitTableColumn): string =>
    column === 'points'
      ? 'font-heading text-subtitle text-fg'
      : column === 'wins' || column === 'losses'
        ? 'text-arena-ink'
        : 'text-arena-ink-secondary';

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-112 text-body">
        <caption className="sr-only">{caption}</caption>
        <thead className={HUB_TABLE_HEAD}>
          <tr>
            <th scope="col" className="w-10 px-3 py-2 text-left">
              {copy.table.rank}
            </th>
            <th scope="col" className="px-3 py-2 text-left">
              {copy.table.trainer}
            </th>
            {columns.movement && (
              <th scope="col" className="w-12 whitespace-nowrap px-2 py-2 text-right">
                {copy.table.movement}
              </th>
            )}
            {columns.matches && (
              <th scope="col" className="w-12 whitespace-nowrap px-2 py-2 text-right">
                {copy.table.matchesPlayed}
              </th>
            )}
            {specColumns ? (
              specColumns.map((column) => (
                <th key={column} scope="col" className="w-12 whitespace-nowrap px-2 py-2 text-right">
                  {specHeader[column]}
                </th>
              ))
            ) : (
              <>
                {columns.games && (
                  <th scope="col" className="w-12 whitespace-nowrap px-2 py-2 text-right">
                    {copy.table.games}
                  </th>
                )}
                <th scope="col" className="w-12 whitespace-nowrap px-2 py-2 text-right">
                  {copy.table.wins}
                </th>
                <th scope="col" className="w-12 whitespace-nowrap px-2 py-2 text-right">
                  {copy.table.losses}
                </th>
                <th scope="col" className="w-12 whitespace-nowrap px-2 py-2 text-right">
                  {copy.table.draws}
                </th>
                {columns.evolution && (
                  <th scope="col" className="w-12 whitespace-nowrap px-2 py-2 text-right">
                    {copy.table.evolutionPoints}
                  </th>
                )}
                {columns.killDiff && (
                  <th scope="col" className="w-12 whitespace-nowrap px-2 py-2 text-right">
                    {copy.table.killDiff}
                  </th>
                )}
                {columns.buchholz && (
                  <th scope="col" className="w-12 whitespace-nowrap px-2 py-2 text-right">
                    {copy.table.buchholz}
                  </th>
                )}
                <th scope="col" className="w-12 whitespace-nowrap px-2 py-2 text-right">
                  {copy.table.points}
                </th>
              </>
            )}
            {columns.pointsPerMatch && (
              <th scope="col" className="w-14 whitespace-nowrap px-2 py-2 text-right">
                {copy.table.pointsPerMatch}
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const rank = row.rank ?? index + 1;
            const inZone = cut !== null && index < cut;
            const lastInZone = cut !== null && index === cut - 1;
            const change = columns.movement ? rankChange(row) : null;
            const evo = columns.evolution || columns.decisionTie ? evolution(row) : null;
            return (
              <tr
                key={row.player_id}
                data-advancing={inZone ? 'true' : undefined}
                className={`border-b ${
                  lastInZone ? 'border-b-2 border-accent-fill' : 'border-hairline'
                } last:border-b-0`}
              >
                <td className="whitespace-nowrap px-3 py-2">
                  <span title={inZone ? copy.table.advancementZone : undefined} className="inline-flex">
                    <SkewChip tone={rank <= 4 ? RANK_TONE[rank - 1] : 'neutral'} className="min-w-7">
                      {rank}
                    </SkewChip>
                  </span>
                </td>
                <td className="whitespace-nowrap px-3 py-2">
                  <Link
                    href={`/players/${row.player_id}`}
                    className={`font-semibold text-arena-ink underline-offset-2 hover:underline ${FOCUS_RING}`}
                  >
                    <GymTypedName
                      name={row.player_name}
                      gymType={row.gym_type ?? gymTypes?.[row.player_id] ?? null}
                    />
                  </Link>
                  {columns.decisionTie && evo?.tie && (
                    <span className="ml-2 rounded border border-arena-accent-strong px-1 text-xs font-semibold text-arena-accent-strong">
                      {copy.table.tie}
                    </span>
                  )}
                </td>
                {columns.movement && (
                  <td className={`${cell} text-xs font-bold`}>
                    {change !== null && change !== 0 ? (
                      <span className={change > 0 ? 'text-arena-live' : 'text-arena-accent-strong'}>
                        {change > 0 ? `▲${change}` : `▼${-change}`}
                      </span>
                    ) : (
                      <span className="text-arena-ink-secondary" aria-hidden="true">
                        –
                      </span>
                    )}
                  </td>
                )}
                {columns.matches && <td className={`${cell} text-arena-ink-secondary`}>{matchesPlayed(row)}</td>}
                {specColumns ? (
                  specColumns.map((column) => {
                    const value = kitTableValue(row, column);
                    return (
                      <td key={column} className={`${cell} ${specTone(column)}`}>
                        {column === 'kill_differential' ? signed(value) : value}
                      </td>
                    );
                  })
                ) : (
                  <>
                    {columns.games && <td className={`${cell} text-arena-ink-secondary`}>{row.games_played}</td>}
                    <td className={`${cell} text-arena-ink`}>{row.wins}</td>
                    <td className={`${cell} text-arena-ink`}>{row.losses}</td>
                    <td className={`${cell} text-arena-ink-secondary`}>{row.draws}</td>
                    {columns.evolution && (
                      <td className={`${cell} text-arena-ink-secondary`}>{evo?.points ?? 0}</td>
                    )}
                    {columns.killDiff && (
                      <td className={`${cell} text-arena-ink-secondary`}>{signed(row.kill_differential)}</td>
                    )}
                    {columns.buchholz && <td className={`${cell} text-arena-ink-secondary`}>{row.buchholz}</td>}
                    <td className={`${cell} font-heading text-subtitle text-fg`}>{row.points}</td>
                  </>
                )}
                {columns.pointsPerMatch && (
                  <td className={`${cell} font-heading text-subtitle text-fg`}>{copy.pointsPerMatchValue(pointsPerMatch(row))}</td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
