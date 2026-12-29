import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createAuthorization } from '@nevo/authorization';
import type { Automation } from '@nevo/specflow-contracts/automation';
import { SessionCapabilities } from '@nevo/specflow-contracts/sessions';
import { SpecCapabilities } from '@nevo/specflow-contracts/specs';
import { SpecificationError, type SpecFlowEngine } from '@nevo/specflow-engine';
import Fastify from 'fastify';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createEventBus } from '../../events';
import { RUNTIME_FASTIFY_OPTIONS } from '../../server/app';
import { registerRuntimeErrorHandler } from '../../server/error-handler';
import { registerSharedContracts } from '../../server/shared-contracts';
import type { AgentStepExecution } from '../agent-execution';
import { createRequestAuthorization } from '../auth/authorization/request-authorization';
import type { SessionEvents } from '../sessions';
import { automationOf } from './endpoint';
import { createAutomationFeature } from './feature';
import { AUTOMATION_RELATIVE_DIR, type StoredAutomation } from './store';
import type { AutomationView } from './view';

const { ajv, schemaController } = RUNTIME_FASTIFY_OPTIONS;

const SPEC = 'spec-1';
const URL = `/api/specs/${SPEC}/automation`;
const manager = { kind: 'user' as const, id: 'manager' };
const viewer = { kind: 'user' as const, id: 'viewer' };
const stranger = { kind: 'user' as const, id: 'stranger' };
const { View, Manage } = SpecCapabilities.capabilities;
const policy = createAuthorization({
  resources: [SpecCapabilities, SessionCapabilities],
  roles: {
    manager: [View, Manage, SessionCapabilities.capabilities.ViewProviderLimits],
    viewer: [View],
  },
  assignments: [
    { subject: manager, role: 'manager', scope: { projectId: 'p' } },
    { subject: viewer, role: 'viewer', scope: { projectId: 'p' } },
  ],
});

let directory = '';
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'automation-routes-'));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

/** The feature over a Task whose provider stopped the agent on its limit. */
function setup({
  ownsSessions = true,
  authenticated = true,
  error,
  providersReady = () => Promise.resolve(),
}: {
  ownsSessions?: boolean;
  authenticated?: boolean;
  error?: Error;
  providersReady?: () => Promise<void>;
} = {}) {
  const calls = { views: 0, ready: 0 };
  let user = manager;
  const view: AutomationView = {
    ended: false,
    specificationReturn: 0,
    open: [
      {
        subject: { kind: 'task', specId: SPEC, taskId: 'a' },
        step: 'one',
        attempt: 1,
        sequence: 1,
        attemptId: 'attempt-1',
      },
    ],
    attemptSince: () => undefined,
    decide: () => ({
      standing: { kind: 'stopped', cause: 'agent-ended', source: 'attempt-1' },
      needsYou: [],
      queued: [],
      missing: ['b'],
    }),
    completed: () => 0,
    tasks: () => [
      { taskId: 'a', title: 'A', waitsFor: ['b'], returnsToOwner: 3 },
      { taskId: 'b', title: 'B', unavailable: 'draft', waitsFor: [] },
    ],
  };
  const app = Fastify({ ajv, schemaController });
  registerSharedContracts(app);
  registerRuntimeErrorHandler(app);
  app.decorateRequest('authz', {
    getter: () =>
      createRequestAuthorization(
        authenticated ? { mode: 'subject', subject: user } : { mode: 'disabled' },
        policy,
      ),
  });
  const events = createEventBus<SessionEvents>({ onFailure: () => undefined });
  const feature = createAutomationFeature({
    events,
    engine: {
      context: { project: { stateRoot: directory } },
      readRegistry: () =>
        Promise.resolve({ primaryWorkspaceId: 'primary', workspaces: [], specBindings: [] }),
    } as unknown as SpecFlowEngine,
    openWorkflow: () => Promise.reject(new Error('not used')),
    agentStepExecution: {
      check: () => Promise.reject(new Error('nothing starts here')),
      startAgentStepExecution: () => Promise.reject(new Error('nothing starts here')),
      turnActivity: () =>
        Promise.resolve({
          step: 'one',
          attempt: 1,
          turn: 'ended',
          startedAt: 't',
          endedAt: 't',
          end: { cause: 'provider-limit' },
        }),
    } as unknown as AgentStepExecution,
    decisions: {
      tries: () => Promise.resolve(new Map()),
      carryOut: () => Promise.reject(new Error('nothing starts here')),
      leaveToOwner: () => Promise.reject(new Error('nothing starts here')),
    },
    providersReady: () => {
      calls.ready += 1;

      return providersReady();
    },
    authorizePrincipal: () =>
      createRequestAuthorization({ mode: 'subject', subject: manager }, policy),
    projectId: () => 'p',
    ownsSessions: () => ownsSessions,
    resolve: () => (error ? Promise.reject(error) : Promise.resolve()),
    views: () => {
      calls.views += 1;

      return error ? Promise.reject(error) : Promise.resolve(view);
    },
  });
  void feature.register!(app);
  app.post('/changed', () => ({}));
  app.post('/refused', (_request, reply) => reply.code(409).send({}));
  app.get('/read', () => ({}));

  return {
    app,
    calls,
    events,
    as: (next: typeof manager) => {
      user = next;
    },
    put: (body: object) => app.inject({ method: 'PUT', url: URL, payload: body }),
    read: async () => (await app.inject(URL)).json<Automation>(),
  };
}

const on = { state: 'on', tasks: ['a'], expectedRevision: 0 };

it('lets View read and Manage change', async () => {
  const { app, as, put, read } = setup();
  as(viewer);
  expect(await read()).toEqual({
    specId: SPEC,
    revision: 0,
    state: 'off',
    tasks: [],
    needsYou: [],
    queued: [],
    starts: 0,
    missing: [],
    progress: { completed: 0, total: 0 },
    capabilities: { manage: false },
  });
  expect((await app.inject(`${URL}/options`)).json()).toEqual({
    specId: SPEC,
    tasks: [
      { taskId: 'a', title: 'A', waitsFor: ['b'], returnsToOwner: 3 },
      { taskId: 'b', title: 'B', unavailable: 'draft', waitsFor: [] },
    ],
  });
  expect((await put(on)).statusCode).toBe(403);

  as(stranger);
  expect((await app.inject(URL)).statusCode).toBe(403);

  // The right is granted for the project, which the client does not know.
  as(manager);
  expect(await read()).toMatchObject({ revision: 0, capabilities: { manage: true } });
  expect((await put({ ...on, tasks: ['b'] })).statusCode).toBe(422);
  const changed = await put(on);
  expect(changed.statusCode).toBe(200);
  expect(changed.json()).toMatchObject({
    revision: 1,
    state: 'on',
    tasks: ['a'],
    capabilities: { manage: true },
  });
  expect((await put(on)).statusCode).toBe(409);
  as(viewer);
  expect(await read()).toMatchObject({ revision: 1, capabilities: { manage: false } });
  await app.close();
});

it('lets everyone change it without authentication', async () => {
  const { app, put, read } = setup({ authenticated: false });
  expect((await read()).capabilities).toEqual({ manage: true });
  expect((await put(on)).statusCode).toBe(200);
  await app.close();
});

it('looks at the start and after each successful change, and says a limit only to who may see it', async () => {
  const { app, as, calls, put, read } = setup();
  await put(on);
  // Nothing before the Runtime listens: recovery and the providers come first.
  const before = calls.views;
  await app.inject({ method: 'POST', url: '/changed' });
  expect(calls).toEqual({ views: before, ready: 0 });

  await app.listen({ host: '127.0.0.1', port: 0 });
  await vi.waitFor(async () => {
    expect(await read()).toMatchObject({
      standing: { kind: 'stopped', cause: 'provider-limit', source: 'attempt-1' },
      missing: ['b'],
    });
  });
  as(viewer);
  expect(await read()).toMatchObject({ standing: { cause: 'agent-unavailable' } });

  const looked = calls.views;
  await app.inject('/read');
  await app.inject({ method: 'POST', url: '/refused' });
  expect(calls.views).toBe(looked);
  await app.inject({ method: 'POST', url: '/changed' });
  await vi.waitFor(() => expect(calls.views).toBeGreaterThan(looked));
  await app.close();
});

it('answers 404 for an unknown Specification and writes nothing', async () => {
  const { app, put } = setup({ error: new SpecificationError('SPEC_NOT_FOUND', 'none') });
  expect((await put(on)).statusCode).toBe(404);
  expect((await put({ ...on, state: 'off', tasks: [] })).statusCode).toBe(404);
  expect((await app.inject(URL)).statusCode).toBe(404);
  await app.close();
});

it('says that the saved state cannot be read and why, and switches on over a damaged one', async () => {
  const { app, as, put, read } = setup();
  const file = join(directory, AUTOMATION_RELATIVE_DIR, `${SPEC}.json`);
  await put(on);
  await writeFile(file, '{"version":1,');
  expect(await read()).toEqual({
    specId: SPEC,
    revision: 0,
    state: 'unreadable',
    unreadable: 'damaged',
    tasks: [],
    needsYou: [],
    queued: [],
    starts: 0,
    missing: [],
    progress: { completed: 0, total: 0 },
    capabilities: { manage: true },
  });
  expect((await put({ ...on, expectedRevision: 1 })).statusCode).toBe(409);
  const changed = await put(on);
  expect(changed.json()).toMatchObject({ state: 'on', tasks: ['a'] });
  expect(changed.json()).not.toHaveProperty('unreadable');
  expect((await read()).revision).toBeGreaterThan(1);

  // The file cannot be opened: nobody knows what it says, so no change replaces it.
  await rm(file);
  await mkdir(file);
  as(viewer);
  expect(await read()).toMatchObject({ state: 'unreadable', unreadable: 'read-failed' });
  as(manager);
  expect((await put(on)).statusCode).toBe(500);
  await app.close();
});

it('answers 404 for a Specification that is gone, also with a damaged record', async () => {
  const { app } = setup({ error: new SpecificationError('SPEC_NOT_FOUND', 'none') });
  await mkdir(join(directory, AUTOMATION_RELATIVE_DIR), { recursive: true });
  await writeFile(join(directory, AUTOMATION_RELATIVE_DIR, `${SPEC}.json`), '');
  expect((await app.inject(URL)).statusCode).toBe(404);
  await app.close();
});

it('looks also when the first check of the providers failed', async () => {
  const { app, put, read } = setup({ providersReady: () => Promise.reject(new Error('store')) });
  await put(on);
  await app.listen({ host: '127.0.0.1', port: 0 });
  await vi.waitFor(async () => expect((await read()).standing).toBeDefined());
  await app.close();
});

it('neither looks nor changes anything in a Runtime without the Session store', async () => {
  const { app, calls, put, read } = setup({ ownsSessions: false });
  await app.listen({ host: '127.0.0.1', port: 0 });
  expect((await put(on)).statusCode).toBe(503);
  expect((await read()).state).toBe('off');
  await app.inject({ method: 'POST', url: '/changed' });
  expect(calls).toEqual({ views: 0, ready: 0 });
  await app.close();
});

it('stops looking before the Sessions close', async () => {
  const { app, calls, events, put, read } = setup();
  let atClose = 0;
  // Hooks run in reverse: this one runs before every onClose hook of the feature.
  app.addHook('onClose', async () => {
    atClose = calls.views;
    events.emit('session.turn-ended', {
      sessionId: 's',
      turnId: 't',
      specId: SPEC,
      outcome: 'interrupted',
    });
    // Sessions take a while to end their Turns.
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  await put(on);
  await app.listen({ host: '127.0.0.1', port: 0 });
  await vi.waitFor(async () => expect((await read()).standing).toBeDefined());
  await app.close();
  expect(atClose).toBeGreaterThan(0);
  expect(calls.views).toBe(atClose);
});

it('answers 503 without an Engine', async () => {
  const app = Fastify({ ajv, schemaController });
  registerSharedContracts(app);
  registerRuntimeErrorHandler(app);
  app.decorateRequest('authz', {
    getter: () => createRequestAuthorization({ mode: 'disabled' }, policy),
  });
  void createAutomationFeature().register!(app);
  expect((await app.inject(URL)).statusCode).toBe(503);
  await app.close();
});

it('answers how many starts were made, never which', () => {
  const subject = { kind: 'task' as const, specId: SPEC, taskId: 'a' };
  const record: StoredAutomation = {
    version: 1,
    specId: SPEC,
    revision: 1,
    principal: 'user:manager',
    state: 'on',
    scope: { tasks: ['a'], specificationSteps: [] },
    started: [
      { subject, step: 'one', sequence: 1 },
      { subject, step: 'two', sequence: 2 },
    ],
    specificationReturn: 0,
    needsYou: [],
    queued: [],
    missing: [],
    progress: { completed: 0, total: 1 },
  };
  const answer = automationOf(SPEC, record, { seesLimits: true, manages: true });
  expect(answer.starts).toBe(2);
  expect(answer).not.toHaveProperty('started');
  expect(answer).not.toHaveProperty('starting');

  // The start being made is no start made, and only that there is one is served.
  const pending = {
    requestId: 'r',
    subject,
    step: 'three',
    after: 2,
    session: { kind: 'fresh' as const },
  };
  const caller = { seesLimits: true, manages: true };
  const during = automationOf(SPEC, { ...record, pending }, caller, true);
  expect(during).toEqual({ ...answer, starting: true });
  // A start left behind by a Runtime that ended, or kept until Continue: nobody makes it now.
  expect(automationOf(SPEC, { ...record, pending }, caller)).toEqual(answer);
});
