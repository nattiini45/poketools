import { describe, expect, it } from 'vitest';
import { CLAUSES } from '../clauses';
import {
  SHOWDOWN_CLAUSE_BANS,
  showdownChallengeFormat,
  showdownFormatName,
  toShowdownChallenge,
  toShowdownFormatEntry,
  type ChallengeSpeciesLookup,
} from '../showdown-challenge';
import { rulesFromBans } from '@/lib/ruleset-kit/effective';

describe('toShowdownChallenge', () => {
  it('writes a National Dex AG challenge with the exact allowlist, bans and clauses', () => {
    const resolved = rulesFromBans({
      gen: 9,
      universe: 'national',
      allow: { pokemon: ['Pikachu', 'Vivillon-Icy-Snow'] },
      bans: { items: ['Light Clay', 'Normalium Z'], abilities: ['Moody', 'Snow Cloak'] },
      clauses: ['Species Clause', 'Item Clause', 'Terastal Clause'],
    });
    const challenge = toShowdownChallenge(resolved);
    expect(challenge.startsWith('gen9nationaldexag @@@ -All Pokemon, +pokemon:pikachu, +pokemon:vivillonicysnow')).toBe(true);
    expect(challenge).toContain('-item:lightclay');
    expect(challenge).toContain('-item:normaliumz');
    expect(challenge).toContain('-ability:moody');
    expect(challenge).toContain('-ability:snowcloak');
    expect(challenge).toContain('Item Clause');
    expect(challenge).toContain('Species Clause');
    expect(challenge).toContain('Terastal Clause');
    expect(challenge).not.toContain('Sleep Clause');
  });

  it('keeps block lists and other allowlist categories', () => {
    const resolved = rulesFromBans({ gen: 9, universe: 'national', bans: { pokemon: ['Garchomp'] }, allow: { moves: ['Thunder Shock'] } });
    expect(toShowdownChallenge(resolved)).toBe('gen9nationaldexag @@@ -pokemon:garchomp, -All Moves, +move:thundershock');
  });

  it('prefixes every entry with its kind, so an id shared by a move and an item is unambiguous', () => {
    const resolved = rulesFromBans({ gen: 9, universe: 'national', bans: { moves: ['Metronome'], items: ['Metronome'] } });
    const rules = toShowdownChallenge(resolved).split(' @@@ ')[1].split(', ');
    expect(rules).toContain('-move:metronome');
    expect(rules).toContain('-item:metronome');
    expect(rules).not.toContain('-metronome');
  });

  it('closes every forme of an allowed base species that the allowlist does not list, and folds cosmetic formes into their base', () => {
    const lookup: ChallengeSpeciesLookup = (id) => {
      if (id === 'rayquaza') return { cosmeticOf: null, formes: ['rayquazamega'] };
      if (id === 'rotom') return { cosmeticOf: null, formes: ['rotomheat', 'rotomwash'] };
      if (id === 'rotomheat') return { cosmeticOf: null, formes: [] };
      if (id === 'vivillonicysnow') return { cosmeticOf: 'vivillon', formes: [] };
      return null;
    };
    const resolved = rulesFromBans({
      gen: 9,
      universe: 'national',
      allow: { pokemon: ['Rayquaza', 'Rotom', 'Rotom-Heat', 'Vivillon-Icy-Snow', 'Vivillon'] },
    });
    const rules = toShowdownChallenge(resolved, lookup).split(' @@@ ')[1].split(', ');
    expect(rules).toContain('+pokemon:rayquaza');
    expect(rules).toContain('-pokemon:rayquazamega');
    expect(rules).toContain('-pokemon:rotomwash');
    expect(rules).not.toContain('-pokemon:rotomheat');
    expect(rules).toContain('+pokemon:rotomheat');
    expect(rules).not.toContain('+pokemon:vivillonicysnow');
    // `vivillon` is listed twice (itself and as the base of the cosmetic forme) but written once.
    expect(rules.filter((rule) => rule === '+pokemon:vivillon')).toHaveLength(1);
  });
});

describe('showdownChallengeFormat', () => {
  it('derives the base format from the generation, universe and game type', () => {
    expect(showdownChallengeFormat({ gen: 9, universe: 'national', doubles: false })).toBe('gen9nationaldexag');
    expect(showdownChallengeFormat({ gen: 9, universe: 'standard', doubles: false })).toBe('gen9anythinggoes');
    expect(showdownChallengeFormat({ gen: 7, universe: 'standard', doubles: false })).toBe('gen7anythinggoes');
    expect(showdownChallengeFormat({ gen: 9, universe: 'standard', doubles: true })).toBe('gen9doublescustomgame');
    expect(showdownChallengeFormat({ gen: 8, universe: 'national', doubles: false })).toBe('gen8customgame');
    expect(showdownChallengeFormat({ gen: 4, universe: 'standard', doubles: false })).toBe('gen4customgame');
  });

  it('starts the challenge with the ruleset format, not a fixed one', () => {
    const resolved = rulesFromBans({ gen: 7, universe: 'standard' });
    expect(toShowdownChallenge(resolved).startsWith('gen7anythinggoes @@@')).toBe(true);
  });
});

describe('toShowdownFormatEntry parity with toShowdownChallenge (Step 3.1)', () => {
  function joinEntryLikePs(entry: ReturnType<typeof toShowdownFormatEntry>): {
    baseFormat: string;
    clauses: string[];
    bans: string[];
    unbans: string[];
  } {
    const [baseFormat, ...clauses] = entry.ruleset;
    return {
      baseFormat,
      clauses: clauses.map((c) => (c === 'Item Clause = 1' ? 'Item Clause' : c)),
      bans: entry.banlist.map((b) => `-${b}`),
      unbans: entry.unbanlist.map((u) => `+${u}`),
    };
  }

  it('matches toShowdownChallenge rule-for-rule across NatDex allowlists, blocklists, doubles, and AG clauses', () => {
    const lookup: ChallengeSpeciesLookup = (id) => {
      if (id === 'rayquaza') return { cosmeticOf: null, formes: ['rayquazamega'] };
      if (id === 'vivillonicysnow') return { cosmeticOf: 'vivillon', formes: [] };
      return null;
    };

    const fixtures = [
      rulesFromBans({
        gen: 9,
        universe: 'national',
        allow: { pokemon: ['Pikachu', 'Rayquaza', 'Vivillon-Icy-Snow'] },
        bans: { items: ['Light Clay', 'Metronome'], moves: ['Metronome'], abilities: ['Moody'] },
        clauses: ['Species Clause', 'Item Clause', 'Terastal Clause', 'Endless Battle Clause'],
      }),
      rulesFromBans({
        gen: 9,
        universe: 'standard',
        doubles: true,
        bans: { pokemon: ['Miraidon', 'Koraidon'], moves: ['Dark Void'] },
        clauses: ['Species Clause', 'Item Clause'],
      }),
      rulesFromBans({
        gen: 7,
        universe: 'standard',
        bans: { pokemon: ['Garchomp'] },
        allow: { moves: ['Thunder Shock'] },
      }),
    ];

    for (const [idx, resolved] of fixtures.entries()) {
      const challenge = toShowdownChallenge(resolved, lookup);
      const [challengeBase, challengeRuleStr] = challenge.split(' @@@ ');
      const challengeRules = challengeRuleStr ? challengeRuleStr.split(', ').filter(Boolean) : [];

      const entry = toShowdownFormatEntry(showdownFormatName(`Fixture ${idx}`, 1), resolved, lookup);
      expect(entry.name).toBe(`[PLC] Fixture ${idx} v1`);
      expect(entry.mod).toBe(`gen${resolved.gen}`);
      expect(entry.gameType).toBe(resolved.doubles ? 'doubles' : 'singles');

      const joined = joinEntryLikePs(entry);
      expect(joined.baseFormat).toBe(challengeBase);
      expect(new Set(joined.bans)).toEqual(new Set(challengeRules.filter((r) => r.startsWith('-'))));
      expect(new Set(joined.unbans)).toEqual(new Set(challengeRules.filter((r) => r.startsWith('+'))));

      const challengeClauses = challengeRules.filter((r) => !r.startsWith('-') && !r.startsWith('+'));
      const expectedClauses = challengeClauses.filter(
        (c) =>
          !(
            c === 'Endless Battle Clause' &&
            (challengeBase.endsWith('anythinggoes') || challengeBase === 'gen9nationaldexag')
          ),
      );
      expect(joined.clauses).toEqual(expectedClauses);
    }
  });
});

describe('clauses Showdown has no rule for', () => {
  it('writes the Moody Clause as a ban of the Moody ability', () => {
    const resolved = rulesFromBans({ gen: 9, universe: 'national', clauses: ['Species Clause', 'Moody Clause'] });
    const entry = toShowdownFormatEntry(showdownFormatName('Moody', 1), resolved);
    expect(entry.ruleset).toEqual(['gen9nationaldexag', 'Species Clause']);
    expect(entry.banlist).toEqual(['ability:moody']);
    expect(toShowdownChallenge(resolved)).toBe('gen9nationaldexag @@@ -ability:moody, Species Clause');
  });

  it('does not ban Moody twice when the ruleset already bans it', () => {
    const resolved = rulesFromBans({
      gen: 9,
      universe: 'national',
      bans: { abilities: ['Moody'] },
      clauses: ['Moody Clause'],
    });
    const entry = toShowdownFormatEntry(showdownFormatName('Moody', 1), resolved);
    expect(entry.banlist.filter((b) => b === 'ability:moody')).toHaveLength(1);
    expect(entry.ruleset).toEqual(['gen9nationaldexag']);
    expect(toShowdownChallenge(resolved).match(/-ability:moody/g)).toHaveLength(1);
  });

  it('keeps Moody out of an ability allowlist', () => {
    const resolved = rulesFromBans({
      gen: 9,
      universe: 'national',
      allow: { abilities: ['Moody', 'Levitate'] },
      clauses: ['Moody Clause'],
    });
    const entry = toShowdownFormatEntry(showdownFormatName('Moody', 1), resolved);
    expect(entry.unbanlist).toEqual(['ability:levitate']);
    expect(toShowdownChallenge(resolved)).not.toContain('ability:moody');
  });

  it('emits only rule names Showdown knows: every catalog clause is a Showdown rule or written as a ban', () => {
    // Rule names of smogon/pokemon-showdown data/rulesets.ts that the clause catalog uses.
    const SHOWDOWN_RULES = new Set([
      'Species Clause', 'Item Clause', 'Sleep Clause Mod', 'OHKO Clause', 'Evasion Clause',
      'Evasion Abilities Clause', 'Evasion Items Clause', 'Evasion Moves Clause', 'Endless Battle Clause',
      'Dynamax Clause', 'Terastal Clause', 'Tera Type Preview', 'Baton Pass Clause', 'Nickname Clause',
      'Gravity Sleep Clause', 'Accuracy Moves Clause', 'Sleep Moves Clause', 'DryPass Clause', 'Gems Clause',
      'Same Type Clause', 'Freeze Clause Mod', 'One Boost Passer Clause', 'Baton Pass Trap Clause',
      'Mega Rayquaza Clause',
    ]);
    const unknown = CLAUSES.map((c) => c.name).filter((n) => !SHOWDOWN_RULES.has(n) && !(n in SHOWDOWN_CLAUSE_BANS));
    expect(unknown).toEqual([]);

    const resolved = rulesFromBans({ gen: 9, universe: 'national', clauses: CLAUSES.map((c) => c.name) });
    const entry = toShowdownFormatEntry(showdownFormatName('All', 1), resolved);
    for (const rule of entry.ruleset.slice(1)) {
      expect(SHOWDOWN_RULES.has(rule.replace(/ = \d+$/, '')), rule).toBe(true);
    }
  });
});
