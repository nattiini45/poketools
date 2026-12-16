'use client';

import type { ReactNode } from 'react';
import PlayerAvatar from '@/components/shared/PlayerAvatar';
import RatingBadge from '@/components/gamification/RatingBadge';
import SignatureTeam from '@/components/gamification/SignatureTeam';
import StreakChips from '@/components/gamification/StreakChips';
import BackgroundArt from '@/components/backgrounds/BackgroundArt';
import ItemIcon from '@/components/ui/ItemIcon';
import SkewChip from '@/components/ui/SkewChip';
import { useFormatter, useT } from '@/i18n/client';
import { profileMessages } from '@/i18n/messages/profile';
import { drawsFigures } from '@/lib/backgrounds/canvas';
import type { ResolvedBackground } from '@/lib/backgrounds/preference';
import type { PublicPlayer } from '@/types/player';
import type { ProfileHeadlineStats } from '@/types/profile';
import type { SignaturePokemon } from '@/types/signature';
import type { PlayerStreaks } from '@/types/streak';
import ResultToken from './ResultToken';

interface ProfileHeaderProps {
  player: PublicPlayer;
  headline: ProfileHeadlineStats;
  recentForm: ('W' | 'L' | 'D')[];
  /** The rating plate: a rating, `null` for an unrated player, or left out to show no rating at all. */
  rating?: { rating: number; rd: number; ratedGames: number } | null;
  /** Running streaks as chips (the page hands them over only to a signed-in viewer). */
  streaks?: PlayerStreaks | null;
  /** The six signature slots on the card's right side. */
  signatures?: SignaturePokemon[];
  /** The card's own action, e.g. "Edit profile" on the viewer's own profile. */
  action?: ReactNode;
  /**
   * The player's background (docs/backgrounds.md): it fills the whole card, edge to edge, and the card's UI sits on
   * see-through plates over it. Null or a background without figures keeps today's card exactly.
   */
  background?: ResolvedBackground | null;
  /** How text stays readable over the art. */
  readability?: 'plates' | 'scrim';
}

/** Marks a block that carries text, so the art keeps heads off it (`BackgroundArt` `coverSelector`). */
const COVER = { 'data-bg-cover': '' } as const;

/** Adds the art-only classes to a class string; without art the string stays exactly as it was. */
function withArt(art: boolean, base: string, extra: string): string {
  return art ? `${base} ${extra}` : base;
}

/** A see-through plate (sand, dark in moonlit) with a light blur, as on the Showdown panels: text reads, figures stay recognisable. */
const GLASS = 'border border-hairline bg-[color-mix(in_oklab,var(--surface)_55%,transparent)] backdrop-blur-[3px]';
/** Every plate inside the card (stats, rating, signature tiles) turns see-through over the art. */
const GLASS_PLATES =
  '[&_.skew-plate-bg.bg-surface]:bg-[color-mix(in_oklab,var(--surface)_55%,transparent)] [&_.skew-plate-bg.bg-surface]:backdrop-blur-[3px] [&_.skew-plate-bg.border-dashed]:bg-[color-mix(in_oklab,var(--surface)_35%,transparent)] [&_.skew-plate-bg.border-dashed]:backdrop-blur-[3px]';
const SCRIM =
  'bg-[linear-gradient(180deg,color-mix(in_srgb,var(--sunken)_55%,transparent)_0%,color-mix(in_srgb,var(--sunken)_90%,transparent)_100%)] lg:bg-[linear-gradient(90deg,var(--sunken)_0%,color-mix(in_srgb,var(--sunken)_88%,transparent)_22rem,transparent_32rem,transparent_calc(100%-34rem),color-mix(in_srgb,var(--sunken)_88%,transparent)_calc(100%-26rem),var(--sunken)_100%)]';

function StatPlate({ label, value }: { label: string; value: ReactNode }) {
  return (
    <li className="skew-plate justify-items-start px-3.5 py-2">
      <span aria-hidden="true" className="skew-plate-bg border border-hairline-strong bg-surface" />
      <span className="flex flex-col">
        <span className="font-heading text-title text-fg tabular-nums">{value}</span>
        <span className="text-caption text-fg-muted">{label}</span>
      </span>
    </li>
  );
}

/**
 * The trainer card (Direction B, character select): the avatar and name on the arena sand, the rating plate and
 * streak chips, the record as scoreboard plates, and the signature team as six sprite slots behind the amber slash.
 */
export default function ProfileHeader({ player, headline, recentForm, rating, streaks, signatures, action, background = null, readability = 'plates' }: ProfileHeaderProps) {
  const t = useT(profileMessages);
  const formatter = useFormatter();
  const joinedDate = player.joined_date ? formatter.instant(player.joined_date, 'monthYear') : null;
  const art = drawsFigures(background) ? background : null;
  const glass = art !== null && readability === 'plates';

  return (
    <section
      className={withArt(
        art !== null,
        signatures
          ? 'grid overflow-hidden rounded-poke-xl border border-hairline bg-sunken lg:grid-cols-[minmax(0,1fr)_minmax(0,27rem)]'
          : 'overflow-hidden rounded-poke-xl border border-hairline bg-sunken',
        glass ? `relative isolate ${GLASS_PLATES}` : 'relative isolate',
      )}
    >
      {art && <BackgroundArt background={art} className="absolute inset-0 -z-10" coverSelector="[data-bg-cover]" />}
      {art && readability === 'scrim' && <span aria-hidden="true" className={`pointer-events-none absolute inset-0 -z-[5] ${SCRIM}`} />}
      <div className={signatures ? 'flex flex-col gap-5 p-5 sm:p-6 lg:pr-16' : 'flex flex-col gap-5 p-5 sm:p-6'}>
        {/* Identity */}
        <div {...(art ? COVER : {})} className={withArt(art !== null, 'flex flex-wrap items-center gap-x-5 gap-y-3', glass ? `-m-2.5 max-w-full self-start rounded-poke-lg p-2.5 ${GLASS}` : 'max-w-full self-start')}>
          <PlayerAvatar avatarUrl={player.avatar_url} name={player.name} size={96} className="ring-4" />
          <div className="min-w-0 flex-1 basis-40">
            <h1 className="font-heading text-display text-fg [overflow-wrap:anywhere]">{player.name}</h1>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-body text-fg">
              {player.ps_username && (
                <span>
                  <span className="text-fg-muted">{t('header.ps')}</span> {player.ps_username}
                </span>
              )}
              {player.champions_username && (
                <span>
                  <span className="text-fg-muted">{t('header.champions')}</span> {player.champions_username}
                </span>
              )}
            </div>
            {joinedDate && <p className="mt-1 text-caption text-fg-muted">{t('header.memberSince', { date: joinedDate })}</p>}
          </div>
          {action}
        </div>

        {/* Rating and streaks */}
        {(rating !== undefined || streaks) && (
          <div {...(art ? COVER : {})} className={withArt(art !== null, 'flex flex-wrap items-center gap-x-5 gap-y-3 px-1.5', 'max-w-full self-start')}>
            {rating ? (
              <RatingBadge rating={rating.rating} rd={rating.rd} variant="plate" ratedGames={rating.ratedGames} />
            ) : rating === null ? (
              <SkewChip className="px-3 py-1.5">{t('page.unrated')}</SkewChip>
            ) : null}
            {streaks && <StreakChips streaks={streaks} />}
          </div>
        )}

        {/* Headline stats */}
        <ul {...(art ? COVER : {})} className={withArt(art !== null, 'flex flex-wrap gap-x-4 gap-y-2.5 px-1.5', 'max-w-full self-start')}>
          <StatPlate
            label={t('header.record')}
            value={headline.total_draws ? t('header.recordWithDraws', { wins: headline.total_wins, draws: headline.total_draws, losses: headline.total_losses }) : t('header.recordValue', { wins: headline.total_wins, losses: headline.total_losses })}
          />
          <StatPlate label={t('header.winRate')} value={formatter.percentOf(headline.win_rate, 0)} />
          <StatPlate label={t('header.totalKos')} value={headline.total_kos_dealt === null
            ? <><span aria-hidden="true">—</span><span className="sr-only">{t('header.unknown')}</span></>
            : formatter.number(headline.total_kos_dealt)} />
          <StatPlate label={t('header.pokemon')} value={formatter.number(headline.unique_pokemon_used)} />
          {headline.tournaments_won > 0 && (
            <StatPlate label={t('header.titles')} value={formatter.number(headline.tournaments_won)} />
          )}
        </ul>

        {/* Recent form */}
        {recentForm.length > 0 && (
          <div {...(art ? COVER : {})} className={withArt(art !== null, 'flex items-center gap-2.5', glass ? `-m-1.5 self-start rounded-poke-md p-1.5 ${GLASS}` : 'self-start')}>
            <span className="text-caption text-fg-muted">{t('header.form')}</span>
            <div className="flex gap-1">
              {recentForm.map((r, i) => (
                <ResultToken key={i} result={r} />
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Signature team */}
      {signatures && (
        <div
          className={
            art
              ? 'relative flex flex-col gap-4 border-t border-hairline p-5 sm:p-6 lg:border-t-0 lg:pl-4'
              : 'relative flex flex-col gap-4 border-t border-hairline bg-elevated p-5 sm:p-6 lg:border-t-0 lg:pl-4'
          }
        >
          {/* The amber slash between the two sides, as on the versus slab. Over the art the card is one surface, so it goes. */}
          {!art && <span aria-hidden="true" className="absolute inset-y-0 -left-12 hidden w-24 bg-elevated lg:block [transform:skewX(var(--skew))]" />}
          {!art && <span aria-hidden="true" className="absolute inset-y-0 -left-12 hidden w-1 bg-accent-fill lg:block [transform:skewX(var(--skew))]" />}
          <div {...(art ? COVER : {})} className={withArt(glass, 'relative flex items-center gap-2.5', `-m-2 rounded-poke-md p-2 ${GLASS}`)}>
            <ItemIcon item="choice-scarf" />
            <h2 className="min-w-0 flex-1 font-heading text-title text-fg">{t('page.signatures')}</h2>
            <span className="shrink-0 text-caption text-fg-muted tabular-nums">
              {t('header.signatureCount', { count: signatures.length, total: 6 })}
            </span>
          </div>
          <div {...(art ? COVER : {})} className="relative">
            <SignatureTeam signatures={signatures} />
          </div>
        </div>
      )}
    </section>
  );
}
