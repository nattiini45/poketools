'use client';

import Link from 'next/link';
import { useT } from '@/i18n/client';
import { bracketMessages } from '@/i18n/messages/bracket';
import Table, { type Column } from '@/components/ui/Table';
import type { Standing } from '@/lib/tournament/types';
import PlayerAvatar from '@/components/shared/PlayerAvatar';
import GymTypedName from '@/components/shared/GymTypedName';
import { kitTableValue, type KitTableColumn } from '@/lib/format-engine/context';

interface SwissStandingsProps {
  standings: Standing[];
  /**
   * The columns a kit stage defines for its table (`kitTableColumns`). They replace the generic stat columns, and the
   * rows keep the order the stage's rank chain gave them (no default sort by points).
   */
  columns?: readonly KitTableColumn[] | null;
}

const SPEC_LABEL = {
  points: 'standings.points',
  wins: 'standings.wins',
  losses: 'standings.losses',
  games_played: 'standings.games',
  kill_differential: 'standings.killDiff',
  buchholz: 'standings.buchholz',
  faints_dealt: 'standings.faintsDealt',
  faints_taken: 'standings.faintsTaken',
} as const satisfies Record<KitTableColumn, string>;

const SPEC_TONE: Partial<Record<KitTableColumn, string>> = { points: 'font-medium', wins: 'text-win', losses: 'text-loss' };

export default function SwissStandings({ standings, columns: specColumns = null }: SwissStandingsProps) {
  const t = useT(bracketMessages);
  const identity: Column<Standing>[] = [
    {
      key: 'rank',
      header: '#',
      width: 'calc(var(--spacing) * 10)',
      render: (_row: Standing, i: number) => (
        <span className="text-fg-muted">{i + 1}</span>
      ),
    },
    {
      key: 'player_name',
      header: t('standings.player'),
      sortable: true,
      sortValue: (row) => row.player_name.toLowerCase(),
      render: (row: Standing) => (
        <Link
          href={`/players/${row.player_id}`}
          className="flex items-center gap-2 font-medium hover:text-accent-ink transition-colors"
        >
          <PlayerAvatar avatarUrl={row.player_avatar_url} name={row.player_name} size={20} />
          <GymTypedName name={row.player_name} gymType={row.gym_type} />
        </Link>
      ),
    },
  ];
  const generic: Column<Standing>[] = [
    {
      key: 'wins',
      header: t('standings.wins'),
      align: 'center' as const,
      sortable: true,
      sortValue: (row) => row.wins,
      render: (row: Standing) => (
        <span className="text-win">{row.wins}</span>
      ),
    },
    {
      key: 'losses',
      header: t('standings.losses'),
      align: 'center' as const,
      sortable: true,
      sortValue: (row) => row.losses,
      render: (row: Standing) => (
        <span className="text-loss">{row.losses}</span>
      ),
    },
    {
      key: 'draws',
      header: t('standings.draws'),
      align: 'center' as const,
      sortable: true,
      sortValue: (row) => row.draws,
      render: (row: Standing) => (
        <span className="text-fg-muted">{row.draws}</span>
      ),
    },
    {
      key: 'points',
      header: t('standings.points'),
      align: 'center' as const,
      sortable: true,
      sortValue: (row) => row.points,
      render: (row: Standing) => (
        <span className="font-medium">{row.points}</span>
      ),
    },
    {
      key: 'buchholz',
      header: t('standings.buchholz'),
      align: 'center' as const,
      sortable: true,
      sortValue: (row) => row.buchholz,
      render: (row: Standing) => (
        <span className="text-fg-muted">{row.buchholz}</span>
      ),
    },
  ];
  const spec: Column<Standing>[] = (specColumns ?? []).map((column) => ({
    key: column,
    header: t(SPEC_LABEL[column]),
    align: 'center' as const,
    sortable: true,
    sortValue: (row) => kitTableValue(row, column),
    render: (row: Standing) => (
      <span className={SPEC_TONE[column] ?? 'text-fg-muted'}>
        {kitTableValue(row, column)}
      </span>
    ),
  }));

  return (
    <Table
      columns={[...identity, ...(specColumns ? spec : generic)]}
      data={standings}
      keyExtractor={(row) => row.player_id}
      defaultSort={specColumns ? null : { key: 'points', direction: 'desc' }}
    />
  );
}
