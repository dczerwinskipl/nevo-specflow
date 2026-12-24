// A person and two agents work on the findings of one review (ADR 0040): the real Engine and its files
// behind the real Runtime routes, real agent attempts with the brief SpecFlow compiles for them, no
// Session and no provider. Git is off: what is committed is the Engine's own integration test.
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type {
  Finding,
  FindingList,
  WorkflowActionProjection,
} from '@nevo/specflow-contracts/workflow';
import {
  admitWorkspaceExecution,
  bootstrapProjectHome,
  createSpecificationForTesting,
  createTask,
  finalizeAgentAttempt,
  finishStep,
  markWorkspaceExecutionDispatched,
  openAgentAttempts,
  openSpecFlowEngine,
  openWorkflow,
  proposeAgentFinish,
  setTaskStatus,
  startAgentAttempt,
  startTaskExecution,
  takeOverAgentAttempt,
  type AgentActor,
  type FinishStepInput,
  type SpecFlowEngine,
} from '@nevo/specflow-engine/testing';
import type { FastifyInstance } from 'fastify';
import { afterEach, expect, it } from 'vitest';

import { renderCurrentAgentBrief } from '../../src/features/agent-execution/step-execution/engine-port';
import { authCookieNames } from '../../src/features/auth/authentication/http/cookies';
import { InMemoryAuthenticationStore } from '../../src/features/auth/authentication/store/in-memory-store';
import { createRuntimeApp } from '../../src/server/app';
import { passwordConfig } from '../auth/support/config';

const owner = { class: 'human', details: { actorId: 'local:test', trust: 'local' } } as const;
let root = '';
let engine: SpecFlowEngine;
let specId = '';
let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
});

async function project() {
  root = await realpath(await mkdtemp(join(tmpdir(), 'specflow-findings-by-hand-')));
  execFileSync('git', ['init', '-q'], { cwd: root });
  await mkdir(join(root, '.nevo'));
  await writeFile(join(root, '.gitignore'), '.nevo/local/\n');
  await writeFile(join(root, '.nevo/config.yaml'), 'runtime: {}\ngit:\n  enabled: false\n');
  engine = await bootstrapProjectHome(root);
  const spec = await createSpecificationForTesting(engine, {
    operationId: randomUUID(),
    title: 'Findings by hand',
    created: '2026-12-23',
    archetype: { id: 'feature', version: 1 },
    target: { kind: 'existing', workspaceId: engine.workspace.workspaceId },
  });
  specId = spec.specId;
  const workflow = await openWorkflow(engine);
  await createTask(workflow, {
    ...{ specId, taskId: 'api', title: 'API', type: 'implementation' },
    actor: owner,
  });
  await setTaskStatus(workflow, { specId, taskId: 'api', status: 'ready', actor: owner });
}

const subject = () => ({ kind: 'task', specId, taskId: 'api' }) as const;

/** A Runtime of the project, and one signed-in device of the same user per call of `device`. */
async function runtime() {
  const store = new InMemoryAuthenticationStore();
  const running = await createRuntimeApp(
    {
      ...passwordConfig(),
      authorization: { assignments: [{ userId: 'demo-user', role: 'developer', scope: {} }] },
    },
    { auth: { store }, specs: { engine } },
  );
  app = running;
  const base = `/api/specs/${specId}/tasks/api/workflow`;

  return () => {
    const session = store.createSession({
      userId: 'demo-user',
      authenticatedWith: { kind: 'password' },
    });
    const headers = {
      cookie: `${authCookieNames(passwordConfig().server.port).session}=${session}`,
    };
    const post = (path: string, payload: object) =>
      running.inject({ method: 'POST', url: `${base}/${path}`, headers, payload });

    return {
      start: async () => {
        const actions = await running.inject({ method: 'GET', url: `${base}/actions`, headers });
        const { start } = actions.json<WorkflowActionProjection>().actions;
        const started = await post('start', {
          expectedWorkflowRevision: start?.expectedWorkflowRevision,
        });
        expect(started.statusCode).toBe(200);
      },
      answer: (
        attempt: number,
        finding: string,
        answer: object | null,
        expectedAt: string | null,
      ) => post('findings/answer', { step: 'implement', attempt, finding, answer, expectedAt }),
      findings: async (): Promise<Record<string, Finding>> => {
        const read = await running.inject({ method: 'GET', url: `${base}/findings`, headers });

        return Object.fromEntries(
          read.json<FindingList>().findings.map((finding) => [finding.id, finding]),
        );
      },
    };
  };
}

/** One Turn of an agent on the Task's next attempt: its real brief, then its finish, if any. */
async function agentTurn(
  provider: string,
  step: 'implement' | 'review',
  attempt: number,
  options: {
    readonly handOver?: true;
    readonly refused?: FinishStepInput['input'];
    readonly finish?: FinishStepInput['input'];
  },
): Promise<string> {
  const agent = await openAgentAttempts(engine);
  const invocationId = randomUUID();
  const actor: AgentActor = {
    class: 'agent',
    details: {
      archetype: step === 'review' ? 'reviewer' : 'implementer',
      provider,
      sessionId: `session-${invocationId}`,
    },
  };
  const { workspaceId } = engine.workspace;
  const { binding } = await startAgentAttempt(agent, {
    subject: subject(),
    archetype: 'feature',
    actor,
    expected: { step, ...(options.handOver ? { attempt: attempt - 1, handOver: true } : {}) },
    workspaceId,
    turn: { invocationId, turnId: 'turn-1' },
  });
  const intent = {
    operationId: invocationId,
    ownerId: actor.details.sessionId!,
    binding: 'a'.repeat(64),
    attempt: { attemptId: binding.attemptId },
  };
  await admitWorkspaceExecution(engine, intent, { workspaceId, specId });
  await markWorkspaceExecutionDispatched(engine, intent, { workspaceId, specId });
  const { brief } = await renderCurrentAgentBrief(agent, subject());
  const propose = (input: FinishStepInput['input']) =>
    proposeAgentFinish(agent, {
      turn: {
        ...{ attemptId: binding.attemptId, invocationId, actor },
        ...{ subject: subject(), step, attempt },
      },
      input,
    });
  if (options.refused) {
    await expect(propose(options.refused)).rejects.toMatchObject({
      code: 'WORKFLOW_FINDINGS_OPEN',
    });
  }

  if (options.finish) {
    await propose(options.finish);
  }

  const ended = await finalizeAgentAttempt(agent, {
    attemptId: binding.attemptId,
    intent,
    receipt: { invocationId, process: 'stopped', outcome: 'completed' },
  });
  expect(ended.kind).toBe(options.finish ? 'finished' : 'turn-ended');

  return brief.text;
}

it('keeps every answer over owner, Claude, owner, Codex and the review, with its author and time', async () => {
  await project();
  const workflow = await openWorkflow(engine);
  const started = await startTaskExecution(workflow, { specId, taskId: 'api', actor: owner });
  expect(started.kind).toBe('started');
  await finishStep(workflow, {
    ...{ subject: subject(), step: 'implement', attempt: 1, input: { result: 'done' } },
    actor: owner,
  });
  await agentTurn('codex', 'review', 1, {
    finish: {
      result: 'fail',
      feedback: 'See the findings.',
      findings: [
        { place: 'src/a.ts:12', severity: 'blocking', text: 'The check is gone.' },
        { place: 'src/b.ts:3', severity: 'blocking', text: 'No test covers it.' },
        { place: 'src/c.ts:7', severity: 'blocking', text: 'The error is swallowed.' },
      ],
    },
  });

  // The owner, on a computer and a phone.
  let device = await runtime();
  let computer = device();
  const phone = device();
  expect((await computer.answer(2, 'F1', { kind: 'addressed' }, null)).json()).toMatchObject({
    code: 'WORKFLOW_POSITION_INVALID',
  });
  await computer.start();
  const fixed = { kind: 'addressed', text: 'The check is back.' };
  expect((await computer.answer(2, 'F1', fixed, null)).statusCode).toBe(200);
  const [mark] = (await phone.findings()).F1!.answers;
  expect(mark).toMatchObject({
    ...fixed,
    ...{ step: 'implement', attempt: 2 },
    actor: { class: 'human', details: { trust: 'authenticated' } },
  });
  const person = mark!.actor;
  const stale = await phone.answer(2, 'F1', { kind: 'disputed', text: 'No.' }, null);
  expect(stale.statusCode).toBe(409);
  expect(stale.json()).toMatchObject({ code: 'WORKFLOW_STATE_CONFLICT' });

  // The Runtime restarts before the step is finished.
  await app!.close();
  engine = await openSpecFlowEngine({ cwd: root });
  device = await runtime();
  computer = device();
  expect((await computer.findings()).F1!.answers).toEqual([mark]);

  // Handed to Claude, whose Turn ends without a result.
  const claude = await agentTurn('claude', 'implement', 3, { handOver: true });
  const bySaved = `addressed by the owner (implement, attempt 2, ${mark!.at}): The check is back.`;
  expect(claude).toContain(`  Last answer, ${bySaved}`);
  expect(claude).toContain('Already reported fixed by the owner: F1. Do not fix them again');
  expect(claude).toContain('Raised by another step: F2, F3. Fix each one');

  // The owner takes over, disputes one more, and hands to Codex.
  await takeOverAgentAttempt(await openAgentAttempts(engine), {
    ...{ subject: subject(), step: 'implement', attempt: 3 },
    actor: owner,
  });
  const disputed = { kind: 'disputed', text: 'The contract test covers it.' };
  expect((await computer.answer(4, 'F2', disputed, null)).statusCode).toBe(200);
  const codex = await agentTurn('codex', 'implement', 5, {
    handOver: true,
    finish: {
      result: 'done',
      findings: [
        { id: 'F1', disputed: 'The refactoring removed the check again.' },
        { id: 'F3', addressed: 'It is logged and rethrown.' },
      ],
    },
  });
  expect(codex).toContain(`  Last answer, ${bySaved}`);
  expect(codex).toContain('Already reported fixed by the owner: F1.');
  expect(codex).toContain('Disputed by the owner: F2.');
  expect(codex).toContain('Raised by another step: F3. Fix each one');

  // Nobody's answer was lost, and the author and time of each are the recorded ones.
  const { F1, F2, F3 } = await computer.findings();
  expect(F1!.answers).toMatchObject([
    mark,
    { kind: 'disputed', attempt: 5, actor: { class: 'agent', details: { provider: 'codex' } } },
  ]);
  expect(F2!.answers).toMatchObject([{ ...disputed, attempt: 4, actor: person }]);
  expect(F3!.answers).toMatchObject([{ kind: 'addressed', attempt: 5, actor: { class: 'agent' } }]);
  const times = [mark, F2!.answers[0], F1!.answers[1]].map((said) => Date.parse(said!.at));
  expect(times).toEqual([...times].sort((left, right) => left - right));
  expect([F1, F2, F3].map((finding) => finding!.state)).toEqual(['open', 'open', 'open']);

  // The review sees both sides of F1. It cannot pass without its own verdict on each blocking finding:
  // it closes two and returns F1.
  const verdict = (id: string) => ({ id, verified: 'Read the code.' });
  const review = await agentTurn('claude', 'review', 2, {
    refused: { result: 'pass', findings: [verdict('F1'), verdict('F3')] },
    finish: {
      result: 'fail',
      feedback: 'One is left.',
      findings: [
        { id: 'F1', 'still-open': 'The retry path misses it.' },
        verdict('F2'),
        { id: 'F3', rejected: 'It was handled before.' },
      ],
    },
  });
  expect(review).toContain(`  Earlier answer, ${bySaved}`);
  expect(review).toContain(
    `  Last answer, disputed by an agent, codex (implement, attempt 5, ${F1!.answers[1]!.at}): The refactoring removed the check again.`,
  );
  expect(review).toContain(
    `disputed by the owner (implement, attempt 4, ${F2!.answers[0]!.at}): The contract test covers it.`,
  );
  expect(review).toContain('Give each open finding of this step (F1, F2, F3) a verdict');

  // The person sees what is still missing, beside every earlier answer, and answers again.
  const returned = await computer.findings();
  expect(returned.F1).toMatchObject({
    state: 'open',
    answers: F1!.answers,
    remarks: [{ text: 'The retry path misses it.', attempt: 2 }],
  });
  expect([returned.F2!.state, returned.F3!.state]).toEqual(['verified', 'rejected']);
  expect(returned.F2!.answers).toEqual(F2!.answers);
  await computer.start();
  const again = { kind: 'addressed', text: 'The retry path too.' };
  expect((await computer.answer(6, 'F1', again, null)).statusCode).toBe(200);
  const last = await agentTurn('codex', 'implement', 7, {
    handOver: true,
    finish: { result: 'done' },
  });
  expect(last).toContain('The retry path misses it.');
  expect(last).toContain('Already reported fixed by the owner: F1.');

  await agentTurn('claude', 'review', 3, {
    refused: { result: 'pass' },
    finish: { result: 'pass', findings: [verdict('F1')] },
  });
  const settled = await computer.findings();
  expect(settled.F1!.state).toBe('verified');
  expect(settled.F1!.answers).toMatchObject([
    ...F1!.answers,
    { ...again, attempt: 6, actor: person },
  ]);
}, 180_000);
