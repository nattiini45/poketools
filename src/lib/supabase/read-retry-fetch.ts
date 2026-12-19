/**
 * One retry for idempotent Supabase reads that failed at the connection level.
 *
 * Production after the active-time deadline (timeout-fetch.ts) still logged
 * reads that died with `TypeError: fetch failed` caused by `write ETIMEDOUT`,
 * all in background revalidations: a keep-alive socket that went dead while
 * the function instance was suspended. Supabase's edge logs showed no failed
 * request at that time, so these requests either never reached PostgREST or
 * their answer was lost with the socket.
 *
 * A GET or HEAD that fails that way is sent once more, on a new connection
 * that is closed after the response (a dedicated undici `Agent` with
 * keep-alive off), so the retry cannot land on another socket of the pool
 * that died in the same suspension. It retries only:
 * - GET and HEAD. Never POST, PATCH, PUT or DELETE, so never a write and never
 *   an RPC called with POST. PostgREST runs a GET or HEAD in a read-only
 *   transaction, so an RPC called with `{ get: true }` cannot write either.
 * - a fetch that failed before the response arrived, with a connection-level
 *   cause (`RETRYABLE_CONNECTION_CODES`, searched along the `cause` chain);
 * - a `SupabaseTimeoutError` with `stalledMs > 0`: the request was pending
 *   while the process was suspended and then got no response in the full
 *   active budget, the dead-socket case that ends in our deadline because no
 *   reset ever arrives. A timeout without a stall is a slow or overloaded
 *   upstream and is not retried, since a retry would add load to it.
 * Nothing is retried after the caller aborted, and an error while the body is
 * read is not retried (the response has been handed over by then).
 *
 * The retry goes through the same deadline fetch, so it gets its own active
 * budget. Each retry is logged (tag `supabase/retry`, with the cause and
 * whether the connection was a new one), and so is its outcome.
 */

import { logger } from '@/lib/logger';
import {
  requestMethod,
  requestPath,
  requestUrl,
  SupabaseTimeoutError,
  supabaseService,
} from '@/lib/supabase/timeout-fetch';

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** Methods that are retried: reads only. */
const RETRY_METHODS = new Set(['GET', 'HEAD']);

/** Error codes of a socket or connection that failed; a request that failed with one of them is worth one more try. */
export const RETRYABLE_CONNECTION_CODES: ReadonlySet<string> = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'ECONNABORTED',
  'EAI_AGAIN',
  'UND_ERR_SOCKET',
  'UND_ERR_CLOSED',
  'UND_ERR_CONNECT_TIMEOUT',
]);

/** How deep `readRetryCause` follows `cause` links (undici: TypeError → SocketError → system error). */
const MAX_CAUSE_DEPTH = 5;

/**
 * Why a failed read may be retried: the connection error code, `timeout_after_stall`
 * for a deadline that fired after a process stall, or null when it must not be retried.
 */
export function readRetryCause(err: unknown): string | null {
  if (err instanceof SupabaseTimeoutError) return err.stalledMs > 0 ? 'timeout_after_stall' : null;
  let current: unknown = err;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH; depth += 1) {
    if (typeof current !== 'object' || current === null) return null;
    const { code, cause } = current as { code?: unknown; cause?: unknown };
    if (typeof code === 'string' && RETRYABLE_CONNECTION_CODES.has(code)) return code;
    current = cause;
  }
  return null;
}

/** Where undici (Node's own fetch included) keeps the global dispatcher; the key is undici's cross-copy contract. */
const GLOBAL_DISPATCHER = Symbol.for('undici.globalDispatcher.1');

type DispatcherConstructor = new (options: { pipelining: number }) => object;

let freshDispatcher: object | null = null;

/**
 * A dispatcher that opens a new connection for every request and closes it
 * after the response (undici: `pipelining: 0` turns keep-alive off), built
 * from the class of Node's global `Agent`, so it needs no extra dependency.
 * Null when the global dispatcher is not a plain `Agent` (a proxy agent, for
 * one): the retry then goes through the default pool.
 */
export function freshConnectionDispatcher(): object | null {
  if (freshDispatcher) return freshDispatcher;
  const global = (globalThis as Record<symbol, unknown>)[GLOBAL_DISPATCHER];
  if (typeof global !== 'object' || global === null) return null;
  const Agent = global.constructor as DispatcherConstructor | undefined;
  if (typeof Agent !== 'function' || Agent.name !== 'Agent') return null;
  freshDispatcher = new Agent({ pipelining: 0 });
  return freshDispatcher;
}

export interface ReadRetryFetchOptions {
  /** Overrides `freshConnectionDispatcher` (tests). */
  freshDispatcher?: () => object | null;
}

/** Wrap `inner` (the deadline fetch) so a GET or HEAD that failed at the connection level is sent once more on a new connection. */
export function createReadRetryFetch(inner: FetchLike, options: ReadRetryFetchOptions = {}): FetchLike {
  return async (input, init) => {
    const method = requestMethod(input, init);
    if (!RETRY_METHODS.has(method)) return inner(input, init);
    try {
      return await inner(input, init);
    } catch (err) {
      const cause = readRetryCause(err);
      const callerSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
      if (cause === null || callerSignal?.aborted) throw err;

      const url = requestUrl(input);
      const path = requestPath(url);
      const context = {
        service: supabaseService(url),
        method,
        path,
        cause,
        ...(err instanceof SupabaseTimeoutError ? { stalledMs: err.stalledMs } : {}),
      };
      const dispatcher = (options.freshDispatcher ?? freshConnectionDispatcher)();
      logger.warn('supabase/retry', `retrying ${method} ${path} after a connection failure`, {
        ...context,
        freshConnection: dispatcher !== null,
        error: err,
      });
      try {
        const res = await inner(input, dispatcher ? ({ ...init, dispatcher } as RequestInit) : init);
        logger.info('supabase/retry', `retry of ${method} ${path} got a response`, { ...context, status: res.status });
        return res;
      } catch (retryErr) {
        logger.warn('supabase/retry', `retry of ${method} ${path} failed`, { ...context, error: retryErr });
        throw retryErr;
      }
    }
  };
}
