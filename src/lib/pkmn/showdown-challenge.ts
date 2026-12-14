/**
 * Copyable Pokémon Showdown challenge rules and server format entries for a frozen ruleset. Pure and client-safe:
 * resolved rules store dex ids, and Showdown applies the same id folding to custom-rule entries. Allowlists first rule
 * out the whole category.
 *
 * Three facts about Showdown's custom-rule parser shape the output:
 *  - an id that names more than one kind of entry is refused ("More than one thing matches ... use something like
 *    -item:metronome"; `metronome` is a move and an item), so every entry carries its kind: `+pokemon:pikachu`,
 *    `-move:metronome`, `-item:metronome`;
 *  - a rule that names a BASE species (`+pokemon:rayquaza`) covers all its formes, Megas and Primals included, so an
 *    allowlist entry is followed by an explicit `-pokemon:<forme>` for every forme the ruleset does not list;
 *  - Showdown cannot tell the patterns of a cosmetic forme apart (Vivillon, Deerling and Sawsbuck seasons), so a cosmetic
 *    entry becomes its base species. The app's own team check still enforces the exact pattern.
 * The forme facts come from the dex, which this file does not import (it is client-safe): a caller that has the dex passes a
 * `lookup`. Without one the output is the plain per-entry list, which is right for a ruleset without formes.
 *
 * Not expressible in a challenge: level rules, the app's team constraints, and the per-player pools of a community preset.
 */
import { clauseName } from './clauses';
import type { ResolvedList, ResolvedRules, RulesetCategory } from '@/lib/ruleset-kit/types';

export const PLC_FORMAT_PREFIX = '[PLC] ';
export const PLC_FORMAT_ID_PREFIX = 'plc';

const ALL: Record<RulesetCategory, string> = {
  pokemon: 'All Pokemon',
  moves: 'All Moves',
  items: 'All Items',
  abilities: 'All Abilities',
};

/** Showdown's name for the kind of entry, the prefix that disambiguates an id. */
const KIND: Record<RulesetCategory, string> = {
  pokemon: 'pokemon',
  moves: 'move',
  items: 'item',
  abilities: 'ability',
};

/** What the dex says about a Pokémon id, as far as a challenge needs it. */
export interface ChallengeSpeciesInfo {
  /** For a cosmetic forme (a pattern or season with the same battle data), the id of its base species; else null. */
  cosmeticOf: string | null;
  /** For a base species, the ids of its other formes (Megas, Primals, Origin formes, regional formes); else empty. */
  formes: readonly string[];
}

/**
 * The dex lookup a caller with the dex supplies; null for an id the dex does not know. `has`, when set, says whether
 * Showdown knows an entry at all: an entry it does not know is left out of every ban and unban (Showdown rejects a
 * format that names one, and banning an entry it does not have changes nothing).
 */
export type ChallengeSpeciesLookup = ((id: string) => ChallengeSpeciesInfo | null) & {
  has?: (category: RulesetCategory, id: string) => boolean;
};

function knownIds(category: RulesetCategory, ids: readonly string[], lookup: ChallengeSpeciesLookup | undefined): string[] {
  const has = lookup?.has;
  return has ? ids.filter((id) => has(category, id)) : [...ids];
}

/** Structured decomposition of a frozen ruleset into PS format/challenge pieces. */
export interface ShowdownRulePieces {
  baseFormat: string;
  mod: string;
  gameType: 'singles' | 'doubles';
  clauses: string[];
  /** Entries to ban, without leading `-`. Includes `All <Category>` and closed formes for allowlists. */
  banlist: string[];
  /** Entries to unban, without leading `+`. */
  unbanlist: string[];
  /** Restricted entries without leading `*` (currently empty; reserved for future rules). */
  restricted: string[];
  /** Exact ordered rule strings for `toShowdownChallenge` (`-`/`+` prefixed + clauses). */
  challengeRules: string[];
}

/** Pokémon Showdown `config/formats.ts` entry shape produced by `toShowdownFormatEntry`. */
export interface ShowdownFormatEntry {
  name: string;
  mod: string;
  gameType: 'singles' | 'doubles';
  ruleset: string[];
  banlist: string[];
  unbanlist: string[];
  restricted: string[];
}

const entry = (category: RulesetCategory, id: string): string => `${KIND[category]}:${id}`;

interface CategoryPieces {
  bans: string[];
  unbans: string[];
  challengeRules: string[];
}

function allowPokemonPieces(list: ResolvedList, lookup: ChallengeSpeciesLookup | undefined): CategoryPieces {
  const ids = knownIds('pokemon', list.ids, lookup);
  const allowed = new Set(ids);
  const allow = new Set<string>();
  const forbidden = new Set<string>();
  for (const id of ids) {
    const info = lookup?.(id) ?? null;
    allow.add(entry('pokemon', info?.cosmeticOf ?? id));
    // A base-species rule opens every forme: close the ones the ruleset does not list.
    for (const forme of info?.formes ?? []) if (!allowed.has(forme)) forbidden.add(entry('pokemon', forme));
  }
  const unbans = [...allow];
  const closedFormes = [...forbidden];
  return {
    bans: [ALL.pokemon, ...closedFormes],
    unbans,
    challengeRules: [`-${ALL.pokemon}`, ...unbans.map((rule) => `+${rule}`), ...closedFormes.map((rule) => `-${rule}`)],
  };
}

function listPieces(
  category: RulesetCategory,
  list: ResolvedList,
  lookup: ChallengeSpeciesLookup | undefined,
): CategoryPieces {
  if (list.mode === 'allow') {
    if (category === 'pokemon') return allowPokemonPieces(list, lookup);
    const unbans = knownIds(category, list.ids, lookup).map((id) => entry(category, id));
    return {
      bans: [ALL[category]],
      unbans,
      challengeRules: [`-${ALL[category]}`, ...unbans.map((rule) => `+${rule}`)],
    };
  }
  const bans = knownIds(category, list.ids, lookup).map((id) => entry(category, id));
  return {
    bans,
    unbans: [],
    challengeRules: bans.map((rule) => `-${rule}`),
  };
}

/**
 * The Showdown format the challenge is added to. A format with bans of its own would keep them next to ours, so the base is
 * the least restrictive one that has the generation, universe and game type: Anything Goes (Gen 6-9), National Dex AG
 * (Gen 9), else the generation's Custom Game.
 */
export function showdownChallengeFormat(rules: Pick<ResolvedRules, 'gen' | 'universe' | 'doubles'>): string {
  const { gen, universe, doubles } = rules;
  if (!doubles && universe === 'national' && gen === 9) return 'gen9nationaldexag';
  if (!doubles && universe === 'standard' && gen >= 6 && gen <= 9) return `gen${gen}anythinggoes`;
  return `gen${gen}${doubles ? 'doubles' : ''}customgame`;
}

/** Kind of a PokéTools format on our Showdown server: a league's official format, its open test format, or a ruleset's. */
export type PlcFormatKind = 'season' | 'pool' | 'ruleset';

export const PLC_POOL_FORMAT_SUFFIX = ' Pool';

/** A label as Showdown's protocol can carry it: `|` separates entries and `,` the display code in `|formats|`. */
function cleanFormatLabel(label: string): string {
  return label.replace(/[\r\n|,]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Canonical PokéTools format display name on our Showdown server (`[PLC] <ruleset name> v<version>`). */
export function showdownFormatName(rulesetName: string, versionNo: number): string {
  return `${PLC_FORMAT_PREFIX}${cleanFormatLabel(rulesetName)} v${versionNo}`;
}

/**
 * A league's two formats on our Showdown server: `[PLC] <league name>` for official battles and
 * `[PLC] <league name> Pool` for test battles. Null for a name with nothing printable left.
 */
export function showdownLeagueFormatName(leagueName: string, kind: 'season' | 'pool'): string | null {
  const clean = cleanFormatLabel(leagueName);
  if (!toShowdownFormatId(clean)) return null;
  return `${PLC_FORMAT_PREFIX}${clean}${kind === 'pool' ? PLC_POOL_FORMAT_SUFFIX : ''}`;
}

/** Derive Pokémon Showdown's canonical format id (`toID(name)`). */
export function toShowdownFormatId(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Catalog clauses Showdown has no rule for, written as the ban they stand for. The "Moody Clause" of the
 * tournament threads is the ban of the Moody ability (`preset-data/tour-overlay.ts`); Showdown rejects a
 * format whose ruleset names an unknown rule.
 */
export const SHOWDOWN_CLAUSE_BANS: Readonly<Record<string, { category: RulesetCategory; id: string }>> = {
  'Moody Clause': { category: 'abilities', id: 'moody' },
};

/** Extract structured rule pieces shared by `toShowdownChallenge` and `toShowdownFormatEntry`. */
export function buildShowdownRulePieces(
  resolved: ResolvedRules,
  lookup?: ChallengeSpeciesLookup,
): ShowdownRulePieces {
  const baseFormat = showdownChallengeFormat(resolved);
  const banlist: string[] = [];
  const unbanlist: string[] = [];
  const challengeRules: string[] = [];

  for (const category of ['pokemon', 'moves', 'items', 'abilities'] as const) {
    const pieces = listPieces(category, resolved[category], lookup);
    banlist.push(...pieces.bans);
    unbanlist.push(...pieces.unbans);
    challengeRules.push(...pieces.challengeRules);
  }

  const clauses: string[] = [];
  for (const clause of resolved.clauses.map(clauseName)) {
    const ban = SHOWDOWN_CLAUSE_BANS[clause];
    if (!ban) {
      clauses.push(clause);
      continue;
    }
    const rule = entry(ban.category, ban.id);
    if (resolved[ban.category].mode === 'allow') {
      const at = unbanlist.indexOf(rule);
      if (at >= 0) unbanlist.splice(at, 1);
      const challengeAt = challengeRules.indexOf(`+${rule}`);
      if (challengeAt >= 0) challengeRules.splice(challengeAt, 1);
    } else if (!banlist.includes(rule)) {
      banlist.push(rule);
      challengeRules.push(`-${rule}`);
    }
  }
  challengeRules.push(...clauses);

  return {
    baseFormat,
    mod: `gen${resolved.gen}`,
    gameType: resolved.doubles ? 'doubles' : 'singles',
    clauses,
    banlist,
    unbanlist,
    restricted: [],
    challengeRules,
  };
}

/**
 * Clauses already implied by `Standard AG` (used by `gen*anythinggoes` and `gen9nationaldexag`).
 * Upstream PS's `DexFormats.getRuleTable` throws if a format's `ruleset` repeats a rule already
 * inherited from its base format, so `toShowdownFormatEntry` omits them when inheriting AG.
 */
const STANDARD_AG_IMPLIED_CLAUSES = new Set(['Endless Battle Clause']);

function formatClauseForServer(clause: string, baseFormat: string): string | null {
  if (clause === 'Item Clause') return 'Item Clause = 1';
  if ((baseFormat.endsWith('anythinggoes') || baseFormat === 'gen9nationaldexag') && STANDARD_AG_IMPLIED_CLAUSES.has(clause)) {
    return null;
  }
  return clause;
}

/**
 * Build a Pokémon Showdown `config/formats.ts` entry for a frozen ruleset version.
 * Keeps exact semantic parity with `toShowdownChallenge`.
 */
export function toShowdownFormatEntry(
  name: string,
  resolved: ResolvedRules,
  lookup?: ChallengeSpeciesLookup,
): ShowdownFormatEntry {
  const pieces = buildShowdownRulePieces(resolved, lookup);
  const ruleset: string[] = [pieces.baseFormat];
  const seenClauses = new Set<string>(ruleset);

  for (const clause of pieces.clauses) {
    const serverClause = formatClauseForServer(clause, pieces.baseFormat);
    if (serverClause && !seenClauses.has(serverClause)) {
      seenClauses.add(serverClause);
      ruleset.push(serverClause);
    }
  }

  return {
    name,
    mod: pieces.mod,
    gameType: pieces.gameType,
    ruleset,
    banlist: pieces.banlist,
    unbanlist: pieces.unbanlist,
    restricted: pieces.restricted,
  };
}

/** `gen9nationaldexag @@@ …`, with deterministic comma-separated custom rules. */
export function toShowdownChallenge(resolved: ResolvedRules, lookup?: ChallengeSpeciesLookup): string {
  const pieces = buildShowdownRulePieces(resolved, lookup);
  return `${pieces.baseFormat} @@@ ${pieces.challengeRules.join(', ')}`;
}
