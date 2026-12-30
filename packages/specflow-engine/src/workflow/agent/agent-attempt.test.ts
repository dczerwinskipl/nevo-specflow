import { beforeAll, describe, expect, it } from 'vitest';

import type { ExecutionCatalogue } from '../definitions/catalogue';
import { finishStep } from '../operations/finish';
import {
  SPEC,
  TWO_TASKS,
  agent,
  claude,
  positionOf,
  runToBreakdown,
  seedExecutionCatalogue,
  specification,
  specificationWithTasks,
  owner,
  task,
  startSpecification,
  work,
} from '../operations/operations.test-support';
import {
  assertAgentDraftTask,
  createTask,
  editTask,
  removeTask,
} from '../operations/task-resource';
import { setTaskStatus } from '../operations/task-status';
import { loadTask } from '../operations/loaded-execution';
import type { WorkflowDependencies } from '../operations/loaded-execution';
import type { AgentActor } from '../state/model';
import { addAgentNote } from '../notes/add';
import { changeAgentNote } from '../notes/change';
import { memoryAgentDependencies } from './memory.test-support';
import { takeOverAgentAttempt } from './owner/take-over';
import { proposeAgentFinish, readAgentAttempt, type AgentTurnIdentity } from './proposal/propose';
import {
  resumeAgentTurnContext,
  readCurrentAgentTurnContext,
  startAgentAttempt,
  type StartAgentAttemptInput,
} from './start';

let catalogue: ExecutionCatalogue;

beforeAll(async () => {
  catalogue = await seedExecutionCatalogue();
});

const WORKSPACE = '1f0c6a52-6a43-4c55-9d3e-1b7a5d2f8c01';
const ATTEMPT_ID = '2a1d7b63-7b54-4d66-8e4f-2c8b6e3a9d02';
const INVOCATION_1 = '3b2e8c74-8c65-4e77-9f5a-3d9c7f4bae03';
const INVOCATION_2 = '4c3f9d85-9d76-4f88-8a6b-4eadb05cbf04';
const writer: AgentActor = {
  class: 'agent',
  details: { archetype: 'spec-writer', provider: 'claude', sessionId: 'session-a' },
};

const ACTIVE_REQUIREMENTS = { state: 'active', step: 'requirements', attempt: 1 } as const;

/** The agent attempt operations over in-memory state; `state.claimDispatched` decides the Turn's admission. */
function agentDependencies() {
  return memoryAgentDependencies(catalogue, ATTEMPT_ID);
}

/** Runs the Specification until its breakdown proposed {@link TWO_TASKS}: the review is next. */
async function specificationWithDrafts(workflow: WorkflowDependencies) {
  await runToBreakdown(workflow);
  await finishStep(workflow, {
    subject: specification,
    step: 'breakdown',
    attempt: 1,
    input: { tasks: TWO_TASKS },
    actor: claude,
  });
}

const startInput = (overrides: Partial<StartAgentAttemptInput> = {}): StartAgentAttemptInput => ({
  subject: specification,
  archetype: 'feature',
  actor: writer,
  expected: { step: 'requirements' },
  workspaceId: WORKSPACE,
  turn: { invocationId: INVOCATION_1, turnId: 'turn-1' },
  ...overrides,
});

const OWN_RUN = 'specs/active/a/.execution/specification.yaml';
const OTHER_RUN = 'specs/active/a/.execution/tasks/other.yaml';

/** A dirty path the Engine wrote (its post-image is the path's bytes now). */
const engineWritten = (path: string) => ({
  path,
  sha256: 'a'.repeat(64),
  added: false,
  area: { kind: 'specification' as const, registered: true },
  engine: [
    {
      sha256: 'a'.repeat(64),
      source: 'ledger' as const,
      operationIds: ['op'],
      operationCount: 1,
      executions: [],
      latest: true,
    },
  ],
});

/** The owner's commit before a start takes the owner's workflow state: it is committed then. */
function committedByOwnerChange(
  dependencies: ReturnType<typeof agentDependencies>['dependencies'],
  state: ReturnType<typeof agentDependencies>['state'],
): void {
  const postActions = dependencies.workflow.postActions!;
  const commit = postActions.afterOwnerChange!.bind(postActions);
  Object.assign(postActions, {
    afterOwnerChange: (event: Parameters<typeof commit>[0]) => {
      state.ownerWorkflowState = [];
      state.ownerStartCommit = { operationIds: [], paths: [] };
      state.attribution = { paths: [], incomplete: false };

      return commit(event);
    },
  });
}

const turnOf = (overrides: Partial<AgentTurnIdentity> = {}): AgentTurnIdentity => ({
  attemptId: ATTEMPT_ID,
  invocationId: INVOCATION_1,
  actor: writer,
  subject: specification,
  step: 'requirements',
  attempt: 1,
  ...overrides,
});

describe('agent attempt start', () => {
  it('records the binding on the attempt and the Turn in the journal', async () => {
    const { dependencies, workflow, state } = agentDependencies();
    const started = await startAgentAttempt(dependencies, startInput());
    // The commit before the start names no change: the start applied none before it.
    expect(state.ownerChanges.map((event) => event.operationIds)).toEqual([[]]);

    expect(started).toMatchObject({
      kind: 'started',
      binding: { kind: 'agent-attempt', attemptId: ATTEMPT_ID, workspaceId: WORKSPACE },
      context: { step: { id: 'requirements' }, agent: { documents: [{ id: 'overview' }] } },
    });
    // A Specification's context holds no resolved references, so it has no digest.
    expect(started.binding.contextDigest).toBeUndefined();
    const run = (await workflow.store.read(SPEC)).specification?.value.run;
    expect(run?.attempts[0]?.hostData).toEqual(started.binding);
    expect(await readAgentAttempt(dependencies, ATTEMPT_ID)).toMatchObject({
      step: 'requirements',
      attempt: 1,
      workspaceId: WORKSPACE,
      turns: [{ invocationId: INVOCATION_1, turnId: 'turn-1' }],
    });
  });

  it('records no attempt in the run when its journal could not be written', async () => {
    const { dependencies, workflow } = agentDependencies();
    const stopped = {
      ...dependencies,
      journal: { ...dependencies.journal, publish: () => Promise.reject(new Error('stopped')) },
    };

    await expect(startAgentAttempt(stopped, startInput())).rejects.toThrow('stopped');

    expect(await positionOf(workflow, specification)).toBeUndefined();
  });

  it('takes over the journal of a start cut short before the run, when the request is repeated', async () => {
    const { dependencies, workflow, journal } = agentDependencies();
    const cutShort = {
      ...dependencies,
      attributedStore: () => ({
        ...workflow.store,
        apply: () => Promise.reject(new Error('stopped')),
      }),
    };
    await expect(startAgentAttempt(cutShort, startInput())).rejects.toThrow('stopped');
    expect(await positionOf(workflow, specification)).toBeUndefined();
    expect([...journal.journals.keys()]).toEqual([ATTEMPT_ID]);

    const other = { ...dependencies, newId: () => INVOCATION_2 };
    const started = await startAgentAttempt(other, startInput());

    expect(started).toMatchObject({ kind: 'started', binding: { attemptId: ATTEMPT_ID } });
    expect([...journal.journals.keys()]).toEqual([ATTEMPT_ID]);
  });

  it.each([
    [1, 0],
    [2, 1],
  ])(
    'writes nothing of an attempt that is not wanted any more (asked %i×)',
    async (asks, commits) => {
      const { dependencies, workflow, journal, state } = agentDependencies();
      let asked = 0;
      const stillWanted = () => {
        asked += 1;
        expect(state.held).toBe(true);

        return asked === asks ? Promise.reject(new Error('not wanted')) : Promise.resolve();
      };

      await expect(
        startAgentAttempt(dependencies, { ...startInput(), stillWanted }),
      ).rejects.toThrow('not wanted');
      expect(state.ownerChanges).toHaveLength(commits);
      expect(state.held).toBe(false);
      expect(journal.journals.size).toBe(0);
      expect(await positionOf(workflow, specification)).toBeUndefined();
    },
  );

  it('leaves an attempt without a journal to the owner, who takes it over', async () => {
    const { dependencies, workflow, journal } = agentDependencies();
    await startAgentAttempt(dependencies, startInput());
    journal.journals.clear();

    await expect(
      startAgentAttempt(
        dependencies,
        startInput({
          expected: { step: 'requirements', attempt: 1 },
          turn: { invocationId: INVOCATION_2, turnId: 'turn-2' },
        }),
      ),
    ).rejects.toMatchObject({ code: 'WORKFLOW_POSITION_INVALID' });
    expect(journal.journals.size).toBe(0);

    await takeOverAgentAttempt(dependencies, {
      subject: specification,
      step: 'requirements',
      attempt: 1,
      actor: owner,
    });
    expect(await positionOf(workflow, specification)).toMatchObject({
      state: 'active',
      attempt: 2,
    });
  });

  it("commits only the owner's own workflow state of the subject before the agent starts", async () => {
    const { dependencies, state } = agentDependencies();
    state.ownerWorkflowState = [OWN_RUN];
    state.ownerStartCommit = { operationIds: ['own-operation'], paths: [OWN_RUN] };
    state.attribution = { paths: [engineWritten(OWN_RUN)], incomplete: false };
    committedByOwnerChange(dependencies, state);

    await startAgentAttempt(dependencies, startInput());

    expect(state.ownerChanges.map((event) => event.operationIds)).toEqual([['own-operation']]);
  });

  it('explains and refuses other uncommitted workflow state before anything is committed', async () => {
    const { dependencies, workflow, journal, state } = agentDependencies();
    state.ownerWorkflowState = [OWN_RUN, OTHER_RUN];
    state.ownerStartCommit = { operationIds: ['own-operation'], paths: [OWN_RUN] };
    state.attribution = {
      paths: [engineWritten(OWN_RUN), engineWritten(OTHER_RUN)],
      incomplete: false,
    };

    await expect(startAgentAttempt(dependencies, startInput())).rejects.toMatchObject({
      code: 'WORKFLOW_OWNER_STATE_UNCOMMITTED',
      message: expect.stringContaining('Commit these files on the Branch page') as string,
      attribution: { paths: [OTHER_RUN], count: 1 },
    });
    expect(state.ownerChanges).toHaveLength(0);
    expect(journal.journals.size).toBe(0);
    expect(await positionOf(workflow, specification)).toBeUndefined();
  });

  it("refuses when the start's own commit left its workflow state uncommitted", async () => {
    const { dependencies, journal, state } = agentDependencies();
    state.ownerWorkflowState = [OWN_RUN];
    state.ownerStartCommit = { operationIds: ['own-operation'], paths: [OWN_RUN] };
    state.attribution = { paths: [engineWritten(OWN_RUN)], incomplete: false };
    // The commit holds it (edited, a shared file): nothing changes, and the start's ledger plan
    // after it names it no more.
    const postActions = dependencies.workflow.postActions!;
    const commit = postActions.afterOwnerChange!.bind(postActions);
    Object.assign(postActions, {
      afterOwnerChange: (event: Parameters<typeof commit>[0]) => {
        state.ownerStartCommit = { operationIds: [], paths: [] };

        return commit(event);
      },
    });

    await expect(startAgentAttempt(dependencies, startInput())).rejects.toMatchObject({
      code: 'WORKFLOW_OWNER_STATE_UNCOMMITTED',
      attribution: { paths: [OWN_RUN] },
    });
    expect(state.ownerChanges).toHaveLength(1);
    expect(journal.journals.size).toBe(0);
  });

  it.each<[string, Partial<StartAgentAttemptInput>, boolean, string]>([
    ['another step', { expected: { step: 'specification' } }, false, 'WORKFLOW_ATTEMPT_MISMATCH'],
    [
      'a Continue with nothing active',
      { expected: { step: 'requirements', attempt: 1 } },
      false,
      'WORKFLOW_ATTEMPT_MISMATCH',
    ],
    ['a new attempt while one is active', {}, true, 'WORKFLOW_ATTEMPT_MISMATCH'],
    [
      'a Continue of another attempt',
      { expected: { step: 'requirements', attempt: 2 } },
      true,
      'WORKFLOW_ATTEMPT_MISMATCH',
    ],
    [
      'a Continue by another Session',
      {
        expected: { step: 'requirements', attempt: 1 },
        actor: { ...writer, details: { ...writer.details, sessionId: 'session-b' } },
        turn: { invocationId: INVOCATION_2, turnId: 'turn-2' },
      },
      true,
      'WORKFLOW_EXECUTOR_NOT_ALLOWED',
    ],
    [
      'a Continue in another checkout',
      {
        expected: { step: 'requirements', attempt: 1 },
        workspaceId: '5d4a0e96-0e87-4a99-9b7c-5fbec16dc005',
        turn: { invocationId: INVOCATION_2, turnId: 'turn-2' },
      },
      true,
      'WORKFLOW_EXECUTOR_NOT_ALLOWED',
    ],
    [
      'an agent without a Session',
      { actor: { class: 'agent', details: { provider: 'claude' } } },
      false,
      'WORKFLOW_EXECUTOR_NOT_ALLOWED',
    ],
  ])('refuses %s before anything changes', async (_name, overrides, active, code) => {
    const { dependencies, workflow, journal, state } = agentDependencies();
    if (active) {
      await startAgentAttempt(dependencies, startInput());
    }

    const before = structuredClone([...journal.journals.values()]);
    const position = await positionOf(workflow, specification);
    const reads = state.contextReads;
    const ownerChanges = state.ownerChanges.length;
    await expect(startAgentAttempt(dependencies, startInput(overrides))).rejects.toMatchObject({
      code,
    });
    expect([...journal.journals.values()]).toEqual(before);
    // The owner's state is committed only for a start that would be admitted.
    expect(state.ownerChanges).toHaveLength(ownerChanges);
    // The start's own checks refuse before the context is read (and hashed); only the checkout of
    // a Continue is judged once its Turn is bound.
    if (!overrides.workspaceId) {
      expect(state.contextReads).toBe(reads);
    }

    expect(await positionOf(workflow, specification)).toEqual(position);
  });

  it('continues the active attempt with a new Turn, and a retried start binds nothing new', async () => {
    const { dependencies } = agentDependencies();
    await startAgentAttempt(dependencies, startInput());
    const next = startInput({
      expected: { step: 'requirements', attempt: 1 },
      turn: { invocationId: INVOCATION_2, turnId: 'turn-2' },
    });

    expect((await startAgentAttempt(dependencies, next)).kind).toBe('resumed');
    await startAgentAttempt(dependencies, next);
    expect((await readAgentAttempt(dependencies, ATTEMPT_ID))?.turns).toMatchObject([
      { invocationId: INVOCATION_1 },
      { invocationId: INVOCATION_2 },
    ]);
    await expect(
      startAgentAttempt(dependencies, {
        ...next,
        turn: { invocationId: INVOCATION_1, turnId: 'turn-1' },
      }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_ATTEMPT_MISMATCH' });
  });

  it("records the owner's note of a Continue on its Turn, bounded", async () => {
    const { dependencies } = agentDependencies();
    await startAgentAttempt(dependencies, startInput());
    const next = startInput({
      expected: { step: 'requirements', attempt: 1 },
      turn: {
        invocationId: INVOCATION_2,
        turnId: 'turn-2',
        ownerNote: 'Write one file at a time.',
      },
    });
    await expect(
      startAgentAttempt(dependencies, {
        ...next,
        turn: { ...next.turn, ownerNote: 'x'.repeat(4001) },
      }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_INPUT_INVALID' });

    await startAgentAttempt(dependencies, next);
    const turns = (await readAgentAttempt(dependencies, ATTEMPT_ID))?.turns;
    expect(turns?.[0]?.ownerNote).toBeUndefined();
    expect(turns?.[1]).toMatchObject({
      invocationId: INVOCATION_2,
      ownerNote: 'Write one file at a time.',
    });
  });

  it('refuses a retried Turn whose request digest is not the one it was bound with', async () => {
    const { dependencies } = agentDependencies();
    await startAgentAttempt(dependencies, startInput());
    const next = startInput({
      expected: { step: 'requirements', attempt: 1 },
      turn: { invocationId: INVOCATION_2, turnId: 'turn-2', requestDigest: 'a'.repeat(64) },
    });
    await startAgentAttempt(dependencies, next);

    await expect(
      startAgentAttempt(dependencies, {
        ...next,
        turn: { ...next.turn, requestDigest: 'b'.repeat(64) },
      }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_STATE_CONFLICT' });
    await expect(startAgentAttempt(dependencies, next)).resolves.toMatchObject({
      kind: 'resumed',
    });
  });

  it('refuses a start from a checkout with changes the Engine cannot attribute, writing nothing', async () => {
    const { dependencies, workflow, journal, state } = agentDependencies();
    state.attribution = {
      paths: [{ path: 'notes.txt', sha256: 'a'.repeat(64), added: true, area: { kind: 'code' } }],
      incomplete: false,
    };

    await expect(startAgentAttempt(dependencies, startInput())).rejects.toMatchObject({
      code: 'WORKFLOW_DIRTY_BASELINE',
      attribution: { paths: ['notes.txt'], count: 1 },
    });
    expect(journal.journals.size).toBe(0);
    expect(await positionOf(workflow, specification)).toBeUndefined();
  });

  it('neither starts nor continues an attempt in the middle of a Git operation, writing nothing', async () => {
    const { dependencies, journal, state } = agentDependencies();
    const refusal = {
      code: 'WORKFLOW_GIT_OPERATION_IN_PROGRESS',
      operation: { kind: 'rebase', startedBy: 'git' },
      message: expect.stringMatching(/^No agent was started: a rebase /u) as unknown,
    };
    state.gitOperation = { kind: 'rebase', startedBy: 'git' };
    await expect(startAgentAttempt(dependencies, startInput())).rejects.toMatchObject(refusal);
    expect(journal.journals.size).toBe(0);

    state.gitOperation = undefined;
    await startAgentAttempt(dependencies, startInput());
    state.gitOperation = { kind: 'rebase', startedBy: 'git' };
    await expect(
      startAgentAttempt(
        dependencies,
        startInput({
          expected: { step: 'requirements', attempt: 1 },
          turn: { invocationId: INVOCATION_2, turnId: 'turn-2' },
        }),
      ),
    ).rejects.toMatchObject(refusal);
    expect((await readAgentAttempt(dependencies, ATTEMPT_ID))?.turns).toHaveLength(1);
  });

  it('does not advance the Run when a Turn ends without a proposal', async () => {
    const { dependencies, workflow, state } = agentDependencies();
    await startAgentAttempt(dependencies, startInput());
    // The Turn ends: its claim is no longer dispatched, and the owner continues the attempt.
    state.claimDispatched = false;
    expect(await positionOf(workflow, specification)).toEqual({
      state: 'active',
      step: 'requirements',
      attempt: 1,
    });
    state.claimDispatched = true;
    await startAgentAttempt(
      dependencies,
      startInput({
        expected: { step: 'requirements', attempt: 1 },
        turn: { invocationId: INVOCATION_2, turnId: 'turn-2' },
      }),
    );

    expect(await positionOf(workflow, specification)).toEqual({
      state: 'active',
      step: 'requirements',
      attempt: 1,
    });
    expect((await readAgentAttempt(dependencies, ATTEMPT_ID))?.proposal).toBeUndefined();
    // The ended Turn cannot submit a proposal late.
    await expect(
      proposeAgentFinish(dependencies, { turn: turnOf(), input: {} }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_ATTEMPT_MISMATCH' });
  });

  it('briefs a Task Turn with the context whose digest it records, read in the start section', async () => {
    const { dependencies, workflow, state } = agentDependencies();
    await specificationWithTasks(workflow);
    const subject = task('api');
    const entry = catalogue.workflow(catalogue.taskType('implementation')!.workflow)!.entryStep;
    const input = startInput({
      subject,
      actor: { ...writer, details: { ...writer.details, archetype: 'implementer' } },
      expected: { step: entry },
    });
    const started = await startAgentAttempt(dependencies, input);
    const digest = started.context.agent.taskContext?.digest;

    expect(digest).toMatch(/^[0-9a-f]{64}$/u);
    expect(started.binding.contextDigest).toBe(digest);
    expect((await readAgentAttempt(dependencies, ATTEMPT_ID))?.turns).toMatchObject([
      { invocationId: INVOCATION_1, contextDigest: digest },
    ]);
    const turn = { subject, attemptId: ATTEMPT_ID, invocationId: INVOCATION_1 };
    expect((await resumeAgentTurnContext(dependencies, turn)).agent.taskContext?.digest).toBe(
      digest,
    );

    // A referenced document changes before the Turn is dispatched: it is not briefed with it.
    state.documentSha = 'd'.repeat(64);
    await expect(resumeAgentTurnContext(dependencies, turn)).rejects.toMatchObject({
      code: 'WORKFLOW_STATE_CONFLICT',
    });
    await expect(
      startAgentAttempt(dependencies, { ...input, expected: { step: entry, attempt: 1 } }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_STATE_CONFLICT' });
    // Continue binds a new Turn with the current context; the attempt keeps the digest it started with.
    const next = await startAgentAttempt(dependencies, {
      ...input,
      expected: { step: entry, attempt: 1 },
      turn: { invocationId: INVOCATION_2, turnId: 'turn-2' },
    });
    const current = next.context.agent.taskContext?.digest;

    expect(current).not.toBe(digest);
    expect(next.binding.contextDigest).toBe(digest);
    expect((await readAgentAttempt(dependencies, ATTEMPT_ID))?.turns.at(-1)?.contextDigest).toBe(
      current,
    );
  });

  it.each([
    ['a Specification step', specification, 'requirements'],
    ['a Task step', task('api'), 'implement'],
  ])(
    'briefs a start and a Continue of %s with the notes and restored work `workflow brief` reads',
    async (_label, subject, step) => {
      const { dependencies, workflow, journal } = agentDependencies();
      if (subject.kind === 'task') {
        await specificationWithTasks(workflow);
      }

      const byOwner = { kind: 'owner' as const, specId: SPEC, actor: owner };
      const noteId = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
      // A decision request is always about the Specification: a Task attempt is not briefed with it.
      const target = subject.kind === 'task' ? { targetTaskId: subject.taskId } : {};
      const note = (n: number, title: string, decision?: object) =>
        addAgentNote(workflow, {
          turn: byOwner,
          noteId: noteId(n),
          input: { kind: 'issue', title, body: 'Text.', ...(decision ? { decision } : target) },
        });
      const input = startInput({ subject, expected: { step } });
      const briefed = async (invocationId: string) =>
        (
          await readCurrentAgentTurnContext(dependencies, {
            subject,
            attemptId: ATTEMPT_ID,
            invocationId,
          })
        ).context;

      await note(1, 'Open note');
      await note(2, 'Export format', {});
      await changeAgentNote(workflow, {
        by: byOwner,
        noteId: noteId(2),
        eventId: noteId(9),
        change: { kind: 'decide', instruction: 'Use CSV.', route: { kind: 'in-place' } },
      });

      const started = await startAgentAttempt(dependencies, input);
      expect(JSON.stringify(started.context.notes)).toContain('Open note');
      expect(JSON.stringify(started.context.notes).includes('Use CSV.')).toBe(
        subject.kind === 'specification',
      );
      expect(started.context).toEqual(await briefed(INVOCATION_1));

      // A note added since changes the brief, not the Task context: no retry is refused for it.
      await note(3, 'A later note');
      const retried = await resumeAgentTurnContext(dependencies, {
        subject,
        attemptId: ATTEMPT_ID,
        invocationId: INVOCATION_1,
      });
      expect(JSON.stringify(retried.notes)).toContain('A later note');
      expect(retried.agent.taskContext?.digest).toBe(started.context.agent.taskContext?.digest);

      await journal.publish({
        ...(await journal.read(ATTEMPT_ID))!,
        inherited: {
          fromAttemptId: noteId(8),
          disposition: 'set-aside',
          snapshot: 'e'.repeat(40),
          tier: 'A',
          paths: [{ path: 'src/a.ts', sha256: 'b'.repeat(64) }],
        },
      });
      const continued = await startAgentAttempt(dependencies, {
        ...input,
        expected: { step, attempt: 1 },
        turn: { invocationId: INVOCATION_2, turnId: 'turn-2' },
      });
      expect(JSON.stringify(continued.context.notes)).toContain('A later note');
      expect(continued.context.restoredWork?.files).toEqual([{ path: 'src/a.ts' }]);
      expect(continued.context).toEqual(await briefed(INVOCATION_2));
    },
  );

  it('refuses retry of a legacy digest mismatch (including modified process context) and recovers via Continue on the same attempt and Session', async () => {
    const { dependencies, workflow, journal, state } = agentDependencies();
    await specificationWithTasks(workflow);
    const subject = task('api');
    (workflow.references as unknown as { readonly paths: Set<string> }).paths.add('src');
    const loaded = loadTask(workflow.catalogue, await workflow.store.read(SPEC), 'api');
    await editTask(workflow, {
      specId: SPEC,
      taskId: 'api',
      expectedRevision: loaded.manifest.revision,
      context: [{ kind: 'path', path: 'src', required: true }],
      actor: owner,
    });
    const entry = catalogue.workflow(catalogue.taskType('implementation')!.workflow)!.entryStep;
    const input = startInput({
      subject,
      actor: { ...writer, details: { ...writer.details, archetype: 'implementer' } },
      expected: { step: entry },
    });
    await startAgentAttempt(dependencies, input);
    const stored = (await journal.read(ATTEMPT_ID))!;
    // Simulate a legacy Turn bound before #414 (unverifiable digest when path references exist).
    await journal.publish({
      ...stored,
      turns: [{ ...stored.turns[0]!, contextDigest: '0'.repeat(64) }],
    });

    const turn = { subject, attemptId: ATTEMPT_ID, invocationId: INVOCATION_1 };
    // Neither an unverifiable legacy digest nor a modified process document is silently accepted.
    await expect(resumeAgentTurnContext(dependencies, turn)).rejects.toMatchObject({
      code: 'WORKFLOW_STATE_CONFLICT',
    });
    state.documentSha = 'd'.repeat(64);
    await expect(resumeAgentTurnContext(dependencies, turn)).rejects.toMatchObject({
      code: 'WORKFLOW_STATE_CONFLICT',
    });

    // Explicit recovery: Continue binds a new Turn on the same attempt and Session with current brief.
    const continued = await startAgentAttempt(dependencies, {
      ...input,
      expected: { step: entry, attempt: 1 },
      turn: { invocationId: INVOCATION_2, turnId: 'turn-2' },
    });
    expect(continued.kind).toBe('resumed');
    expect(continued.binding.attemptId).toBe(ATTEMPT_ID);
    expect((await readAgentAttempt(dependencies, ATTEMPT_ID))?.actor.details.sessionId).toBe(
      'session-a',
    );
    expect(
      (await resumeAgentTurnContext(dependencies, { ...turn, invocationId: INVOCATION_2 })).agent
        .taskContext?.digest,
    ).toBe(continued.context.agent.taskContext?.digest);
  });
});

describe('agent finish proposal', () => {
  it('is recorded without moving the Run, replayed, and replaced while not finalized', async () => {
    const { dependencies, workflow, journal } = agentDependencies();
    await startAgentAttempt(dependencies, startInput());

    const recorded = await proposeAgentFinish(dependencies, { turn: turnOf(), input: {} });
    expect(recorded).toMatchObject({
      kind: 'recorded',
      proposal: {
        transition: 'agreed',
        state: 'pending',
        invocationId: INVOCATION_1,
        actor: writer,
      },
    });
    expect(recorded.proposal.requestDigest).toMatch(/^[0-9a-f]{64}$/u);
    expect(await positionOf(workflow, specification)).toEqual({
      state: 'active',
      step: 'requirements',
      attempt: 1,
    });

    const replayed = await proposeAgentFinish(dependencies, { turn: turnOf(), input: {} });
    expect(replayed).toMatchObject({ kind: 'replayed', proposal: recorded.proposal });

    const replaced = await proposeAgentFinish(dependencies, {
      turn: turnOf(),
      input: { feedback: 'Scope agreed with the owner.' },
    });
    expect(replaced.kind).toBe('replaced');
    expect(replaced.proposal.requestDigest).not.toBe(recorded.proposal.requestDigest);

    // Once finalized, only the same proposal is answered; another one is stale.
    const stored = journal.journals.get(ATTEMPT_ID)!;
    journal.journals.set(ATTEMPT_ID, {
      ...stored,
      proposal: { ...stored.proposal!, state: 'finalized' },
    });
    await expect(
      proposeAgentFinish(dependencies, { turn: turnOf(), input: {} }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_ATTEMPT_MISMATCH' });
    expect(
      (
        await proposeAgentFinish(dependencies, {
          turn: turnOf(),
          input: { feedback: 'Scope agreed with the owner.' },
        })
      ).kind,
    ).toBe('replayed');
  });

  it.each<[string, Partial<AgentTurnIdentity>, Record<string, unknown>, string]>([
    ['an illegal result', {}, { result: 'pass' }, 'WORKFLOW_INPUT_INVALID'],
    [
      // Task decisions are judged with the owner's rules, then held for the owner (D17).
      'a Task decision the owner could not take either',
      {},
      { taskDecisions: [{ taskId: 'api', status: 'ready' }] },
      'WORKFLOW_INPUT_INVALID',
    ],
    ['another attempt', { attempt: 2 }, {}, 'WORKFLOW_ATTEMPT_MISMATCH'],
    ['a Turn that was replaced', { invocationId: INVOCATION_2 }, {}, 'WORKFLOW_ATTEMPT_MISMATCH'],
    [
      'another actor than the one of the attempt',
      { actor: { ...writer, details: { ...writer.details, model: 'other-model' } } },
      {},
      'WORKFLOW_ATTEMPT_MISMATCH',
    ],
  ])('refuses %s and records nothing', async (_name, turn, input, code) => {
    const { dependencies, workflow } = agentDependencies();
    await startAgentAttempt(dependencies, startInput());

    await expect(
      proposeAgentFinish(dependencies, { turn: turnOf(turn), input }),
    ).rejects.toMatchObject({ code });
    expect((await readAgentAttempt(dependencies, ATTEMPT_ID))?.proposal).toBeUndefined();
    expect(await positionOf(workflow, specification)).toEqual(ACTIVE_REQUIREMENTS);
  });

  it('keeps the pending proposal when a replacement is refused', async () => {
    const { dependencies, workflow } = agentDependencies();
    await startAgentAttempt(dependencies, startInput());
    const { proposal } = await proposeAgentFinish(dependencies, { turn: turnOf(), input: {} });

    await expect(
      proposeAgentFinish(dependencies, { turn: turnOf(), input: { result: 'pass' } }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_INPUT_INVALID' });
    expect((await readAgentAttempt(dependencies, ATTEMPT_ID))?.proposal).toEqual(proposal);
    expect(await positionOf(workflow, specification)).toEqual(ACTIVE_REQUIREMENTS);
  });

  it('judges the same input again after its finalize refused it', async () => {
    const { dependencies, journal } = agentDependencies();
    await startAgentAttempt(dependencies, startInput());
    const { proposal } = await proposeAgentFinish(dependencies, { turn: turnOf(), input: {} });
    journal.journals.set(ATTEMPT_ID, {
      ...journal.journals.get(ATTEMPT_ID)!,
      proposal: {
        ...proposal,
        state: 'refused',
        refusal: { code: 'WORKFLOW_GATE_UNSATISFIED', message: 'A gate changed.' },
      },
    });

    const again = await proposeAgentFinish(dependencies, { turn: turnOf(), input: {} });
    expect(again.kind).toBe('replaced');
    expect(again.proposal).toMatchObject({
      state: 'pending',
      requestDigest: proposal.requestDigest,
    });
    expect(again.proposal.refusal).toBeUndefined();
  });

  it('refuses a plain agent finish of an agent step execution attempt, but not the proposal', async () => {
    const { dependencies, workflow } = agentDependencies();
    await startAgentAttempt(dependencies, startInput());

    await expect(
      finishStep(workflow, {
        subject: specification,
        step: 'requirements',
        attempt: 1,
        input: {},
        actor: writer,
      }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_EXECUTOR_NOT_ALLOWED' });
    expect(await positionOf(workflow, specification)).toEqual(ACTIVE_REQUIREMENTS);
    expect((await proposeAgentFinish(dependencies, { turn: turnOf(), input: {} })).kind).toBe(
      'recorded',
    );
  });

  it('is refused while the Turn claim is not dispatched (a late callback)', async () => {
    const { dependencies, admitted, state } = agentDependencies();
    await startAgentAttempt(dependencies, startInput());
    state.claimDispatched = false;

    await expect(
      proposeAgentFinish(dependencies, { turn: turnOf(), input: {} }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_SPECIFICATION_BUSY' });
    expect(admitted.at(-1)).toEqual({ operationId: INVOCATION_1, form: 'turn' });
  });

  it('refuses an owner-authority transition in any agent finish, not only a proposal', async () => {
    const { workflow } = agentDependencies();
    await specificationWithDrafts(workflow);
    const reviewer = agent('codex', 'session-r', 'x');
    await startSpecification(workflow, reviewer);
    const before = await positionOf(workflow, specification);

    await expect(
      finishStep(workflow, {
        subject: specification,
        step: 'breakdown-review',
        attempt: 1,
        input: { result: 'pass' },
        actor: reviewer,
      }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_OWNER_DECISION_REQUIRED' });
    expect(await positionOf(workflow, specification)).toEqual(before);
  });

  it('records a transition with an owner-authority effect for the owner, not applying it', async () => {
    const { dependencies, workflow } = agentDependencies();
    await specificationWithDrafts(workflow);
    const reviewer: AgentActor = {
      class: 'agent',
      details: { archetype: 'reviewer', provider: 'codex', sessionId: 'session-r' },
    };
    await startAgentAttempt(
      dependencies,
      startInput({ actor: reviewer, expected: { step: 'breakdown-review' } }),
    );
    const turn = turnOf({ actor: reviewer, step: 'breakdown-review' });

    // Recorded as any proposal; its finalize holds it for the owner (`confirmation.test.ts`).
    expect(
      (await proposeAgentFinish(dependencies, { turn, input: { result: 'pass' } })).proposal
        .transition,
    ).toBe('approved');
    expect(await positionOf(workflow, specification)).toMatchObject({ state: 'active' });
    expect(
      (
        await proposeAgentFinish(dependencies, {
          turn,
          input: { result: 'fail', feedback: 'The screen Task has no acceptance.' },
        })
      ).proposal.transition,
    ).toBe('changes-requested');
  });
});

describe('Task drafts of an agent attempt (D11 point 7)', () => {
  const planner: AgentActor = {
    class: 'agent',
    details: { archetype: 'task-planner', provider: 'claude', sessionId: 'session-p' },
  };
  const draft = { specId: SPEC, taskId: 'api', title: 'API', type: 'implementation' };

  it('drafts and edits Tasks as the producing step, never a manual draft or another step', async () => {
    const { dependencies, workflow } = agentDependencies();
    for (let index = 0; index < 3; index += 1) {
      await work(workflow, specification);
    }

    const manual = await createTask(workflow, { ...draft, taskId: 'manual', actor: owner });
    await startAgentAttempt(
      dependencies,
      startInput({ actor: planner, expected: { step: 'breakdown' } }),
    );
    const created = await createTask(workflow, {
      ...draft,
      actor: planner,
      agentAttempt: { attemptId: ATTEMPT_ID },
    });

    expect(created.task.origin).toEqual({ kind: 'produced', step: 'breakdown', attempt: 1 });
    await expect(
      editTask(workflow, {
        specId: SPEC,
        taskId: 'api',
        expectedRevision: created.revision,
        title: 'API v2',
        actor: planner,
        agentAttempt: { attemptId: ATTEMPT_ID },
      }),
    ).resolves.toMatchObject({ task: { title: 'API v2' } });
    await expect(
      editTask(workflow, {
        specId: SPEC,
        taskId: 'manual',
        expectedRevision: manual.revision,
        title: 'Mine now',
        actor: planner,
        agentAttempt: { attemptId: ATTEMPT_ID },
      }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_EXECUTOR_NOT_ALLOWED' });
    // Another attempt id, another agent or no attempt at all is refused before anything is written.
    for (const input of [
      { actor: planner, agentAttempt: { attemptId: INVOCATION_2 } },
      { actor: writer, agentAttempt: { attemptId: ATTEMPT_ID } },
      { actor: planner },
    ]) {
      await expect(
        createTask(workflow, { ...draft, taskId: 'other', ...input }),
      ).rejects.toMatchObject({ code: 'WORKFLOW_EXECUTOR_NOT_ALLOWED' });
    }
  });

  it('refuses an agent draft in a step that does not produce Tasks', async () => {
    const { dependencies, workflow } = agentDependencies();
    await startAgentAttempt(dependencies, startInput());

    await expect(
      createTask(workflow, { ...draft, actor: writer, agentAttempt: { attemptId: ATTEMPT_ID } }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_EXECUTOR_NOT_ALLOWED' });
  });

  it('reworks the drafts of an earlier attempt after a review: edit, delete, their documents; never an approved Task', async () => {
    const { dependencies, workflow } = agentDependencies();
    await specificationWithDrafts(workflow);
    await work(workflow, specification, { result: 'fail', feedback: 'Split the API.' });
    const started = await startAgentAttempt(
      dependencies,
      startInput({ actor: planner, expected: { step: 'breakdown' } }),
    );
    // The brief's prior work: the review's feedback is the handoff, attempt 1 its own previous work.
    expect(started.context.handoff).toMatchObject({ feedback: 'Split the API.' });
    expect(started.context.previousAttempt).toMatchObject({
      step: 'breakdown',
      attempt: 1,
      actor: { class: 'agent', provider: 'claude' },
    });
    const turn = { actor: planner, agentAttempt: { attemptId: ATTEMPT_ID } };
    const revision = async (taskId: string) =>
      loadTask(workflow.catalogue, await workflow.store.read(SPEC), taskId).manifest.revision;

    // Attempt 2 reworks the attempt-1 drafts of its step.
    await expect(
      assertAgentDraftTask(workflow, { specId: SPEC, taskId: 'screen', ...turn }),
    ).resolves.toBeUndefined();
    await expect(
      editTask(workflow, {
        specId: SPEC,
        taskId: 'api',
        expectedRevision: await revision('api'),
        title: 'API, split',
        ...turn,
      }),
    ).resolves.toMatchObject({ task: { title: 'API, split' } });
    await expect(
      removeTask(workflow, {
        specId: SPEC,
        taskId: 'screen',
        expectedRevision: await revision('screen'),
        ...turn,
      }),
    ).resolves.toMatchObject({ subject: { taskId: 'screen' } });

    // An approved Task is not a draft any more: it is closed through the finish, never edited.
    await setTaskStatus(workflow, { specId: SPEC, taskId: 'api', status: 'ready', actor: owner });
    for (const write of [
      () => assertAgentDraftTask(workflow, { specId: SPEC, taskId: 'api', ...turn }),
      async () =>
        removeTask(workflow, {
          specId: SPEC,
          taskId: 'api',
          expectedRevision: await revision('api'),
          ...turn,
        }),
    ]) {
      await expect(write()).rejects.toMatchObject({
        code: 'WORKFLOW_EXECUTOR_NOT_ALLOWED',
        message: expect.stringMatching(/is ready, so leave it as it is.*task decision/) as unknown,
      });
    }
  });
});

describe('the Session a new agent attempt works in (ADR 0030)', () => {
  /** The requirements done by the spec writer in `session-a`: the Specification step is next. */
  async function afterRequirements() {
    const fixture = agentDependencies();
    await work(fixture.workflow, specification, {}, writer);

    return fixture;
  }

  const specificationStep = (
    session: NonNullable<StartAgentAttemptInput['launch']>['session'],
    actor: AgentActor = writer,
  ) =>
    startInput({
      actor,
      expected: { step: 'specification' },
      launch: { session },
    });

  it("continues the group's Session it offers, and records the continued launch", async () => {
    const { dependencies } = await afterRequirements();

    const started = await startAgentAttempt(
      dependencies,
      specificationStep({ kind: 'reuse', sessionId: 'session-a' }),
    );

    expect(started.binding.launch).toEqual({ session: 'reuse' });
  });

  it('starts a new Session the owner chose although the group offers one', async () => {
    const { dependencies } = await afterRequirements();
    const fresh: AgentActor = { ...writer, details: { ...writer.details, sessionId: 'session-n' } };

    const started = await startAgentAttempt(
      dependencies,
      specificationStep({ kind: 'fresh' }, fresh),
    );

    expect(started.binding.launch).toEqual({ session: 'fresh' });
  });

  it.each<[string, NonNullable<StartAgentAttemptInput['launch']>['session'], AgentActor]>([
    ['a Session the step does not offer', { kind: 'reuse', sessionId: 'session-x' }, writer],
    ['a "new" Session an attempt of the run worked in', { kind: 'fresh' }, writer],
    [
      'a continued Session with another agent',
      { kind: 'reuse', sessionId: 'session-a' },
      { ...writer, details: { ...writer.details, provider: 'codex' } },
    ],
    [
      'an actor in another Session than the one chosen',
      { kind: 'reuse', sessionId: 'session-a' },
      { ...writer, details: { ...writer.details, sessionId: 'session-b' } },
    ],
  ])('refuses %s before anything is written', async (_name, session, actor) => {
    const { dependencies, workflow, state } = await afterRequirements();
    const before = await workflow.store.read(SPEC);

    await expect(
      startAgentAttempt(dependencies, specificationStep(session, actor)),
    ).rejects.toMatchObject({ code: 'WORKFLOW_EXECUTOR_NOT_ALLOWED' });
    expect((await workflow.store.read(SPEC)).specification?.revision).toBe(
      before.specification?.revision,
    );
    expect(state.ownerChanges).toEqual([]);
  });

  it("refuses the author's Session to an own reviewer", async () => {
    const { dependencies, workflow } = agentDependencies();
    await specificationWithDrafts(workflow);
    const reviewer: AgentActor = {
      class: 'agent',
      details: { archetype: 'reviewer', provider: 'claude', sessionId: 'session-a' },
    };

    await expect(
      startAgentAttempt(
        dependencies,
        startInput({
          actor: reviewer,
          expected: { step: 'breakdown-review' },
          launch: { session: { kind: 'reuse', sessionId: 'session-a' } },
        }),
      ),
    ).rejects.toMatchObject({
      code: 'WORKFLOW_EXECUTOR_NOT_ALLOWED',
      message: expect.stringContaining('session policy') as string,
    });
  });
});
