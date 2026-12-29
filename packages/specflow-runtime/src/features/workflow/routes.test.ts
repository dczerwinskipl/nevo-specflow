import { createAuthorization } from '@nevo/authorization';
import { SpecCapabilities } from '@nevo/specflow-contracts/specs';
import {
  SPECIFICATION_BUSY_CAUSES,
  WORKFLOW_ERROR_CODES,
  WorkflowErrorSchema,
} from '@nevo/specflow-contracts/workflow';
import {
  AttributionRefusalError,
  DocumentError,
  GitOperationInProgressError,
  ResultDecidedError,
  ProjectControlLockError,
  ProjectHomeError,
  SpecificationBusyError,
  GateUnsatisfiedError,
  SpecificationExitBlockedError,
  TasksOpenError,
  TasksUndecidedError,
  SPECIFICATION_BUSY_CAUSES as ENGINE_BUSY_CAUSES,
  WORKFLOW_ERROR_CODES as ENGINE_ERROR_CODES,
  WorkflowError,
  type ActionProjection,
  type FinishStepResult,
} from '@nevo/specflow-engine';
import { Value } from 'typebox/value';
import { describe, expect, it } from 'vitest';

import Fastify from 'fastify';

import { RUNTIME_FASTIFY_OPTIONS } from '../../server/app';
import { registerSharedContracts } from '../../server/shared-contracts';
import { routeTestApp } from '../../../test/support/route-app';
import { createRequestAuthorization } from '../auth/authorization/request-authorization';
import { registerRuntimeErrorHandler } from '../../server/error-handler';
import type { WorkflowPort } from './port';
import { workflowEndpoint } from './routes';
import { workflowFailure } from './refusal';

// The Runtime's validator options and serializer factory. Fastify's default serializer resolves
// every shared contract for every route and status, which takes seconds for each app a test builds.
const { ajv, schemaController } = RUNTIME_FASTIFY_OPTIONS;

const SPEC = 'spec-1';
const alice = { kind: 'user' as const, id: 'alice' };
const viewer = { kind: 'user' as const, id: 'viewer' };
const REQUEST_ID = '5d4fae96-ae87-4a99-9b7c-5fbec16dc005';

const policy = createAuthorization({
  resources: [SpecCapabilities],
  roles: {
    manage: [SpecCapabilities.capabilities.View, SpecCapabilities.capabilities.Manage],
    viewer: [SpecCapabilities.capabilities.View],
    closer: [
      SpecCapabilities.capabilities.View,
      SpecCapabilities.capabilities.Manage,
      SpecCapabilities.capabilities.CloseSpecification,
    ],
  },
  assignments: [
    { subject: alice, role: 'manage', scope: { specId: SPEC } },
    { subject: viewer, role: 'viewer', scope: { specId: SPEC } },
    { subject: { kind: 'user', id: 'closer' }, role: 'closer', scope: { specId: SPEC } },
  ],
});

const subjectSpec = { kind: 'specification', specId: SPEC } as const;
const projection: ActionProjection = {
  subject: subjectSpec,
  position: { kind: 'terminal', outcome: 'completed' },
  actions: {},
  // Served as the Engine read it (the response schema keeps every field).
  documentRelations: [
    {
      scope: { kind: 'specification', specId: SPEC },
      documentId: 'behaviour',
      relation: 'needed-to-finish',
      blocksNow: true,
      step: { id: 'specify', title: 'Write the specification', active: true },
      gate: {
        id: 'exit-1',
        label: 'A behaviour document',
        labelDeclared: true,
        documentType: 'behaviour',
        requiredSections: ['Acceptance'],
        missingSections: ['Acceptance'],
      },
    },
  ],
};
const finished: FinishStepResult = {
  subject: subjectSpec,
  transition: 'to-review',
  position: { state: 'ready', step: 'review' },
  continuation: { kind: 'attention', step: 'review', reason: 'human-step' },
  createdTasks: [],
};

interface Calls {
  readonly names: string[];
  last?: unknown;
}

function fakePort(overrides: Partial<WorkflowPort> = {}): { port: WorkflowPort; calls: Calls } {
  const calls: Calls = { names: [] };
  const record =
    <T>(name: string, result: T) =>
    (input?: unknown) => {
      calls.names.push(name);
      calls.last = input;

      return Promise.resolve(result);
    };

  const decided = {
    subject: subjectSpec,
    finding: {
      id: 'F1',
      place: 'src/a.ts:12',
      severity: 'blocking' as const,
      text: 'It loses the last row.',
      step: 'review',
      attempt: 1,
      sequence: 2,
      state: 'risk-accepted' as const,
      answers: [],
      remarks: [],
      closed: {
        reason: 'Rare.',
        at: '2026-12-20T10:00:00.000Z',
        by: { kind: 'owner' as const, after: 2 },
      },
    },
  };
  const port: WorkflowPort = {
    actions: record('actions', projection),
    start: record('start', {
      kind: 'started',
      subject: subjectSpec,
      context: { step: { id: 'draft', title: 'Draft', kind: 'work', purpose: 'p' }, attempt: 1 },
    } as never),
    finish: record('finish', finished),
    findings: record('findings', { subject: subjectSpec, findings: [], pending: [] }),
    decideFinding: record('decideFinding', decided),
    answerFinding: record('answerFinding', decided),
    return: record('return', {
      kind: 'returned' as const,
      subject: subjectSpec,
      position: { state: 'ready', step: 'draft' },
      continuation: { kind: 'none', reason: 'terminal' },
    }),
    history: record('history', { subject: subjectSpec, items: [] }),
    reevaluateWait: record('reevaluateWait', {
      step: 'implementation',
      attempt: 1,
      status: 'already-settled',
    }),
    abandon: record('abandon', {
      specId: SPEC,
      abandonment: {
        sequence: 1,
        at: '2026-11-12T10:00:00.000Z',
        reason: 'Not needed',
        from: { state: 'not-started' },
        actor: { class: 'human', details: { actorId: 'x', trust: 'authenticated' } },
      },
      cancelledTasks: ['t1'],
      abandonedTaskRuns: [],
    }),
    retryAttemptCommit: record('retryAttemptCommit', {
      postActions: [
        {
          action: 'attempt-commit',
          status: 'completed',
          commit: { sha: 'a'.repeat(40), paths: ['src/app.ts'] },
        },
      ],
    }),
    confirm: record('confirm', {
      subject: subjectSpec,
      transition: 'approved',
      position: { state: 'active', step: 'implementation', attempt: 1 },
      continuation: { kind: 'none', reason: 'waiting-for-tasks' },
      postActions: [{ action: 'commit-execution-state', status: 'completed' }],
    }),
    reject: record('reject', {
      subject: subjectSpec,
      position: { state: 'ready', step: 'review' },
      continuation: { kind: 'attention', step: 'review', reason: 'owner-action' },
      postActions: [{ action: 'commit-execution-state', status: 'completed' }],
    }),
    withdrawAnswer: record('withdrawAnswer', {
      subject: subjectSpec,
      withdrawnAt: '2026-12-28T20:00:00.000Z',
      answer: { decision: 'reject', feedback: 'Add tests.' },
    }),
    ...overrides,
  };

  return { port, calls };
}

function appWith(port: WorkflowPort, user: { kind: 'user'; id: string } = alice) {
  const app = Fastify({ ajv, schemaController });
  registerSharedContracts(app);
  registerRuntimeErrorHandler(app);
  app.decorateRequest('authz', {
    getter: () => createRequestAuthorization({ mode: 'subject', subject: user }, policy),
  });
  app.register(workflowEndpoint, { port });

  return app;
}

describe('workflow action routes', () => {
  it('reads the projection of a Specification and of a Task', async () => {
    const { port, calls } = fakePort();
    const app = appWith(port, viewer);

    const spec = await app.inject(`/api/specs/${SPEC}/workflow/actions`);
    expect(spec.statusCode).toBe(200);
    expect(spec.headers['cache-control']).toBe('no-store');
    expect(spec.json()).toEqual(projection);

    const task = await app.inject(`/api/specs/${SPEC}/tasks/t1/workflow/actions`);
    expect(task.statusCode).toBe(200);
    expect(calls.last).toEqual({ kind: 'task', specId: SPEC, taskId: 't1' });
    await app.close();
  });

  it('needs the capability on the Specification: view reads, manage drives, close abandons', async () => {
    const { port } = fakePort();
    const viewerApp = appWith(port, viewer);
    expect(
      (
        await viewerApp.inject({
          method: 'POST',
          url: `/api/specs/${SPEC}/workflow/start`,
          payload: {},
        })
      ).statusCode,
    ).toBe(403);
    await viewerApp.close();

    const managerApp = appWith(port);
    expect(
      (
        await managerApp.inject({
          method: 'POST',
          url: `/api/specs/${SPEC}/workflow/abandon`,
          payload: { reason: 'No longer needed' },
        })
      ).statusCode,
    ).toBe(403);
    await managerApp.close();

    const closerApp = appWith(port, { kind: 'user', id: 'closer' });
    expect(
      (
        await closerApp.inject({
          method: 'POST',
          url: `/api/specs/${SPEC}/workflow/abandon`,
          payload: { reason: 'No longer needed' },
        })
      ).statusCode,
    ).toBe(200);
    await closerApp.close();
  });

  it('starts a Task with the confirmed workflow revision and the owner actor of the caller', async () => {
    const { port, calls } = fakePort();
    const app = appWith(port);

    const response = await app.inject({
      method: 'POST',
      url: `/api/specs/${SPEC}/tasks/t1/workflow/start`,
      payload: { expectedWorkflowRevision: 'abc' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ kind: 'started', attempt: 1, step: { id: 'draft' } });
    expect(calls.last).toEqual({
      subject: { kind: 'task', specId: SPEC, taskId: 't1' },
      actor: {
        class: 'human',
        details: { actorId: `${alice.kind}:${alice.id}`, trust: 'authenticated' },
      },
      expectedWorkflowRevision: 'abc',
    });
    await app.close();
  });

  it('never takes the actor from the body', async () => {
    const { port, calls } = fakePort();
    const app = appWith(port);

    const response = await app.inject({
      method: 'POST',
      url: `/api/specs/${SPEC}/workflow/finish`,
      payload: {
        step: 'draft',
        attempt: 1,
        actor: { class: 'human', details: { actorId: 'mallory', trust: 'local' } },
      },
    });

    expect(response.statusCode).toBe(400);
    expect(calls.names).toEqual([]);
    await app.close();
  });

  it('finishes with the result, feedback and artifacts and passes a replay and its post actions through', async () => {
    const failedCommit = {
      action: 'commit-execution-state' as const,
      status: 'failed' as const,
      code: 'COMMIT_FAILED',
      message: 'Commit failed.',
    };
    const replay = { ...finished, replayed: true as const, postActions: [failedCommit] };
    const { port } = fakePort({ finish: () => Promise.resolve(replay) });
    const app = appWith(port);

    const response = await app.inject({
      method: 'POST',
      url: `/api/specs/${SPEC}/workflow/finish`,
      payload: { step: 'draft', attempt: 2, result: 'done', feedback: 'ok', artifacts: ['a.md'] },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      transition: 'to-review',
      replayed: true,
      postActions: [failedCommit],
    });
    await app.close();
  });

  it('takes the findings of a finish up to their own bound, beyond the other commands', async () => {
    const { port, calls } = fakePort();
    const app = appWith(port);
    const findings = Array.from({ length: 130 }, (_, index) => ({
      id: `F${String(index + 1)}`,
      verified: 'x'.repeat(3900),
    }));
    expect(Buffer.byteLength(JSON.stringify(findings))).toBeGreaterThan(490 * 1024);

    const response = await app.inject({
      method: 'POST',
      url: `/api/specs/${SPEC}/workflow/finish`,
      payload: { step: 'review', attempt: 1, result: 'pass', findings },
    });

    expect(response.statusCode).toBe(200);
    expect((calls.last as { input: { findings: unknown[] } }).input.findings).toHaveLength(130);
    await app.close();
  });

  it('hands the finish input to the Engine', async () => {
    const { port, calls } = fakePort();
    const app = appWith(port);

    await app.inject({
      method: 'POST',
      url: `/api/specs/${SPEC}/tasks/t1/workflow/finish`,
      payload: {
        step: 'breakdown',
        attempt: 2,
        result: 'done',
        feedback: 'ok',
        artifacts: ['a.md'],
        findings: [{ id: 'F1', addressed: 'Fixed.' }],
        tasks: [{ id: 'api', title: 'API', type: 'implementation', dependsOn: [] }],
      },
    });

    expect(calls.last).toMatchObject({
      subject: { kind: 'task', specId: SPEC, taskId: 't1' },
      step: 'breakdown',
      attempt: 2,
      input: {
        result: 'done',
        feedback: 'ok',
        artifacts: ['a.md'],
        findings: [{ id: 'F1', addressed: 'Fixed.' }],
        tasks: [{ id: 'api', title: 'API', type: 'implementation', dependsOn: [] }],
      },
    });
    await app.close();
  });

  it('lists every finding of a run, the closed ones included', async () => {
    const list: Awaited<ReturnType<WorkflowPort['findings']>> = {
      subject: { kind: 'task', specId: SPEC, taskId: 't1' },
      findings: [
        {
          id: 'F1',
          place: 'src/a.ts:12',
          severity: 'blocking',
          text: 'It loses the last row.',
          step: 'review',
          attempt: 1,
          sequence: 2,
          state: 'verified',
          answers: [
            {
              ...{ step: 'implement', attempt: 2, sequence: 3, kind: 'addressed', text: 'Fixed.' },
              actor: {
                class: 'agent',
                details: { provider: 'codex', providerTitle: 'Codex', sessionId: 's1' },
              },
              at: '2026-12-20T09:00:00.000Z',
            },
            {
              ...{ step: 'implement', attempt: 3, sequence: 5, kind: 'addressed' },
              actor: { class: 'human', details: { actorId: 'user:ann', trust: 'authenticated' } },
              at: '2026-12-20T09:30:00.000Z',
            },
          ],
          remarks: [{ step: 'review', attempt: 2, sequence: 4, text: 'Still loses it.' }],
          closed: {
            reason: 'Read the test.',
            at: '2026-12-20T10:00:00.000Z',
            by: { kind: 'attempt', step: 'review', attempt: 3, sequence: 6 },
          },
        },
      ],
      pending: [{ id: 'F2', change: 'raised', place: 'b.ts', severity: 'minor', text: 'Rename.' }],
    };
    const asked: unknown[] = [];
    const { port } = fakePort({
      findings: (subject) => {
        asked.push(subject);

        return Promise.resolve(list);
      },
    });
    const app = appWith(port);
    const read = (base: string) =>
      app.inject({ method: 'GET', url: `/api/specs/${SPEC}${base}/workflow/findings` });

    const response = await read('/tasks/t1');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(list);
    expect(response.headers['cache-control']).toBe('no-store');
    expect((await read('')).statusCode).toBe(200);
    expect(asked).toEqual([{ kind: 'task', specId: SPEC, taskId: 't1' }, subjectSpec]);
    await app.close();
  });

  it("hands the owner's decision about a finding to the Engine, and refuses any other state", async () => {
    const { port, calls } = fakePort();
    const app = appWith(port);
    const decide = (state: string) =>
      app.inject({
        method: 'POST',
        url: `/api/specs/${SPEC}/tasks/t1/workflow/findings/decision`,
        payload: { finding: 'F1', state, reason: 'Rare.' },
      });

    const decided = await decide('risk-accepted');
    expect(decided.statusCode).toBe(200);
    expect(decided.json()).toMatchObject({ finding: { id: 'F1', state: 'risk-accepted' } });
    expect(calls.last).toMatchObject({
      subject: { kind: 'task', specId: SPEC, taskId: 't1' },
      finding: 'F1',
      state: 'risk-accepted',
      reason: 'Rare.',
      actor: { class: 'human' },
    });

    expect((await decide('verified')).statusCode).toBe(400);
    expect(calls.names).toEqual(['decideFinding']);
    await app.close();
  });

  it('hands the answer of a person to the Engine with the attempt and the answer they saw', async () => {
    const { port, calls } = fakePort();
    const app = appWith(port);
    const send = (payload: object) =>
      app.inject({
        method: 'POST',
        url: `/api/specs/${SPEC}/tasks/t1/workflow/findings/answer`,
        payload: { step: 'implement', attempt: 2, finding: 'F1', expectedAt: null, ...payload },
      });

    expect((await send({ answer: { kind: 'addressed' } })).statusCode).toBe(200);
    expect(calls.last).toMatchObject({
      subject: { kind: 'task', specId: SPEC, taskId: 't1' },
      attempt: { step: 'implement', attempt: 2 },
      finding: 'F1',
      answer: { kind: 'addressed' },
      expectedAt: null,
      actor: { class: 'human' },
    });
    expect((await send({ answer: null, expectedAt: '2026-12-20T09:30:00.000Z' })).statusCode).toBe(
      200,
    );
    expect(calls.last).toMatchObject({ answer: null, expectedAt: '2026-12-20T09:30:00.000Z' });

    // A dispute without a reason, a closing state, and a request that does not say what it saw.
    expect((await send({ answer: { kind: 'disputed' } })).statusCode).toBe(400);
    expect((await send({ answer: { kind: 'verified', text: 'x' } })).statusCode).toBe(400);
    expect((await send({ answer: null, expectedAt: undefined })).statusCode).toBe(400);
    expect(calls.names).toEqual(['answerFinding', 'answerFinding']);
    await app.close();
  });

  it('hands the Task decisions of a Specification finish to the Engine, and refuses bad ones', async () => {
    const { port, calls } = fakePort();
    const app = appWith(port);
    const taskDecisions = [
      { taskId: 'api', status: 'cancelled', reason: 'Not needed.' },
      { taskId: 'screen', status: 'on-hold' },
    ];

    const response = await app.inject({
      method: 'POST',
      url: `/api/specs/${SPEC}/workflow/finish`,
      payload: { step: 'acceptance', attempt: 1, taskDecisions },
    });

    expect(response.statusCode).toBe(200);
    expect(calls.last).toMatchObject({
      subject: { kind: 'specification', specId: SPEC },
      input: { taskDecisions },
    });

    // `draft` is no decision; the contract refuses it before the Engine is asked.
    const refused = await app.inject({
      method: 'POST',
      url: `/api/specs/${SPEC}/workflow/finish`,
      payload: {
        step: 'acceptance',
        attempt: 1,
        taskDecisions: [{ taskId: 'api', status: 'draft' }],
      },
    });
    expect(refused.statusCode).toBe(400);
    expect(calls.names).toHaveLength(1);
    await app.close();
  });

  it('authorizes a Specification wait retry and validates its attempt', async () => {
    const { port, calls } = fakePort();
    const app = appWith(port);
    const viewerApp = appWith(port, viewer);
    const url = `/api/specs/${SPEC}/workflow/reevaluate-wait`;
    const payload = { step: 'implementation', attempt: 1 };

    try {
      const denied = await viewerApp.inject({ method: 'POST', url, payload });
      expect(denied.statusCode).toBe(403);
      const invalid = await app.inject({
        method: 'POST',
        url,
        payload: { ...payload, attempt: 0 },
      });
      expect(invalid.statusCode).toBe(400);
      expect(calls.names).toEqual([]);

      const replay = await app.inject({ method: 'POST', url, payload });
      expect(replay.statusCode).toBe(200);
      expect(replay.json()).toEqual({ ...payload, status: 'already-settled' });
      expect(calls.names).toEqual(['reevaluateWait']);
      expect(calls.last).toMatchObject({ specId: SPEC, ...payload, actor: { class: 'human' } });
    } finally {
      await app.close();
      await viewerApp.close();
    }
  });

  it('returns with the reason as the feedback', async () => {
    const { port, calls } = fakePort();
    const app = appWith(port);

    const response = await app.inject({
      method: 'POST',
      url: `/api/specs/${SPEC}/workflow/return`,
      payload: { step: 'draft', reason: 'Rework the scope' },
    });

    expect(response.statusCode).toBe(200);
    expect(calls.last).toMatchObject({ step: 'draft', feedback: 'Rework the scope' });
    await app.close();
  });

  it('answers a Return during an agent attempt as requested, the step unchanged', async () => {
    const requested = {
      kind: 'return-requested' as const,
      subject: subjectSpec,
      to: 'draft',
      attemptId: 'a1',
      step: 'review',
      attempt: 1,
      sessionId: 's1',
      turnId: 't1',
      requestedAt: '2026-11-21T10:00:00.000Z',
    };
    let principal: string | undefined;
    const { port } = fakePort({
      return: (_input, caller) => {
        principal = caller;

        return Promise.resolve(requested);
      },
    });
    const app = appWith(port);

    const response = await app.inject({
      method: 'POST',
      url: `/api/specs/${SPEC}/workflow/return`,
      payload: { step: 'draft', reason: 'Rework the scope' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(requested);
    expect(principal).toContain('alice');
    await app.close();
  });

  it('reads the workflow history of a Specification with an agent attempt', async () => {
    const work = {
      documents: ['specs/x/draft.md'],
      mixed: [],
      tasks: [],
      declared: ['src/app.ts'],
      // A commit is served with its sha and how many paths of each kind it held.
      commit: {
        state: 'committed' as const,
        runs: 1,
        sha: 'e'.repeat(40),
        documents: 2,
        files: 1,
      },
      // What the attempt changed, by what it is: documents, Tasks, other files, SpecFlow's records.
      changes: {
        directory: 'specs/x',
        documents: ['specs/x/draft.md'],
        tasks: [{ id: 'login', title: 'Sign in' }],
        files: ['src/app.ts'],
        state: ['specs/x/.execution/specification.yaml'],
      },
    };
    const history = {
      subject: subjectSpec,
      items: [
        {
          kind: 'attempt' as const,
          sequence: 1,
          step: 'draft',
          stepTitle: 'Draft',
          attempt: 1,
          startedAt: '2026-11-21T10:00:00.000Z',
          endedAt: '2026-11-21T10:05:00.000Z',
          outcome: {
            kind: 'transition' as const,
            transition: 'approved',
            result: 'pass',
            artifacts: [],
          },
          transitionLabel: 'Draft approved',
          transitionTarget: { kind: 'step' as const, step: 'review', stepTitle: 'Review' },
          agent: {
            attemptId: 'a1',
            provider: 'mock',
            sessionId: 's1',
            turns: 1,
            ended: 'taken-over' as const,
            takenOverBy: { attempt: 2 },
            events: [
              { kind: 'started' as const, at: '2026-11-21T10:00:00.000Z' },
              { kind: 'taken-over' as const, at: '2026-11-21T10:05:00.000Z' },
            ],
            work,
          },
        },
      ],
    };
    const { port } = fakePort({ history: () => Promise.resolve(history) });
    const app = appWith(port);

    const response = await app.inject({
      method: 'GET',
      url: `/api/specs/${SPEC}/workflow/history`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(history);
    await app.close();
  });

  it('serves what each agent attempt worked with only when asked for', async () => {
    const { port, calls } = fakePort();
    const configuration = {
      archetype: { id: 'writer', title: 'Writer' },
      instructions: { sha256: 'b'.repeat(64), textLeftOut: true as const },
      profile: { path: '.agents/writer.md', sha256: 'a'.repeat(64), text: '# Writer\n' },
      sessionPolicy: 'own' as const,
      permissions: { source: 'default' as const, allow: ['Read'] },
      workMode: { mode: 'workspace-write' as const, providerModeId: 'auto', title: 'Auto' },
      effort: 'high',
    };
    port.history = (subject, options) => {
      calls.last = options;

      return Promise.resolve({
        subject,
        items: [
          {
            kind: 'attempt',
            sequence: 1,
            step: 'draft',
            stepTitle: 'Draft',
            attempt: 1,
            startedAt: '2026-11-21T10:00:00.000Z',
            configuration,
          },
        ],
      });
    };

    const app = appWith(port);
    const get = (query: string) =>
      app.inject({ method: 'GET', url: `/api/specs/${SPEC}/workflow/history${query}` });

    const response = await get('?configuration=true');
    expect(calls.last).toEqual({ configuration: true });
    expect(response.json()).toMatchObject({ items: [{ configuration }] });
    await get('');
    expect(calls.last).toEqual({ configuration: false });
    expect((await get('?configuration=yes')).statusCode).toBe(400);
    await app.close();
  });

  it("retries a Task attempt's commit as the owner, needs manage, and maps a refusal", async () => {
    const { port, calls } = fakePort();
    const app = appWith(port);
    const url = `/api/specs/${SPEC}/tasks/t1/workflow/attempt-commit/retry`;

    const response = await app.inject({
      method: 'POST',
      url,
      payload: { step: 'implement', attempt: 2 },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      postActions: [{ action: 'attempt-commit', status: 'completed' }],
    });
    expect(calls.last).toMatchObject({
      subject: { kind: 'task', specId: SPEC, taskId: 't1' },
      step: 'implement',
      attempt: 2,
      actor: { class: 'human' },
    });
    expect((await app.inject({ method: 'POST', url, payload: { step: 'x' } })).statusCode).toBe(
      400,
    );
    await app.close();

    const viewerApp = appWith(port, viewer);
    expect(
      (await viewerApp.inject({ method: 'POST', url, payload: { step: 'implement', attempt: 2 } }))
        .statusCode,
    ).toBe(403);
    await viewerApp.close();

    const refused = appWith(
      fakePort({
        retryAttemptCommit: () =>
          Promise.reject(new WorkflowError('WORKFLOW_POSITION_INVALID', 'Nothing to retry.')),
      }).port,
    );
    const answer = await refused.inject({
      method: 'POST',
      url,
      payload: { step: 'implement', attempt: 2 },
    });
    expect(answer.statusCode).toBe(409);
    expect(answer.json()).toMatchObject({ code: 'WORKFLOW_POSITION_INVALID' });
    await refused.close();
  });

  it('confirms an agent’s result as the owner, with its request id and what it was shown', async () => {
    const { port, calls } = fakePort();
    const app = appWith(port);
    const url = `/api/specs/${SPEC}/workflow/confirmation/confirm`;
    const payload = {
      requestId: REQUEST_ID,
      step: 'review',
      attempt: 1,
      confirmsDigest: 'd'.repeat(64),
    };

    const response = await app.inject({ method: 'POST', url, payload });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      transition: 'approved',
      postActions: [{ action: 'commit-execution-state', status: 'completed' }],
    });
    expect(calls.last).toMatchObject({
      subject: subjectSpec,
      ...payload,
      actor: { class: 'human', details: { trust: 'authenticated' } },
    });
    // No request id, no digest of what was shown, or an actor in the body, is refused before the Engine.
    for (const body of [
      { step: 'review', attempt: 1, confirmsDigest: 'd'.repeat(64) },
      { requestId: REQUEST_ID, step: 'review', attempt: 1 },
      { ...payload, actor: { class: 'agent' } },
    ]) {
      expect((await app.inject({ method: 'POST', url, payload: body })).statusCode).toBe(400);
    }

    await app.close();
    const viewerApp = appWith(port, viewer);
    expect((await viewerApp.inject({ method: 'POST', url, payload })).statusCode).toBe(403);
    await viewerApp.close();
  });

  it('rejects an agent’s result with the owner’s feedback; empty feedback is refused', async () => {
    const { port, calls } = fakePort();
    const app = appWith(port);
    const url = `/api/specs/${SPEC}/tasks/t1/workflow/confirmation/reject`;
    const payload = {
      requestId: REQUEST_ID,
      step: 'implement',
      attempt: 2,
      feedback: 'Add tests.',
    };

    const response = await app.inject({ method: 'POST', url, payload });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ position: { state: 'ready', step: 'review' } });
    expect(calls.last).toMatchObject({
      subject: { kind: 'task', specId: SPEC, taskId: 't1' },
      feedback: 'Add tests.',
      requestId: REQUEST_ID,
      actor: { class: 'human' },
    });
    expect(
      (await app.inject({ method: 'POST', url, payload: { ...payload, feedback: '' } })).statusCode,
    ).toBe(400);
    await app.close();

    const refused = appWith(
      fakePort({
        reject: () =>
          Promise.reject(new WorkflowError('WORKFLOW_ATTEMPT_MISMATCH', 'Decided already.')),
      }).port,
    );
    const answer = await refused.inject({ method: 'POST', url, payload });
    expect(answer.statusCode).toBe(409);
    expect(answer.json()).toMatchObject({ code: 'WORKFLOW_ATTEMPT_MISMATCH' });
    await refused.close();
  });

  it.each(['confirm', 'reject'] as const)(
    'answers a %s given while an agent works with the saved answer, and takes it back',
    async (decision) => {
      const answer = {
        state: 'saved' as const,
        decision,
        requestId: REQUEST_ID,
        savedAt: '2026-12-28T20:00:00.000Z',
        waitsFor: 'agent-turn' as const,
        ...(decision === 'reject' ? { feedback: 'Add tests.' } : {}),
      };
      const saved = { subject: subjectSpec, answer, replayed: true as const };
      const { port, calls } = fakePort({
        confirm: () => Promise.resolve(saved),
        reject: () => Promise.resolve(saved),
      });
      const app = appWith(port);
      const base = `/api/specs/${SPEC}/workflow/confirmation`;
      const ref = { requestId: REQUEST_ID, step: 'review', attempt: 1 };

      const response = await app.inject({
        method: 'POST',
        url: `${base}/${decision}`,
        payload: {
          ...ref,
          ...(decision === 'confirm'
            ? { confirmsDigest: 'd'.repeat(64) }
            : { feedback: 'Add tests.' }),
        },
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual(saved);

      const url = `${base}/withdraw`;
      const withdrawn = await app.inject({ method: 'POST', url, payload: ref });
      expect(withdrawn.statusCode).toBe(200);
      expect(withdrawn.json()).toEqual({
        subject: subjectSpec,
        withdrawnAt: '2026-12-28T20:00:00.000Z',
        answer: { decision: 'reject', feedback: 'Add tests.' },
      });
      expect(calls.last).toMatchObject({ ...ref, subject: subjectSpec, actor: { class: 'human' } });
      await app.close();

      const viewerApp = appWith(port, viewer);
      expect((await viewerApp.inject({ method: 'POST', url, payload: ref })).statusCode).toBe(403);
      await viewerApp.close();
    },
  );

  it('answers a refused abandon with 409 and the blockers', async () => {
    const blockers = [
      { kind: 'pending-execution-change' as const, subjectIds: [SPEC], message: 'Retry.' },
    ];
    const { port } = fakePort({
      abandon: () => Promise.reject(new SpecificationExitBlockedError(blockers)),
    });
    const app = appWith(port, { kind: 'user', id: 'closer' });

    const response = await app.inject({
      method: 'POST',
      url: `/api/specs/${SPEC}/workflow/abandon`,
      payload: { reason: 'Not needed' },
    });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      code: 'WORKFLOW_EXIT_BLOCKED',
      error: 'WORKFLOW_EXIT_BLOCKED',
      details: { blockers },
    });
    await app.close();
  });

  it('answers a completion refused by open Tasks with 409 and the open Tasks', async () => {
    const openTasks = [
      { taskId: 'api', cause: 'active' as const },
      { taskId: 'screen', cause: 'waiting' as const },
    ];
    const { port } = fakePort({ finish: () => Promise.reject(new TasksOpenError(openTasks)) });
    const app = appWith(port);

    const response = await app.inject({
      method: 'POST',
      url: `/api/specs/${SPEC}/workflow/finish`,
      payload: { step: 'acceptance', attempt: 1 },
    });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      code: 'WORKFLOW_TASKS_OPEN',
      details: { openTasks },
    });
    await app.close();
  });

  it('answers a wait step entered with undecided Tasks with 409, the Tasks and what decides them', async () => {
    const undecidedTasks = [
      { taskId: 'api', cause: 'escalated' as const, settledBy: ['resume', 'cancel'] as const },
    ];
    const { port } = fakePort({
      finish: () => Promise.reject(new TasksUndecidedError('implementation', undecidedTasks)),
    });
    const app = appWith(port);

    const response = await app.inject({
      method: 'POST',
      url: `/api/specs/${SPEC}/workflow/finish`,
      payload: { step: 'breakdown-review', attempt: 1, result: 'pass' },
    });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      code: 'WORKFLOW_TASKS_UNDECIDED',
      details: { undecidedTasks },
    });
    await app.close();
  });

  it('answers an unsatisfied gate with 409 and the gates', () => {
    const gate = {
      id: 'findings',
      type: 'document' as const,
      label: 'Findings',
      labelDeclared: true,
      documentType: 'research',
      requiredSections: [],
      scope: { kind: 'task' as const, specId: SPEC, taskId: 'build' },
      status: 'unsatisfied' as const,
      reason: 'no-document' as const,
    };
    const failure = workflowFailure(
      new GateUnsatisfiedError('exit', { id: 'implement', title: 'Implement' }, [gate]),
    );

    expect(failure).toMatchObject({
      status: 409,
      body: {
        code: 'WORKFLOW_GATE_UNSATISFIED',
        details: {
          gate: { phase: 'exit', step: 'implement', stepTitle: 'Implement', gates: [gate] },
        },
      },
    });
  });

  // Before: a document refusal of the workflow state's commit admission was no workflow refusal, so
  // it answered 500 INTERNAL_ERROR. Each is now a stable refusal with what it met.
  it.each([
    [
      new SpecificationBusyError('An agent Session Turn (Session s-1) holds the claim.', {
        cause: 'agent-turn',
        sessionId: 's-1',
      }),
      409,
      'WORKFLOW_SPECIFICATION_BUSY',
      { cause: 'agent-turn', sessionId: 's-1' },
    ],
    [
      new DocumentError('SPEC_BUSY', 'A batch is being committed.', {
        reason: 'busy',
        cause: 'commit-in-progress',
      }),
      409,
      'WORKFLOW_SPECIFICATION_BUSY',
      { cause: 'commit-in-progress' },
    ],
    // Fails closed: a busy cause the contract does not know is still busy.
    [
      new DocumentError('SPEC_BUSY', 'Busy.', { reason: 'busy', cause: 'something-new' }),
      409,
      'WORKFLOW_SPECIFICATION_BUSY',
      { cause: 'other' },
    ],
    [
      new DocumentError('BRANCH_PROTECTED', 'The branch is protected.', {
        reason: 'branch-protected',
      }),
      409,
      'WORKFLOW_COMMIT_REFUSED',
      { commit: { code: 'BRANCH_PROTECTED', reason: 'branch-protected' } },
    ],
    [
      new DocumentError('COMMIT_BLOCKED', 'Git is not available.', {
        reason: 'commit-blocked',
        blockedBy: 'git-unavailable',
      }),
      409,
      'WORKFLOW_COMMIT_REFUSED',
      {
        commit: { code: 'COMMIT_BLOCKED', reason: 'commit-blocked', blockedBy: 'git-unavailable' },
      },
    ],
    [
      new DocumentError('DOCUMENT_UNCOMMITTED_LIMIT', 'Too many uncommitted paths.'),
      409,
      'WORKFLOW_COMMIT_REFUSED',
      { commit: { code: 'DOCUMENT_UNCOMMITTED_LIMIT' } },
    ],
    [new DocumentError('SPEC_SOURCE_UNAVAILABLE', 'Gone.'), 503, 'WORKFLOW_UNAVAILABLE', undefined],
  ] as const)('answers %s with %i %s', async (error, status, code, details) => {
    const { port } = fakePort({ start: () => Promise.reject(error) });
    const app = appWith(port);

    const response = await app.inject({
      method: 'POST',
      url: `/api/specs/${SPEC}/tasks/build/workflow/start`,
      payload: { expectedWorkflowRevision: 'r'.repeat(64) },
    });

    expect(response.statusCode).toBe(status);
    expect(response.json()).toEqual({
      error: code,
      code,
      message:
        code === 'WORKFLOW_UNAVAILABLE'
          ? 'The Specification source is unavailable.'
          : error.message,
      ...(details ? { details } : {}),
    });
    await app.close();
  });

  it('maps a refusal of the Engine to its status; a defect is not a refusal', async () => {
    const { port } = fakePort({
      actions: () =>
        Promise.reject(new WorkflowError('WORKFLOW_SUBJECT_NOT_FOUND', 'No such Task')),
    });
    const app = appWith(port);

    const response = await app.inject(`/api/specs/${SPEC}/tasks/nope/workflow/actions`);

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ code: 'WORKFLOW_SUBJECT_NOT_FOUND' });
    expect(workflowFailure(new Error('boom'))).toBeUndefined();
    await app.close();
  });
});

describe('workflow routes without a backend', () => {
  it('answer 503 WORKFLOW_UNAVAILABLE', async () => {
    const app = routeTestApp();
    registerRuntimeErrorHandler(app);
    app.decorateRequest('authz', {
      getter: () => createRequestAuthorization({ mode: 'subject', subject: alice }, policy),
    });
    app.register(workflowEndpoint, {});

    const response = await app.inject(`/api/specs/${SPEC}/workflow/actions`);

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ code: 'WORKFLOW_UNAVAILABLE' });
    await app.close();
  });
});

describe('workflow refusals', () => {
  const status = (code: (typeof WORKFLOW_ERROR_CODES)[number]) =>
    workflowFailure(Object.assign(new Error('m'), { name: 'WorkflowError', code }))?.status;

  it('maps the stable codes to 404, 409, 422 and 503', () => {
    expect(status('WORKFLOW_SUBJECT_NOT_FOUND')).toBe(404);
    expect(status('WORKFLOW_INPUT_INVALID')).toBe(422);
    expect(status('WORKFLOW_RETURN_NOT_ALLOWED')).toBe(422);
    for (const code of [
      'WORKFLOW_DEFINITION_CHANGED',
      'WORKFLOW_ATTEMPT_MISMATCH',
      'WORKFLOW_POSITION_INVALID',
      'WORKFLOW_TASK_BLOCKED',
      'WORKFLOW_TASK_BUSY',
      'WORKFLOW_SPECIFICATION_BUSY',
      'WORKFLOW_SPECIFICATION_ENDED',
      'WORKFLOW_EXIT_BLOCKED',
      'WORKFLOW_STATE_CONFLICT',
      'WORKFLOW_EXECUTOR_NOT_ALLOWED',
    ] as const) {
      expect(status(code)).toBe(409);
    }

    expect(status('WORKFLOW_STATE_CORRUPT')).toBe(503);
  });

  it('keeps the code of the project lock', () => {
    const failure = workflowFailure(new ProjectControlLockError('CONTROL_LOCK_CORRUPT', 'Broken.'));

    expect(failure).toMatchObject({ status: 503, body: { code: 'CONTROL_LOCK_CORRUPT' } });
  });

  it('names the decision that came before a withdrawal', () => {
    const { status, body } = workflowFailure(new ResultDecidedError('Too late.', 'confirm'))!;
    expect(status).toBe(409);
    expect(body).toMatchObject({
      code: 'WORKFLOW_ATTEMPT_MISMATCH',
      details: { resultDecision: 'confirm' },
    });
    expect(Value.Check(WorkflowErrorSchema, body)).toBe(true);
  });

  it('keeps the code and the message of a replaced repository', () => {
    const replaced = new ProjectHomeError('PROJECT_HOME_MISMATCH', 'Restart SpecFlow.');

    expect(workflowFailure(replaced)).toEqual({
      status: 503,
      body: {
        error: 'PROJECT_HOME_MISMATCH',
        code: 'PROJECT_HOME_MISMATCH',
        message: 'Restart SpecFlow.',
      },
    });
  });

  it('names the unfinished Git operation of a refusal', () => {
    const operation = { kind: 'rebase', startedBy: 'git' } as const;
    expect(
      workflowFailure(new GitOperationInProgressError('No agent was started.', operation)),
    ).toEqual({
      status: 409,
      body: {
        error: 'WORKFLOW_GIT_OPERATION_IN_PROGRESS',
        code: 'WORKFLOW_GIT_OPERATION_IN_PROGRESS',
        message: 'No agent was started.',
        details: { gitOperation: operation },
      },
    });
  });

  it('names the paths of an agent step execution attribution refusal', () => {
    const failure = workflowFailure(
      new AttributionRefusalError('WORKFLOW_UNDECLARED_CHANGES', 'Declare them.', {
        paths: ['src/a.ts'],
        count: 1,
        undeclared: ['src/a.ts'],
        unchanged: [],
      }),
    );

    expect(failure).toEqual({
      status: 409,
      body: {
        error: 'WORKFLOW_UNDECLARED_CHANGES',
        code: 'WORKFLOW_UNDECLARED_CHANGES',
        message: 'Declare them.',
        details: {
          attribution: { paths: ['src/a.ts'], count: 1, undeclared: ['src/a.ts'], unchanged: [] },
        },
      },
    });
  });

  it('knows exactly the codes of the Engine, plus its own', () => {
    expect([...WORKFLOW_ERROR_CODES].sort()).toEqual(
      [
        ...ENGINE_ERROR_CODES,
        'WORKFLOW_AGENT_UNAVAILABLE',
        'WORKFLOW_UNAVAILABLE',
        'WORKFLOW_COMMIT_REFUSED',
        'CONTROL_LOCK_BUSY',
        'CONTROL_LOCK_RECOVERY_REQUIRED',
        'CONTROL_LOCK_CORRUPT',
        'CONTROL_LOCK_OWNERSHIP_LOST',
        'CONTROL_LOCK_INVALID_HOME',
        'PROJECT_HOME_MISMATCH',
      ].sort(),
    );
  });

  it('knows exactly the busy causes of the Engine', () => {
    expect([...SPECIFICATION_BUSY_CAUSES]).toEqual([...ENGINE_BUSY_CAUSES]);
  });
});
