'use client';

import { Select, SelectContent, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { useT } from '@/i18n/client';
import { teamComparisonMessages } from '@/i18n/messages/team-comparison';
import type { TeamComparisonData } from '@/lib/team-comparison';
import ComparisonPanels from './ComparisonPanels';
import styles from './team-comparison.module.css';

export default function TeamComparison({ data, opponentName, onLeagueChange }: {
  data: TeamComparisonData;
  opponentName: string;
  onLeagueChange(id: string): void;
}) {
  const t = useT(teamComparisonMessages);

  if (!data.leagueId) return <p className="py-6 text-fg-muted">{t('noLeague')}</p>;
  return <div className="space-y-5">
    <Select value={data.leagueId} onValueChange={(id) => { if (typeof id === 'string') onLeagueChange(id); }} items={data.leagues.map((league) => ({ value: league.id, label: league.name }))}>
      <SelectLabel className="mb-1 block text-sm font-semibold">{t('league')}</SelectLabel>
      <SelectTrigger className={styles.control}><SelectValue /></SelectTrigger>
      <SelectContent className={styles.options}>
        {data.leagues.map((league) => <SelectItem key={league.id} value={league.id} className={styles.option}>{league.name}</SelectItem>)}
      </SelectContent>
    </Select>
    <ComparisonPanels first={data.mine} second={data.theirs} firstHits={data.myHits} secondHits={data.theirHits}
      titles={{ first: t('mine'), second: t('theirs', { name: opponentName }), firstHits: t('myHits'), secondHits: t('theirHits') }} />
  </div>;
}
