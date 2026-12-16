/**
 * player_backgrounds reads and writes (docs/backgrounds.md): narrow select by player id, a missing row reads as null
 * (the default applies), a row the schema refuses and query errors throw, writes upsert on player_id.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  read: { data: null as unknown, error: null as unknown },
  write: { error: null as unknown },
  calls: [] as Array<[string, ...unknown[]]>,
}));

vi.mock('@/lib/supabase/client', () => {
  const q: Record<string, unknown> = {};
  for (const name of ['select', 'eq']) {
    q[name] = (...args: unknown[]) => {
      db.calls.push([name, ...args]);
      return q;
    };
  }
  q.maybeSingle = () => Promise.resolve(db.read);
  q.upsert = (...args: unknown[]) => {
    db.calls.push(['upsert', ...args]);
    return Promise.resolve(db.write);
  };
  return {
    supabase: {
      from: (table: string) => {
        db.calls.push(['from', table]);
        return q;
      },
    },
  };
});

import { getPlayerBackground, upsertPlayerBackground } from '../player-backgrounds';

const ROW = { kind: 'halftone', native_art: null, source: 'pick', species: ['litten'], figure_count: 3, arrangement: 'cards', effects: ['rays', 'rings'] };

beforeEach(() => {
  db.calls = [];
  db.read = { data: null, error: null };
  db.write = { error: null };
});

describe('getPlayerBackground', () => {
  it('reads the preference columns of the player row', async () => {
    db.read = { data: ROW, error: null };
    await expect(getPlayerBackground('p1')).resolves.toEqual({
      kind: 'halftone',
      nativeArt: null,
      source: 'pick',
      species: ['litten'],
      figureCount: 3,
      arrangement: 'cards',
      effects: ['rays', 'rings'],
    });
    expect(db.calls).toEqual([
      ['from', 'player_backgrounds'],
      ['select', 'kind, native_art, source, species, figure_count, arrangement, effects'],
      ['eq', 'player_id', 'p1'],
    ]);
  });

  it('a missing row reads as null (the default applies)', async () => {
    await expect(getPlayerBackground('p1')).resolves.toBeNull();
  });

  it('throws on a row the schema refuses and on query errors', async () => {
    db.read = { data: { ...ROW, arrangement: 'grid' }, error: null };
    await expect(getPlayerBackground('p1')).rejects.toThrow(/invalid row/);
    const pgError = { message: 'boom', code: '57014' };
    db.read = { data: null, error: pgError };
    await expect(getPlayerBackground('p1')).rejects.toBe(pgError);
  });
});

describe('upsertPlayerBackground', () => {
  it('upserts the own row on player_id', async () => {
    await upsertPlayerBackground('p1', { kind: 'native', nativeArt: 'ocean', source: 'signatures', species: [], figureCount: 6, arrangement: 'peek', effects: ['rings'] });
    const [, row, opts] = db.calls.find((c) => c[0] === 'upsert')!;
    expect(row).toMatchObject({ player_id: 'p1', kind: 'native', native_art: 'ocean', source: 'signatures', species: [], figure_count: 6, arrangement: 'peek', effects: ['rings'] });
    expect(opts).toEqual({ onConflict: 'player_id' });
  });

  it('rethrows a write error', async () => {
    const pgError = { message: 'fk', code: '23503' };
    db.write = { error: pgError };
    await expect(upsertPlayerBackground('gone', { kind: 'off', nativeArt: null, source: 'signatures', species: [], figureCount: 6, arrangement: 'peek', effects: [] })).rejects.toBe(pgError);
  });
});
