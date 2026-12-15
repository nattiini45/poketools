'use client';

import type { ReactNode } from 'react';
import { Collapsible, CollapsiblePanel } from '@ui-sdk/react/collapsible';
import Badge from '@/components/ui/Badge';
import ReplayPlayer from '@/components/match/replay/ReplayPlayer';
import ReplayWatchTrigger from '@/components/match/replay/ReplayWatchTrigger';
import { REPLAY_REVEAL_CLASS, ReplayGroup, useReplayDisclosure, useRevealWhenOpened } from '@/components/match/replay/ReplayGroup';
import { useT } from '@/i18n/client';
import { enumLabel } from '@/i18n/content/enum-label';
import { enumMessages } from '@/i18n/messages/enums';
import { matchMessages } from '@/i18n/messages/match';
import { replayEmbedSource } from '@/lib/showdown/replay-embed';
import { getShowdownPublicUrl } from '@/lib/showdown/public-url';
import { replayLinkHref } from '@/lib/showdown/replay-link';
import type { GameSummary } from '@/types/match';

interface GameListProps {
  games: GameSummary[];
  player1Name: string;
  player2Name: string;
  player1Id: string;
  player2Id: string;
}

const ROW_CLASS = 'flex flex-wrap items-center gap-x-3 gap-y-1 rounded-poke-md border border-hairline bg-elevated px-3 py-2 text-body';

function GameRow({ game, children }: { game: GameSummary; children: (watch: ReactNode) => ReactNode }) {
  const t = useT(matchMessages);
  const replay = useReplayDisclosure(game.id);
  const revealRef = useRevealWhenOpened<HTMLDivElement>(replay.open);
  const showdownOrigin = getShowdownPublicUrl();
  const source = replayEmbedSource(game.replay_url, showdownOrigin);
  if (!source || !showdownOrigin) return <div className={ROW_CLASS}>{children(null)}</div>;
  return (
    <Collapsible
      open={replay.open}
      onOpenChange={(next) => replay.setOpen(next)}
      render={<div ref={revealRef} className={`${ROW_CLASS} ${REPLAY_REVEAL_CLASS}`} />}
    >
      {children(<ReplayWatchTrigger watchLabel={t('gameList.watch')} closeLabel={t('gameList.close')} className="min-h-7 px-2.5 text-caption" />)}
      <CollapsiblePanel className="basis-full pt-1">
        <ReplayPlayer
          source={source}
          showdownOrigin={showdownOrigin}
          title={t('replayPlayer.frameTitle', { n: game.game_number })}
          linkHref={replayLinkHref(game.replay_url)}
        />
      </CollapsiblePanel>
    </Collapsible>
  );
}

export default function GameList({
  games,
  player1Name,
  player2Name,
  player1Id,
  player2Id,
}: GameListProps) {
  const t = useT(matchMessages);
  const tEnum = useT(enumMessages);

  if (games.length === 0) {
    return <p className="text-body text-fg-muted">{t('detail.noGames')}</p>;
  }

  return (
    <div className="flex flex-col gap-2">
      <h4 className="text-caption font-[550] text-fg-muted">{t('detail.games')}</h4>
      <ReplayGroup>
        {games.map((game) => {
          const winnerName =
            game.winner_id === player1Id
              ? player1Name
              : game.winner_id === player2Id
                ? player2Name
                : null;
          const replayHref = replayLinkHref(game.replay_url);

          return (
            <GameRow key={game.id} game={game}>
              {(watch) => (
                <>
                  <span className="min-w-6 font-heading text-fg-muted">{t('gameList.gameShort', { n: game.game_number })}</span>
                  <span className="min-w-0 flex-1">
                    {winnerName ? (
                      <span className="font-[550] text-fg">{t('gameList.wins', { name: winnerName })}</span>
                    ) : (
                      <span className="text-fg-muted">{t('gameList.pending')}</span>
                    )}
                  </span>
                  <Badge variant="gray" size="sm">{enumLabel(tEnum, 'gameSource', game.source)}</Badge>
                  {watch}
                  {replayHref && (
                    <a
                      href={replayHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-caption font-[550] text-accent-ink underline-offset-4 hover:underline"
                    >
                      {t('gameList.replay')}
                    </a>
                  )}
                </>
              )}
            </GameRow>
          );
        })}
      </ReplayGroup>
    </div>
  );
}
