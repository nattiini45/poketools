import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ from: vi.fn() }));
const routeMode = vi.hoisted(() => ({ value: 'legacy' as 'legacy' | 'phase' }));
const pages = vi.hoisted(() => ({ byLabel: new Map<string, unknown[]>() }));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/client', () => ({ supabase: db }));
vi.mock('@/lib/league-phase/route-mode', () => ({ requireOpenPhaseRouteMode: async () => routeMode.value }));
vi.mock('@/lib/supabase/read-bounded-pages', () => ({
  readBoundedPages: async (_read: unknown, opts: { label: string }) => ({
    rows: pages.byLabel.get(opts.label) ?? [],
    truncated: false,
  }),
}));

import { findOpenMatchesForShowdownBattle } from '../showdown-battles';

function matchQuery() {
  const value = { data: [], error: null };
  const builder = {
    select: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    or: vi.fn().mockReturnThis(),
    then: (resolve: (result: typeof value) => unknown) => Promise.resolve(resolve(value)),
  };
  return builder;
}

const LABEL = 'findOpenMatchesForShowdownBattle';

beforeEach(() => {
  vi.clearAllMocks();
  pages.byLabel.clear();
  pages.byLabel.set(`${LABEL}:seasons`, [
    { id: 'league-1', ruleset_id: 'ver-season' },
    { id: 'league-2', ruleset_id: 'ver-a' },
  ]);
});

describe('findOpenMatchesForShowdownBattle, season format', () => {
  it('looks only at stages of its league whose pin is the format version (stage pin, else the season pin)', async () => {
    routeMode.value = 'legacy';
    pages.byLabel.set(`${LABEL}:tournaments`, [
      { id: 'stage-a', season_id: 'league-1', ruleset_id: 'ver-a' },
      { id: 'stage-b', season_id: 'league-1', ruleset_id: 'ver-b' },
      { id: 'stage-unpinned', season_id: 'league-1', ruleset_id: null },
      { id: 'other-league-stage', season_id: 'league-2', ruleset_id: null },
    ]);
    const matches = matchQuery();
    db.from.mockReturnValueOnce(matches);

    await findOpenMatchesForShowdownBattle({
      playerAId: 'p1',
      playerBId: 'p2',
      scope: { seasonId: 'league-1', rulesetVersionId: 'ver-a' },
    });

    expect(db.from).toHaveBeenCalledWith('matches');
    expect(matches.in).toHaveBeenCalledWith('tournament_id', ['stage-a']);
  });

  it('counts an unpinned phase under the season pin, and skips a phase pinning another version', async () => {
    routeMode.value = 'phase';
    pages.byLabel.set(`${LABEL}:tournaments`, []);
    pages.byLabel.set(`${LABEL}:league_phases`, [
      { id: 'phase-other-pin', season_id: 'league-1', ruleset_id: 'ver-b' },
      { id: 'phase-unpinned', season_id: 'league-1', ruleset_id: null },
      { id: 'phase-same-as-season', season_id: 'league-1', ruleset_id: 'ver-season' },
    ]);
    const phaseMatches = matchQuery();
    db.from.mockReturnValueOnce(phaseMatches);

    await findOpenMatchesForShowdownBattle({
      playerAId: 'p1',
      playerBId: 'p2',
      scope: { seasonId: 'league-1', rulesetVersionId: 'ver-season' },
    });

    expect(db.from).toHaveBeenCalledWith('phase_matches');
    expect(phaseMatches.in).toHaveBeenCalledWith('phase_id', ['phase-unpinned', 'phase-same-as-season']);
  });
});
