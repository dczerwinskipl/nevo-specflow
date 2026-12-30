// Real connections on 127.0.0.1; the reads themselves are stand-ins.
import { once } from 'node:events';
import { Agent, get, request } from 'node:http';
import { connect } from 'node:http2';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

import { ClientRead, currentClientRead } from '@nevo/specflow-engine';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RUNTIME_FASTIFY_OPTIONS } from './app';
import { registerClientReads } from './client-reads';
import { registerRuntimeErrorHandler } from './error-handler';
import { createSlowReadLog, type SlowRead } from './slow-read-log';

const closing: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) {
    await close();
  }
});

interface Line {
  readonly level: number;
  readonly msg: string;
  readonly [key: string]: unknown;
}

/** `/held/:id` waits until the test lets it go on, then reads as Git does. */
async function serve(options: { readonly http2?: boolean } = {}) {
  const lines: Line[] = [];
  const reads = new Map<string, ClientRead | undefined>();
  const goOn = new Map<string, () => void>();
  const ended: string[] = [];
  const app = Fastify({
    ...(options.http2 ? { http2: true } : {}),
    logger: {
      ...RUNTIME_FASTIFY_OPTIONS.logger,
      stream: { write: (line: string) => lines.push(JSON.parse(line) as Line) },
    },
  } as object) as unknown as FastifyInstance;
  closing.push(() => app.close());
  registerRuntimeErrorHandler(app);
  registerClientReads(app, { slowMs: 10_000, leftMs: 0 });
  const held = async (id: string, log: FastifyBaseLogger) => {
    reads.set(id, currentClientRead());
    await new Promise<void>((resolve) => goOn.set(id, resolve));
    try {
      currentClientRead()?.throwIfLeft();

      return { id };
    } catch (error) {
      // As a route does that answers with a part of the facts.
      log.error({ err: error }, 'A part could not be read');

      throw error;
    } finally {
      ended.push(id);
    }
  };

  app.get<{ Params: { id: string } }>('/held/:id', ({ params, log }) => held(params.id, log));
  app.post<{ Params: { id: string } }>('/held/:id', ({ params, log }) => held(params.id, log));
  app.post<{ Params: { id: string } }>(
    '/read/:id',
    { config: { clientRead: true } },
    ({ params, log }) => held(params.id, log),
  );
  app.get('/broken', () => {
    throw new Error('broken');
  });
  app.get('/stream', (_request, reply) => {
    reply.hijack();
    reads.set('stream', currentClientRead());
    reply.raw.writeHead(200, { 'content-type': 'text/event-stream' });
    reply.raw.write('one\n');
    goOn.set('stream', () => reply.raw.write('two\n'));
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = app.server.address() as AddressInfo;

  return {
    origin: `http://127.0.0.1:${String(port)}`,
    lines,
    ended,
    read: (id: string) => vi.waitUntil(() => reads.get(id)),
    arrived: (id: string) => vi.waitUntil(() => goOn.get(id)),
    goOn: (id: string) => goOn.get(id)?.(),
  };
}

const body = async (response: AsyncIterable<unknown>) => {
  let text = '';
  for await (const part of response) {
    text += String(part);
  }

  return text;
};

describe('a GET whose client leaves', () => {
  it('ends, without an error in the log, while the next one on a new connection is answered', async () => {
    const server = await serve();
    const left = get(`${server.origin}/held/left`).on('error', () => undefined);
    const read = await server.read('left');
    expect(read.left).toBe(false);
    left.destroy();
    await vi.waitUntil(() => read.left);
    server.goOn('left');
    await vi.waitUntil(() => server.ended.includes('left'));

    const next = fetch(`${server.origin}/held/next`);
    await server.arrived('next');
    server.goOn('next');
    expect(await (await next).json()).toEqual({ id: 'next' });
    expect(server.lines).toMatchObject([
      { level: 40, msg: 'Slow request', route: '/held/:id', outcome: 'left' },
    ]);

    expect((await fetch(`${server.origin}/broken`)).status).toBe(500);
    expect(server.lines.at(-1)).toMatchObject({ level: 50, err: { message: 'broken' } });
  });

  it('does not end a request of another method', async () => {
    const server = await serve();
    const left = request(`${server.origin}/held/operation`, { method: 'POST' })
      .on('error', () => undefined)
      .end();
    await server.arrived('operation');
    left.destroy();
    await sleep(50);
    server.goOn('operation');
    await vi.waitUntil(() => server.ended.includes('operation'));
    expect(server.lines).toEqual([]);
  });

  it('ends a request of another method on a route that only reads, also when its body came later', async () => {
    const server = await serve();
    const left = request(`${server.origin}/read/left`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
    }).on('error', () => undefined);
    left.write('{"files":');
    // The route has begun, and the rest of its request comes later.
    await sleep(50);
    left.end('[]}');
    const read = await server.read('left');
    left.destroy();
    await vi.waitUntil(() => read.left);
    server.goOn('left');
    await vi.waitUntil(() => server.ended.includes('left'));
    expect(server.lines).toMatchObject([{ method: 'POST', route: '/read/:id', outcome: 'left' }]);
  });

  it('has not left once it was answered, also when its connection is used again and then closes', async () => {
    const server = await serve();
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    const ask = async (id: string) => {
      const [response] = (await once(
        get(`${server.origin}/held/${id}`, { agent }),
        'response',
      )) as [AsyncIterable<unknown>];

      return body(response);
    };

    const first = ask('first');
    await server.arrived('first');
    server.goOn('first');
    expect(await first).toBe('{"id":"first"}');

    const second = get(`${server.origin}/held/second`, { agent }).on('error', () => undefined);
    const secondRead = await server.read('second');
    second.destroy();
    await vi.waitUntil(() => secondRead.left);
    server.goOn('second');
    agent.destroy();

    expect((await server.read('first')).left).toBe(false);
  });

  it('is one stream of an HTTP/2 connection, not the others on it', async () => {
    const server = await serve({ http2: true });
    const session = connect(server.origin);
    closing.push(() => session.destroy());
    const left = session.request({ ':path': '/held/left' });
    const stays = session.request({ ':path': '/held/stays' });
    left.on('error', () => undefined);
    const [leftRead, staysRead] = await Promise.all([server.read('left'), server.read('stays')]);
    await server.arrived('stays');
    left.close(8);
    await vi.waitUntil(() => leftRead.left);
    expect(staysRead.left).toBe(false);
    server.goOn('left');
    server.goOn('stays');

    expect(await body(stays)).toBe('{"id":"stays"}');
    await sleep(20);
    expect(staysRead.left).toBe(false);
  });
});

it('leaves an open stream as it is, and writes nothing about it when it closes', async () => {
  const server = await serve();
  const client = get(`${server.origin}/stream`).on('error', () => undefined);
  const [response] = (await once(client, 'response')) as [NodeJS.ReadableStream];
  let text = '';
  response.on('data', (part) => (text += String(part))).on('error', () => undefined);
  await vi.waitUntil(() => text === 'one\n');
  server.goOn('stream');
  await vi.waitUntil(() => text === 'one\ntwo\n');
  const read = await server.read('stream');
  expect(read.left).toBe(false);
  client.destroy();
  await vi.waitUntil(() => read.left);
  await sleep(20);
  expect(server.lines).toEqual([]);
});

describe('createSlowReadLog', () => {
  const ROUTE = '/api/specs/:specId/branch-update';

  function setUp(limits = { slowMs: 30, leftMs: 10, quietMs: 10_000 }) {
    const entries: SlowRead[] = [];

    return { entries, log: createSlowReadLog((entry) => entries.push(entry), limits) };
  }

  it('tells of a slow read while it runs and when it is answered, with counts and times only', async () => {
    const { entries, log } = setUp();
    const read = new ClientRead();
    const other = log.follow({ method: 'GET', url: ROUTE }, new ClientRead(), () => false);
    const followed = log.follow({ method: 'GET', url: ROUTE }, read, () => false);
    read.git.start()();
    read.git.start();
    await vi.waitUntil(() => entries.length > 0);
    expect(entries[0]).toEqual({
      method: 'GET',
      route: ROUTE,
      outcome: 'running',
      ms: expect.any(Number) as number,
      git: { count: 0, ms: 0, most: 0 },
      lockWaitMs: 0,
      hostMs: 0,
      atArrival: { reads: 0, git: 0 },
      threadBusyPercent: expect.any(Number) as number,
    });

    await sleep(10);
    followed.answered();
    followed.closed();
    expect(entries).toHaveLength(2);
    expect(entries[1]).toMatchObject({
      outcome: 'answered',
      git: { count: 2, most: 1 },
      atArrival: { reads: 1 },
    });
    other.closed();
  });

  it('says nothing about a quick answer, or a client that left at once', () => {
    const { entries, log } = setUp();
    log.follow({ method: 'GET', url: ROUTE }, new ClientRead(), () => false).answered();
    log.follow({ method: 'GET', url: ROUTE }, new ClientRead(), () => false).closed();
    expect(entries).toEqual([]);
  });

  it('writes one line for a route in a while, and then how many it left out', async () => {
    const { entries, log } = setUp({ slowMs: 10_000, leftMs: 0, quietMs: 40 });
    const leave = (route: string) =>
      log.follow({ method: 'GET', url: route }, new ClientRead(), () => false).closed();
    leave(ROUTE);
    leave(ROUTE);
    leave(ROUTE);
    leave('/api/workspaces');
    expect(entries.map(({ route }) => route)).toEqual([ROUTE, '/api/workspaces']);
    await sleep(50);
    leave(ROUTE);
    expect(entries.at(-1)).toMatchObject({ route: ROUTE, skipped: 2 });
  });
});
