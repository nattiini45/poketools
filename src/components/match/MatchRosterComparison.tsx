'use client';

import { useEffect, useState } from 'react';
import { Button } from '@ui-sdk/react/button';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { useT } from '@/i18n/client';
import { toApiErrorLike, type ApiErrorLike } from '@/i18n/api-errors';
import { useApiErrorText } from '@/i18n/use-api-error';
import { matchRostersMessages } from '@/i18n/messages/match-rosters';
import { errorsSeasons } from '@/i18n/messages/errors/seasons';
import { teamComparisonMessages } from '@/i18n/messages/team-comparison';
import ComparisonPanels from '@/components/team-comparison/ComparisonPanels';
import ItemIcon from '@/components/ui/ItemIcon';
import SkewPlate from '@/components/ui/SkewPlate';
import type { SeasonRosterComparison } from '@/lib/team-comparison';
import type { ApiResult } from '@/types/api';
import styles from '@/components/team-comparison/team-comparison.module.css';

/**
 * Both trainers' league rosters side by side on the match page, with the draft's team comparison. Closed by default:
 * the rosters are read from the public endpoint the first time a viewer opens it, so the page render reads nothing.
 */
export default function MatchRosterComparison({ href, firstName, secondName }: { href: string; firstName: string; secondName: string }) {
  const t = useT(matchRostersMessages);
  const tc = useT(teamComparisonMessages);
  const apiErrorText = useApiErrorText(errorsSeasons);
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<SeasonRosterComparison | null>(null);
  const [error, setError] = useState<ApiErrorLike | null>(null);

  useEffect(() => {
    if (!open || data || error) return;
    const abort = new AbortController();
    void fetch(href, { signal: abort.signal })
      .then(async (response) => {
        const result: ApiResult<SeasonRosterComparison> = await response.json();
        if (!result.success) throw result;
        if (!abort.signal.aborted) setData(result.data);
      })
      .catch((cause: unknown) => { if (!abort.signal.aborted) setError(toApiErrorLike(cause)); });
    return () => abort.abort();
  }, [open, data, error, href]);

  return (
    <section className="space-y-3" aria-labelledby="match-rosters-title">
      <div className="flex items-center gap-3">
        <ItemIcon item="scope-lens" size={24} />
        <div className="min-w-0">
          <h2 id="match-rosters-title" className="font-heading text-title text-fg">{t('title')}</h2>
          <p className="text-caption text-fg-muted">{t('intro')}</p>
        </div>
      </div>
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger className="inline-flex rounded-[3px] text-body focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-poke-focus">
          <SkewPlate variant="button" tone="secondary">{open ? t('hide') : t('show')}</SkewPlate>
        </CollapsibleTrigger>
        <CollapsiblePanel className="pt-4">
          <div aria-busy={!data && !error} className="space-y-5">
            {!data && !error && <p role="status" className="text-body text-fg-muted">{tc('loading')}</p>}
            {error && (
              <div role="alert" className="space-y-3">
                <p className="text-body">{error.code ? apiErrorText(error) : tc('error')}</p>
                <Button className={styles.control} onClick={() => setError(null)}>{tc('retry')}</Button>
              </div>
            )}
            {data && (
              <ComparisonPanels
                first={data.first}
                second={data.second}
                firstHits={data.firstHits}
                secondHits={data.secondHits}
                titles={{
                  first: t('team', { name: firstName }),
                  second: t('team', { name: secondName }),
                  firstHits: t('stabHits', { name: firstName }),
                  secondHits: t('stabHits', { name: secondName }),
                }}
              />
            )}
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </section>
  );
}
