import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createReadRetryFetch,
  freshConnectionDispatcher,
  readRetryCause,
  RETRYABLE_CONNECTION_CODES,
} from '@/lib/supabase/read-retry-fetch';
import { SupabaseTimeoutError } from '@/lib/supabase/timeout-fetch';

const BASE = 'http://127.0.0.1:54321';
const FRESH = { fresh: true };

/** The error undici's fetch rejects with when the socket failed: TypeError('fetch failed') caused by a system error. */
function fetchFailed(code: string, message = `write ${code}`): TypeError {
  return new TypeError('fetch failed', { cause: Object.assign(new Error(message), { code }) });
}

function logLines(spy: { mock: { calls: unknown[][] } }): Record<string, unknown>[] {
  return spy.mock.calls.map((call) => JSON.parse(String(call[0])) as Record<string, unknown>);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('readRetryCause', () => {
  it.each([...RETRYABLE_CONNECTION_CODES])('%s on the cause of fetch failed is retryable', (code) => {
    expect(readRetryCause(fetchFailed(code))).toBe(code);
  });

  it('follows a deeper cause chain (undici SocketError wrapping a system error)', () => {
    const socket = Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' });
    expect(readRetryCause(new TypeError('fetch failed', { cause: socket }))).toBe('UND_ERR_SOCKET');
    const nested = new TypeError('fetch failed', { cause: new Error('wrapper', { cause: Object.assign(new Error('x'), { code: 'EPIPE' }) }) });
    expect(readRetryCause(nested)).toBe('EPIPE');
  });

  it.each([
    ['a refused connection', fetchFailed('ECONNREFUSED', 'connect ECONNREFUSED')],
    ['a TLS error', fetchFailed('CERT_HAS_EXPIRED', 'certificate has expired')],
    ['a plain error', new Error('boom')],
    ['a caller abort', new DOMException('aborted', 'AbortError')],
    ['a non-object', 'fetch failed'],
    ['a timeout without a stall', new SupabaseTimeoutError('rest', 'GET', '/rest/v1/players', 10_000, null, 0)],
  ])('%s is not retryable', (_label, err) => {
    expect(readRetryCause(err)).toBeNull();
  });

  it('a timeout that fired after a process stall is retryable', () => {
    expect(readRetryCause(new SupabaseTimeoutError('rest', 'GET', '/rest/v1/players', 10_000, null, 182_466))).toBe(
      'timeout_after_stall'
    );
  });
});

describe('createReadRetryFetch', () => {
  it('retries a GET once on a fresh connection after write ETIMEDOUT and returns the retry response', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const response = new Response('[]', { status: 200 });
    const signal = new AbortController().signal;
    const inner = vi.fn().mockRejectedValueOnce(fetchFailed('ETIMEDOUT')).mockResolvedValueOnce(response);
    const retrying = createReadRetryFetch(inner, { freshDispatcher: () => FRESH });

    const res = await retrying(`${BASE}/rest/v1/players?select=id&id=eq.1`, { method: 'GET', signal });

    expect(res).toBe(response);
    expect(inner).toHaveBeenCalledTimes(2);
    expect(inner.mock.calls[0][1]).toEqual({ method: 'GET', signal });
    expect(inner.mock.calls[1][1]).toEqual({ method: 'GET', signal, dispatcher: FRESH });
    const [retryLine] = logLines(warn);
    expect(retryLine).toMatchObject({
      level: 'warn',
      tag: 'supabase/retry',
      message: 'retrying GET /rest/v1/players after a connection failure',
      service: 'rest',
      method: 'GET',
      path: '/rest/v1/players',
      cause: 'ETIMEDOUT',
      freshConnection: true,
    });
    expect(JSON.stringify(retryLine)).not.toContain('select=id');
    expect(logLines(info)).toEqual([
      expect.objectContaining({ tag: 'supabase/retry', cause: 'ETIMEDOUT', status: 200 }),
    ]);
  });

  it('retries a HEAD (count) read and a GET given as a Request', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const inner = vi
      .fn()
      .mockRejectedValueOnce(fetchFailed('ECONNRESET', 'read ECONNRESET'))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockRejectedValueOnce(fetchFailed('UND_ERR_SOCKET', 'other side closed'))
      .mockResolvedValueOnce(new Response('[]'));
    const retrying = createReadRetryFetch(inner, { freshDispatcher: () => FRESH });

    await expect(retrying(`${BASE}/rest/v1/players?select=*`, { method: 'HEAD' })).resolves.toBeInstanceOf(Response);
    await expect(retrying(new Request(`${BASE}/rest/v1/players`))).resolves.toBeInstanceOf(Response);
    expect(inner).toHaveBeenCalledTimes(4);
  });

  it.each(['POST', 'PATCH', 'PUT', 'DELETE'])('never retries a %s, whatever the cause', async (method) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const failure = fetchFailed('ETIMEDOUT');
    const inner = vi.fn().mockRejectedValue(failure);
    const retrying = createReadRetryFetch(inner, { freshDispatcher: () => FRESH });

    await expect(retrying(`${BASE}/rest/v1/rpc/apply_aggregate_job`, { method, body: '{}' })).rejects.toBe(failure);
    expect(inner).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it('never retries a timeout that fired after a stall on a write', async () => {
    const timeout = new SupabaseTimeoutError('rest', 'POST', '/rest/v1/games', 10_000, null, 5_000);
    const inner = vi.fn().mockRejectedValue(timeout);

    await expect(createReadRetryFetch(inner)(`${BASE}/rest/v1/games`, { method: 'POST' })).rejects.toBe(timeout);
    expect(inner).toHaveBeenCalledTimes(1);
  });

  it('retries a GET whose deadline fired after a stall, and logs the stalled time', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const timeout = new SupabaseTimeoutError('rest', 'GET', '/rest/v1/format_relation_links', 10_000, null, 182_466);
    const inner = vi.fn().mockRejectedValueOnce(timeout).mockResolvedValueOnce(new Response('[]'));

    await createReadRetryFetch(inner, { freshDispatcher: () => FRESH })(`${BASE}/rest/v1/format_relation_links`);

    expect(inner).toHaveBeenCalledTimes(2);
    expect(logLines(warn)[0]).toMatchObject({ tag: 'supabase/retry', cause: 'timeout_after_stall', stalledMs: 182_466 });
  });

  it('does not retry a GET whose deadline fired without a stall', async () => {
    const timeout = new SupabaseTimeoutError('rest', 'GET', '/rest/v1/players', 10_000, null, 0);
    const inner = vi.fn().mockRejectedValue(timeout);

    await expect(createReadRetryFetch(inner)(`${BASE}/rest/v1/players`)).rejects.toBe(timeout);
    expect(inner).toHaveBeenCalledTimes(1);
  });

  it('does not retry other failures', async () => {
    const refused = fetchFailed('ECONNREFUSED', 'connect ECONNREFUSED');
    const inner = vi.fn().mockRejectedValue(refused);

    await expect(createReadRetryFetch(inner)(`${BASE}/rest/v1/players`)).rejects.toBe(refused);
    expect(inner).toHaveBeenCalledTimes(1);
  });

  it('does not retry once the caller aborted', async () => {
    const caller = new AbortController();
    caller.abort();
    const failure = fetchFailed('ECONNRESET');
    const inner = vi.fn().mockRejectedValue(failure);

    await expect(createReadRetryFetch(inner)(`${BASE}/rest/v1/players`, { signal: caller.signal })).rejects.toBe(failure);
    expect(inner).toHaveBeenCalledTimes(1);
  });

  it('retries only once: a second connection failure propagates and is logged', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const second = fetchFailed('ECONNRESET');
    const inner = vi.fn().mockRejectedValueOnce(fetchFailed('ETIMEDOUT')).mockRejectedValueOnce(second);

    await expect(createReadRetryFetch(inner, { freshDispatcher: () => FRESH })(`${BASE}/rest/v1/players`)).rejects.toBe(second);
    expect(inner).toHaveBeenCalledTimes(2);
    const lines = logLines(warn);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatchObject({ tag: 'supabase/retry', message: 'retry of GET /rest/v1/players failed', cause: 'ETIMEDOUT' });
    expect(lines[1].error).toMatchObject({ name: 'TypeError', message: 'fetch failed', cause: { code: 'ECONNRESET' } });
  });

  it('retries through the default pool when no fresh-connection dispatcher can be built, and says so', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const inner = vi.fn().mockRejectedValueOnce(fetchFailed('EPIPE')).mockResolvedValueOnce(new Response('[]'));

    await createReadRetryFetch(inner, { freshDispatcher: () => null })(`${BASE}/rest/v1/players`, { method: 'GET' });

    expect(inner.mock.calls[1][1]).toEqual({ method: 'GET' });
    expect(logLines(warn)[0]).toMatchObject({ freshConnection: false });
  });

  it('passes a successful response through without a retry or a log line', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const response = new Response('[]');
    const inner = vi.fn().mockResolvedValue(response);

    await expect(createReadRetryFetch(inner)(`${BASE}/rest/v1/players`)).resolves.toBe(response);
    expect(inner).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('freshConnectionDispatcher', () => {
  it("builds one keep-alive-free dispatcher from the global Agent's class and reuses it", async () => {
    // The global dispatcher exists once undici's fetch has been loaded; any fetch call loads it.
    await fetch('data:,x');
    const dispatcher = freshConnectionDispatcher();
    expect(dispatcher?.constructor.name).toBe('Agent');
    expect(freshConnectionDispatcher()).toBe(dispatcher);
  });
});
