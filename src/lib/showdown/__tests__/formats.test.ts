import { describe, expect, it, vi } from 'vitest';
import { rulesFromBans } from '@/lib/ruleset-kit/effective';
import type {
  LiveLeagueFormatSource,
  LivePinnedRulesetVersion,
  LiveShowdownFormatSources,
} from '@/lib/supabase/queries/ruleset-definitions';

vi.mock('@/lib/supabase/queries/ruleset-definitions', () => ({ listLiveShowdownFormatSources: vi.fn() }));
vi.mock('@/lib/supabase/queries/point-buy-lists', () => ({ getListEntries: vi.fn() }));
vi.mock('@/lib/supabase/queries/draft-pool-entries', () => ({ getPoolEntries: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import {
  buildShowdownFormatsExport,
  leagueFormatVersion,
  narrowRulesToPool,
  planShowdownFormats,
  resolveShowdownFormat,
  showdownFormatVersionToken,
} from '../formats';

// Made-up leagues, rulesets and ids only.
const natDexBans: LivePinnedRulesetVersion = {
  id: 'v-natdex',
  version_no: 1,
  name_text: 'Fixture NatDex',
  resolved: rulesFromBans({
    gen: 9,
    universe: 'national',
    bans: { pokemon: ['Miraidon', 'Koraidon'], items: ['Light Clay'] },
    clauses: ['Species Clause'],
  }),
};
const kitRules: LivePinnedRulesetVersion = {
  id: 'v-kit',
  version_no: 3,
  name_text: 'Fixture Kit Cup',
  resolved: rulesFromBans({ gen: 9, universe: 'national', bans: { pokemon: ['Zacian'] }, clauses: ['Species Clause'] }),
};
const openTour: LivePinnedRulesetVersion = {
  id: 'v-tour',
  version_no: 2,
  name_text: 'Fixture Open',
  resolved: rulesFromBans({ gen: 9, bans: { pokemon: ['Miraidon'] }, clauses: ['Species Clause'] }),
};

function league(overrides: Partial<LiveLeagueFormatSource> & Pick<LiveLeagueFormatSource, 'seasonId' | 'name'>) {
  return {
    formatType: 'singles',
    pointBuyListId: null,
    seasonVersionId: null,
    stages: [],
    ...overrides,
  } satisfies LiveLeagueFormatSource;
}

const sources: LiveShowdownFormatSources = {
  leagues: [
    league({
      seasonId: 's-evo',
      name: 'Fixture Evo League S1',
      formatType: 'evolution_point_buy',
      pointBuyListId: 'list-1',
      seasonVersionId: 'v-natdex',
    }),
    league({ seasonId: 's-draft', name: 'Fixture Draft League S2', formatType: 'draft', seasonVersionId: 'v-natdex' }),
    league({
      seasonId: 's-kit',
      name: 'Fixture Kit Cup',
      formatType: 'custom',
      seasonVersionId: 'v-natdex',
      stages: [
        { versionId: 'v-kit', status: 'upcoming', stageOrder: 2 },
        { versionId: 'v-kit', status: 'active', stageOrder: 1 },
      ],
    }),
  ],
  tournamentVersionIds: ['v-tour'],
  versions: [natDexBans, kitRules, openTour],
};

const pools = new Map<string, string[]>([
  ['s-evo', ['charmander', 'charmeleon', 'charizard', 'Miraidon']],
  ['s-draft', ['Great Tusk', 'Iron Valiant', 'Rotom-Wash']],
]);

describe('Showdown formats export (two metagames per league)', () => {
  const payload = buildShowdownFormatsExport(sources, pools, new Date('2026-12-14T00:00:00Z'));
  const byName = new Map(payload.formats.map((f) => [f.name, f]));

  it('emits a season format and a pool format per live league, named after the league, plus tournament rulesets', () => {
    expect(payload.formats.map((f) => [f.name, f.plcKind])).toEqual([
      ['[PLC] Fixture Draft League S2', 'season'],
      ['[PLC] Fixture Draft League S2 Pool', 'pool'],
      ['[PLC] Fixture Evo League S1', 'season'],
      ['[PLC] Fixture Evo League S1 Pool', 'pool'],
      ['[PLC] Fixture Kit Cup', 'season'],
      ['[PLC] Fixture Kit Cup Pool', 'pool'],
      ['[PLC] Fixture Open v2', 'ruleset'],
    ]);
  });

  it('gives the season and the pool format of a league the same envelope', () => {
    for (const name of ['Fixture Draft League S2', 'Fixture Evo League S1', 'Fixture Kit Cup']) {
      const { plcKind: seasonKind, name: seasonName, ...season } = byName.get(`[PLC] ${name}`)!;
      const { plcKind: poolKind, name: poolName, ...pool } = byName.get(`[PLC] ${name} Pool`)!;
      expect([seasonKind, poolKind]).toEqual(['season', 'pool']);
      expect(seasonName).not.toBe(poolName);
      expect(pool).toEqual(season);
    }
  });

  it('opens exactly the point-buy pool (every stage of every line) minus what the ruleset bans', () => {
    const evo = byName.get('[PLC] Fixture Evo League S1')!;
    expect(evo.banlist).toContain('All Pokemon');
    expect(evo.unbanlist).toEqual(['pokemon:charizard', 'pokemon:charmander', 'pokemon:charmeleon']);
    expect(evo.banlist).toContain('pokemon:charizardmegax');
    expect(evo.unbanlist).not.toContain('pokemon:miraidon');
    expect(evo.banlist).toContain('item:lightclay');
  });

  it('opens a draft pool from its entry names', () => {
    const draft = byName.get('[PLC] Fixture Draft League S2')!;
    expect(draft.unbanlist).toEqual(['pokemon:greattusk', 'pokemon:ironvaliant', 'pokemon:rotomwash']);
  });

  it('keeps the pinned ruleset as the envelope of a league without a pool', () => {
    const kit = byName.get('[PLC] Fixture Kit Cup Pool')!;
    expect(kit.banlist).toEqual(['pokemon:zacian']);
    expect(kit.unbanlist).toEqual([]);
  });

  it('gives each format an opaque version token: one per pinned version, shared by a league\'s two formats', () => {
    for (const format of payload.formats) expect(format.plcVersion).toMatch(/^[a-f0-9]{16}$/);
    expect(byName.get('[PLC] Fixture Kit Cup')!.plcVersion).toBe(showdownFormatVersionToken('v-kit'));
    expect(byName.get('[PLC] Fixture Kit Cup Pool')!.plcVersion).toBe(showdownFormatVersionToken('v-kit'));
    expect(byName.get('[PLC] Fixture Evo League S1')!.plcVersion).toBe(showdownFormatVersionToken('v-natdex'));
    expect(byName.get('[PLC] Fixture Open v2')!.plcVersion).toBe(showdownFormatVersionToken('v-tour'));
    expect(showdownFormatVersionToken('v-kit')).not.toBe(showdownFormatVersionToken('v-natdex'));
  });

  it('keeps a league\'s format name when its pin changes, and changes its version token', () => {
    const repinned: LiveShowdownFormatSources = {
      ...sources,
      leagues: sources.leagues.map((l) => (l.seasonId === 's-kit' ? { ...l, stages: [] } : l)),
    };
    const after = new Map(buildShowdownFormatsExport(repinned, pools).formats.map((f) => [f.name, f]));
    expect(after.get('[PLC] Fixture Kit Cup')!.plcVersion).toBe(showdownFormatVersionToken('v-natdex'));
    expect(after.get('[PLC] Fixture Kit Cup')!.plcVersion).not.toBe(byName.get('[PLC] Fixture Kit Cup')!.plcVersion);
  });

  it('carries no ids', () => {
    const raw = JSON.stringify(payload);
    for (const id of ['s-evo', 's-draft', 's-kit', 'v-natdex', 'v-kit', 'v-tour', 'list-1']) {
      expect(raw).not.toContain(id);
    }
  });
});

describe('leagueFormatVersion', () => {
  const versions = new Map([natDexBans, kitRules, openTour].map((v) => [v.id, v]));

  it('takes the pin of the active stage over the season pin', () => {
    expect(leagueFormatVersion(sources.leagues[2], versions)?.id).toBe('v-kit');
  });

  it('takes the first upcoming stage when no stage is active', () => {
    const l = league({
      seasonId: 's',
      name: 'L',
      seasonVersionId: 'v-natdex',
      stages: [
        { versionId: 'v-tour', status: 'upcoming', stageOrder: 3 },
        { versionId: 'v-kit', status: 'upcoming', stageOrder: 2 },
      ],
    });
    expect(leagueFormatVersion(l, versions)?.id).toBe('v-kit');
  });

  it('falls back to the season pin only when no live stage has a readable pin', () => {
    const l = league({
      seasonId: 's',
      name: 'L',
      seasonVersionId: 'v-natdex',
      stages: [{ versionId: 'v-missing', status: 'active', stageOrder: 1 }],
    });
    expect(leagueFormatVersion(l, versions)?.id).toBe('v-natdex');
    expect(leagueFormatVersion(league({ seasonId: 's', name: 'L' }), versions)).toBeNull();
  });
});

describe('format names and ids', () => {
  it('strips the characters the formats protocol uses as separators', () => {
    const plan = planShowdownFormats({
      leagues: [league({ seasonId: 's', name: ' Liga | Nord,  S1 ', seasonVersionId: 'v-natdex' })],
      tournamentVersionIds: [],
      versions: [natDexBans],
    });
    expect(plan.formats.map((f) => f.name)).toEqual(['[PLC] Liga Nord S1', '[PLC] Liga Nord S1 Pool']);
  });

  it('drops every format whose id two sources claim, and ingest calls such an id ambiguous', () => {
    const clashing: LiveShowdownFormatSources = {
      leagues: [
        league({ seasonId: 'a', name: 'Twin League', seasonVersionId: 'v-natdex' }),
        league({ seasonId: 'b', name: 'Twin-League', seasonVersionId: 'v-kit' }),
        league({ seasonId: 'c', name: 'Solo', seasonVersionId: 'v-kit' }),
      ],
      tournamentVersionIds: [],
      versions: [natDexBans, kitRules],
    };
    const plan = planShowdownFormats(clashing);
    expect(plan.formats.map((f) => f.formatId)).toEqual(['plcsolo', 'plcsolopool']);
    expect(resolveShowdownFormat('plctwinleague', clashing)).toEqual({ kind: 'ambiguous' });
    expect(resolveShowdownFormat('plctwinleaguepool', clashing)).toEqual({ kind: 'ambiguous' });
  });
});

describe('resolveShowdownFormat', () => {
  it('tells season, pool, tournament ruleset and unknown formats apart', () => {
    expect(resolveShowdownFormat('plcfixtureevoleagues1', sources)).toEqual({
      kind: 'season',
      seasonId: 's-evo',
      versionId: 'v-natdex',
    });
    expect(resolveShowdownFormat('[PLC] Fixture Evo League S1 Pool', sources)).toEqual({ kind: 'pool', seasonId: 's-evo' });
    expect(resolveShowdownFormat('plcfixturekitcup', sources)).toEqual({
      kind: 'season',
      seasonId: 's-kit',
      versionId: 'v-kit',
    });
    expect(resolveShowdownFormat('plcfixtureopenv2', sources)).toEqual({ kind: 'ruleset', versionId: 'v-tour' });
    expect(resolveShowdownFormat('plcfixturenatdexv1', sources)).toEqual({ kind: 'unknown' });
  });
});

describe('narrowRulesToPool', () => {
  it('leaves a ruleset without a pool untouched and intersects an allowlist with the pool', () => {
    expect(narrowRulesToPool(natDexBans.resolved, [])).toBe(natDexBans.resolved);
    const allow = rulesFromBans({ gen: 9, allow: { pokemon: ['Pikachu', 'Raichu'] } });
    expect(narrowRulesToPool(allow, ['Raichu', 'Mew']).pokemon).toEqual({ mode: 'allow', ids: ['raichu'] });
  });
});
