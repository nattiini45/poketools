import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { createClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createReadRetryFetch } from '@/lib/supabase/read-retry-fetch';
import { createTimeoutFetch } from '@/lib/supabase/timeout-fetch';
import { allowLoopbackFixture } from '@/test/loopback-fixture';

/**
 * Real supabase-js and Node's fetch against a loopback server that models a
 * resumed function instance: the keep-alive sockets in the pool are dead, and
 * the server drops any request that arrives on one of them. A read must come
 * back on a new connection; a write must fail without a second attempt.
 * Each test gets its own server (its own origin), so no pooled socket carries
 * over from another test. Nothing leaves 127.0.0.1.
 */

let server: Server;
let baseUrl: string;
/** Sockets that died "during the suspension": a request on one is dropped with the connection. */
const dead = new Set<Socket>();
const seen = new Set<Socket>();
let answered: { path: string; socket: Socket; connection: string | undefined }[] = [];
let dropped: string[] = [];
let warmWaiting: (() => void)[] = [];

beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
  server = createServer((req: IncomingMessage, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    seen.add(req.socket);
    if (dead.has(req.socket)) {
      dropped.push(`${req.method} ${path}`);
      req.socket.destroy();
      return;
    }
    const answer = () => {
      answered.push({ path, socket: req.socket, connection: req.headers.connection });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('[{"id":1}]');
    };
    if (path === '/rest/v1/warm') {
      // Hold the first request until the second arrives, so the pool opens two connections.
      warmWaiting.push(answer);
      if (warmWaiting.length === 2) for (const send of warmWaiting.splice(0)) send();
      return;
    }
    answer();
  });
  server.keepAliveTimeout = 60_000;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  allowLoopbackFixture(server);
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  vi.restoreAllMocks();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  dead.clear();
  seen.clear();
  answered = [];
  dropped = [];
  warmWaiting = [];
});

function client() {
  return createClient(baseUrl, 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: createReadRetryFetch(createTimeoutFetch(undefined, { timeoutMs: 2_000 })) },
  });
}

/** Open two keep-alive connections in the pool, then let both die as in a suspension. */
async function poolOfDeadSockets(db: ReturnType<typeof client>) {
  const warm = await Promise.all([db.from('warm').select('id'), db.from('warm').select('id')]);
  expect(warm.map((r) => r.error)).toEqual([null, null]);
  const pooled = new Set(answered.map((a) => a.socket));
  expect(pooled.size).toBe(2);
  for (const socket of pooled) dead.add(socket);
  answered = [];
  // Let the pool mark both connections idle again (undici frees a client on a later tick than the response).
  await new Promise((resolve) => setTimeout(resolve, 20));
  return pooled;
}

describe('read retry against dead pooled sockets', () => {
  it('a PostgREST read whose pooled socket died comes back on a new connection', async () => {
    const db = client();
    const pooled = await poolOfDeadSockets(db);

    const { data, error } = await db.from('players').select('id');

    expect(error).toBeNull();
    expect(data).toEqual([{ id: 1 }]);
    expect(dropped).toEqual(['GET /rest/v1/players']);
    expect(answered).toHaveLength(1);
    expect(pooled.has(answered[0].socket)).toBe(false);
    expect(answered[0].connection).toBe('close');
  });

  it('a HEAD count read recovers the same way', async () => {
    const db = client();
    await poolOfDeadSockets(db);

    const { error } = await db.from('players').select('id', { count: 'exact', head: true });

    expect(error).toBeNull();
    expect(dropped).toEqual(['HEAD /rest/v1/players']);
    expect(answered.map((a) => a.path)).toEqual(['/rest/v1/players']);
  });

  it('an RPC (POST) on a dead socket fails once and is never sent again', async () => {
    const db = client();
    await poolOfDeadSockets(db);

    const { error } = await db.rpc('apply_aggregate_job', { p_job_id: 1 });

    expect(error?.message).toMatch(/fetch failed/);
    expect(dropped).toEqual(['POST /rest/v1/rpc/apply_aggregate_job']);
    expect(answered).toEqual([]);
  });

  it('an insert on a dead socket fails once and is never sent again', async () => {
    const db = client();
    await poolOfDeadSockets(db);

    const { error } = await db.from('players').insert({ id: 1 });

    expect(error?.message).toMatch(/fetch failed/);
    expect(dropped).toEqual(['POST /rest/v1/players']);
    expect(answered).toEqual([]);
  });

  it('the retry connection is closed after the response, not pooled', async () => {
    const db = client();
    await poolOfDeadSockets(db);

    await db.from('players').select('id');
    const retrySocket = answered[0].socket;
    await new Promise<void>((resolve) => (retrySocket.destroyed ? resolve() : retrySocket.once('close', () => resolve())));

    expect(retrySocket.destroyed).toBe(true);
  });
});
