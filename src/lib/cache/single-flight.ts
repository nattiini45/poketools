/**
 * Stampede guard for the public read caches (`public-reads.ts`, `phase-public-reads.ts`, `format-reads.ts`).
 *
 * `unstable_cache` deduplicates a stale entry's background refresh only within one request, and a cold miss not at
 * all. A function instance serves many requests at once, so a burst of views of one page (a deploy, a shared link)
 * ran the same query once per request, every copy waiting on the same database. `singleFlight` gives concurrent
 * callers of one cache key in this instance the promise of the read already in flight; the key is forgotten as soon
 * as that read settles, so the next caller starts a fresh read. A failed read rejects every caller that shared it.
 *
 * Only for cached public reads: the key must identify the result completely (the same parts as the cache key), and
 * the read must not depend on the request (no session, cookies or headers), which every cached read already
 * guarantees. Callers share the result object: never mutate it.
 */

const inFlight = new Map<string, Promise<unknown>>();

export function singleFlight<T>(key: string, read: () => Promise<T>): Promise<T> {
  const pending = inFlight.get(key);
  if (pending) return pending as Promise<T>;
  const started = (async () => read())().finally(() => {
    inFlight.delete(key);
  });
  inFlight.set(key, started);
  return started;
}
