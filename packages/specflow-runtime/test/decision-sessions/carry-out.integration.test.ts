// A decision no step carries out, end to end over the real Session store, the real Engine (shipped
// definitions, Git on) and the real broker endpoint. The owner starts the first Session, whose agent
// saves a document and gives the decision back; automation starts the second one, whose agent creates a
// draft Task. What they leave does not stand in the way of the next agent. One project for both: its
// setup is slow. Real Git: run on Linux (tools/dev/linux-test.sh) for the full suite.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { AutomationState } from '@nevo/specflow-contracts/automation';
import type { AgentBrokerOperation, AgentBrokerResponse } from '@nevo/specflow-contracts/runtime';
import {
  addAgentNote,
  changeAgentNote,
  createTask,
  drainQueue,
  inspectActionsForRead,
  openWorkflow,
  readAgentNoteForRead,
  readCheckoutChangesDigest,
  setTaskStatus,
  specificationGitOperationOf,
  startSpecificationExecution,
  type OwnerActor,
} from '@nevo/specflow-engine';
import {
  bootstrapProjectHome,
  installDefinitionsForTesting,
  serializeSpecificationManifest,
} from '@nevo/specflow-engine/testing';
import { afterEach, expect, it, vi } from 'vitest';

import { createEventBus } from '../../src/events';
import { agentStartRefusal, createAgentExecutionFeature } from '../../src/features/agent-execution';
import {
  agentBrokerEnvironment,
  sendAgentBrokerRequest,
} from '../../src/features/agent-execution/broker/client';
import type { RequestAuthorization } from '../../src/features/auth';
import { handleSessionEvents } from '../../src/features/automation/handlers';
import { createAutomationLoop, type AutomationLoop } from '../../src/features/automation/loop';
import { createFileAutomationStore } from '../../src/features/automation/store';
import { engineAutomationViews } from '../../src/features/automation/view';
import { createDecisionSessionsFeature } from '../../src/features/decision-sessions';
import {
  createEngineSessionEffects,
  workspaceExecutionIdentity,
} from '../../src/features/sessions/effects/engine';
import type { SessionEvents } from '../../src/features/sessions/events';
import {
  createSessionCoordinator,
  type SessionCoordinator,
} from '../../src/features/sessions/lifecycle/coordinator';
import { openSessionStore } from '../../src/features/sessions/persistence/store';
import type { Invocation } from '../../src/features/sessions/providers/driver';
import { createWritableTestDriver } from '../../src/features/sessions/providers/mock-write.test-support';
import { createSpecificationWorkspaceResolver } from '../../src/features/sessions/workspace/specification-workspace';

let root = '';
let coordinator: SessionCoordinator | undefined;
let closeBroker: (() => Promise<void>) | undefined;
let loop: AutomationLoop | undefined;
let endStep: () => void = () => undefined;
afterEach(async () => {
  endStep();
  loop?.stop();
  await loop?.lookAtAll();
  loop = undefined;
  await coordinator?.close();
  coordinator = undefined;
  await closeBroker?.();
  closeBroker = undefined;
  if (root) {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
  }
});

const owner: OwnerActor = { class: 'human', details: { actorId: 'owner', trust: 'local' } };
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, windowsHide: true, stdio: 'pipe', encoding: 'utf8' });
const dirty = (checkout: string) =>
  git(checkout, 'status', '--porcelain', '--untracked-files=all')
    .split('\n')
    .filter(Boolean)
    .map((line) => line.slice(3));

const autoCommit = (checkout: string, documents: boolean) =>
  writeFile(
    join(checkout, '.nevo/local/config.yaml'),
    `git:\n  commits:\n    auto:\n      documents: ${String(documents)}\n`,
  );

/** Puts the started run at its wait for the Tasks, as if the steps before it had been done. */
function waitForTasks(
  { store, serialize }: Awaited<ReturnType<typeof openWorkflow>>,
  specId: string,
): Promise<unknown> {
  return serialize(async () => {
    const { value, revision } = (await store.read(specId)).specification!;
    const at = value.run.attempts[0]!.startedAt;
    const done = [
      ['requirements', { transition: 'agreed' }],
      ['specification', { transition: 'written' }],
      ['solution', { transition: 'designed' }],
      ['breakdown', { transition: 'proposed' }],
      ['breakdown-review', { transition: 'approved', result: 'pass' }],
    ] as const;
    const waits = { step: 'implementation', attempt: 1 };

    return store.apply(specId, {
      specification: {
        expected: revision,
        next: {
          ...value,
          run: {
            ...value.run,
            position: { state: 'active', ...waits },
            attempts: [
              ...done.map(([step, outcome], index) => ({
                step,
                attempt: 1,
                sequence: index + 1,
                startedAt: at,
                actor: owner,
                endedAt: at,
                finishedBy: owner,
                outcome: { kind: 'transition' as const, artifacts: [], ...outcome },
              })),
              { ...waits, sequence: done.length + 1, startedAt: at },
            ],
          },
        },
      },
    });
  });
}

/** A Specification that waits for its Task `api`, which an agent may start. */
async function project() {
  root = await realpath(await mkdtemp(join(tmpdir(), 'carry-out-')));
  const checkout = join(root, 'checkout');
  await mkdir(join(checkout, '.nevo/local'), { recursive: true });
  git(checkout, 'init', '-q');
  git(checkout, 'config', '--local', 'core.autocrlf', 'false');
  git(checkout, 'config', '--local', 'user.name', 'T');
  git(checkout, 'config', '--local', 'user.email', 't@example.invalid');
  await writeFile(join(checkout, '.gitignore'), '.nevo/local/\n');
  await writeFile(join(checkout, '.nevo/config.yaml'), 'runtime: {}\ngit:\n  enabled: true\n');
  await autoCommit(checkout, false);
  const specId = randomUUID();
  const directory = join(checkout, 'specs/active/hand');
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, 'specification.yaml'),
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
      created: '2026-12-25',
    }),
  );
  await writeFile(join(directory, 'overview.md'), '# Hand\n');
  git(checkout, 'add', '-A');
  git(checkout, 'commit', '-qm', 'initial');
  const engine = await bootstrapProjectHome(checkout);
  await installDefinitionsForTesting(engine);
  const implementer = join(checkout, '.nevo/definitions/agent-archetype/implementer.yaml');
  await writeFile(
    implementer,
    (await readFile(implementer, 'utf8'))
      .replace(/^preferredProvider: .*$/mu, 'preferredProvider: controlled')
      // Its role has no web: no Turn of the Sessions below may get it back.
      .replace(/^providers:$/mu, 'webAccess: false\n$&\n  - provider: controlled\n    model: mock'),
  );
  git(checkout, 'add', '-A');
  git(checkout, 'commit', '-qm', 'definitions');

  const workflow = await openWorkflow(engine);
  await createTask(workflow, {
    specId,
    taskId: 'api',
    title: 'API',
    type: 'implementation',
    actor: owner,
  });
  await setTaskStatus(workflow, { specId, taskId: 'api', status: 'ready', actor: owner });
  await startSpecificationExecution(workflow, { specId, archetype: 'minimal', actor: owner });
  await waitForTasks(workflow, specId);
  await drainQueue(engine);
  git(checkout, 'add', '-A');
  if (dirty(checkout).length > 0) {
    git(checkout, 'commit', '-qm', 'waits for its Task');
  }

  // An agent asks in a Session, and the owner decides.
  const noteId = randomUUID();
  await addAgentNote(workflow, {
    turn: {
      kind: 'session',
      specId,
      sessionId: 'asking',
      actor: {
        class: 'agent',
        details: {
          archetype: 'implementer',
          provider: 'controlled',
          model: 'mock',
          sessionId: 'asking',
        },
      },
    },
    noteId,
    input: {
      kind: 'issue',
      title: 'The export has no Task',
      body: 'No Task covers the export.',
      decision: {
        recommendation: { text: 'Add a Task for the export.', reason: 'The rest stays as it is.' },
      },
    },
  });
  git(checkout, 'add', '-A');
  git(checkout, 'commit', '-qm', 'question');

  const decide = async () => {
    const decisionId = randomUUID();
    await changeAgentNote(workflow, {
      by: { kind: 'owner', specId, actor: owner },
      noteId,
      eventId: decisionId,
      change: { kind: 'decide', instruction: 'Add a Task.', route: { kind: 'in-place' } },
    });

    return decisionId;
  };

  return { checkout, specId, engine, noteId, decide };
}

type Send = (operation: AgentBrokerOperation) => Promise<AgentBrokerResponse>;

/** Sessions, agent step execution and the decision Sessions, wired as the Runtime wires them. */
async function runtime(
  { engine, checkout }: Awaited<ReturnType<typeof project>>,
  turn: (invocation: Invocation, send: Send) => Promise<void>,
) {
  const automation = { state: 'off' as AutomationState };
  const events = createEventBus<SessionEvents>({ onFailure: () => undefined });
  const agentExecution = createAgentExecutionFeature({
    engine,
    coordinator: () => coordinator,
    decisionAutomation: (specId) => decisionSessions.decisionAutomation(specId),
  });
  closeBroker = () => agentExecution.close();
  const open = () =>
    openWorkflow(engine, {
      decisionAutomation: (specId) => decisionSessions.decisionAutomation(specId),
    });
  const decisionSessions = createDecisionSessionsFeature({
    engine,
    openWorkflow: open,
    sessions: () => coordinator,
    agents: agentExecution.agentStepExecution,
    archetypeOfStep: agentExecution.archetypeOfSession,
    automationOf: () => Promise.resolve({ state: automation.state, tasks: [] }),
    log: { warn: (error: unknown) => expect(error).toBeUndefined() },
  });
  coordinator = createSessionCoordinator(
    await openSessionStore({
      directory: join(root, 'store'),
      projectId: engine.context.project.projectId,
    }),
    createWritableTestDriver(async (invocation) => {
      const broker = agentBrokerEnvironment(invocation.runtimeEnvironment?.values ?? {})!;
      await turn(invocation, (operation) =>
        sendAgentBrokerRequest({ ...broker, requestId: randomUUID(), operation }),
      );
    }),
    engine.context.project.projectId,
    true,
    {
      kind: 'read-only',
      workspace: checkout,
      temporaryRoot: join(root, 'temporary'),
      workspaceIdentity: workspaceExecutionIdentity(engine),
    },
    createEngineSessionEffects(engine, {
      settleAgentAttempt: agentExecution.settleAgentAttempt,
      turnSettled: decisionSessions.turnSettled,
    }),
    createSpecificationWorkspaceResolver(engine),
    undefined,
    agentExecution.capabilities,
    undefined,
    events,
    undefined,
    { allowedFor: decisionSessions.webAccess },
  );

  return {
    automation,
    events,
    open,
    decisions: decisionSessions.decisions,
    execution: agentExecution.agentStepExecution,
    // Its end waits for the commit of its work: many Git processes, slow on a busy Windows PC.
    turnEnded: async (sessionId: string) => {
      const { entries } = await vi.waitFor(
        async () => {
          const snapshot = await coordinator!.snapshot(sessionId, 'owner');
          expect(snapshot.activeTurn).toBeUndefined();

          return snapshot;
        },
        { timeout: 240_000 },
      );
      expect(entries.at(-1)).toMatchObject({ kind: 'outcome', text: { text: 'completed' } });
    },
  };
}

const SCOPE = '# Export\n\n## Scope\n\nThe export route and its test.\n';

it('is given back by the agent the owner starts, then carried out by the one automation starts, and stops no later agent', async () => {
  const p = await project();
  const { checkout, specId, engine, noteId } = p;
  let act: (invocation: Invocation, send: Send) => Promise<void> = () => Promise.resolve();
  const f = await runtime(p, (invocation, send) => act(invocation, send));
  const note = async () => (await readAgentNoteForRead(await f.open(), specId, noteId)).state;
  const seen: Record<string, AgentBrokerResponse> = {};
  /** The decision each commit of an agent's work names, with its files; notes as their folder. */
  const decisionCommits = () =>
    git(checkout, 'log', '--reverse', '--format=%H %(trailers:key=Nevo-Decision,valueonly)')
      .split('\n')
      .map((line) => line.split(' '))
      .filter(([, decision]) => decision)
      .map(([sha, decision]) => [
        decision,
        [
          ...new Set(
            git(checkout, 'show', '--format=', '--name-only', sha!)
              .split('\n')
              .filter(Boolean)
              .map((path) =>
                path.replace('specs/active/hand/', '').replace(/^(\.execution\/notes)\/.*$/u, '$1'),
              ),
          ),
        ].sort(),
      ]);

  const first = await p.decide();
  expect((await note()).decision?.carrier).toEqual({ kind: 'owner', reason: 'automation-off' });
  act = async (invocation, send) => {
    expect(invocation.webAllowed).toBe(false);
    seen.document = await send({
      name: 'documents.create',
      specId,
      documents: [{ path: 'export.md', type: 'note', content: '# Export\n' }],
    });
    await writeFile(join(checkout, 'export.ts'), 'export const done = false;\n');
    seen.back = await send({
      name: 'notes.escalate',
      specId,
      noteId,
      reason: 'The Task "API" would have to change.',
      decision: first,
      recommendation: { text: 'Extend the Task "API".', reason: 'It has the route.' },
    });
  };

  const { sessionId } = await f.decisions.carryOut({
    specId,
    noteId,
    decisionId: first,
    requestId: randomUUID(),
    startedBy: 'owner',
    principal: 'owner',
  });
  await f.turnEnded(sessionId);
  expect(seen).toMatchObject({ document: { ok: true }, back: { ok: true } });
  expect(await note()).toMatchObject({
    status: 'open',
    decision: {
      phase: 'awaiting-owner',
      escalation: { givenBack: true, reason: 'The Task "API" would have to change.' },
    },
  });

  // Without automatic commits: what the agent saved through SpecFlow is committed, its code is not and
  // stands in the way.
  expect(dirty(checkout)).toEqual(['export.ts']);
  expect(decisionCommits()).toEqual([
    [first, ['.execution/notes', 'export.md', 'specification.yaml']],
  ]);
  const next = async () => (await f.execution.check({ kind: 'task', specId, taskId: 'api' })).agent;
  expect(await next()).toMatchObject({
    kind: 'unavailable',
    reason: 'dirty-baseline',
    paths: ['export.ts'],
  });
  await rm(join(checkout, 'export.ts'));

  // Now automation. The decision waits in the queue, which no scheduler runs here; the draft is made
  // without automatic commits.
  await autoCommit(checkout, true);
  const second = await p.decide();
  await autoCommit(checkout, false);
  const invocations: Invocation[] = [];
  const carriers: unknown[] = [];
  // The agent of the step works until the test ends it: an agent that ends without a result stops
  // automation, and that could come before the test has seen the step start.
  const stepEnds = new Promise<void>((resolve) => {
    endStep = resolve;
  });
  act = async (invocation, send) => {
    invocations.push(invocation);
    if (invocations.length > 1) {
      await stepEnds;

      return;
    }

    carriers.push((await note()).decision?.carrier);
    const draft = {
      name: 'tasks.create' as const,
      specId,
      taskId: 'export',
      title: 'Export',
      type: 'implementation',
      document: SCOPE,
    };
    seen.draft = await send(draft);
    seen.resolve = await send({
      name: 'notes.resolve',
      specId,
      noteId,
      resolution: 'task-created',
      taskId: 'export',
      decision: second,
      reason: 'Drafted the Task "Export".',
    });
  };

  const store = createFileAutomationStore(() => join(root, 'automation'));
  const failures: unknown[] = [];
  handleSessionEvents(f.events, () => loop);
  loop = createAutomationLoop({
    store,
    views: engineAutomationViews(f.open),
    agents: { ...f.execution, refusal: agentStartRefusal },
    decisions: f.decisions,
    changesDigest: (id) => readCheckoutChangesDigest(engine, id),
    gitOperation: (id) => specificationGitOperationOf(engine, id),
    authorizePrincipal: () => ({ can: () => true }) as unknown as RequestAuthorization,
    onFailure: (_specId, error) => failures.push(error),
  });
  f.automation.state = 'on';
  await loop.set(specId, { state: 'on', tasks: ['api'], expectedRevision: 0 }, 'owner');
  await loop.look(specId);

  // The end of the Session has the step of the Task started.
  await vi.waitFor(
    async () => {
      expect(failures).toEqual([]);
      // The whole standing: a stopped one says why.
      expect(await store.read(specId)).not.toMatchObject({ standing: { kind: 'stopped' } });
      expect(invocations).toHaveLength(2);
    },
    { timeout: 240_000, interval: 250 },
  );
  expect(invocations[0]?.request.message).toContain(`Decision ${second} of the owner`);
  expect(invocations[1]?.request.message).not.toContain(`Decision ${second}`);
  // The Session of the decision its agent gave back, then the step of the Task.
  expect(invocations.map(({ webAllowed }) => webAllowed)).toEqual([false, false]);
  expect(carriers).toMatchObject([{ kind: 'session', state: 'working', startedBy: 'automation' }]);

  expect(seen.draft).toMatchObject({ ok: true, value: { result: { taskId: 'export' } } });
  expect(seen.resolve).toMatchObject({ ok: true });
  // A draft with its scope: the owner approves it before anything works on it.
  const task = await inspectActionsForRead(await f.open(), {
    kind: 'task',
    specId,
    taskId: 'export',
  });
  expect(task.position).toMatchObject({ kind: 'blocked' });
  expect(await readFile(join(checkout, 'specs/active/hand/tasks/export/task.md'), 'utf8')).toBe(
    SCOPE,
  );
  expect(await store.read(specId)).toMatchObject({ decisionStarts: 1 });
  expect(decisionCommits()).toEqual([
    expect.anything(),
    [
      second,
      ['.execution/notes', 'tasks/export/task.md', 'tasks/export/task.yaml', 'tasks/index.yaml'],
    ],
  ]);
  // Only the step that works now has something to commit.
  expect(dirty(checkout).filter((path) => !path.includes('/api'))).toEqual([]);

  // The agent ends without a result, and only that stops automation.
  endStep();
  await vi.waitFor(
    async () =>
      expect(await store.read(specId)).toMatchObject({
        standing: {
          kind: 'stopped',
          cause: 'agent-no-result',
        },
      }),
    { timeout: 240_000, interval: 250 },
  );
  expect(failures).toEqual([]);
}, 600_000);
