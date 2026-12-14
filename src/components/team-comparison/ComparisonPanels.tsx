'use client';

import { useDataLocale, useFormatter, useT } from '@/i18n/client';
import { teamComparisonMessages } from '@/i18n/messages/team-comparison';
import PokemonSprite from '@/components/shared/PokemonSprite';
import PkmnName from '@/components/shared/PkmnName';
import { localizeName } from '@/lib/pkmn/i18n/names';
import type { ComparisonRoster, StabHit } from '@/lib/team-comparison';
import styles from './team-comparison.module.css';

export interface ComparisonPanelTitles {
  first: string;
  second: string;
  firstHits: string;
  secondHits: string;
}

/**
 * The two rosters side by side, the typing note and the super-effective STAB hits in both directions: the body of the
 * draft's team comparison, shared with the match page. Renders a fragment, so the caller owns the spacing.
 */
export default function ComparisonPanels({ first, second, firstHits, secondHits, titles }: {
  first: ComparisonRoster;
  second: ComparisonRoster;
  firstHits: StabHit[];
  secondHits: StabHit[];
  titles: ComparisonPanelTitles;
}) {
  const t = useT(teamComparisonMessages);
  const f = useFormatter();
  const dl = useDataLocale();
  const missingTypes = [...first.pokemon, ...second.pokemon].some((pokemon) => pokemon.types.length === 0);

  function roster(team: ComparisonRoster, title: string) {
    return <section className={styles.roster}>
      <h3 className="font-heading text-lg font-bold">{title}</h3>
      {team.hidden ? <p className="text-fg-muted">{t('hidden')}</p> : team.pokemon.length === 0 ? <p className="text-fg-muted">{t('emptyRoster')}</p> :
        <ul className={styles.pokemon}>
          {team.pokemon.map((pokemon) => <li key={pokemon.species}>
            <PokemonSprite name={pokemon.species} size={48} />
            <div><span className="font-semibold"><PkmnName kind="species" name={pokemon.species} /></span>
              <p className="text-sm text-fg-muted">{pokemon.types.length === 0 ? t('unknown') : f.list(pokemon.types.map((type) => localizeName('type', type, dl)))}</p>
            </div>
          </li>)}
        </ul>}
    </section>;
  }

  function hits(entries: StabHit[], title: string) {
    return <section className={styles.coverage}>
      <h3 className="font-heading font-bold">{title}</h3>
      {first.hidden || second.hidden || !first.pokemon.length || !second.pokemon.length ?
        <p className="text-sm text-fg-muted">{t('unavailable')}</p> : <>
          {missingTypes && <p className="mt-3 text-sm text-fg-muted">{t('partial')}</p>}
          {entries.length === 0 ? !missingTypes && <p className="text-sm text-fg-muted">{t('emptyHits')}</p> :
            <ul className="mt-3 space-y-2 text-sm">{entries.map((hit) => <li key={hit.attacker + ':' + hit.defender + ':' + hit.type}>
            {t('hit', { attacker: localizeName('species', hit.attacker, dl), defender: localizeName('species', hit.defender, dl), type: localizeName('type', hit.type, dl), multiplier: f.number(hit.multiplier) })}
          </li>)}</ul>}
        </>}
    </section>;
  }

  return <>
    <div className={styles.columns}>{roster(first, titles.first)}{roster(second, titles.second)}</div>
    <p className="text-sm text-fg-muted">{t('note')}</p>
    <div className={styles.columns}>{hits(firstHits, titles.firstHits)}{hits(secondHits, titles.secondHits)}</div>
  </>;
}
