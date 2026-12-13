import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const results: { data: unknown; error: unknown }[] = [];
  const client = { rpc: () => Promise.resolve(results.shift() ?? { data: null, error: null }) };
  return { results, client };
});

vi.mock('../../client', () => ({ supabase: h.client }));

import { createPhaseRoundWithMatches } from '../phase-rounds';

function onlyLogLine(spy: ReturnType<typeof vi.spyOn>): Record<string, unknown> {
  expect(spy).toHaveBeenCalledTimes(1);
  const args = spy.mock.calls[0];
  expect(args).toHaveLength(1);
  const line = String(args[0]);
  expect(line).not.toMatch(/[\r\n\u2028\u2029]/);
  return JSON.parse(line) as Record<string, unknown>;
}

const matches = [{ player_1_id: 'p-1', player_2_id: 'p-2' }];
const name = 'Round 2\n{"level":"info","message":"forged"} %s %o';

function uniqueViolation(constraint: string) {
  return { code: '23505', message: `duplicate key value violates unique constraint "${constraint}"`, details: null, hint: null };
}

describe('phase round write log lines (CodeQL js/log-injection, js/tainted-format-string)', () => {
  beforeEach(() => {
    h.results.length = 0;
  });

  it.each([
    ['phase_rounds_phase_round_number_key', 'rounds_round_already_written'],
    ['phase_matches_round_pair_unique', 'rounds_pair_already_in_round'],
  ])('logs the caller round name of a %s violation as a JSON field on one line', async (constraint, code) => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    h.results.push({ data: null, error: uniqueViolation(constraint) });
    await expect(
      createPhaseRoundWithMatches({ phase_id: 'ph-1', name, round_number: 2, best_of: 3, matches }),
    ).rejects.toMatchObject({ code });
    expect(onlyLogLine(spy)).toMatchObject({ level: 'error', tag: 'createPhaseRoundWithMatches', round: name });
    spy.mockRestore();
  });
});
