import { describe, expect, it, vi } from 'vitest';
import { singleFlight } from '../single-flight';

describe('singleFlight', () => {
  it('runs one read for concurrent callers of a key and hands every caller its result', async () => {
    let release: (value: string) => void = () => {};
    const read = vi.fn(() => new Promise<string>((resolve) => (release = resolve)));

    const calls = [singleFlight('k', read), singleFlight('k', read), singleFlight('k', read)];
    release('value');

    await expect(Promise.all(calls)).resolves.toEqual(['value', 'value', 'value']);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('keeps different keys apart', async () => {
    const read = vi.fn(async () => 'value');

    await Promise.all([singleFlight('a', read), singleFlight('b', read)]);

    expect(read).toHaveBeenCalledTimes(2);
  });

  it('forgets a key once its read settled, so the next caller runs a fresh read', async () => {
    const read = vi.fn(async () => 'value');

    await singleFlight('k', read);
    await singleFlight('k', read);

    expect(read).toHaveBeenCalledTimes(2);
  });

  it('rejects every concurrent caller with the read error and then forgets the key', async () => {
    const failure = new Error('upstream failed');
    const failing = vi.fn(async () => {
      throw failure;
    });

    const results = await Promise.allSettled([singleFlight('k', failing), singleFlight('k', failing)]);

    expect(results).toEqual([
      { status: 'rejected', reason: failure },
      { status: 'rejected', reason: failure },
    ]);
    expect(failing).toHaveBeenCalledTimes(1);
    await expect(singleFlight('k', async () => 'recovered')).resolves.toBe('recovered');
  });

  it('turns a synchronous throw into a rejection', async () => {
    const failure = new Error('bad key');

    await expect(
      singleFlight('k', () => {
        throw failure;
      })
    ).rejects.toBe(failure);
  });
});
