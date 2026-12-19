/**
 * Request deadline for the server-side Supabase clients (code review H7).
 *
 * supabase-js routes PostgREST, GoTrue and Storage through one `global.fetch`,
 * and none of them sets a deadline: a stalled connection held the route until
 * undici's 300 s idle timeouts. Every request now carries
 * `AbortSignal.timeout`: 10 s for PostgREST and GoTrue (above the 8 s
 * `statement_timeout` the service role inherits, so a slow query still ends in
 * Postgres's own error first) and 30 s for Storage, whose bodies are binary
 * uploads and downloads. A caller's own signal (`.abortSignal()` on a query)
 * still works: the two are combined with `AbortSignal.any`.
 *
 * The deadline surfaces as a `SupabaseTimeoutError` naming the service, the
 * method, the path (never the query string) and the budget, whether it fires
 * before the response headers arrive or while the body is being read (the
 * body stream is re-wrapped so a mid-body abort is labelled the same way).
 * supabase-js does not throw it: it reports it in the call's `{ error }`
 * (PostgREST formats it as `SupabaseTimeoutError: …`), which the query layer
 * rethrows as usual.
 *
 * The budget counts only time the process ran. A suspended function instance
 * (Vercel suspends idle instances, and their timers stop meanwhile) or a
 * blocked event loop does not count: once the process runs again, every
 * overdue timer fires before the socket data that arrived meanwhile is read,
 * so a wall-clock deadline aborted requests PostgREST had already answered and
 * logged them as 10 s timeouts. While requests are in flight a ticker samples
 * the clock; a tick that comes more than `stallThresholdMs` late is a stall,
 * and a deadline that fires after one is re-armed with the active budget
 * left. Each extension is logged (tag `supabase/deadline`, with the stalled
 * time), and a timeout that still fires carries `stalledMs`, so a slow
 * upstream and a stalled process stay distinguishable.
 *
 * No retry here: a timed-out write may have committed. The one retry the
 * clients make, for GET and HEAD only, wraps this fetch (`read-retry-fetch.ts`),
 * so each attempt carries its own deadline.
 */

import { logger } from '@/lib/logger';

export const SUPABASE_REQUEST_TIMEOUT_MS = 10_000;
export const SUPABASE_STORAGE_TIMEOUT_MS = 30_000;
/** How often the stall ticker samples the clock while requests are in flight. */
export const SUPABASE_STALL_TICK_MS = 250;
/** A tick this much later than scheduled is a stall: the process did not run (suspended instance or blocked event loop). */
export const SUPABASE_STALL_THRESHOLD_MS = 1_000;

export type SupabaseService = 'storage' | 'auth' | 'rest' | 'other';

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export class SupabaseTimeoutError extends Error {
  readonly service: SupabaseService;
  readonly timeoutMs: number;
  /** Time the process was stalled while the request was pending; not counted against `timeoutMs`. */
  readonly stalledMs: number;

  constructor(service: SupabaseService, method: string, path: string, timeoutMs: number, cause: unknown, stalledMs = 0) {
    super(`Supabase ${service} request timed out after ${timeoutMs} ms: ${method} ${path}`, { cause });
    this.name = 'SupabaseTimeoutError';
    this.service = service;
    this.timeoutMs = timeoutMs;
    this.stalledMs = stalledMs;
  }
}

/**
 * The message every `SupabaseTimeoutError` carries. supabase-js does not
 * rethrow the error object itself: PostgREST copies it into a plain
 * `{ message: 'SupabaseTimeoutError: …' }` error, GoTrue into an
 * `AuthRetryableFetchError` and Storage into a `StorageUnknownError` (whose
 * `originalError` is the timeout). The message is what all three keep.
 */
const TIMEOUT_MESSAGE = /\bSupabase (?:storage|auth|rest|other) request timed out after \d+ ms: /;

/** How deep `isSupabaseTimeoutError` follows `cause` / `originalError` links. */
const MAX_CAUSE_DEPTH = 5;

/**
 * Whether `err` is a Supabase request deadline (a `SupabaseTimeoutError`, or
 * an error supabase-js or the query layer built from one): the instance
 * itself, a value whose `message` carries the deadline message, or one whose
 * `cause` / `originalError` chain leads to either. Used by
 * `safeErrorResponse` to answer 504 instead of a generic 500.
 */
export function isSupabaseTimeoutError(err: unknown): boolean {
  let current: unknown = err;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH; depth += 1) {
    if (current instanceof SupabaseTimeoutError) return true;
    if (typeof current !== 'object' || current === null) return false;
    const record = current as { message?: unknown; cause?: unknown; originalError?: unknown };
    if (typeof record.message === 'string' && TIMEOUT_MESSAGE.test(record.message)) return true;
    current = record.cause ?? record.originalError;
  }
  return false;
}

export function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/** The upper-case method of a request: `init` wins over a `Request` input; GET by default. */
export function requestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  return (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
}

/** The path of a request URL, never its query string. */
export function requestPath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return '(unparseable url)';
  }
}

/** Which Supabase service a request URL targets, from its path prefix. */
export function supabaseService(url: string): SupabaseService {
  const path = requestPath(url);
  if (path.startsWith('/storage/v1/')) return 'storage';
  if (path.startsWith('/auth/v1/')) return 'auth';
  if (path.startsWith('/rest/v1/')) return 'rest';
  return 'other';
}

/** The deadline for a request URL: Storage gets the longer budget. */
export function supabaseTimeoutFor(url: string): number {
  return supabaseService(url) === 'storage' ? SUPABASE_STORAGE_TIMEOUT_MS : SUPABASE_REQUEST_TIMEOUT_MS;
}

export interface TimeoutFetchOptions {
  /** Overrides the per-service budget (tests). */
  timeoutMs?: number;
  /** Overrides `SUPABASE_STALL_TICK_MS` (tests). */
  stallTickMs?: number;
  /** Overrides `SUPABASE_STALL_THRESHOLD_MS` (tests). */
  stallThresholdMs?: number;
}

/**
 * Samples the clock every `tickMs` while at least one request is in flight
 * and records every stretch in which a tick came more than `thresholdMs`
 * late. Idle (no request in flight) it runs no timer and keeps no history.
 */
class StallWatch {
  private inFlight = 0;
  private last = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private stalls: { start: number; end: number }[] = [];

  constructor(
    private readonly tickMs: number,
    private readonly thresholdMs: number
  ) {}

  /** Start tracking one request; the returned function ends it (idempotent). */
  enter(): () => void {
    this.inFlight += 1;
    if (this.timer === null) {
      this.last = performance.now();
      this.timer = setInterval(() => this.sample(), this.tickMs);
      this.timer.unref?.();
    }
    let left = false;
    return () => {
      if (left) return;
      left = true;
      this.inFlight -= 1;
      if (this.inFlight === 0 && this.timer !== null) {
        clearInterval(this.timer);
        this.timer = null;
        this.stalls = [];
      }
    };
  }

  /** Record a stall that ended now, if the last tick is overdue by more than the threshold. */
  sample(): void {
    const now = performance.now();
    if (now - this.last - this.tickMs > this.thresholdMs) this.stalls.push({ start: this.last + this.tickMs, end: now });
    this.last = now;
  }

  /** Stalled time between `from` and now. */
  stalledSince(from: number): number {
    let total = 0;
    for (const stall of this.stalls) total += Math.max(0, stall.end - Math.max(stall.start, from));
    return total;
  }
}

/** Statuses whose Response must not carry a body (`new Response(body, …)` throws for them). */
const NULL_BODY_STATUSES = new Set([101, 103, 204, 205, 304]);

/**
 * Re-wraps `res` so an error raised while its body is read goes through
 * `mapError`, and `done` runs once the body ended, failed or was cancelled
 * (at once for a response without a body). Status, status text, headers and
 * `url` are kept; the body bytes pass through unchanged.
 */
function withMappedBodyErrors(res: Response, mapError: (err: unknown) => unknown, done: () => void): Response {
  if (res.body === null || NULL_BODY_STATUSES.has(res.status)) {
    done();
    return res;
  }
  const reader = res.body.getReader();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch (err) {
        done();
        controller.error(mapError(err));
        return;
      }
      if (chunk.done) {
        done();
        controller.close();
      } else controller.enqueue(chunk.value);
    },
    cancel(reason) {
      done();
      return reader.cancel(reason);
    },
  });
  const wrapped = new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
  Object.defineProperty(wrapped, 'url', { value: res.url });
  return wrapped;
}

/**
 * Wrap `inner` (default: the global `fetch`, looked up at call time so test
 * stubs apply) so every request carries a deadline of active (unstalled) time.
 */
export function createTimeoutFetch(
  inner: FetchLike = (input, init) => fetch(input, init),
  options: TimeoutFetchOptions = {}
): FetchLike {
  const watch = new StallWatch(
    options.stallTickMs ?? SUPABASE_STALL_TICK_MS,
    options.stallThresholdMs ?? SUPABASE_STALL_THRESHOLD_MS
  );
  return async (input, init) => {
    const url = requestUrl(input);
    const service = supabaseService(url);
    const method = requestMethod(input, init);
    const path = requestPath(url);
    const timeoutMs = options.timeoutMs ?? supabaseTimeoutFor(url);
    const leaveWatch = watch.enter();
    const started = performance.now();
    const expired = new AbortController();
    let stalledMs = 0;
    let settled = false;
    const leave = () => {
      settled = true;
      leaveWatch();
    };

    // A deadline that fires after a stall is re-armed with the active budget left.
    const arm = (ms: number) => {
      const deadline = AbortSignal.timeout(ms);
      deadline.addEventListener(
        'abort',
        () => {
          if (settled || expired.signal.aborted) return;
          watch.sample();
          const stalled = watch.stalledSince(started);
          const left = timeoutMs - (performance.now() - started - stalled);
          if (stalled > stalledMs && left > 0) {
            logger.warn('supabase/deadline', `deadline extended: the process stalled while ${method} ${path} was pending`, {
              service,
              timeoutMs,
              stalledMs: Math.round(stalled),
              leftMs: Math.round(left),
            });
            stalledMs = stalled;
            arm(Math.ceil(left));
            return;
          }
          stalledMs = stalled;
          expired.abort(deadline.reason);
        },
        { once: true }
      );
    };
    arm(timeoutMs);

    const callerSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    const signal = callerSignal ? AbortSignal.any([callerSignal, expired.signal]) : expired.signal;

    // Only the deadline becomes a SupabaseTimeoutError; a caller's abort and
    // every network or stream error propagate unchanged.
    const mapError = (err: unknown): unknown => {
      if (expired.signal.aborted && !callerSignal?.aborted) {
        return new SupabaseTimeoutError(service, method, path, timeoutMs, err, Math.round(stalledMs));
      }
      return err;
    };

    let res: Response;
    try {
      res = await inner(input, { ...init, signal });
    } catch (err) {
      leave();
      throw mapError(err);
    }
    return withMappedBodyErrors(res, mapError, leave);
  };
}
