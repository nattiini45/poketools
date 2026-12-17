import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { BUCKET, buildPublishPlan, MANIFEST_CACHE, parseArgs, PLATE_CACHE, PREFIX, publishPlanMismatch, uploadPlan } from '../publish-plates.mjs';

const sha12 = (b) => createHash('sha256').update(b).digest('hex').slice(0, 12);
const A = Buffer.from('plate-a');
const B = Buffer.from('plate-b');
const files = { [`regular/25.${sha12(A)}.webp`]: A, [`2d/onix.${sha12(B)}.webp`]: B };
const names = Object.keys(files);
const manifest = (plates) => Buffer.from(JSON.stringify({ version: 1, kind: '3d', plates }));
const good = manifest([
  { id: 'pikachu', file: names[0], source: '3d' },
  { id: 'onix', file: names[1], source: '2d' },
]);
const read = (f) => files[f] ?? null;

describe('buildPublishPlan', () => {
  it('lists the plates under the prefix with a one-year cache, then the manifest last with max-age=0', () => {
    const plan = buildPublishPlan(good, read);
    expect(plan.bucket).toBe(BUCKET);
    expect(plan.entries.map((e) => e.path)).toEqual([`${PREFIX}/${names[1]}`, `${PREFIX}/${names[0]}`, `${PREFIX}/plates.v1.json`]);
    expect(plan.entries.slice(0, 2).every((e) => e.cacheControl === PLATE_CACHE && e.contentType === 'image/webp')).toBe(true);
    expect(plan.entries[2]).toMatchObject({ kind: 'manifest', cacheControl: MANIFEST_CACHE, contentType: 'application/json' });
    expect(plan.sources).toEqual({ '3d': 1, '2d': 1 });
  });

  it('refuses a missing plate, an unhashed name and bytes that do not match the name', () => {
    expect(() => buildPublishPlan(good, (f) => (f === names[0] ? null : read(f)))).toThrow(/missing/);
    expect(() => buildPublishPlan(manifest([{ id: 'pikachu', file: 'regular/25.webp' }]), read)).toThrow(/content-hashed/);
    expect(() => buildPublishPlan(good, (f) => (f === names[0] ? B : read(f)))).toThrow(/bytes its name hashes/);
    expect(() => buildPublishPlan(Buffer.from('{"version":1,"plates":[]}'), read)).toThrow(/no plates/);
  });
});

describe('publishPlanMismatch', () => {
  it('passes the same bake and names the object that changed', () => {
    const plan = buildPublishPlan(good, read);
    expect(publishPlanMismatch(JSON.parse(JSON.stringify(plan)), plan)).toBeNull();
    const other = buildPublishPlan(manifest([{ id: 'pikachu', file: names[0], source: '3d' }]), read);
    expect(publishPlanMismatch(plan, other)).toMatch(/2 objects now, 3 in the plan/);
    const changed = JSON.parse(JSON.stringify(plan));
    changed.entries[2].sha256 = 'x';
    expect(publishPlanMismatch(changed, plan)).toMatch(/plates\.v1\.json differs/);
  });
});

describe('parseArgs', () => {
  it('is a dry run by default and needs --expect-plan for --live', () => {
    expect(parseArgs([])).toMatchObject({ live: false, from: 'public/models/backgrounds' });
    expect(() => parseArgs(['--live'])).toThrow(/--expect-plan/);
    expect(parseArgs(['--live', '--expect-plan', 'p.json'])).toMatchObject({ live: true, expectPlan: 'p.json' });
  });
});

describe('uploadPlan', () => {
  const plan = buildPublishPlan(good, read);
  const body = (e) => (e.kind === 'manifest' ? good : read(e.file));

  it('never overwrites a plate, counts one that is already there, and uploads the manifest last', async () => {
    const calls = [];
    const storage = {
      upload: async (path, _b, opts) => {
        calls.push({ path, upsert: opts.upsert, cacheControl: opts.cacheControl });
        return path.endsWith(names[1]) ? { error: { message: 'The resource already exists', statusCode: '409' } } : { error: null };
      },
    };
    expect(await uploadPlan(storage, plan, body, () => {})).toEqual([]);
    expect(calls.at(-1)).toEqual({ path: `${PREFIX}/plates.v1.json`, upsert: true, cacheControl: MANIFEST_CACHE });
    expect(calls.slice(0, -1).every((c) => c.upsert === false && c.cacheControl === PLATE_CACHE)).toBe(true);
  });

  it('does not publish the manifest when a plate fails', async () => {
    const calls = [];
    const storage = { upload: async (path) => (calls.push(path), path.endsWith(names[0]) ? { error: { message: 'boom' } } : { error: null }) };
    expect(await uploadPlan(storage, plan, body, () => {})).toEqual([`${PREFIX}/${names[0]}`]);
    expect(calls).not.toContain(`${PREFIX}/plates.v1.json`);
  });
});
