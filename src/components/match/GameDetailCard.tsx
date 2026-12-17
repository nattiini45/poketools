'use client';

import { useState, type ReactNode } from 'react';
import { ExternalLink, Star } from 'lucide-react';
import { Collapsible, CollapsiblePanel } from '@ui-sdk/react/collapsible';
import PokemonSprite from '@/components/shared/PokemonSprite';
import PokemonLink from '@/components/shared/PokemonLink';
import AnimatedSprite from '@/components/shared/AnimatedSprite';
import Card from '@/components/ui/Card';
import Badge from '@/components/ui/Badge';
import MovesOverflowList from '@/components/match/MovesOverflowList';
import GameDetailEditForm from '@/components/match/GameDetailEditForm';
import ReplayPlayer from '@/components/match/replay/ReplayPlayer';
import ReplayWatchTrigger from '@/components/match/replay/ReplayWatchTrigger';
import { REPLAY_REVEAL_CLASS, useReplayDisclosure, useRevealWhenOpened } from '@/components/match/replay/ReplayGroup';
import { motion, AnimatePresence } from '@/components/shared/motion';
import { DURATION, EASE } from '@/lib/motion/tokens';
import { useDataLocale, useT } from '@/i18n/client';
import { enumLabel } from '@/i18n/content/enum-label';
import { enumMessages } from '@/i18n/messages/enums';
import { matchMessages } from '@/i18n/messages/match';
import { localizeSpecies } from '@/lib/pkmn/i18n/names/species';
import { replayLinkHref } from '@/lib/showdown/replay-link';
import { replayEmbedSource } from '@/lib/showdown/replay-embed';
import { getShowdownPublicUrl } from '@/lib/showdown/public-url';
import type { GameSummary } from '@/types/match';
import type { BattleStat } from '@/types/game';

interface GameDetailCardProps {
  game: GameSummary;
  stats: BattleStat[];
  player1Id: string;
  player2Id: string;
  player1Name: string;
  player2Name: string;
  defaultCollapsed?: boolean;
  /**
   * When true, an "Edit" button is shown that swaps the card body into an
   * inline admin edit form. The parent is responsible for gating this on
   * site-admin or per-tournament admin permissions.
   */
  canEdit?: boolean;
  /**
   * The game's `updated_at` as the page loaded it (editors only), sent by the
   * inline editor as `expected_updated_at`; see `GameDetailEditForm`.
   */
  editVersion?: string;
  /** The viewer is a site admin (the inline editor's notices link the admin data tools). */
  isSiteAdmin?: boolean;
}

function PokemonRow({ stat, index }: { stat: BattleStat; index: number }) {
  const t = useT(matchMessages);
  const dataLocale = useDataLocale();
  const notBrought = !stat.was_brought;

  return (
    <div className={`flex items-start gap-2 py-1.5 ${notBrought ? 'opacity-40' : ''}`}>
      <AnimatedSprite delay={index * 0.05}>
        <PokemonSprite name={stat.pokemon_name} size={36} animated={!notBrought} />
      </AnimatedSprite>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 flex-wrap">
          <PokemonLink name={stat.pokemon_name}>
            <span className={`font-medium text-sm ${notBrought ? 'text-fg-muted' : 'text-fg'}`}>
              {localizeSpecies(stat.pokemon_name, dataLocale)}
            </span>
          </PokemonLink>
          {stat.was_lead && (
            <Badge variant="blue" size="sm">{t('shared.lead')}</Badge>
          )}
          {stat.kos_dealt > 0 && (
            <Badge variant="green" size="sm">
              {t('shared.kos', { count: stat.kos_dealt })}
            </Badge>
          )}
          {stat.was_koed && (
            <Badge variant="red" size="sm">{t('shared.koed')}</Badge>
          )}
          {notBrought && (
            <span className="text-micro text-fg-muted italic">{t('gameCard.notBrought')}</span>
          )}
        </div>
        {stat.moves_used.length > 0 && (
          <MovesOverflowList
            moves={stat.moves_used}
            className="text-xs text-fg-muted mt-0.5"
          />
        )}
        {stat.turns_active > 0 && (
          <p className="text-micro text-fg-muted mt-0.5">
            {t('gameCard.turnsActive', { count: stat.turns_active })}
          </p>
        )}
      </div>
    </div>
  );
}

function PlayerTeamColumn({
  playerName,
  stats,
  isWinner,
}: {
  playerName: string;
  stats: BattleStat[];
  isWinner: boolean;
}) {
  const sorted = [...stats].sort((a, b) => {
    // Non-brought Pokémon go to the bottom
    if (a.was_brought !== b.was_brought) return a.was_brought ? -1 : 1;
    // Leads first among brought Pokémon
    if (a.was_lead !== b.was_lead) return a.was_lead ? -1 : 1;
    return b.kos_dealt - a.kos_dealt;
  });

  return (
    <div className="flex-1 min-w-0">
      <h3 className={`mb-2 font-heading text-title ${isWinner ? 'text-win' : 'text-fg-muted'}`}>
        {playerName} {isWinner && <Star aria-hidden="true" className="inline size-4 fill-current align-text-top" />}
      </h3>
      <div className="space-y-0.5">
        {sorted.map((stat, i) => (
          <PokemonRow key={stat.id} stat={stat} index={i} />
        ))}
      </div>
    </div>
  );
}

/** The UI SDK collapsible that holds a card's Watch button and replay player, when the game has one. */
function ReplayRoot({
  enabled,
  open,
  onOpenChange,
  children,
}: {
  enabled: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  if (!enabled) return <>{children}</>;
  return (
    <Collapsible open={open} onOpenChange={(next) => onOpenChange(next)}>
      {children}
    </Collapsible>
  );
}

export default function GameDetailCard({
  game,
  stats,
  player1Id,
  player2Id,
  player1Name,
  player2Name,
  defaultCollapsed = false,
  canEdit = false,
  editVersion,
  isSiteAdmin = false,
}: GameDetailCardProps) {
  const t = useT(matchMessages);
  const tEnum = useT(enumMessages);
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [bodyLeaving, setBodyLeaving] = useState(false);
  const [editing, setEditing] = useState(false);

  const p1Stats = stats.filter((s) => s.player_id === player1Id);
  const p2Stats = stats.filter((s) => s.player_id === player2Id);
  const hasStats = p1Stats.length > 0 || p2Stats.length > 0;

  const winnerName =
    game.winner_id === player1Id
      ? player1Name
      : game.winner_id === player2Id
        ? player2Name
        : null;

  const showManuallyEditedBadge = game.source === 'ps_replay' && game.stats_locked;
  const replayHref = replayLinkHref(game.replay_url);
  const showdownOrigin = getShowdownPublicUrl();
  const embedSource = replayEmbedSource(game.replay_url, showdownOrigin);
  const replay = useReplayDisclosure(game.id);

  function handleEditClick() {
    setCollapsed(false);
    setEditing(true);
  }

  function handleCancelEdit() {
    setEditing(false);
  }

  function handleSaved() {
    setEditing(false);
  }

  // Body is forced expanded while editing so the admin always sees their form.
  const bodyExpanded = !collapsed || editing;
  const replayShown = replay.open && (bodyExpanded || bodyLeaving);
  const revealRef = useRevealWhenOpened<HTMLDivElement>(replayShown);

  function toggleBody() {
    if (editing) return;
    if (bodyExpanded) setBodyLeaving(true);
    setCollapsed(bodyExpanded);
  }

  function handleReplayOpenChange(next: boolean) {
    if (next) setCollapsed(false);
    replay.setOpen(next);
  }

  const linkClass =
    'inline-flex min-h-6 items-center rounded-[3px] text-body font-[550] text-accent-ink hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-poke-focus';

  return (
    <Card ref={revealRef} variant="outlined" padding="md" className={REPLAY_REVEAL_CLASS}>
      <ReplayRoot enabled={Boolean(embedSource && showdownOrigin)} open={replayShown} onOpenChange={handleReplayOpenChange}>
        {/* Header — clickable region toggles collapse; action buttons stop propagation */}
        <div
          role="button"
          tabIndex={0}
          onClick={toggleBody}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              toggleBody();
            }
          }}
          className="flex min-h-11 w-full cursor-pointer select-none items-center justify-between gap-3 rounded-[3px] text-left focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-poke-focus"
          aria-expanded={bodyExpanded}
          aria-disabled={editing}
        >
          <div className="flex items-center gap-3 flex-wrap">
            <span className="font-heading text-title text-fg">
              {t('shared.game', { n: game.game_number })}
            </span>
            {winnerName && (
              <span className="text-body text-fg-muted">
                {t('gameCard.winnerLabel')} <span className="font-[650] text-win">{winnerName}</span>
              </span>
            )}
            <Badge variant="gray" size="sm">
              {game.source === 'ps_replay'
                ? t('gameCard.sourceReplay')
                : game.source === 'manual'
                  ? t('gameCard.sourceManual')
                  : enumLabel(tEnum, 'gameSource', game.source)}
            </Badge>
            {showManuallyEditedBadge && (
              <Badge variant="yellow" size="sm">{t('gameCard.manuallyEdited')}</Badge>
            )}
          </div>
          <div className="flex items-center gap-2" data-export-hide>
            {embedSource && (
              <ReplayWatchTrigger
                watchLabel={t('gameCard.watchReplay')}
                watchShortLabel={t('gameCard.watchReplayShort')}
                closeLabel={t('gameCard.closeReplay')}
                closeShortLabel={t('gameCard.closeReplayShort')}
              />
            )}
            {replayHref && embedSource && (
              <a
                href={replayHref}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t('gameCard.openReplayNewTab')}
                title={t('gameCard.openReplayNewTab')}
                className={`${linkClass} min-w-6 justify-center text-fg-muted`}
                onClick={(e) => e.stopPropagation()}
              >
                <ExternalLink aria-hidden="true" className="size-4" />
              </a>
            )}
            {replayHref && !embedSource && (
              <a
                href={replayHref}
                target="_blank"
                rel="noopener noreferrer"
                className={linkClass}
                onClick={(e) => e.stopPropagation()}
              >
                {t('gameCard.viewReplay')}
              </a>
            )}
            {canEdit && !editing && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleEditClick();
                }}
                className="inline-flex min-h-6 items-center rounded-[3px] text-body font-[550] text-accent-ink hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-poke-focus"
              >
                {t('gameCard.edit')}
              </button>
            )}
            <motion.span
              animate={{ rotate: bodyExpanded ? 180 : 0 }}
              transition={{ duration: DURATION.state }}
              className={`text-body ${editing ? '' : 'text-fg-muted'}`}
            >
              ▾
            </motion.span>
          </div>
        </div>

        {/* Body — collapsible, the replay player included */}
        <AnimatePresence initial={false} onExitComplete={() => setBodyLeaving(false)}>
          {bodyExpanded && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: DURATION.state, ease: EASE.standard }}
              style={{ overflow: 'hidden' }}
            >
              {embedSource && showdownOrigin && (
                <CollapsiblePanel className="mt-3" data-export-hide>
                  <ReplayPlayer
                    source={embedSource}
                    showdownOrigin={showdownOrigin}
                    title={t('replayPlayer.frameTitle', { n: game.game_number })}
                    linkHref={replayHref}
                  />
                </CollapsiblePanel>
              )}
              {editing ? (
                <GameDetailEditForm
                  gameId={game.id}
                  source={game.source}
                  currentWinnerId={game.winner_id}
                  player1={{ id: player1Id, name: player1Name }}
                  player2={{ id: player2Id, name: player2Name }}
                  battleStats={stats}
                  expectedUpdatedAt={editVersion}
                  isSiteAdmin={isSiteAdmin}
                  onCancel={handleCancelEdit}
                  onSaved={handleSaved}
                />
              ) : (
                <div className="mt-3">
                  {hasStats ? (
                    <div className="flex gap-4">
                      <PlayerTeamColumn
                        playerName={player1Name}
                        stats={p1Stats}
                        isWinner={game.winner_id === player1Id}
                      />
                      <div className="w-px self-stretch bg-hairline" />
                      <PlayerTeamColumn
                        playerName={player2Name}
                        stats={p2Stats}
                        isWinner={game.winner_id === player2Id}
                      />
                    </div>
                  ) : (
                    <p className="text-body text-fg-muted">{t('gameCard.noStats')}</p>
                  )}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </ReplayRoot>
    </Card>
  );
}
