import type { Metadata } from 'next';
import Link from 'next/link';
import { speciesMetadata } from '@/lib/seo/wiki-metadata';
import { notFound } from 'next/navigation';
import { getStatBarColor, getStatBarWidth } from '@/lib/pkmn/stat-calc';
import { localizeAbility } from '@/lib/pkmn/i18n/names/abilities';
import { localizeStat } from '@/lib/pkmn/i18n/names/misc';
import { localizeSpecies } from '@/lib/pkmn/i18n/names/species';
import type { DataLocale, StatKey } from '@/lib/pkmn/i18n/types';
import { getSession } from '@/lib/auth/helpers';
import { publicReads } from '@/lib/cache/public-reads';
import { phasePublicReads } from '@/lib/cache/phase-public-reads';
import { getPhaseRouteMode } from '@/lib/league-phase/route-mode';
import { getApprovedEntityNotes } from '@/lib/supabase/queries/wiki-entity-notes';
import { getWikiSpeciesDetail, getWikiSpeciesFormeDetail } from '@/lib/wiki/index-rows.server';
import { getDataLocale, getT } from '@/i18n/server';
import type { Translator } from '@/i18n/core';
import { wikiMessages } from '@/i18n/messages/wiki';
import PageContainer from '@/components/ui/PageContainer';
import PokemonSprite from '@/components/shared/PokemonSprite';
import TypeBadge from '@/components/shared/TypeBadge';
import PokemonDetailClient from './PokemonDetailClient';
import WikiAttribution from '@/components/wiki/WikiAttribution';
import WikiNotesSection from '@/components/wiki/WikiNotesSection';
import WikiHeader from '@/components/wiki/WikiHeader';
import WikiLinkList from '@/components/wiki/WikiLinkList';
import { WikiHero, WikiSection } from '@/components/wiki/WikiParts';
import SupplementaryPokemonKos from '@/components/supplementary/SupplementaryPokemonKos';
import { packExtensions } from '@/lib/pack-extensions';
import { historicalCompetitionOptions, readHistoricalUsage } from '@/lib/stats/historical-statistics';
import { pokemonDetailStats } from '@/lib/stats/pokemon-detail';
import type { PokemonSpeciesInfo } from '@/types/game';
import { decodeRouteParam } from '@/lib/utils/route-param';

// Dynamic: the page reads the session (community notes are login-only and
// stay live). The all-time usage block comes from the tagged public read
// cache (60 s, expired by match writes).
export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ name: string }>;
}

export async function generateMetadata({ params }: { params: Promise<{ name: string }> }): Promise<Metadata> {
  const { name } = await params;
  return speciesMetadata(decodeRouteParam(name));
}

export default async function PokemonDetailPage({ params }: PageProps) {
  const { name } = await params;
  const decodedName = decodeRouteParam(name);
  // Locale-neutral species data from the bounded module memo (English names, numbers).
  const species = getWikiSpeciesDetail(decodedName) ?? getWikiSpeciesFormeDetail(decodedName);

  if (!species) notFound();

  const { typeInfo, abilities } = species;
  // Battle-only formes (Mega/Primal/Gigantamax, #141): notes live on the base species' page.
  const baseName = (species as { baseName?: string }).baseName;

  const speciesInfo: PokemonSpeciesInfo = {
    name: species.name,
    types: species.types,
    baseStats: { ...species.baseStats },
    abilities,
  };

  const [session, t, dataLocale] = await Promise.all([getSession(), getT(wikiMessages), getDataLocale()]);
  const phaseMode = getPhaseRouteMode();

  // Fetch default all_time stats + wiki content (notes only when logged in)
  const [aggregate, totalGames, notes, historical, archiveOptions] = await Promise.all([
    publicReads.pokemonAggregate(species.name),
    phaseMode.then((mode) => mode === 'phase' || mode === 'frozen_phase'
      ? phasePublicReads.allTimeGameTotal()
      : publicReads.totalGames('all_time', null)),
    session
      ? phaseMode.then(mode => getApprovedEntityNotes('pokemon', baseName ?? species.name, mode)).then(({ notes }) => notes)
      : Promise.resolve([]),
    readHistoricalUsage({ scopeType: 'all_time', scopeId: null }),
    historicalCompetitionOptions(),
  ]);

  const initialStats = pokemonDetailStats(species.name, aggregate, totalGames, historical.data, historical.history);

  return (
    <PageContainer>
      <WikiHeader />

      {/* Hero: sprite, name, types and base stats on the arena sand */}
      <WikiHero>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:items-center lg:gap-10">
          <div className="flex flex-col items-center gap-5 sm:flex-row lg:gap-6">
            <div className="skew-plate h-52 w-56 shrink-0">
              <span aria-hidden="true" className="skew-plate-bg border border-hairline-strong bg-surface" />
              <span aria-hidden="true" className="skew-plate-underside" />
              <PokemonSprite name={species.name} size={176} animated />
            </div>
            <div className="flex min-w-0 flex-col items-center gap-3 text-center sm:items-start sm:text-left">
              <h1 className="font-heading text-display text-fg [overflow-wrap:anywhere]">
                {localizeSpecies(species.name, dataLocale)}
              </h1>
              <div className="flex flex-wrap justify-center gap-1.5 sm:justify-start">
                {speciesInfo.types.map((type) => (
                  <TypeBadge key={type} type={type} locale={dataLocale} />
                ))}
              </div>
              {abilities.length > 0 && (
                <p className="text-caption text-fg-muted">
                  {abilities.map((ability) => localizeAbility(ability, dataLocale)).join(' / ')}
                </p>
              )}
              {baseName && (
                <Link
                  href={`/pokemon/${encodeURIComponent(baseName)}`}
                  className="text-caption text-fg-muted underline underline-offset-2 hover:text-fg"
                >
                  {t('pokemon.battleOnlyForme', { base: localizeSpecies(baseName, dataLocale) })}
                </Link>
              )}
            </div>
          </div>

          {/* Base Stats */}
          <div className="min-w-0">
            <h2 className="mb-3 font-heading text-title text-fg">{t('pokemon.baseStats')}</h2>
            <BaseStatBars stats={speciesInfo.baseStats} dataLocale={dataLocale} t={t} />
          </div>
        </div>
      </WikiHero>

      {/* Abilities & Type Matchups side by side */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        {/* Abilities */}
        <WikiSection title={t('pokemon.abilities')}>
          <WikiLinkList
            items={species.legalAbilities.map((a) => ({
              key: a.name,
              href: `/wiki/abilities/${encodeURIComponent(a.name)}`,
              label: localizeAbility(a.name, dataLocale),
              meta: a.slot === 'H' ? t('pokemon.hidden') : undefined,
            }))}
          />
        </WikiSection>

        {/* Type Matchups */}
        {typeInfo && (
          <WikiSection title={t('pokemon.typeMatchups')}>
            <dl className="overflow-hidden rounded-poke-lg border border-hairline bg-surface">
              {(
                [
                  ['weak', t('pokemon.weakTo'), 'text-loss', typeInfo.weaknesses],
                  ['resists', t('pokemon.resists'), 'text-win', typeInfo.resistances],
                  ['immune', t('pokemon.immuneTo'), 'text-fg-muted', typeInfo.immunities],
                ] as const
              ).map(
                ([key, label, tone, types]) =>
                  types.length > 0 && (
                    <div
                      key={key}
                      className="grid gap-2 border-b border-hairline px-4 py-3 last:border-b-0 sm:grid-cols-[7rem_minmax(0,1fr)] sm:items-center sm:gap-4"
                    >
                      <dt className={`text-caption font-[550] ${tone}`}>{label}</dt>
                      <dd className="flex flex-wrap gap-1.5">
                        {types.map((type) => (
                          <TypeBadge key={type} type={type} locale={dataLocale} />
                        ))}
                      </dd>
                    </div>
                  ),
              )}
            </dl>
          </WikiSection>
        )}
      </div>

      {/* Stats section and battle-stats block share one scope picker (the client component owns it). */}
      <PokemonDetailClient pokemonName={species.name} initialStats={initialStats} archiveOptions={archiveOptions}>
        {/* Pack extensions (docs/format-packs.md): nothing without a provider. */}
        {!packExtensions.historicalUsage && <SupplementaryPokemonKos species={species.name} />}
      </PokemonDetailClient>

      <WikiNotesSection
        entityType="pokemon"
        entityName={baseName ?? species.name}
        notes={notes}
        unauthenticated={!session}
      />

      <WikiAttribution />
    </PageContainer>
  );
}

const STAT_KEYS: readonly StatKey[] = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];

function BaseStatBars({
  stats,
  dataLocale,
  t,
}: {
  stats: PokemonSpeciesInfo['baseStats'];
  dataLocale: DataLocale;
  t: Translator<typeof wikiMessages.en>;
}) {
  const maxStat = 255;
  const total = Object.values(stats).reduce((sum, v) => sum + v, 0);

  return (
    <div className="flex flex-col gap-2">
      {STAT_KEYS.map((key) => {
        const label = localizeStat(key, dataLocale, 'short');
        const value = stats[key];
        const width = getStatBarWidth(value, maxStat); // 0–180 CSS px equivalent
        const cssWidth = Math.min((width / 180) * 100, 100);
        const { background } = getStatBarColor(value, maxStat);
        return (
          <div key={key} className="grid grid-cols-[3rem_2.25rem_minmax(0,1fr)] items-center gap-2">
            <span className="text-caption font-[550] text-fg-muted">{label}</span>
            <span className="text-right font-mono text-body tabular-nums text-fg">{value}</span>
            <div className="h-3 overflow-hidden rounded-full bg-surface">
              <div className="h-full rounded-full" style={{ width: `${cssWidth}%`, backgroundColor: background }} />
            </div>
          </div>
        );
      })}
      <div className="mt-1 grid grid-cols-[3rem_minmax(0,1fr)] items-baseline gap-2 border-t border-hairline-strong pt-2">
        <span className="text-caption font-[550] text-fg-muted">{t('pokemon.bst')}</span>
        <span className="font-heading text-title tabular-nums text-fg">{total}</span>
      </div>
    </div>
  );
}
