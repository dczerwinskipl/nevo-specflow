import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, expect, it, vi } from 'vitest';
import type {
  AgentStepOrigin,
  CreateContextSessionResult,
  SessionListPage,
  SessionSnapshot,
  SessionStepAttempt,
} from '@nevo/specflow-contracts/sessions';
import { createRuntimeApp } from '../../src/server/app';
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

/** The Session's ended Implement attempt and the Review it runs now. */
const stepAttempts: SessionStepAttempt[] = [
  {
    attemptId: '5d1c1a52-8f3e-4a6b-9a0e-3b7f2c9d1e44',
    stepId: 'implement',
    stepTitle: 'Implement',
    attempt: 2,
    taskId: 'T-1',
    finishedTurnId: 'turn-7',
  },
  {
    attemptId: '6e2d2b63-9f4a-4b7c-8b1f-4c8a3d0e2f55',
    stepId: 'review',
    stepTitle: 'Review',
    attempt: 1,
    taskId: 'T-1',
  },
];

/** How often the Session's attempts were read. */
let attemptReads = 0;

const origin: AgentStepOrigin = {
  stepId: 'implement',
  stepTitle: 'Implement',
  attempt: 2,
  taskId: 'T-1',
  taskTitle: 'Login form',
};

async function open(
  role: 'viewer' | 'developer',
  scope: Record<string, string>,
  origins: Map<string, AgentStepOrigin>,
) {
  await app?.close();
  directory ||= await mkdtemp(join(tmpdir(), 'nevo-agent-step-origin-'));
  const config = passwordConfig();
  app = await createRuntimeApp(
    {
      ...config,
      authentication: { ...config.authentication, mode: 'none', localUserId: 'demo-user' },
      authorization: { assignments: [{ userId: 'demo-user', role, scope }] },
      sessions: { enabled: true, providers: { mock: { enabled: true } } },
    },
    {
      sessions: {
        storage: { directory, projectId: 'project' },
        targets: associationTargets(),
        agentStepOrigins: (specId) =>
          Promise.resolve(specId === 'S' ? origins : new Map<string, AgentStepOrigin>()),
        stepAttempts: (specId, sessionId) => {
          attemptReads++;

          return Promise.resolve(specId === 'S' && origins.has(sessionId) ? stepAttempts : []);
        },
      },
    },
  );

  return app;
}

it('exposes the agent step origin on the Session list and the single Session read, to a Specification viewer only', async () => {
  const origins = new Map<string, AgentStepOrigin>();
  let server = await open('developer', { projectId: 'project' }, origins);
  const created = await server.inject({
    method: 'POST',
    url: '/api/specs/S/sessions',
    payload: { requestId: randomUUID(), providerId: 'mock', mode: 'read-only' },
  });
  expect(created.statusCode).toBe(201);
  const sessionId = created.json<CreateContextSessionResult>().sessionId;
  origins.set(sessionId, origin);

  const snapshot = await server.inject(`/api/sessions/${sessionId}`);
  expect(snapshot.json<SessionSnapshot>().session.agentStep).toEqual(origin);
  // Its attempts, each with the Turn that finished it (none yet for the open one).
  expect(snapshot.json<SessionSnapshot>().session.stepAttempts).toEqual(stepAttempts);
  const list = await server.inject('/api/sessions?specId=S');
  expect(list.json<SessionListPage>().items.find((item) => item.sessionId === sessionId)).toEqual(
    expect.objectContaining({ agentStep: origin }),
  );

  // Session view without the Specification's view: the step and Task titles are not disclosed.
  server = await open('viewer', { sessionId }, origins);
  const restricted = await server.inject(`/api/sessions/${sessionId}`);
  expect(restricted.statusCode).toBe(200);
  expect(restricted.json<SessionSnapshot>().session.agentStep).toBeUndefined();
  expect(restricted.json<SessionSnapshot>().session.stepAttempts).toBeUndefined();
});

it('leaves the origin out of a list row whose Specification the caller may not view', async () => {
  const origins = new Map<string, AgentStepOrigin>();
  let server = await open('developer', { projectId: 'project' }, origins);
  const created = await server.inject({
    method: 'POST',
    url: '/api/specs/S/sessions',
    payload: { requestId: randomUUID(), providerId: 'mock', mode: 'read-only' },
  });
  const sessionId = created.json<CreateContextSessionResult>().sessionId;
  origins.set(sessionId, origin);

  server = await open('viewer', { sessionId }, origins);
  const row = (await server.inject('/api/sessions')).json<SessionListPage>().items[0];
  expect(row).toMatchObject({ sessionId, association: { kind: 'restricted' } });
  expect(row?.agentStep).toBeUndefined();
});

/** The live stream's frames from the start of the Session's history, until `until` appears. */
async function streamed(server: FastifyInstance, sessionId: string, until: string) {
  const address = await server.listen({ host: '127.0.0.1', port: 0 });
  const controller = new AbortController();
  const response = await fetch(`${address}/api/sessions/${sessionId}/events?after=0`, {
    signal: controller.signal,
  });
  expect(response.status).toBe(200);
  const reader = response.body!.getReader();
  let text = '';
  try {
    await vi.waitFor(
      async () => {
        const value: unknown = (await reader.read()).value;
        if (value instanceof Uint8Array) {
          text += new TextDecoder().decode(value);
        }

        expect(text).toContain(until);
      },
      { timeout: 3000 },
    );
  } finally {
    controller.abort();
  }

  return text.split('event: session-change').slice(1);
}

it('leaves the attempts to the Session read: the live stream never reads or carries them', async () => {
  const origins = new Map<string, AgentStepOrigin>();
  const server = await open('developer', { projectId: 'project' }, origins);
  const created = await server.inject({
    method: 'POST',
    url: '/api/specs/S/sessions',
    payload: { requestId: randomUUID(), providerId: 'mock', mode: 'read-only' },
  });
  const sessionId = created.json<CreateContextSessionResult>().sessionId;
  origins.set(sessionId, origin);
  for (const title of ['First', 'Second']) {
    const renamed = await server.inject({
      method: 'POST',
      url: `/api/sessions/${sessionId}/rename`,
      payload: { requestId: randomUUID(), title },
    });
    expect(renamed.statusCode).toBe(200);
  }

  attemptReads = 0;
  const frames = await streamed(server, sessionId, '"title":"Second"');
  const projected = frames.filter((frame) => frame.includes('"projection"'));
  expect(projected.length).toBeGreaterThan(1);
  // The step the Session was made for still travels with each projection; its attempts do not.
  expect(projected.every((frame) => frame.includes('"agentStep"'))).toBe(true);
  expect(frames.join('')).not.toContain('stepAttempts');
  expect(attemptReads).toBe(0);
  // The Session read carries them.
  const snapshot = await server.inject(`/api/sessions/${sessionId}`);
  expect(snapshot.json<SessionSnapshot>().session.stepAttempts).toEqual(stepAttempts);
  expect(attemptReads).toBe(1);
});
