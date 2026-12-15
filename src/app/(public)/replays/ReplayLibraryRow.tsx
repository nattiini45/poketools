'use client';

import type { MouseEvent, ReactNode } from 'react';
import { Collapsible, CollapsiblePanel } from '@ui-sdk/react/collapsible';
import ReplayPlayer from '@/components/match/replay/ReplayPlayer';
import ReplayWatchTrigger from '@/components/match/replay/ReplayWatchTrigger';
import { REPLAY_REVEAL_CLASS, useReplayDisclosure, useRevealWhenOpened } from '@/components/match/replay/ReplayGroup';
import { useT } from '@/i18n/client';
import { discoverMessages } from '@/i18n/messages/discover';
import { replayEmbedSource } from '@/lib/showdown/replay-embed';
import { getShowdownPublicUrl } from '@/lib/showdown/public-url';

const COLUMN_COUNT = 5;

interface ReplayLibraryRowGroupProps {
  /** The row's own identity: two games can share one replay link. */
  rowId: string;
  replayUrl: string;
  /** Accessible name of the player frame (the row's spoiler-free label). */
  title: string;
  /** The ↗ link of the player's fallback. */
  linkHref: string | null;
  rowClassName: string;
  /** The row's cells; the actions cell holds a `ReplayLibraryWatch`. */
  children: ReactNode;
}

/**
 * One library row as its own `<tbody>`: clicking the row, or its Watch button, folds the replay
 * player out underneath (UI SDK collapsible, one open at a time through the page's `ReplayGroup`).
 * A row without a playable replay renders as before.
 */
export function ReplayLibraryRowGroup({ rowId, replayUrl, title, linkHref, rowClassName, children }: ReplayLibraryRowGroupProps) {
  const replay = useReplayDisclosure(rowId);
  const revealRef = useRevealWhenOpened<HTMLTableRowElement>(replay.open);
  const showdownOrigin = getShowdownPublicUrl();
  const source = replayEmbedSource(replayUrl, showdownOrigin);

  if (!source || !showdownOrigin) {
    return (
      <tbody className="block lg:table-row-group">
        <tr className={rowClassName}>{children}</tr>
      </tbody>
    );
  }

  function onRowClick(event: MouseEvent<HTMLTableRowElement>) {
    if ((event.target as Element).closest('a, button, input, select, textarea, label')) return;
    replay.setOpen(!replay.open);
  }

  return (
    <Collapsible
      open={replay.open}
      onOpenChange={(next) => replay.setOpen(next)}
      render={<tbody className="block lg:table-row-group" />}
    >
      <tr ref={revealRef} className={`${rowClassName} ${REPLAY_REVEAL_CLASS} cursor-pointer`} onClick={onRowClick}>
        {children}
      </tr>
      <CollapsiblePanel render={<tr className="block border-b border-hairline lg:table-row [tbody:last-of-type>&]:border-b-0" />}>
        <td colSpan={COLUMN_COUNT} className="block px-4 pb-4 lg:table-cell">
          <ReplayPlayer source={source} showdownOrigin={showdownOrigin} title={title} linkHref={linkHref} />
        </td>
      </CollapsiblePanel>
    </Collapsible>
  );
}

/** The Watch button of a library row; renders nothing for a row without a playable replay. */
export function ReplayLibraryWatch({ replayUrl }: { replayUrl: string }) {
  const t = useT(discoverMessages);
  if (!replayEmbedSource(replayUrl, getShowdownPublicUrl())) return null;
  return (
    <ReplayWatchTrigger
      watchLabel={t('replays.watch')}
      closeLabel={t('replays.closeReplay')}
      className="max-lg:h-11 max-lg:flex-1 max-lg:justify-center"
    />
  );
}
