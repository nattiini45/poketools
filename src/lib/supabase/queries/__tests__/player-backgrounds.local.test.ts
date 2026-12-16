import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertLoopbackUrl, localStackOptIn, requireLocalKey } from '@/test/local-stack';

// LIVE-LOCAL test for supabase/migrations/20261216120000_player_backgrounds.sql. It runs the query module against a
// LOCAL Supabase stack to prove the round trip, the CHECK constraints, the cascade with the player, and that the
// browser's anon key reads and writes nothing (RLS on, no policies, no API-role grants). Opt-in only
// (`LOCAL_SUPABASE_PLAYER_BACKGROUNDS=1` or `npm run test:db`), never loads `.env`.
const optIn = localStackOptIn('LOCAL_SUPABASE_PLAYER_BACKGROUNDS');

if (optIn) {
  assertLoopbackUrl(process.env.NEXT_PUBLIC_SUPABASE_URL, 'NEXT_PUBLIC_SUPABASE_URL');
  requireLocalKey('SUPABASE_SERVICE_ROLE_KEY');
  requireLocalKey('NEXT_PUBLIC_SUPABASE_ANON_KEY');
}

type ClientMod = typeof import('@/lib/supabase/client');
type QueriesMod = typeof import('@/lib/supabase/queries/player-backgrounds');

let client: ClientMod['supabase'];
let q: QueriesMod;

const RUN = randomUUID().slice(0, 8);
const ids = { p1: randomUUID(), p2: randomUUID() };
const HALFTONE = { kind: 'halftone', nativeArt: null, source: 'pick', species: ['litten', 'froakie'], figureCount: 6, arrangement: 'cards', effects: ['rays', 'rings'] } as const;

describe.skipIf(!optIn)('player_backgrounds (local stack)', () => {
  beforeAll(async () => {
    assertLoopbackUrl(process.env.NEXT_PUBLIC_SUPABASE_URL, 'NEXT_PUBLIC_SUPABASE_URL');
    ({ supabase: client } = await import('@/lib/supabase/client'));
    q = await import('@/lib/supabase/queries/player-backgrounds');
    const { error } = await client.from('players').insert(
      [
        { id: ids.p1, name: `Backgrounds ${RUN} Pebble`, discord_id: `backgrounds-${RUN}-d1` },
        { id: ids.p2, name: `Backgrounds ${RUN} Quill`, discord_id: `backgrounds-${RUN}-d2` },
      ],
      { defaultToNull: false },
    );
    if (error) throw new Error(`[seed players] ${JSON.stringify(error)}`);
  }, 60000);

  afterAll(async () => {
    if (!client) return;
    const { error } = await client.from('players').delete().in('id', [ids.p1, ids.p2]);
    if (error) throw new Error(`[cleanup players] ${JSON.stringify(error)}`);
  }, 60000);

  it('reads null before the first write, then round-trips and replaces the row', async () => {
    await expect(q.getPlayerBackground(ids.p1)).resolves.toBeNull();
    await q.upsertPlayerBackground(ids.p1, { ...HALFTONE, species: [...HALFTONE.species], effects: [...HALFTONE.effects] });
    await expect(q.getPlayerBackground(ids.p1)).resolves.toEqual(HALFTONE);
    await q.upsertPlayerBackground(ids.p1, { kind: 'native', nativeArt: 'charizards', source: 'signatures', species: [], figureCount: 3, arrangement: 'peek', effects: [] });
    await expect(q.getPlayerBackground(ids.p1)).resolves.toMatchObject({ kind: 'native', nativeArt: 'charizards', figureCount: 3 });
    const { count } = await client.from('player_backgrounds').select('player_id', { count: 'exact', head: true }).eq('player_id', ids.p1);
    expect(count).toBe(1);
  });

  it.each([
    ['an unknown kind', { kind: 'video' }],
    ['native without art', { kind: 'native', native_art: null }],
    ['unknown art', { kind: 'native', native_art: 'psday' }],
    ['seven species', { species: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }],
    ['a NULL species', { species: ['litten', null] }],
    ['figure_count 0', { figure_count: 0 }],
    ['figure_count 7', { figure_count: 7 }],
    ['an unknown arrangement', { arrangement: 'grid' }],
    ['an unknown effect', { effects: ['sparkle'] }],
    ['a picked halftone without species', { kind: 'halftone', source: 'pick', species: [] }],
  ])('the database refuses %s', async (_label, patch) => {
    const row = { player_id: ids.p2, kind: 'off', ...patch } as never;
    const { error } = await client.from('player_backgrounds').insert(row);
    expect(error?.code).toBe('23514');
  });

  it('refuses a row for a player that does not exist', async () => {
    const { error } = await client.from('player_backgrounds').insert({ player_id: randomUUID(), kind: 'off' });
    expect(error?.code).toBe('23503');
  });

  it("the browser's anon key can neither read nor write the table", async () => {
    const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    const read = await anon.from('player_backgrounds').select('player_id').eq('player_id', ids.p1);
    expect(read.error?.code).toBe('42501');
    const write = await anon.from('player_backgrounds').insert({ player_id: ids.p2, kind: 'off' });
    expect(write.error?.code).toBe('42501');
  });

  it('is disposable in a guest claim', async () => {
    const { data, error } = await client.from('player_claim_disposable_refs').select('table_ref');
    expect(error).toBeNull();
    expect((data ?? []).map((r) => String(r.table_ref))).toContain('player_backgrounds');
  });

  it('goes with its player', async () => {
    await q.upsertPlayerBackground(ids.p2, { kind: 'pattern', nativeArt: null, source: 'signatures', species: [], figureCount: 6, arrangement: 'peek', effects: ['rings'] });
    const { error } = await client.from('players').delete().eq('id', ids.p2);
    expect(error).toBeNull();
    const { count } = await client.from('player_backgrounds').select('player_id', { count: 'exact', head: true }).eq('player_id', ids.p2);
    expect(count).toBe(0);
  });
});
