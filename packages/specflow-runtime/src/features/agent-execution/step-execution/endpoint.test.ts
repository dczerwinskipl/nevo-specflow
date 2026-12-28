import { randomUUID } from 'node:crypto';

import { createAuthorization } from '@nevo/authorization';
import { SpecCapabilities } from '@nevo/specflow-contracts/specs';
import { SpecificationBusyError, type ActionProjection } from '@nevo/specflow-engine';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';

import { RUNTIME_FASTIFY_OPTIONS } from '../../../server/app';
import { registerRuntimeErrorHandler } from '../../../server/error-handler';
import { registerSharedContracts } from '../../../server/shared-contracts';
import { createRequestAuthorization } from '../../auth/authorization/request-authorization';
import { SessionError } from '../../sessions';
import { AgentUnavailableError, demoAgentAvailability } from '../../workflow';
import { createOperationProgressRegistry } from '../../operations';
import { agentStepExecutionEndpoint } from './endpoint';
import type { AgentStepExecution } from './operation';

// The Runtime's validator options and serializer factory. Fastify's default serializer resolves
// every shared contract for every route and status, which takes seconds for each app a test builds.
const { ajv, schemaController } = RUNTIME_FASTIFY_OPTIONS;

const SPEC = 'spec-1';
const alice = { kind: 'user' as const, id: 'alice' };
const viewer = { kind: 'user' as const, id: 'viewer' };
const creator = { kind: 'user' as const, id: 'creator' };
const policy = createAuthorization({
  resources: [SpecCapabilities],
  roles: {
    manage: [SpecCapabilities.capabilities.View, SpecCapabilities.capabilities.Manage],
    viewer: [SpecCapabilities.capabilities.View],
    create: [SpecCapabilities.capabilities.Create],
  },
  assignments: [
    { subject: alice, role: 'manage', scope: { specId: SPEC } },
    { subject: creator, role: 'create', scope: {} },
    { subject: viewer, role: 'viewer', scope: { specId: SPEC } },
  ],
});
const launch = {
  archetype: 'implementer',
  provider: 'claude',
  model: 'claude-sonnet-5-5',
};

function appWith(agentStepExecution?: Partial<AgentStepExecution>, user = alice, demo = false) {
  const app = Fastify({ ajv, schemaController });
  registerSharedContracts(app);
  registerRuntimeErrorHandler(app);
  app.decorateRequest('authz', {
    getter: () => createRequestAuthorization({ mode: 'subject', subject: user }, policy),
  });
  app.register(
    agentStepExecutionEndpoint,
    agentStepExecution
      ? { agentStepExecution: agentStepExecution as AgentStepExecution }
      : { demo },
  );

  return app;
}

const ask = (
  app: ReturnType<typeof appWith>,
  path = `/api/specs/${SPEC}/workflow/agent-execution`,
) =>
  app.inject({
    method: 'POST',
    url: path,
    payload: {
      requestId: randomUUID(),
      expected: { step: 'implement' },
      session: { kind: 'reuse', sessionId: 'session-1' },
    },
  });

describe('agent step execution routes', () => {
  it('answers whether a new agent could start in the project, for one who may create', async () => {
    const blocker = {
      kind: 'unavailable' as const,
      reason: 'agent-limit' as const,
      detail: '3 agents are already working in this project.',
    };
    const check = (user: typeof alice) =>
      appWith({ admission: () => Promise.resolve({ blocker }) }, user).inject({
        method: 'GET',
        url: '/api/agent-execution/check',
      });

    const allowed = await check(creator);
    expect(allowed.statusCode).toBe(200);
    expect(allowed.json()).toEqual({ blocker });
    expect((await check(viewer)).statusCode).toBe(403);
  });

  it('passes an accepted default on, and answers a changed one with the default of now', async () => {
    const asked: unknown[] = [];
    const agent = {
      kind: 'unavailable' as const,
      reason: 'recommendation-changed' as const,
      launch,
      session: {
        preferred: { kind: 'fresh' as const },
        canStartFresh: true,
        canReuseCurrent: false,
        reuse: [],
      },
      recommendation: {
        state: 'recommended' as const,
        excluded: [
          {
            provider: 'other',
            reason: 'limit-used-up' as const,
            until: '2026-12-24T17:00:00.000Z',
          },
        ],
      },
    };
    const app = appWith({
      startAgentStepExecution: (request) => {
        asked.push(request.asRecommended);

        return Promise.reject(new AgentUnavailableError(agent, 'The default changed.'));
      },
    });

    const response = await app.inject({
      method: 'POST',
      url: `/api/specs/${SPEC}/workflow/agent-execution`,
      payload: {
        requestId: randomUUID(),
        expected: { step: 'implement' },
        session: { kind: 'fresh' },
        provider: 'other',
        model: 'm',
        asRecommended: true,
      },
    });

    expect(asked).toEqual([true]);
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      code: 'WORKFLOW_AGENT_UNAVAILABLE',
      details: { agent },
    });
    await app.close();
  });

  it('explains an unavailable agent with its reason and paths (409, before anything starts)', async () => {
    const app = appWith({
      startAgentStepExecution: () =>
        Promise.reject(
          new AgentUnavailableError(
            {
              kind: 'unavailable',
              reason: 'dirty-baseline',
              paths: ['src/a.ts'],
              count: 4,
              launch,
            },
            'An agent cannot do this step now.',
          ),
        ),
    });

    const response = await ask(app);

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      code: 'WORKFLOW_AGENT_UNAVAILABLE',
      details: { agent: { reason: 'dirty-baseline', paths: ['src/a.ts'], count: 4, launch } },
    });
    await app.close();
  });

  it('keeps `checking` of a provider still being checked in the serialized check (D6)', async () => {
    const agent = {
      kind: 'unavailable' as const,
      reason: 'provider-not-ready' as const,
      detail: 'SpecFlow is still checking the provider claude; the Runtime has just started.',
      checking: true as const,
      launch,
    };
    const app = appWith({
      check: () => Promise.resolve({ position: { step: 'implement' }, agent }),
    });

    const response = await app.inject({
      method: 'GET',
      url: `/api/specs/${SPEC}/workflow/agent-execution/check`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ position: { step: 'implement' }, agent });
    await app.close();
  });

  it("answers a Session refusal as the agent's provider not being ready", async () => {
    const app = appWith({
      startAgentStepExecution: () =>
        Promise.reject(
          new SessionError('PROVIDER_UNAVAILABLE', 'Session provider is not enabled.'),
        ),
    });

    const response = await ask(app, `/api/specs/${SPEC}/tasks/t1/workflow/agent-execution`);

    expect(response.json()).toMatchObject({
      code: 'WORKFLOW_AGENT_UNAVAILABLE',
      details: {
        agent: { reason: 'provider-not-ready', detail: 'Session provider is not enabled.' },
      },
    });
    await app.close();
  });

  it('shows a Task change its agent asked for to a viewer, and takes the answer only with Manage', async () => {
    const proposalId = randomUUID();
    const attemptId = randomUUID();
    const change = {
      proposalId,
      taskId: 't1',
      reason: 'It names a removed table.',
      proposedAt: '2026-12-26T10:00:00.000Z',
      state: 'allowed' as const,
    };
    const answers: unknown[] = [];
    const execution = {
      taskChange: () => Promise.resolve({ change, before: 'old', after: 'new' }),
      answerTaskChange: (request: unknown) => {
        answers.push(request);

        return Promise.resolve({ change, delivery: 'continued' as const });
      },
    };
    const url = `/api/specs/${SPEC}/tasks/t1/workflow/agent-execution/task-changes`;
    const send = (app: ReturnType<typeof appWith>) =>
      app.inject({
        method: 'POST',
        url: `${url}/answer`,
        payload: { attemptId, proposalId, answer: 'allow' },
      });

    const reading = appWith(execution, viewer);
    const read = await reading.inject({ url, query: { attemptId, proposalId } });
    expect(read.json()).toEqual({ change, before: 'old', after: 'new' });
    expect((await send(reading)).statusCode).toBe(403);
    expect(answers).toEqual([]);
    await reading.close();

    const managing = appWith(execution);
    const answered = await send(managing);
    expect(answered.json()).toEqual({ change, delivery: 'continued' });
    expect(answers).toMatchObject([
      {
        subject: { kind: 'task', specId: SPEC, taskId: 't1' },
        actor: { class: 'human' },
        attemptId,
        proposalId,
        answer: 'allow',
      },
    ]);
    await managing.close();
  });

  it('needs Manage, and passes the subject and the expected position', async () => {
    const calls: unknown[] = [];
    const result = {
      kind: 'started' as const,
      subject: { kind: 'task' as const, specId: SPEC, taskId: 't1' },
      attemptId: 'a',
      step: 'implement',
      attempt: 1,
      sessionId: 's',
      turnId: 't',
      session: 'fresh' as const,
    };
    const startAgentStepExecution = (request: unknown) => {
      calls.push(request);

      return Promise.resolve(result);
    };

    const refused = appWith({ startAgentStepExecution }, viewer);
    expect((await ask(refused)).statusCode).toBe(403);
    await refused.close();

    const app = appWith({ startAgentStepExecution });
    const response = await ask(app, `/api/specs/${SPEC}/tasks/t1/workflow/agent-execution`);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(result);
    expect(calls).toMatchObject([
      {
        subject: result.subject,
        principal: JSON.stringify(alice),
        expected: { step: 'implement' },
        // The Session the owner chose reaches the start (ADR 0030).
        session: { kind: 'reuse', sessionId: 'session-1' },
      },
    ]);
    await app.close();
  });

  it('takes a stopped agent attempt over as the owner, needs Manage, and refuses while it runs', async () => {
    const calls: unknown[] = [];
    const subject = { kind: 'specification' as const, specId: SPEC };
    let busy = false;
    const takeOver = (input: unknown) => {
      calls.push(input);
      if (busy) {
        return Promise.reject(
          new SpecificationBusyError(
            'The agent is still working on this attempt.',
            { cause: 'agent-turn', sessionId: 's' },
            { operationId: 'i', sessionId: 's' },
          ),
        );
      }

      return Promise.resolve({
        subject,
        takenOver: { attemptId: 'a', step: 'implement', attempt: 1 },
        context: {
          step: { id: 'implement', title: 'Implement', kind: 'work', purpose: 'p' },
          attempt: 2,
        },
      } as never);
    };

    const url = `/api/specs/${SPEC}/workflow/agent-execution/take-over`;
    const payload = { step: 'implement', attempt: 1 };

    const refused = appWith({ takeOver }, viewer);
    expect((await refused.inject({ method: 'POST', url, payload })).statusCode).toBe(403);
    await refused.close();

    const app = appWith({ takeOver });
    const response = await app.inject({ method: 'POST', url, payload });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      subject,
      takenOver: { attemptId: 'a', step: 'implement', attempt: 1 },
      step: { id: 'implement', title: 'Implement', kind: 'work', purpose: 'p' },
      attempt: 2,
    });
    expect(calls).toMatchObject([
      { subject, step: 'implement', attempt: 1, actor: { class: 'human' } },
    ]);

    busy = true;
    const running = await app.inject({ method: 'POST', url, payload });
    expect(running.statusCode).toBe(409);
    expect(running.json()).toMatchObject({
      code: 'WORKFLOW_SPECIFICATION_BUSY',
      details: { cause: 'agent-turn' },
    });
    await app.close();
  });

  it('marks every available agent of the demo Runtime unavailable, keeping its launch', async () => {
    const projection: ActionProjection = {
      subject: { kind: 'specification', specId: SPEC },
      position: {
        kind: 'ready',
        next: {
          step: { id: 'implement', title: 'Implement', kind: 'work', executors: ['agent'] },
          human: false,
          agent: { kind: 'available', launch },
        },
      },
      actions: {},
    } as unknown as ActionProjection;

    expect((await demoAgentAvailability(projection.subject, projection)).position).toMatchObject({
      next: { agent: { kind: 'unavailable', reason: 'demo', launch } },
    });
  });

  it('records the stages of a start under its request id: a continued Session opens none', async () => {
    const registry = createOperationProgressRegistry();
    const app = Fastify({ ajv, schemaController });
    registerSharedContracts(app);
    registerRuntimeErrorHandler(app);
    app.decorateRequest('authz', {
      getter: () => createRequestAuthorization({ mode: 'subject', subject: alice }, policy),
    });
    const result = {
      kind: 'continued' as const,
      subject: { kind: 'specification' as const, specId: SPEC },
      attemptId: 'attempt-1',
      step: 'implement',
      attempt: 1,
      sessionId: 'session-1',
      turnId: 'turn-1',
      session: 'reuse' as const,
    };
    app.register(agentStepExecutionEndpoint, {
      agentStepExecution: {
        startAgentStepExecution: (_request, progress) => {
          progress?.('checking');
          progress?.('recording');
          progress?.('starting-agent');
          progress?.('starting-agent');

          return Promise.resolve(result);
        },
      } satisfies Partial<AgentStepExecution> as unknown as AgentStepExecution,
      progress: { registry },
    });
    const requestId = randomUUID();

    const response = await app.inject({
      method: 'POST',
      url: `/api/specs/${SPEC}/workflow/agent-execution`,
      payload: { requestId, expected: { step: 'implement' } },
    });

    expect(response.statusCode).toBe(200);
    expect(registry.peek(requestId, 'agent-step-execution')).toMatchObject({
      status: 'completed',
    });
    expect(registry.list().find((item) => item.operationId === requestId)?.steps).toEqual([
      { id: 'checking', status: 'done' },
      { id: 'recording', status: 'done' },
      { id: 'opening-session', status: 'skipped' },
      { id: 'starting-agent', status: 'done' },
    ]);
    await app.close();
  });

  it('passes request.authz to interruptCheck so successor checkout holds are authorized (#257)', async () => {
    let seenAuthz: unknown;
    const app = appWith({
      interruptCheck: (_input, authz) => {
        seenAuthz = authz;

        return Promise.resolve({
          interrupt: {
            kind: 'available',
            work: 'none',
            paths: [],
            count: 0,
            digest: 'a'.repeat(64),
          },
          successor: {
            step: 'review',
            agent: {
              kind: 'unavailable',
              reason: 'checkout-busy',
              detail:
                "An agent is working in this checkout; wait until it stops. Agents in other Specifications' worktrees do not block this one.",
              holder: { kind: 'agent-working', redacted: true },
            },
          },
        });
      },
    });

    const response = await app.inject({
      method: 'GET',
      url: `/api/specs/${SPEC}/workflow/agent-execution/interrupt/check?step=implement&attempt=1`,
    });

    expect(response.statusCode, response.body).toBe(200);
    expect(seenAuthz).toBeDefined();
    expect(response.json()).toMatchObject({
      successor: {
        step: 'review',
        agent: {
          kind: 'unavailable',
          reason: 'checkout-busy',
          holder: { kind: 'agent-working', redacted: true },
        },
      },
    });
    await app.close();
  });

  it.each([
    { demo: true, status: 200 },
    { demo: false, status: 503 },
  ])('without agent execution (demo: $demo) lists secured work with $status', async (runtime) => {
    const app = appWith(undefined, alice, runtime.demo);
    try {
      const base = `/api/specs/${SPEC}/workflow/agent-execution`;
      const listed = await app.inject(`${base}/secured-work?all=true`);
      expect(listed.statusCode, listed.body).toBe(runtime.status);
      if (runtime.demo) {
        expect(listed.json()).toEqual({ items: [] });
      }

      const check = await app.inject(`${base}/interrupt/check?step=implement&attempt=1`);
      expect(check.statusCode, check.body).toBe(503);
    } finally {
      await app.close();
    }
  });

  // The addresses as the UI's client sends them (`execution/api.test.ts` there): every value is text.
  describe.each([
    {
      base: `/api/specs/${SPEC}/workflow/agent-execution`,
      subject: { kind: 'specification', specId: SPEC },
    },
    {
      base: `/api/specs/${SPEC}/tasks/t1/workflow/agent-execution`,
      subject: { kind: 'task', specId: SPEC, taskId: 't1' },
    },
  ] as const)('reads with a number or a switch in the address, $subject.kind', (route) => {
    function reads() {
      const asked: unknown[] = [];
      const app = appWith({
        interruptCheck: (input) => {
          asked.push(input);

          return Promise.resolve({
            interrupt: { kind: 'unavailable', code: 'WORKFLOW_POSITION_INVALID', message: 'No.' },
          });
        },
        secureCheck: (input) => {
          asked.push(input);

          return Promise.resolve({ kind: 'available', count: 1, paths: ['a.txt'] });
        },
        securedWork: (subject, options) => {
          asked.push({ subject, ...options });

          return Promise.resolve({ items: [], unreadable: true });
        },
      });

      return { app, asked };
    }

    it('takes an attempt written as text as its number', async () => {
      const { app, asked } = reads();
      try {
        for (const check of ['interrupt/check', 'secure/check']) {
          for (const attempt of [1, 12, 999_999_999_999_999]) {
            const response = await app.inject(
              `${route.base}/${check}?step=implement&attempt=${attempt}`,
            );
            expect(response.statusCode, response.body).toBe(200);
            expect(asked.pop()).toEqual({ subject: route.subject, step: 'implement', attempt });
          }
        }
      } finally {
        await app.close();
      }
    });

    it('refuses what is not the number of an attempt (400), asking nothing', async () => {
      const { app, asked } = reads();
      try {
        for (const check of ['interrupt/check', 'secure/check']) {
          for (const attempt of [
            '',
            '0',
            '-1',
            '1.5',
            '1e3',
            '01',
            '%201',
            'abc',
            '9007199254740993',
            '1&attempt=2',
          ]) {
            const response = await app.inject(
              `${route.base}/${check}?step=implement&attempt=${attempt}`,
            );
            expect(response.statusCode, `${check} ${attempt}`).toBe(400);
          }

          expect((await app.inject(`${route.base}/${check}?step=implement`)).statusCode).toBe(400);
        }

        expect(asked).toEqual([]);
      } finally {
        await app.close();
      }
    });

    it('lists the secured work of the subject, or of every subject with all=true', async () => {
      const { app, asked } = reads();
      try {
        for (const [query, all] of [
          ['', false],
          ['?all=false', false],
          ['?all=true', true],
        ] as const) {
          const response = await app.inject(`${route.base}/secured-work${query}`);
          expect(response.statusCode, response.body).toBe(200);
          expect(asked.pop()).toEqual({ subject: route.subject, all });
          expect(response.json()).toEqual({ items: [], unreadable: true });
        }

        for (const all of ['', 'maybe', '1', 'TRUE']) {
          const response = await app.inject(`${route.base}/secured-work?all=${all}`);
          expect(response.statusCode, all).toBe(400);
        }

        expect(asked).toEqual([]);
      } finally {
        await app.close();
      }
    });
  });
});
