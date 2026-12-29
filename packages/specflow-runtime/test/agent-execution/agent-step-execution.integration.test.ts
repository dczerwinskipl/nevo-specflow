// Agent step execution end to end over the real Session store, the real Engine (shipped definitions, Git on,
// automatic commits off) and the real broker endpoint, with the shared writable mock driver: the
// owner asks an agent to do the breakdown step; its Turn writes a document, drafts a Task and
// proposes its finish through the broker; the Turn ends and its settlement finalizes the attempt,
// so the run moves on with the agent's draft as the step's own. Real Git: run on Linux
// (tools/dev/linux-test.sh) for the full suite.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { AgentBrokerResponse } from '@nevo/specflow-contracts/runtime';
import {
  checkAgentInterrupt,
  createTask,
  finalizeAgentAttempt,
  finishStep,
  inspectActionsForRead,
  interruptAgentAttempt,
  openWorkflow,
  readAgentAttempt,
  readCheckoutChangesDigest,
  readWorkflowHistory,
  returnToStep,
  openAgentAttempts,
  ProjectControlLockError,
  restoreSecuredWork,
  specificationGitOperationOf,
  startSpecificationExecution,
  type OwnerActor,
} from '@nevo/specflow-engine';
import {
  bootstrapProjectHome,
  inspectWorkspaceExecution,
  installDefinitionsForTesting,
  serializeSpecificationManifest,
} from '@nevo/specflow-engine/testing';
import { afterEach, expect, it, vi } from 'vitest';

import { agentStartRefusal, createAgentExecutionFeature } from '../../src/features/agent-execution';
import {
  agentBrokerEnvironment,
  sendAgentBrokerRequest,
} from '../../src/features/agent-execution/broker/client';
import type { RequestAuthorization } from '../../src/features/auth';
import { createEventBus, type EventPublisher } from '../../src/events';
import { handleSessionEvents } from '../../src/features/automation/handlers';
import { createAutomationLoop, type AutomationLoop } from '../../src/features/automation/loop';
import {
  createFileAutomationStore,
  type StoredAutomation,
} from '../../src/features/automation/store';
import { engineAutomationViews } from '../../src/features/automation/view';
import {
  createEngineSessionEffects,
  workspaceExecutionIdentity,
  type AgentAttemptSettlement,
} from '../../src/features/sessions/effects/engine';
import {
  createSessionCoordinator,
  type SessionCoordinator,
} from '../../src/features/sessions/lifecycle/coordinator';
import type { SessionEvents } from '../../src/features/sessions/events';
import type { DriverFact } from '../../src/features/sessions/persistence/protocol';
import { openSessionStore } from '../../src/features/sessions/persistence/store';
import {
  createWritableTestDriver,
  undecidableProcess,
} from '../../src/features/sessions/providers/mock-write.test-support';
import { createSpecificationWorkspaceResolver } from '../../src/features/sessions/workspace/specification-workspace';

let root = '';
let coordinator: SessionCoordinator | undefined;
let closeBroker: (() => Promise<void>) | undefined;
afterEach(async () => {
  vi.restoreAllMocks();
  await coordinator?.close();
  coordinator = undefined;
  await closeBroker?.();
  closeBroker = undefined;
  if (root) {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
  }
});

const owner: OwnerActor = { class: 'human', details: { actorId: 'owner', trust: 'local' } };

async function project() {
  root = await realpath(await mkdtemp(join(tmpdir(), 'agent-step-')));
  const checkout = join(root, 'checkout');
  await mkdir(checkout);
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: checkout, windowsHide: true, stdio: 'pipe' });
  git('init', '-q');
  git('config', '--local', 'core.autocrlf', 'false');
  git('config', '--local', 'user.name', 'T');
  git('config', '--local', 'user.email', 't@example.invalid');
  await mkdir(join(checkout, '.nevo'));
  await writeFile(join(checkout, '.gitignore'), '.nevo/local/\n');
  await writeFile(join(checkout, '.nevo/config.yaml'), 'runtime: {}\ngit:\n  enabled: true\n');
  git('add', '.');
  git('commit', '-qm', 'project');
  const specId = randomUUID();
  const dir = join(checkout, 'specs', 'active', 'hand');
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, 'specification.yaml'),
    serializeSpecificationManifest({
      specId,
      slug: 'hand',
      title: 'Hand',
      archetype: {
        id: 'minimal',
        version: 1,
        requirements: [{ documentType: 'overview', minCount: 1 }],
      },
      documents: [{ id: 'overview', path: 'overview.md', type: 'overview' }],
      folders: [],
      location: 'active',
      priority: 10,
      created: '2026-11-21',
    }),
  );
  await writeFile(join(dir, 'overview.md'), '# Hand\n');
  git('add', '.');
  git('commit', '-qm', 'initial');
  const engine = await bootstrapProjectHome(checkout);
  await installDefinitionsForTesting(engine);
  // The project's task planner names an agent profile file of the repository (D13).
  const planner = join(checkout, '.nevo/definitions/agent-archetype/task-planner.yaml');
  await writeFile(
    planner,
    (await readFile(planner, 'utf8')).replace(
      /^description: .*$/mu,
      '$&\nprofile: profiles/planner.md',
    ),
  );
  await mkdir(join(checkout, 'profiles'));
  await writeFile(join(checkout, 'profiles/planner.md'), '# Planner\n\nPlan small Tasks.\n');
  git('add', '-A');
  git('commit', '-qm', 'definitions');
  // The owner does the first three steps by hand; their execution state is committed, so the
  // checkout is clean for the agent.
  const workflow = await openWorkflow(engine);
  for (const step of ['requirements', 'specification', 'solution']) {
    const started = await startSpecificationExecution(workflow, {
      specId,
      archetype: 'minimal',
      actor: owner,
    });
    if (started.kind === 'terminal') {
      throw new Error('Unexpected end.');
    }

    await finishStep(workflow, {
      subject: { kind: 'specification', specId },
      step,
      attempt: started.context.attempt,
      input: {},
      actor: owner,
    });
  }

  // (Each finish commits its own execution state; anything left over is committed here.)
  if (git('status', '--porcelain').toString().trim()) {
    git('add', '-A');
    git('commit', '-qm', 'owner steps');
  }

  return { checkout, specId, engine };
}

/** The Session coordinator over a real store and agent execution, as the Runtime wires them. */
async function runtime(
  engine: Awaited<ReturnType<typeof project>>['engine'],
  checkout: string,
  driver: ReturnType<typeof createWritableTestDriver>,
  events?: EventPublisher<SessionEvents>,
  /** The settlement of an attempt's Turn instead of the feature's own. */
  settleAgentAttempt?: AgentAttemptSettlement,
) {
  const store = await openSessionStore({
    directory: join(root, 'store'),
    projectId: engine.context.project.projectId,
  });
  const agentExecution = createAgentExecutionFeature({
    engine,
    coordinator: () => coordinator,
  });
  closeBroker = () => agentExecution.close();
  coordinator = createSessionCoordinator(
    store,
    driver,
    engine.context.project.projectId,
    true,
    {
      kind: 'read-only',
      workspace: checkout,
      temporaryRoot: join(root, 'temporary'),
      workspaceIdentity: workspaceExecutionIdentity(engine),
    },
    createEngineSessionEffects(engine, {
      settleAgentAttempt: settleAgentAttempt ?? agentExecution.settleAgentAttempt,
    }),
    createSpecificationWorkspaceResolver(engine),
    undefined,
    agentExecution.capabilities,
    undefined,
    events,
  );

  return agentExecution;
}

it('runs an agent attempt: a document, a Task draft and a finish proposal, finalized when the Turn ends', async () => {
  const { checkout, specId, engine } = await project();
  const seen: Record<string, AgentBrokerResponse> = {};
  const briefs: string[] = [];
  const driver = createWritableTestDriver(async (invocation, emit) => {
    briefs.push(invocation.request.message);
    await emit({ kind: 'model', model: 'mock-model-20261224' });
    const broker = agentBrokerEnvironment(invocation.runtimeEnvironment?.values ?? {})!;
    const send = (
      requestId: string,
      operation: Parameters<typeof sendAgentBrokerRequest>[0]['operation'],
    ) => sendAgentBrokerRequest({ ...broker, requestId, operation });
    seen.scope = await send('scope-describe-1', { name: 'scope.describe' });
    seen.document = await send('create-plan-1', {
      name: 'documents.create',
      specId,
      documents: [{ path: 'plan.md', type: 'note', content: '# Plan\n' }],
    });
    seen.draft = await send('draft-task-1', {
      name: 'tasks.create',
      specId,
      taskId: 'api',
      title: 'API',
      type: 'implementation',
      // Its scope written as it is drafted: the Breakdown's drafts gate (#361) needs it.
      document: '# API\n\n## Scope\n\nThe routes of the API.\n',
    });
    seen.otherStep = await send('finish-other', {
      name: 'workflow.finish',
      specId,
      step: 'solution',
      stepAttempt: 1,
    });
    seen.finish = await send('finish-breakdown', {
      name: 'workflow.finish',
      specId,
      step: 'breakdown',
      stepAttempt: 1,
      feedback: 'One Task for the API.',
      tasks: [{ id: 'api', title: 'API', type: 'implementation' }],
    });
  });

  const agentExecution = await runtime(engine, checkout, driver);
  const subject = { kind: 'specification', specId } as const;

  // None of the planner's providers is enabled here: nobody is preselected, and the owner chooses.
  const projection = await agentExecution.agentAvailability(
    subject,
    await inspectActionsForRead(await openWorkflow(engine), subject),
  );
  expect(projection.position).toMatchObject({
    kind: 'ready',
    next: {
      step: { id: 'breakdown' },
      agent: {
        kind: 'available',
        launch: { archetype: 'task-planner', provider: '', model: '' },
        providerRequired: true,
        recommendation: { state: 'none', cause: 'none-available' },
        session: { preferred: { kind: 'fresh' }, canStartFresh: true, reuse: [] },
      },
    },
  });

  // The owner chooses the enabled provider for the fresh Session.
  const started = await agentExecution.agentStepExecution.startAgentStepExecution({
    subject,
    principal: 'owner',
    requestId: randomUUID(),
    expected: { step: 'breakdown' },
    session: { kind: 'fresh' },
    provider: 'controlled',
    model: 'mock-model',
  });
  expect(started).toMatchObject({
    kind: 'started',
    step: 'breakdown',
    attempt: 1,
    session: 'fresh',
  });

  await vi.waitFor(
    async () => {
      expect((await coordinator!.snapshot(started.sessionId, 'owner')).activeTurn).toBeUndefined();
    },
    { timeout: 60_000 },
  );
  await vi.waitFor(
    async () => {
      const attempt = await readAgentAttempt(await openAgentAttempts(engine), started.attemptId);
      expect(attempt?.proposal?.state).toBe('finalized');
    },
    { timeout: 60_000 },
  );

  expect(seen.scope).toMatchObject({
    ok: true,
    value: {
      scope: {
        kind: 'attempt',
        attempt: { step: 'breakdown', attempt: 1 },
        operations: expect.arrayContaining(['tasks.create', 'workflow.finish']) as unknown,
      },
    },
  });
  // The agent was told to read and follow the profile file, resolved in its checkout, unfenced.
  expect(briefs[0]).toContain('## Your role: Task planner');
  expect(briefs[0]).toMatch(
    /Your agent profile is the file `profiles\/planner\.md` \(from the repository root; sha256 [0-9a-f]{64}\)/u,
  );
  expect(briefs[0]).not.toContain('archetype.profile');
  expect(seen.document).toMatchObject({ ok: true });
  expect(seen.draft).toMatchObject({ ok: true, value: { result: { taskId: 'api' } } });
  expect(seen.otherStep).toMatchObject({
    ok: false,
    error: { code: 'AGENT_SCOPE_REFUSED', details: { reason: 'other-attempt' } },
  });
  expect(seen.finish).toMatchObject({
    ok: true,
    value: { result: { kind: 'recorded', transition: 'proposed' } },
  });
  expect(await readFile(join(checkout, 'specs/active/hand/plan.md'), 'utf8')).toBe('# Plan\n');

  // Finalized: the step is the agent's, the run is at the review, the draft is the step's own.
  const after = await inspectActionsForRead(await openWorkflow(engine), subject);
  expect(after.position).toMatchObject({
    kind: 'ready',
    next: { step: { id: 'breakdown-review' } },
  });
  const draft = await inspectActionsForRead(await openWorkflow(engine), {
    kind: 'task',
    specId,
    taskId: 'api',
  });
  expect(draft.position).toMatchObject({ kind: 'blocked' });
  // The model the provider said it ran on is recorded beside the one the owner chose.
  const history = await readWorkflowHistory(await openWorkflow(engine), subject);
  expect(history.items[0]).toMatchObject({
    step: 'breakdown',
    actor: { details: { model: 'mock-model' } },
    reportedModel: 'mock-model-20261224',
  });
  const journal = await readAgentAttempt(await openAgentAttempts(engine), started.attemptId);
  expect(journal?.turns).toHaveLength(1);
  expect(journal?.turns[0]?.finalizedAt).toBeDefined();
  // The claim settled with the native result, and its intent names the attempt.
  expect(await inspectWorkspaceExecution(engine, journal!.turns[0]!.invocationId)).toMatchObject({
    phase: 'settled',
    intent: { attempt: { attemptId: started.attemptId } },
    settlement: { kind: 'native-result' },
  });
}, 180_000);

/** An agent that writes a document, finishes the breakdown and then ends as its provider says. */
async function breakdown(
  p: Awaited<ReturnType<typeof project>>,
  options: {
    readonly atEnd?: () => Promise<void>;
    readonly result?: Extract<DriverFact, { kind: 'outcome' }>;
    readonly settle?: AgentAttemptSettlement;
  },
) {
  const { checkout, specId, engine } = p;
  const startReturned = Promise.withResolvers<void>();
  const driver = createWritableTestDriver(
    async (invocation) => {
      const broker = agentBrokerEnvironment(invocation.runtimeEnvironment?.values ?? {})!;
      await sendAgentBrokerRequest({
        ...broker,
        requestId: 'draft-task-1',
        operation: {
          name: 'tasks.create',
          specId,
          taskId: 'api',
          title: 'API',
          type: 'implementation',
          document: '# API\n\n## Scope\n\nThe routes of the API.\n',
        },
      });
      const finish = await sendAgentBrokerRequest({
        ...broker,
        requestId: 'finish-breakdown',
        operation: {
          name: 'workflow.finish',
          specId,
          step: 'breakdown',
          stepAttempt: 1,
          tasks: [{ id: 'api', title: 'API', type: 'implementation' }],
        },
      });
      expect(finish).toMatchObject({ ok: true });
      await startReturned.promise;
      await options.atEnd?.();
    },
    options.result ? { result: options.result } : {},
  );
  const agentExecution = await runtime(engine, checkout, driver, undefined, options.settle);
  const started = await agentExecution.agentStepExecution.startAgentStepExecution({
    subject: { kind: 'specification', specId },
    principal: 'owner',
    requestId: randomUUID(),
    expected: { step: 'breakdown' },
    session: { kind: 'fresh' },
    provider: 'controlled',
    model: 'mock-model',
  });
  startReturned.resolve();

  return {
    ...started,
    /** The commits of the attempt. */
    commits: () =>
      execFileSync(
        'git',
        [
          'log',
          '--format=%H',
          `--grep=Nevo-Attempt: ${started.attemptId}`,
          '--grep=Nevo-Action: attempt-commit',
          '--all-match',
        ],
        { cwd: checkout, windowsHide: true, encoding: 'utf8' },
      )
        .split('\n')
        .filter(Boolean),
    session: () => coordinator!.snapshot(started.sessionId, 'owner'),
  };
}

it('keeps what the provider reported and commits the attempt when the project is busy for longer than usual at the end', async () => {
  const p = await project();
  const gate = Promise.withResolvers<void>();
  const workflow = await openWorkflow(p.engine);
  const now = Date.now.bind(Date);
  let ahead = 0;
  vi.spyOn(Date, 'now').mockImplementation(() => now() + ahead);
  let holder: Promise<void> | undefined;
  const attempt = await breakdown(p, {
    result: {
      kind: 'outcome',
      outcome: 'failed',
      error: { code: 'PROVIDER_FAILED', message: 'The usage limit was reached.' },
    },
    async atEnd() {
      const entered = Promise.withResolvers<void>();
      holder = workflow.serialize(() => {
        entered.resolve();

        return gate.promise;
      });
      await entered.promise;
    },
  });
  await vi.waitFor(() => expect(holder).toBeDefined(), { timeout: 60_000 });
  // The finalize is at the busy lock by now; ten seconds pass for it.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  ahead = 10_000;
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect((await attempt.session()).activeTurn?.state).not.toBe('unknown');
  gate.resolve();
  await holder;

  await vi.waitFor(async () => expect((await attempt.session()).activeTurn).toBeUndefined(), {
    timeout: 60_000,
  });
  expect((await attempt.session()).entries.at(-1)).toMatchObject({
    kind: 'outcome',
    text: { text: 'failed' },
    error: { message: 'The usage limit was reached.' },
  });
  expect(attempt.commits()).toHaveLength(1);
}, 180_000);

it('commits the attempt without a restart when the project stays busy after its claim settled', async () => {
  const p = await project();
  let cut = 0;
  const attempt = await breakdown(p, {
    async settle(intent, receipt) {
      const attempts = await openAgentAttempts(p.engine);
      await finalizeAgentAttempt(
        {
          ...attempts,
          finalize: {
            ...attempts.finalize,
            // Longer than even the end of a Turn waits.
            faults: (boundary) => {
              if (boundary === 'post-actions-pending' && cut++ === 0) {
                throw new ProjectControlLockError('CONTROL_LOCK_BUSY', 'Busy.');
              }
            },
          },
        },
        { attemptId: intent.attempt.attemptId, intent, receipt },
      );
    },
  });
  await vi.waitFor(async () => expect((await attempt.session()).activeTurn).toBeUndefined(), {
    timeout: 60_000,
  });
  expect((await attempt.session()).entries.at(-1)).toMatchObject({ text: { text: 'completed' } });
  expect(cut).toBe(2);
  expect(attempt.commits()).toHaveLength(1);
}, 180_000);

it('returns during an agent attempt: the Turn is cancelled, a late proposal refused, the return applied once it stopped', async () => {
  const { checkout, specId, engine } = await project();
  const seen: Record<string, AgentBrokerResponse> = {};
  let working: () => void = () => undefined;
  const turnWorking = new Promise<void>((resolve) => {
    working = resolve;
  });
  const driver = createWritableTestDriver(async (invocation, _emit, signal) => {
    const broker = agentBrokerEnvironment(invocation.runtimeEnvironment?.values ?? {})!;
    const send = (
      requestId: string,
      operation: Parameters<typeof sendAgentBrokerRequest>[0]['operation'],
    ) => sendAgentBrokerRequest({ ...broker, requestId, operation });
    seen.document = await send('create-plan-1', {
      name: 'documents.create',
      specId,
      documents: [{ path: 'plan.md', type: 'note', content: '# Plan\n' }],
    });
    working();
    // The agent keeps working until the owner's Return stops it, then tries to finish anyway.
    await new Promise<void>((resolve) => {
      signal.addEventListener('abort', () => resolve(), { once: true });
    });
    seen.late = await send('finish-late', {
      name: 'workflow.finish',
      specId,
      step: 'breakdown',
      stepAttempt: 1,
    });
  });
  const agentExecution = await runtime(engine, checkout, driver);
  const subject = { kind: 'specification', specId } as const;
  const started = await agentExecution.agentStepExecution.startAgentStepExecution({
    subject,
    principal: 'owner',
    requestId: randomUUID(),
    expected: { step: 'breakdown' },
    session: { kind: 'fresh' },
    provider: 'controlled',
    model: 'mock-model',
  });
  await turnWorking;

  const returned = await agentExecution.agentStepExecution.returnStep(
    { subject, step: 'solution', feedback: 'Rethink the split.', actor: owner },
    'owner',
  );
  expect(returned).toMatchObject({
    kind: 'return-requested',
    to: 'solution',
    attemptId: started.attemptId,
    turnId: started.turnId,
  });

  await vi.waitFor(
    async () => {
      const attempt = await readAgentAttempt(await openAgentAttempts(engine), started.attemptId);
      expect(attempt?.returnRequest?.state).toBe('applied');
    },
    { timeout: 60_000 },
  );
  expect(seen.document).toMatchObject({ ok: true });
  expect(seen.late).toMatchObject({ ok: false, error: { code: 'WORKFLOW_ATTEMPT_MISMATCH' } });
  // Applied by the Turn's finalize: the run is back at the solution; the agent's document stays.
  const after = await inspectActionsForRead(await openWorkflow(engine), subject);
  expect(after.position).toMatchObject({ kind: 'ready', next: { step: { id: 'solution' } } });
  expect(await readFile(join(checkout, 'specs/active/hand/plan.md'), 'utf8')).toBe('# Plan\n');
}, 180_000);

it('a Turn in one of the Sessions of the run holds the checkout: both are said, and no Session can start until it ends', async () => {
  const { checkout, specId, engine } = await project();
  // The planner runs the test provider, so nothing else but the Turn keeps it from starting.
  const planner = join(checkout, '.nevo/definitions/agent-archetype/task-planner.yaml');
  await writeFile(
    planner,
    (await readFile(planner, 'utf8'))
      .replace(/^preferredProvider: .*$/mu, 'preferredProvider: controlled')
      .replace(/^providers:$/mu, '$&\n  - provider: controlled\n    model: mock-model'),
  );
  execFileSync('git', ['commit', '-qam', 'planner'], { cwd: checkout, windowsHide: true });
  const working = Promise.withResolvers<void>();
  let chat: PromiseWithResolvers<'ended' | 'lost'> | undefined;
  const driver = createWritableTestDriver(
    async (_invocation, _emit, signal) => {
      if (chat) {
        if ((await chat.promise) === 'lost') {
          throw new Error('The provider was lost.');
        }

        return;
      }

      working.resolve();
      await new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => resolve(), { once: true });
      });
    },
    { process: undecidableProcess() },
  );
  const agentExecution = await runtime(engine, checkout, driver);
  const execution = agentExecution.agentStepExecution;
  const subject = { kind: 'specification', specId } as const;
  const { sessionId } = await execution.startAgentStepExecution({
    subject,
    principal: 'owner',
    requestId: randomUUID(),
    expected: { step: 'breakdown' },
    session: { kind: 'fresh' },
    provider: 'controlled',
    model: 'mock-model',
  });
  // The owner returns the step and does the one before it by hand: the planner's Session is the
  // default of the next breakdown.
  await working.promise;
  await execution.returnStep(
    { subject, step: 'solution', feedback: 'Rethink.', actor: owner },
    'owner',
  );
  const workflow = await openWorkflow(engine);
  const stepIs = (step: string) =>
    vi.waitFor(
      async () => {
        const { position } = await inspectActionsForRead(await openWorkflow(engine), subject);
        expect(position).toMatchObject({ kind: 'ready', next: { step: { id: step } } });
      },
      { timeout: 60_000 },
    );
  await stepIs('solution');
  // The Turn applies the return, and ends once the owner's commit of it was made. A step started
  // before that is refused, to be repeated.
  await vi.waitFor(
    async () =>
      expect((await coordinator!.snapshot(sessionId, 'owner')).activeTurn).toBeUndefined(),
    { timeout: 60_000 },
  );
  const redone = await startSpecificationExecution(workflow, {
    specId,
    archetype: 'minimal',
    actor: owner,
  });
  await finishStep(workflow, {
    subject,
    step: 'solution',
    attempt: redone.kind === 'terminal' ? 0 : redone.context.attempt,
    input: {},
    actor: owner,
  });
  await stepIs('breakdown');
  const check = async () => (await execution.check(subject)).agent;
  const becomes = (expected: object) =>
    vi.waitFor(async () => expect(await check()).toMatchObject(expected), { timeout: 60_000 });
  const theSession = (extra: object) => ({
    preferred: { kind: 'reuse', sessionId },
    canStartFresh: true,
    reuse: [{ sessionId, ...extra }],
  });
  await becomes({ kind: 'available', session: theSession({ available: true }) });

  // The owner writes in that Session: a Turn of its own, with no agent attempt, so the checkout's
  // holder is not named; the Session that is busy is.
  const writeInSession = async () => {
    chat = Promise.withResolvers();
    await coordinator!.start('owner', sessionId, { requestId: randomUUID(), message: 'Why?' });
  };

  const busy = {
    kind: 'unavailable',
    reason: 'checkout-busy',
    session: theSession({ available: false, reason: 'session-busy' }),
  };

  await writeInSession();
  await becomes(busy);
  expect(await check()).not.toHaveProperty('holder');
  expect(await check()).not.toHaveProperty('cause');
  // A new Session cannot start either, and the refusal says the same as the check.
  for (const session of [{ kind: 'fresh' }, { kind: 'reuse', sessionId }] as const) {
    await expect(
      execution.startAgentStepExecution({
        subject,
        principal: 'owner',
        requestId: randomUUID(),
        expected: { step: 'breakdown' },
        session,
        ...(session.kind === 'fresh' ? { provider: 'controlled', model: 'mock-model' } : {}),
      }),
    ).rejects.toMatchObject({ option: busy });
  }

  chat!.resolve('ended');
  await becomes({ kind: 'available', session: theSession({ available: true }) });

  await writeInSession();
  chat!.resolve('lost');
  await becomes({
    kind: 'unavailable',
    reason: 'checkout-busy',
    cause: 'holder-outcome-unknown',
    session: theSession({ available: false, reason: 'session-outcome-unknown' }),
  });
}, 180_000);

it('judges a start as the Engine does when it restores secured work: its files, also once a crash left them restored', async () => {
  const { checkout, specId, engine } = await project();
  const planner = join(checkout, '.nevo/definitions/agent-archetype/task-planner.yaml');
  const profile = 'profiles/restored.md';
  await writeFile(
    planner,
    (await readFile(planner, 'utf8'))
      .replace(/^preferredProvider: .*$/mu, 'preferredProvider: controlled')
      .replace(/^providers:$/mu, '$&\n  - provider: controlled\n    model: mock-model'),
  );
  execFileSync('git', ['commit', '-qam', 'planner'], { cwd: checkout, windowsHide: true });
  const briefs: string[] = [];
  const driver = createWritableTestDriver(async (invocation) => {
    briefs.push(invocation.request.message);
    if (briefs.length === 1) {
      await writeFile(join(checkout, profile), '# Restored planner\n');
    }
  });
  const agentExecution = await runtime(engine, checkout, driver);
  const execution = agentExecution.agentStepExecution;
  const subject = { kind: 'specification', specId } as const;
  const start = async () => {
    const started = await execution.startAgentStepExecution({
      subject,
      principal: 'owner',
      requestId: randomUUID(),
      expected: { step: 'breakdown' },
      session: { kind: 'fresh' },
      provider: 'controlled',
      model: 'mock-model',
    });
    await vi.waitFor(
      async () => {
        const journal = await readAgentAttempt(await openAgentAttempts(engine), started.attemptId);
        expect(journal?.turns[0]?.finalizedAt).toBeDefined();
      },
      { timeout: 60_000 },
    );

    return started;
  };

  // The first attempt writes the profile; its work is set aside, and the owner asks for it back.
  const { attemptId } = await start();
  const attempts = await openAgentAttempts(engine);
  const { interrupt } = await checkAgentInterrupt(attempts, {
    subject,
    step: 'breakdown',
    attempt: 1,
  });
  await interruptAgentAttempt(attempts, {
    subject,
    step: 'breakdown',
    attempt: 1,
    actor: owner,
    requestId: randomUUID(),
    work: 'set-aside',
    interruptsDigest: interrupt.kind === 'available' ? interrupt.digest : '',
  });
  await writeFile(
    planner,
    (await readFile(planner, 'utf8')).replace('profiles/planner.md', profile),
  );
  execFileSync('git', ['commit', '-qam', 'profile'], { cwd: checkout, windowsHide: true });
  expect((await execution.check(subject)).agent).toMatchObject({
    kind: 'unavailable',
    reason: 'profile-missing',
  });
  await restoreSecuredWork(attempts, { specId, attemptId, actor: owner });

  const available = { position: { step: 'breakdown' }, agent: { kind: 'available' } };
  expect(await execution.check(subject)).toMatchObject(available);
  // As a start leaves the checkout that crashed between the restore and the record of its attempt.
  await writeFile(join(checkout, profile), '# Restored planner\n');
  expect(await execution.check(subject)).toMatchObject(available);
  // Other content is not the secured work.
  await writeFile(join(checkout, profile), '# Edited\n');
  expect((await execution.check(subject)).agent).toMatchObject({
    kind: 'unavailable',
    reason: 'dirty-baseline',
    paths: [profile],
  });
  await rm(join(checkout, profile));

  await start();
  expect(briefs[1]).toContain(`Your agent profile is the file \`${profile}\``);
  expect(await readFile(join(checkout, profile), 'utf8')).toBe('# Restored planner\n');
}, 180_000);

/** {@link project} with the approved Task `api`, whose agents have a provider; everything is committed. */
async function projectWithTask() {
  const { checkout, specId, engine } = await project();
  for (const role of ['implementer', 'reviewer']) {
    const file = join(checkout, `.nevo/definitions/agent-archetype/${role}.yaml`);
    await writeFile(
      file,
      (await readFile(file, 'utf8'))
        .replace(/^preferredProvider: .*$/mu, 'preferredProvider: controlled')
        .replace(/^providers:$/mu, '$&\n  - provider: controlled\n    model: mock'),
    );
  }

  execFileSync('git', ['commit', '-qam', 'roles'], { cwd: checkout, windowsHide: true });
  const workflow = await openWorkflow(engine);
  await createTask(workflow, {
    specId,
    taskId: 'api',
    title: 'API',
    type: 'implementation',
    actor: owner,
  });
  const inputs = { breakdown: { tasks: [] }, 'breakdown-review': { result: 'pass' } };
  for (const [step, input] of Object.entries(inputs)) {
    const started = await startSpecificationExecution(workflow, {
      specId,
      archetype: 'minimal',
      actor: owner,
    });
    await finishStep(workflow, {
      subject: { kind: 'specification', specId },
      step,
      attempt: started.kind === 'terminal' ? 0 : started.context.attempt,
      input,
      actor: owner,
    });
  }

  // The Task's own files, which no step of the owner committed.
  execFileSync('git', ['add', '-A'], { cwd: checkout, windowsHide: true });
  execFileSync('git', ['commit', '-qm', 'task'], { cwd: checkout, windowsHide: true });

  return { checkout, specId, engine };
}

it('automation takes a Task through a return from review, a return by the owner and the review that passes', async () => {
  const { checkout, specId, engine } = await projectWithTask();
  // Each agent proposes the next of these results.
  const results = [
    { step: 'implement', stepAttempt: 1 },
    { step: 'review', stepAttempt: 1, result: 'fail', feedback: 'The route has no test.' },
    { step: 'implement', stepAttempt: 2 },
    { step: 'review', stepAttempt: 2, result: 'pass' },
  ];
  const answers: AgentBrokerResponse[] = [];
  const driver = createWritableTestDriver(async (invocation) => {
    const broker = agentBrokerEnvironment(invocation.runtimeEnvironment?.values ?? {})!;
    const result = results[answers.length]!;
    answers.push(
      await sendAgentBrokerRequest({
        ...broker,
        requestId: `finish-${String(answers.length)}`,
        operation: { name: 'workflow.finish', specId, taskId: 'api', ...result },
      }),
    );
  });
  const automation: { loop?: AutomationLoop } = {};
  const failedHandlers: unknown[] = [];
  const events = createEventBus<SessionEvents>({
    onFailure: (failure) => failedHandlers.push(failure),
  });
  handleSessionEvents(events, () => automation.loop);
  const ended: SessionEvents['session.turn-ended'][] = [];
  events.on('session.turn-ended', 'test', (event) => void ended.push(event));
  const { agentStepExecution } = await runtime(engine, checkout, driver, events);
  const subject = { kind: 'task', specId, taskId: 'api' } as const;
  const overtaken: unknown[] = [];
  const store = createFileAutomationStore(() => join(root, 'automation'));
  const failures: unknown[] = [];
  const loop = createAutomationLoop({
    store,
    views: engineAutomationViews(() => openWorkflow(engine)),
    agents: {
      ...agentStepExecution,
      async startAgentStepExecution(request) {
        // The owner returns the Task to the step that was just decided to start.
        if (request.expected.after === 2) {
          await returnToStep(await openWorkflow(engine), {
            subject,
            step: request.expected.step,
            feedback: 'Test the route first.',
            actor: owner,
          });

          return agentStepExecution.startAgentStepExecution(request).catch((error: unknown) => {
            overtaken.push(error);

            throw error;
          });
        }

        return agentStepExecution.startAgentStepExecution(request);
      },
      refusal: agentStartRefusal,
    },
    decisions: {
      carryOut: () => Promise.reject(new Error('no decision to carry out')),
      leaveToOwner: () => Promise.reject(new Error('no decision to carry out')),
    },
    changesDigest: (id) => readCheckoutChangesDigest(engine, id),
    gitOperation: (id) => specificationGitOperationOf(engine, id),
    authorizePrincipal: () => ({ can: () => true }) as unknown as RequestAuthorization,
    onFailure: (_specId, error) => failures.push(error),
  });
  automation.loop = loop;
  await loop.set(specId, { state: 'on', tasks: ['api'], expectedRevision: 0 }, 'owner');
  await loop.look(specId);
  // After a return the owner starts the step.
  await vi.waitFor(
    async () => {
      expect(await store.read(specId)).toMatchObject({
        needsYou: [{ taskId: 'api', cause: 'owner-action' }],
      });
    },
    { timeout: 120_000 },
  );
  expect(overtaken).toMatchObject([{ code: 'WORKFLOW_ATTEMPT_MISMATCH' }]);
  const unchanged = await readCheckoutChangesDigest(engine, specId);
  expect(await readCheckoutChangesDigest(engine, specId)).toBe(unchanged);
  await writeFile(join(checkout, 'scratch.txt'), '');
  expect(await readCheckoutChangesDigest(engine, specId)).not.toBe(unchanged);
  await rm(join(checkout, 'scratch.txt'));
  await agentStepExecution.startAgentStepExecution({
    subject,
    principal: 'owner',
    requestId: randomUUID(),
    expected: { step: 'implement' },
    session: { kind: 'fresh' },
  });
  await vi.waitFor(
    async () => {
      expect(failures).toEqual([]);
      expect(await store.read(specId)).toMatchObject({
        state: 'off',
        standing: { kind: 'finished' },
        progress: { completed: 1, total: 1 },
      });
      // A look that was under way can see the finished run before the last Turn has said its end.
      expect(ended.length).toBeGreaterThanOrEqual(results.length);
    },
    { timeout: 120_000 },
  );
  loop.stop();
  events.close();
  expect(failedHandlers).toEqual([]);
  // One end per Turn, bound to its Task and its own attempt.
  expect(ended).toHaveLength(results.length);
  expect(ended).toMatchObject(results.map(() => ({ specId, taskId: 'api', outcome: 'completed' })));
  expect(new Set(ended.map((event) => event.attemptId)).size).toBe(results.length);

  expect(answers.every((answer) => answer.ok)).toBe(true);
  // One attempt per result, none twice.
  const history = await readWorkflowHistory(await openWorkflow(engine), subject);
  const attempts = history.items.filter((entry) => entry.kind === 'attempt');
  expect(history.items).toHaveLength(results.length + 1);
  expect(attempts).toMatchObject(
    results.map(({ step, stepAttempt }) => ({ step, attempt: stepAttempt })).reverse(),
  );
}, 180_000);

it('automation judges no records of an unfinished Git operation and goes on by itself after it', async () => {
  const { checkout, specId, engine } = await projectWithTask();
  const run = (args: string[], env: NodeJS.ProcessEnv = {}) =>
    execFileSync('git', args, {
      cwd: checkout,
      windowsHide: true,
      stdio: 'pipe',
      encoding: 'utf8',
      env: { ...process.env, GIT_EDITOR: 'true', ...env },
    }).trim();
  const commitNamed = (subject: string) => run(['log', '-1', '--format=%H', `--grep=^${subject}$`]);
  /** The checkout as the commit left it, in the middle of a rebase. */
  const rebaseStoppedAt = (subject: string) => {
    run(['rebase', '-i', commitNamed(subject)], {
      GIT_SEQUENCE_EDITOR: 'f() { (echo break; cat "$1") > "$1.new" && mv "$1.new" "$1"; }; f',
    });
  };

  const record = 'specs/active/hand/.execution/specification.yaml';
  const operations = {
    'a rebase before the Tasks exist': {
      begin: () => rebaseStoppedAt('roles'),
      end: () => run(['rebase', '--continue']),
    },
    'a rebase before the run starts': {
      begin: () => rebaseStoppedAt('definitions'),
      end: () => run(['rebase', '--continue']),
    },
    'a rebase before the Specification exists': {
      begin: () => rebaseStoppedAt('project'),
      end: () => run(['rebase', '--continue']),
    },
    'a merge with a conflict in the record of the run': {
      begin: () => {
        const branch = run(['branch', '--show-current']);
        run(['switch', '-qc', 'other', commitNamed('roles')]);
        execFileSync(process.execPath, ['-e', `fs.writeFileSync('${record}', 'other: run')`], {
          cwd: checkout,
        });
        run(['commit', '-qam', 'other run']);
        run(['switch', '-q', branch]);
        expect(() => run(['merge', 'other'])).toThrow();
        expect(run(['diff', '--name-only', '--diff-filter=U'])).toBe(record);
      },
      end: () => {
        run(['checkout', '--ours', record]);
        run(['commit', '-qam', 'merge']);
      },
    },
  };

  let places = 0;
  const started: string[] = [];
  const failures: unknown[] = [];
  const store = createFileAutomationStore(() => join(root, 'automation'));
  const loop = createAutomationLoop({
    store,
    views: engineAutomationViews(() => openWorkflow(engine)),
    // An agent that is asked to start, once per place; the start itself is tested above.
    agents: {
      check: () =>
        Promise.resolve({
          position: { step: 'implement' },
          agent:
            places > 0
              ? {
                  kind: 'available',
                  launch: { archetype: 'implementer', provider: 'controlled', model: 'mock' },
                }
              : { kind: 'unavailable', reason: 'agent-limit' },
        } as never),
      startAgentStepExecution({ expected }) {
        places -= 1;
        started.push(expected.step);

        return Promise.resolve({ turnId: 'turn' } as never);
      },
      turnAdmitted: () => Promise.resolve(),
      turnActivity: () => Promise.resolve(undefined),
      startedBy: () => Promise.resolve(false),
      refusal: agentStartRefusal,
    },
    decisions: {
      carryOut: () => Promise.reject(new Error('no decision to carry out')),
      leaveToOwner: () => Promise.reject(new Error('no decision to carry out')),
    },
    changesDigest: (id) => readCheckoutChangesDigest(engine, id),
    gitOperation: (id) => specificationGitOperationOf(engine, id),
    authorizePrincipal: () => ({ can: () => true }) as unknown as RequestAuthorization,
    onFailure: (_specId, error) => failures.push(error),
  });
  const automation = async () => (await store.read(specId)) as StoredAutomation;
  for (const [name, { begin, end }] of Object.entries(operations)) {
    const before = (await store.read(specId)) as StoredAutomation | undefined;
    if (before?.state !== 'on') {
      const expectedRevision = before?.revision ?? 0;
      await loop.set(specId, { state: 'on', tasks: ['api'], expectedRevision }, 'owner');
    }

    await loop.look(specId);
    const { progress, revision } = await automation();
    begin();
    for (let look = 0; look < 3; look += 1) {
      await loop.look(specId);
    }

    expect.soft(await automation(), name).toMatchObject({
      state: 'on',
      revision,
      progress,
      standing: { kind: 'waiting', cause: 'git-operation-in-progress' },
    });
    expect.soft(failures.splice(0), name).toEqual([]);
    await expect
      .soft(
        loop.set(specId, { state: 'on', tasks: ['api'], expectedRevision: revision }, 'owner'),
        name,
      )
      .rejects.toMatchObject({ code: 'WORKFLOW_GIT_OPERATION_IN_PROGRESS' });

    end();
    places = 1;
    await loop.look(specId);
    expect.soft(await automation(), name).toMatchObject({ state: 'on', revision });
    expect.soft(started.splice(0), name).toEqual(['implement']);
  }

  loop.stop();
}, 180_000);
