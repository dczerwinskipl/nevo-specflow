import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, expect, it } from 'vitest';
import type {
  CreateContextSessionResult,
  SessionInfo,
  SessionSnapshot,
} from '@nevo/specflow-contracts/sessions';
import { createRuntimeApp } from '../../src/server/app';
import type { AgentTurnAdmission } from '../../src/features/sessions';
import { SessionError } from '../../src/features/sessions';
import { passwordConfig } from '../auth/support/config';
import { associationTargets } from '../support/association-targets';

let app: FastifyInstance | undefined,
  directory = '';
afterEach(async () => {
  await app?.close();
  app = undefined;
  if (directory) {
    await rm(directory, { recursive: true, force: true });
    directory = '';
  }
});

const ATTEMPT = '00000000-0000-4000-8000-0000000000a1';
const attempt: NonNullable<SessionInfo['agentAttempt']> = {
  attemptId: ATTEMPT,
  open: true,
  input: 'live',
  messages: [],
};

/** Sessions an open agent attempt works in, and every owner message routed to one. */
async function open(
  attemptSessions: Set<string>,
  routed: unknown[],
  attemptMessagingOverride?: AgentTurnAdmission['attemptMessaging'],
) {
  directory = await mkdtemp(join(tmpdir(), 'nevo-attempt-messages-'));
  const config = passwordConfig();
  const agentTurns: AgentTurnAdmission = {
    admissible: () => Promise.resolve(() => Promise.resolve()),
    abandoned: () => Promise.resolve(),
    attemptMessaging:
      attemptMessagingOverride ??
      ((_specId, sessionId) =>
        Promise.resolve(attemptSessions.has(sessionId) ? attempt : undefined)),
    ownerMessage(_specId, input) {
      if (!attemptSessions.has(input.sessionId)) {
        if (input.expectedAttempt !== undefined) {
          return Promise.reject(
            new SessionError('TURN_CONFLICT', 'ended', { reason: 'agent-attempt-closed' }),
          );
        }

        return Promise.resolve(undefined);
      }

      routed.push(input);

      return Promise.resolve({ turnId: 'turn-of-the-attempt', delivery: 'delivered' as const });
    },
  };
  app = await createRuntimeApp(
    {
      ...config,
      authentication: { ...config.authentication, mode: 'none', localUserId: 'demo-user' },
      authorization: {
        assignments: [{ userId: 'demo-user', role: 'developer', scope: { projectId: 'project' } }],
      },
      sessions: { enabled: true, providers: { mock: { enabled: true } } },
    },
    {
      sessions: {
        storage: { directory, projectId: 'project' },
        targets: associationTargets(),
        agentTurns,
      },
    },
  );

  return app;
}

async function sessionOf(server: FastifyInstance) {
  const created = await server.inject({
    method: 'POST',
    url: '/api/specs/S/sessions',
    payload: { requestId: randomUUID(), providerId: 'mock', mode: 'read-only' },
  });

  return created.json<CreateContextSessionResult>().sessionId;
}

it("routes the owner's message in an open attempt's Session to that attempt, never to a chat Turn", async () => {
  const attemptSessions = new Set<string>();
  const routed: unknown[] = [];
  const server = await open(attemptSessions, routed);
  const sessionId = await sessionOf(server);
  attemptSessions.add(sessionId);

  const snapshot = await server.inject(`/api/sessions/${sessionId}`);
  expect(snapshot.json<SessionSnapshot>().session.agentAttempt).toEqual(attempt);

  const requestId = randomUUID();
  const sent = await server.inject({
    method: 'POST',
    url: `/api/sessions/${sessionId}/turns`,
    payload: {
      requestId,
      message: 'Be careful with the write.',
      agentAttempt: { attemptId: ATTEMPT },
    },
  });
  expect(sent.statusCode).toBe(202);
  expect(sent.json()).toEqual({ turnId: 'turn-of-the-attempt', delivery: 'delivered' });
  expect(routed).toEqual([
    expect.objectContaining({ sessionId, requestId, expectedAttempt: ATTEMPT }),
  ]);
  // No Turn of the Session's own started.
  expect(
    (await server.inject(`/api/sessions/${sessionId}`)).json<SessionSnapshot>().activeTurn,
  ).toBe(undefined);

  const overridden = await server.inject({
    method: 'POST',
    url: `/api/sessions/${sessionId}/turns`,
    payload: {
      requestId: randomUUID(),
      message: 'Use another model',
      modelId: 'mock',
      agentAttempt: { attemptId: ATTEMPT },
    },
  });
  expect(overridden.statusCode).toBe(400);
});

it('refuses a message written to an attempt that ended meanwhile, and starts an ordinary Turn otherwise', async () => {
  const server = await open(new Set(), []);
  const sessionId = await sessionOf(server);

  const late = await server.inject({
    method: 'POST',
    url: `/api/sessions/${sessionId}/turns`,
    payload: { requestId: randomUUID(), message: 'Too late', agentAttempt: { attemptId: ATTEMPT } },
  });
  expect(late.statusCode).toBe(409);
  expect(late.json()).toMatchObject({
    code: 'TURN_CONFLICT',
    details: { reason: 'agent-attempt-closed' },
  });

  const ordinary = await server.inject({
    method: 'POST',
    url: `/api/sessions/${sessionId}/turns`,
    payload: { requestId: randomUUID(), message: 'Hello' },
  });
  expect(ordinary.statusCode).toBe(202);
  expect(ordinary.json()).not.toHaveProperty('delivery');
});

it('requires attention while the agent asks for a change of its Task, and tells an open page', async () => {
  const change = {
    proposalId: '00000000-0000-4000-8000-0000000000c1',
    taskId: 'api',
    reason: 'It names a removed table.',
    proposedAt: '2026-12-26T10:00:00.000Z',
  };
  let taskChanges: NonNullable<SessionInfo['agentAttempt']>['taskChanges'];
  const server = await open(new Set(), [], () =>
    Promise.resolve({ ...attempt, ...(taskChanges ? { taskChanges } : {}) }),
  );
  const sessionId = await sessionOf(server);
  const origin = await server.listen({ host: '127.0.0.1', port: 0 });
  const read = async () =>
    (await server.inject(`/api/sessions/${sessionId}`)).json<SessionSnapshot>().session;
  const before = await read();
  expect(before.readiness).toBe('ready');

  const controller = new AbortController();
  const stream = await fetch(`${origin}/api/sessions/${sessionId}/events`, {
    signal: controller.signal,
  });
  const reader = stream.body!.getReader() as ReadableStreamDefaultReader<Uint8Array>;
  let text = '';
  const until = async (part: string) => {
    while (!text.includes(part)) {
      const { value, done } = await reader.read();
      expect(done).toBe(false);
      text += new TextDecoder().decode(value);
    }
  };

  await until(': connected');

  taskChanges = [{ ...change, state: 'open' }];
  // Any change of the Session itself, as the Runtime announces one for the proposal.
  await server.inject({
    method: 'POST',
    url: `/api/sessions/${sessionId}/rename`,
    payload: { requestId: randomUUID(), title: 'Asked' },
  });
  await until('"state":"open"');
  expect(text).toContain('"readiness":"requiresAttention"');
  controller.abort();

  const waiting = await read();
  expect(waiting).toMatchObject({
    readiness: 'requiresAttention',
    // No Turn runs: there is nothing to stop.
    capabilities: { cancel: false, taskChange: true, start: before.capabilities.start },
  });
  taskChanges = [{ ...change, state: 'denied' }];
  expect((await read()).readiness).toBe('ready');
});

it('omits agentAttempt instead of failing the Session snapshot when attemptMessaging rejects', async () => {
  const server = await open(new Set(), [], () =>
    Promise.reject(new Error('WORKFLOW_DEFINITION_CHANGED')),
  );
  const sessionId = await sessionOf(server);

  const snapshot = await server.inject(`/api/sessions/${sessionId}`);
  expect(snapshot.statusCode).toBe(200);
  expect(snapshot.json<SessionSnapshot>().session.sessionId).toBe(sessionId);
  expect(snapshot.json<SessionSnapshot>().session.agentAttempt).toBe(undefined);
});
