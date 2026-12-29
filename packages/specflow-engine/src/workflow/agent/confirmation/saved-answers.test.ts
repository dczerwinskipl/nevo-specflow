import { beforeAll, describe, expect, it, vi } from 'vitest';

import { createDefaultDefinitionRegistry } from '../../../definitions/shipped-registry';
import { loadDefinitions } from '../../../specs/definitions/loader';
import { MemoryDefinitionSource } from '../../../specs/definitions/test-support';
import { documentChangeError } from '../../../specs/documents/changes/errors';
import { SpecificationError } from '../../../specs/model';
import { resolveExecutionCatalogue, type ExecutionCatalogue } from '../../definitions/catalogue';
import { inspectActions, withAttemptCommitWait } from '../../operations/actions';
import { finishStep } from '../../operations/finish';
import { inspectExecution } from '../../operations/inspect';
import {
  SPEC,
  claude,
  owner,
  positionOf,
  runToBreakdown,
  seedDefinitionFiles,
  specification,
  task,
  work,
} from '../../operations/operations.test-support';
import { editTask } from '../../operations/task-resource';
import {
  GitOperationInProgressError,
  SpecificationMissingError,
  TaskBusyError,
  WorkflowError,
} from '../../errors';
import type { AgentActor, WorkflowSubject } from '../../state/model';
import type { ExecutionSnapshot } from '../../state/store';
import type { EngineWriteFact } from '../boundary/attribution';
import { finalizeAgentAttempt } from '../finalize/finalize';
import { memoryAgentDependencies } from '../memory.test-support';
import { proposeAgentFinish } from '../proposal/propose';
import { startAgentAttempt } from '../start';
import { answersToCommit, assertAnswersApplied } from './answer';
import { confirmAgentResult, rejectAgentResult } from './confirmation';
import {
  ATTEMPT_ID,
  AWAITING,
  REQUEST_1,
  REQUEST_2,
  REVIEW,
  WORKSPACE,
  confirmShown,
  reviewAwaitingOwner,
  taskStatuses,
  type Fixture,
} from './confirmation.test-support';
import { applySavedAnswers, withdrawSavedAnswer } from './saved-answers';

/** Everything an agent works on while the owner answers. */
const working = async (answer: (fixture: Fixture) => Promise<unknown>) => {
  const fixture = await reviewAwaitingOwner();
  fixture.state.agentTurn = 'agent-turn';
  await answer(fixture);

  return fixture;
};

const confirmed = async (fixture: Fixture) =>
  confirmAgentResult(fixture.dependencies, await confirmShown(fixture));
const rejection = {
  ...REVIEW,
  actor: owner,
  requestId: REQUEST_1,
  feedback: 'Split the API Task.',
};
const rejected = (fixture: Fixture) => rejectAgentResult(fixture.dependencies, rejection);
const withdrawal = { ...REVIEW, actor: owner, requestId: REQUEST_1 };

type Dependencies = Fixture['dependencies'];

/** The result as the owner reads it: the position's answer, the actions and what waits for them. */
async function read({ workflow }: Dependencies, subject: WorkflowSubject = specification) {
  const { position, actions } = await inspectActions(workflow, subject);

  return {
    kind: position.kind,
    answer: position.kind === 'awaiting-confirmation' ? position.answer : undefined,
    actions,
    waiting: (await inspectExecution(workflow, SPEC)).attention.filter(
      (item) => item.reason === 'awaiting-confirmation',
    ),
  };
}

const outcomes = async (dependencies: Dependencies) =>
  (await applySavedAnswers(dependencies, WORKSPACE)).answers.map(({ outcome }) => outcome);

/** What the owner's answers did: each change of the run by its summary, and each commit asked for. */
function observe({ workflow, events }: Pick<Fixture, 'workflow' | 'events'>) {
  const [changes, before] = [workflow.store.applied.length, events.length];

  return () => ({
    changes: workflow.store.applied.slice(changes).map(({ summary }) => summary),
    commits: events
      .slice(before)
      .filter((event) => event === 'owner-post-action' || event === 'owner-commit'),
  });
}

const OF_REVIEW = `the result of step ${REVIEW.step} (attempt 1)`;

describe('an answer to a result while an agent works in the checkout', () => {
  it.each([
    {
      decision: 'confirm' as const,
      answer: confirmed,
      commit: 'owner-post-action',
      after: { state: 'active', step: 'implementation' },
      statuses: { api: 'ready', screen: 'ready' },
    },
    {
      decision: 'reject' as const,
      answer: rejected,
      commit: 'owner-commit',
      after: { state: 'ready', step: 'breakdown-review' },
      statuses: { api: 'draft', screen: 'draft' },
    },
  ])(
    'is saved, leaves "Waiting for you", and is applied and committed once ($decision)',
    async ({ decision, answer, commit, after, statuses }) => {
      const fixture = await reviewAwaitingOwner();
      const { dependencies, state, workflow } = fixture;
      expect((await read(dependencies)).waiting).toHaveLength(1);
      state.agentTurn = 'agent-turn';
      const written = observe(fixture);

      const saved = {
        state: 'saved',
        decision,
        requestId: REQUEST_1,
        waitsFor: 'agent-turn',
        ...(decision === 'reject' ? { feedback: rejection.feedback } : {}),
      };
      expect(await answer(fixture)).toMatchObject({ subject: specification, answer: saved });
      // Nothing of the Specification is written while the agent works.
      expect(written()).toEqual({ changes: [], commits: [] });
      expect(await positionOf(workflow, specification)).toEqual(AWAITING);
      expect(await taskStatuses(fixture)).toEqual({ api: 'draft', screen: 'draft' });

      const shown = await read(dependencies);
      expect(shown).toMatchObject({ kind: 'awaiting-confirmation', answer: saved, waiting: [] });
      expect(shown.actions).toMatchObject({
        withdrawAnswer: { step: REVIEW.step, attempt: 1, requestId: REQUEST_1 },
      });
      expect(shown.actions.confirm ?? shown.actions.reject).toBeUndefined();

      expect(await outcomes(dependencies)).toEqual([{ kind: 'waits', waitsFor: 'agent-turn' }]);
      state.agentTurn = undefined;
      expect((await read(dependencies)).answer).not.toHaveProperty('waitsFor');
      expect(await outcomes(dependencies)).toMatchObject([
        { kind: 'applied', postActions: [{ status: 'completed' }] },
      ]);
      expect(await positionOf(workflow, specification)).toMatchObject(after);
      expect(await taskStatuses(fixture)).toEqual(statuses);
      expect(await outcomes(dependencies)).toEqual([]);
      expect(written()).toEqual({ changes: [`${decision} ${OF_REVIEW}`], commits: [commit] });
      expect(fixture.journal.settled.has(ATTEMPT_ID)).toBe(true);
    },
  );

  it('is applied at once in a free checkout', async () => {
    const fixture = await reviewAwaitingOwner();

    expect(await confirmed(fixture)).toMatchObject({ transition: 'approved' });
    expect(await outcomes(fixture.dependencies)).toEqual([]);
  });

  it('is saved while the outcome of the Turn is unknown', async () => {
    const fixture = await reviewAwaitingOwner();
    fixture.state.agentTurn = 'agent-turn-unknown';

    expect(await rejected(fixture)).toMatchObject({ answer: { waitsFor: 'agent-turn-unknown' } });
    // Taking it back waits for nobody.
    expect((await read(fixture.dependencies)).actions).toHaveProperty('withdrawAnswer');
    await withdrawSavedAnswer(fixture.dependencies, withdrawal);
    expect((await read(fixture.dependencies)).answer).toBeUndefined();
  });

  it('is saved once for the same request; another answer needs the withdrawal of the first', async () => {
    const fixture = await working(rejected);
    const { dependencies } = fixture;

    expect(await rejected(fixture)).toMatchObject({ answer: { state: 'saved' }, replayed: true });
    const other = { ...(await confirmShown(fixture)), requestId: REQUEST_2 };
    await expect(confirmAgentResult(dependencies, other)).rejects.toMatchObject({
      code: 'WORKFLOW_ANSWER_SAVED',
    });
    await withdrawSavedAnswer(dependencies, withdrawal);
    expect(await confirmAgentResult(dependencies, other)).toMatchObject({
      answer: { decision: 'confirm', requestId: REQUEST_2 },
    });
    fixture.state.agentTurn = undefined;
    // The request of an applied answer still returns what was decided.
    await outcomes(dependencies);
    expect(await confirmAgentResult(dependencies, other)).toMatchObject({
      transition: 'approved',
      replayed: true,
    });
  });

  it('is refused at once when it could not be applied, and nothing is saved', async () => {
    const fixture = await reviewAwaitingOwner();
    fixture.state.agentTurn = 'agent-turn';

    await expect(
      confirmAgentResult(fixture.dependencies, {
        ...(await confirmShown(fixture)),
        confirmsDigest: '0'.repeat(64),
      }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_CONFIRMATION_CHANGED' });
    expect((await read(fixture.dependencies)).answer).toBeUndefined();
  });
});

describe('a stop of the host while a saved answer is applied', () => {
  it.each([
    {
      between: 'the change and the journal',
      stopped: (dependencies: Dependencies): Dependencies => ({
        ...dependencies,
        journal: {
          ...dependencies.journal,
          publish: () => Promise.reject(new Error('Stopped.')),
        },
      }),
    },
    {
      between: 'the journal and the commit',
      stopped: (dependencies: Dependencies): Dependencies => ({
        ...dependencies,
        workflow: {
          ...dependencies.workflow,
          postActions: { afterStepFinished: () => Promise.reject(new Error('Stopped.')) },
        },
      }),
    },
  ])('applies it once when it stopped between $between', async ({ stopped }) => {
    const fixture = await working(confirmed);
    const { dependencies, state } = fixture;
    state.agentTurn = undefined;
    const written = observe(fixture);

    expect(await outcomes(stopped(dependencies))).toEqual([{ kind: 'waits', waitsFor: 'busy' }]);
    // It still comes before the next agent.
    await expect(assertAnswersApplied(dependencies, WORKSPACE)).rejects.toMatchObject({
      code: 'WORKFLOW_ANSWER_SAVED',
    });
    expect(await outcomes(dependencies)).toMatchObject([{ kind: 'applied' }]);
    expect(written()).toEqual({
      changes: [`confirm ${OF_REVIEW}`],
      commits: ['owner-post-action'],
    });
    // The commit names the change that applied the answer, which the stopped run never did.
    expect(state.ownerPostActions[0]?.operationIds).toEqual([
      fixture.workflow.store.applied.at(-1)?.operationId,
    ]);
    await assertAnswersApplied(dependencies, WORKSPACE);
  });
});

describe('a refusal of the change that applies an answer', () => {
  /** Another operation holds what the change writes, for the first `times` tries. */
  async function refusedBy(error: Error, times = Number.POSITIVE_INFINITY) {
    const fixture = await working(confirmed);
    const { store } = fixture.workflow;
    const apply = store.apply.bind(store);
    const tried = vi.spyOn(store, 'apply');
    tried.mockImplementation((specId, change) =>
      tried.mock.calls.length <= times ? Promise.reject(error) : apply(specId, change),
    );
    fixture.state.agentTurn = undefined;

    return { ...fixture, tried };
  }

  it.each<[string, Error]>([
    [
      'too many document changes',
      documentChangeError('busy-queue-full', 'Too many document changes are waiting.'),
    ],
    ['a Create or Close', documentChangeError('busy-create-or-close', 'A Create holds it.')],
    ['an unavailable source', documentChangeError('source-unavailable', 'It cannot be read.')],
    [
      'a pending change of a document of its Task',
      new TaskBusyError('A change of the Task is not committed yet.', false),
    ],
  ])('keeps it saved, saying what held it: %s', async (_holds, error) => {
    const { dependencies, tried } = await refusedBy(error);

    for (let run = 0; run < 2; run += 1) {
      expect(await outcomes(dependencies)).toEqual([{ kind: 'waits', waitsFor: 'busy' }]);
    }

    const { answer, waiting } = await read(dependencies);
    expect(answer).toMatchObject({ state: 'saved', reason: { message: error.message } });
    expect(answer).not.toHaveProperty('waitsFor');
    expect(waiting).toEqual([]);
    // The next agent is refused with the same words.
    await expect(assertAnswersApplied(dependencies, WORKSPACE)).rejects.toMatchObject({
      code: 'WORKFLOW_ANSWER_SAVED',
      message: expect.stringContaining(error.message) as string,
    });

    tried.mockRestore();
    expect(await outcomes(dependencies)).toMatchObject([{ kind: 'applied' }]);
  });

  it.each([
    ['index-locked', 'saved'],
    ['git-unavailable', 'saved'],
    ['detached', 'needs-review'],
  ])('tells by what blocks the commit whether that passes (%s: %s)', async (blockedBy, state) => {
    const { dependencies } = await refusedBy(
      documentChangeError('commit-blocked', 'No commit right now.', { blockedBy }),
    );

    await outcomes(dependencies);

    expect((await read(dependencies)).answer).toMatchObject({
      state,
      reason: { code: 'COMMIT_BLOCKED', message: `No commit right now. (${blockedBy})` },
    });
  });

  it('waits for a document commit that runs, then applies it in the same run', async () => {
    const { dependencies, tried } = await refusedBy(
      documentChangeError('busy-commit-in-progress', 'These documents are being committed.'),
      1,
    );

    expect(await outcomes(dependencies)).toMatchObject([{ kind: 'applied' }]);
    expect(tried).toHaveBeenCalledTimes(2);
  });

  it('waits for commits a limited time only: it stays saved with the reason until the next try', async () => {
    const running = documentChangeError('busy-commit-in-progress', 'These are being committed.');
    const { dependencies, tried } = await refusedBy(running);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      tried.mockImplementationOnce(() => {
        vi.setSystemTime(Date.now() + 10_000);

        return Promise.reject(running);
      });

      expect(await outcomes(dependencies)).toEqual([{ kind: 'waits', waitsFor: 'busy' }]);
    } finally {
      vi.useRealTimers();
    }

    expect(tried).toHaveBeenCalledTimes(1);
    expect((await read(dependencies)).answer).toMatchObject({
      state: 'saved',
      reason: { code: 'SPEC_BUSY', message: running.message },
    });

    tried.mockRestore();
    expect(await outcomes(dependencies)).toMatchObject([{ kind: 'applied' }]);
  });

  it.each<[string, Error]>([
    ['SPEC_BUSY', documentChangeError('busy-held-limit', 'Recover it.')],
    ['SPEC_BUSY', documentChangeError('busy-recovery-required', 'Recover it.')],
    ['WORKFLOW_TASK_BUSY', new TaskBusyError('Its commit failed.', true)],
  ])('gives it back when only the owner clears it (%s)', async (code, error) => {
    const { dependencies } = await refusedBy(error);

    expect(await outcomes(dependencies)).toMatchObject([
      { kind: 'needs-review', reason: { code, message: error.message } },
    ]);
    expect((await read(dependencies)).waiting).toHaveLength(1);
  });

  it('is that of a merge which began since the answer was tried: it waits for it', async () => {
    const { dependencies, state, tried } = await refusedBy(new Error('Unused.'));
    tried.mockImplementation(() => {
      state.gitOperation = { operation: 'merge', mergeHead: 'a'.repeat(40) } as never;

      return Promise.reject(new WorkflowError('WORKFLOW_STATE_CORRUPT', 'The run has conflicts.'));
    });

    expect(await outcomes(dependencies)).toEqual([{ kind: 'waits', waitsFor: 'git-operation' }]);
    state.gitOperation = undefined;
    const { answer } = await read(dependencies);
    expect(answer).toMatchObject({ state: 'saved' });
    expect(answer).not.toHaveProperty('reason');
  });
});

describe('an answer while its workflow does not read back', () => {
  const unreadable = new WorkflowError(
    'WORKFLOW_STATE_CORRUPT',
    'execution-state.yaml has conflicts.',
  );

  /**
   * The decision is in the run, but the journal does not say so yet: the host failed to write it, and
   * from then on, when `alsoRun`, the run does not read back. `repair` ends both.
   */
  async function appliedUnrecorded({ alsoRun }: { readonly alsoRun: boolean }) {
    const fixture = await working(confirmed);
    const { dependencies, state, workflow } = fixture;
    state.agentTurn = undefined;
    const written = observe(fixture);
    const reads = vi.spyOn(workflow.store, 'read');
    const breakRun = () => reads.mockRejectedValue(unreadable);
    const publish = vi.spyOn(dependencies.journal, 'publish').mockImplementationOnce(() => {
      if (alsoRun) {
        breakRun();
      }

      return Promise.reject(new Error('The disk is full.'));
    });
    const first = await outcomes(dependencies);
    publish.mockRestore();

    return { ...fixture, written, first, breakRun, repair: () => reads.mockRestore() };
  }

  const answerIn = async ({ journal }: Pick<Fixture, 'journal'>) =>
    (await journal.read(ATTEMPT_ID))?.confirmation?.answer;

  const once = { changes: [`confirm ${OF_REVIEW}`], commits: ['owner-post-action'] };

  it.each([
    {
      holds: 'nothing says why',
      operation: undefined,
      code: 'WORKFLOW_STATE_CORRUPT',
      says: 'Repair it, then withdraw again.',
    },
    {
      holds: 'a merge is not finished',
      operation: { kind: 'merge', startedBy: 'git' } as const,
      code: 'WORKFLOW_GIT_OPERATION_IN_PROGRESS',
      says: 'a merge in this checkout is not finished. Finish or abort it, then try again.',
    },
  ])('is not withdrawn, and finished once it reads again: $holds', async (refusal) => {
    const fixture = await appliedUnrecorded({ alsoRun: false });
    const { dependencies, state, written, breakRun, repair } = fixture;
    breakRun();
    state.gitOperation = refusal.operation;

    const refused = await withdrawSavedAnswer(dependencies, withdrawal).catch(
      (error: unknown) => error,
    );

    expect(refused).toMatchObject({ code: refusal.code });
    expect(refused instanceof GitOperationInProgressError).toBe(refusal.operation !== undefined);
    const { message } = refused as Error;
    expect(message).toMatch(/^Nothing was withdrawn: /u);
    expect(message).toContain('your Confirm of the result of breakdown-review#1 was applied');
    expect(message).toContain('cannot be read (execution-state.yaml has conflicts)');
    expect(message).toContain(refusal.says);
    expect(await answerIn(fixture)).toMatchObject({ state: 'saved', requestId: REQUEST_1 });

    state.gitOperation = undefined;
    repair();
    // Now it tells: it was applied, so it is too late.
    await expect(withdrawSavedAnswer(dependencies, withdrawal)).rejects.toMatchObject({
      code: 'WORKFLOW_ATTEMPT_MISMATCH',
      decision: 'confirm',
    });
    expect(await outcomes(dependencies)).toMatchObject([{ kind: 'applied' }]);
    expect(await outcomes(dependencies)).toEqual([]);
    expect(written()).toEqual(once);
  });

  it('is not given back to the owner: it stays saved, saying why, until the run tells', async () => {
    const fixture = await appliedUnrecorded({ alsoRun: true });
    const { dependencies, first, written, repair } = fixture;

    expect(first).toEqual([{ kind: 'waits', waitsFor: 'busy' }]);
    expect(await outcomes(dependencies)).toEqual([{ kind: 'waits', waitsFor: 'busy' }]);
    expect(await answerIn(fixture)).toMatchObject({
      state: 'saved',
      reason: { code: 'WORKFLOW_STATE_CORRUPT', message: unreadable.message },
    });
    // No agent starts beside it, and the refusal says what does not read.
    await expect(assertAnswersApplied(dependencies, WORKSPACE)).rejects.toMatchObject({
      code: 'WORKFLOW_ANSWER_SAVED',
      message: expect.stringContaining(unreadable.message) as string,
    });

    repair();
    expect(await outcomes(dependencies)).toMatchObject([{ kind: 'applied' }]);
    expect(await outcomes(dependencies)).toEqual([]);
    expect(written()).toEqual(once);
    expect(await positionOf(fixture.workflow, specification)).toMatchObject({
      step: 'implementation',
    });
  });

  it('keeps the commit it still has to make', async () => {
    const fixture = await working(confirmed);
    const { dependencies, state, workflow } = fixture;
    state.agentTurn = undefined;
    const written = observe(fixture);
    // The host stopped before the commit.
    const { workflow: held } = dependencies;
    const stopped = {
      ...dependencies,
      workflow: {
        ...held,
        postActions: {
          ...held.postActions,
          afterStepFinished: () => Promise.reject(new Error('Stopped.')),
        },
      },
    };
    await outcomes(stopped);
    const reads = vi.spyOn(workflow.store, 'read').mockRejectedValue(unreadable);
    expect(await answerIn(fixture)).toMatchObject({ state: 'applied' });

    expect(await outcomes(dependencies)).toEqual([{ kind: 'waits', waitsFor: 'busy' }]);
    await expect(withdrawSavedAnswer(dependencies, withdrawal)).rejects.toMatchObject({
      code: 'WORKFLOW_STATE_CORRUPT',
      message: expect.stringMatching(/^Nothing was withdrawn: /u) as string,
    });
    expect(await answerIn(fixture)).toMatchObject({ state: 'applied' });

    reads.mockRestore();
    expect(await outcomes(dependencies)).toMatchObject([{ kind: 'applied' }]);
    expect(written()).toEqual(once);
  });

  it('goes back when its Specification is gone: nothing is left that could be applied', async () => {
    const { dependencies, state, workflow, ...fixture } = await working(confirmed);
    state.agentTurn = undefined;
    vi.spyOn(workflow.store, 'read').mockRejectedValue(
      new SpecificationError('SPEC_NOT_FOUND', 'It is not in this project.'),
    );

    expect(await outcomes(dependencies)).toMatchObject([
      { kind: 'needs-review', reason: { code: 'SPEC_NOT_FOUND' } },
    ]);
    expect(await answerIn(fixture)).toMatchObject({ state: 'needs-review' });
  });
});

describe('the commit of an applied answer that fails', () => {
  const failure = {
    action: 'commit-execution-state',
    status: 'failed',
    code: 'COMMIT_BLOCKED',
    message: 'Git is busy.',
  } as const;

  /** Git refuses the commit of the Confirm for the first `times` tries. */
  async function failing(times: number) {
    const fixture = await working(confirmed);
    fixture.state.agentTurn = undefined;
    const { workflow } = fixture.dependencies;
    const commit = vi.fn(() =>
      Promise.resolve(
        commit.mock.calls.length <= times
          ? [failure]
          : [{ action: failure.action, status: 'completed' as const }],
      ),
    );
    const dependencies: Dependencies = {
      ...fixture.dependencies,
      workflow: { ...workflow, postActions: { afterStepFinished: commit } },
    };
    const answer = async () => (await fixture.journal.read(ATTEMPT_ID))?.confirmation?.answer;

    return { ...fixture, dependencies, commit, answer };
  }

  it('is tried again, and only then kept with its reason; the change is made once', async () => {
    const fixture = await failing(2);
    const { dependencies, commit, answer, workflow, journal } = fixture;
    const changes = workflow.store.applied.length;
    const applied = (postAction: object) => [{ kind: 'applied', postActions: [postAction] }];

    // It may pass by itself (another program holds the index), so nothing is said yet.
    expect(await outcomes(dependencies)).toMatchObject(applied(failure));
    expect(await answer()).toMatchObject({ state: 'applied' });
    expect(await answer()).not.toHaveProperty('reason');

    expect(await outcomes(dependencies)).toMatchObject(applied(failure));
    const { code, message } = failure;
    expect(await answer()).toMatchObject({ state: 'applied', reason: { code, message } });
    // The start of an agent judges the uncommitted files itself.
    await assertAnswersApplied(dependencies, WORKSPACE);

    expect(await outcomes(dependencies)).toMatchObject(applied({ status: 'completed' }));
    expect(await outcomes(dependencies)).toEqual([]);
    expect(journal.settled.has(ATTEMPT_ID)).toBe(true);
    expect(commit).toHaveBeenCalledTimes(3);
    expect(workflow.store.applied).toHaveLength(changes + 1);
  });

  /** What the answer wrote is uncommitted (or, when not `own`, what another operation wrote). */
  async function leaveUncommitted(
    { state, answer }: Awaited<ReturnType<typeof failing>>,
    { own = true, ...write }: Partial<EngineWriteFact> & { readonly own?: boolean } = {},
  ) {
    const operationId = own ? (await answer())!.operationId : 'another-operation';
    const sha256 = 'a'.repeat(64);
    state.attribution = {
      paths: [
        {
          path: 'tasks/index.yaml',
          sha256,
          added: false,
          area: { kind: 'specification', registered: true },
          engine: [
            {
              sha256,
              source: 'ledger',
              operationIds: [operationId],
              operationCount: 1,
              executions: [],
              latest: true,
              ...write,
            },
          ],
        },
      ],
      incomplete: false,
    };
  }

  /** The commit is made without files of the plan, as `commit-execution-state` reports it. */
  const leftOut = {
    action: failure.action,
    status: 'completed',
    held: { edited: [], paths: ['tasks/index.yaml'], shared: ['tasks/index.yaml'] },
  } as const;

  it('is told at once when it left files of the answer out, until they are committed', async () => {
    const fixture = await failing(0);
    const { dependencies, commit, answer, journal } = fixture;
    commit.mockResolvedValue([leftOut] as never);
    await leaveUncommitted(fixture);

    const held = {
      code: 'COMMIT_HELD',
      message: expect.stringContaining('tasks/index.yaml') as string,
    };
    expect(await outcomes(dependencies)).toMatchObject([{ kind: 'applied', uncommitted: held }]);
    expect(await answer()).toMatchObject({ state: 'applied', reason: held });
    // The start of an agent judges the uncommitted files itself.
    await assertAnswersApplied(dependencies, WORKSPACE);

    // Somebody committed them: only what is not of the answer is still left out.
    await leaveUncommitted(fixture, { own: false });
    expect(await outcomes(dependencies)).toEqual([{ kind: 'applied', postActions: [leftOut] }]);
    expect(journal.settled.has(ATTEMPT_ID)).toBe(true);
  });

  it('is done when it left out only what somebody else wrote', async () => {
    const fixture = await failing(0);
    const { dependencies, commit, journal } = fixture;
    commit.mockResolvedValue([leftOut] as never);
    await leaveUncommitted(fixture, { own: false });

    expect(await outcomes(dependencies)).toEqual([{ kind: 'applied', postActions: [leftOut] }]);
    expect(journal.settled.has(ATTEMPT_ID)).toBe(true);
  });

  it.each([
    { error: Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' }), says: 'EBUSY' },
    {
      error: new SpecificationError(
        'SPEC_CONFLICT',
        'Workspace registry changed during discovery.',
      ),
      says: 'registry changed',
    },
  ])('is kept with its reason when asking for it goes wrong: $says', async ({ error, says }) => {
    const fixture = await failing(1);
    const { dependencies, commit, answer, state } = fixture;
    await outcomes(dependencies);
    await leaveUncommitted(fixture);

    commit.mockRejectedValueOnce(error);
    const message = expect.stringContaining(says) as string;
    expect(await outcomes(dependencies)).toMatchObject([{ kind: 'failed', reason: { message } }]);
    expect(await answer()).toMatchObject({ state: 'applied', reason: { message } });

    commit.mockRejectedValueOnce(error);
    // Committed in a terminal meanwhile: nothing is left to say or to try.
    state.attribution = { paths: [], incomplete: false };
    await outcomes(dependencies);
    expect(await answer()).toBeUndefined();
  });

  describe('with automatic commits', () => {
    const byQueue = {
      action: failure.action,
      status: 'skipped',
      reason: 'auto-commit-on',
    } as const;
    const pending = { source: 'journal', change: 'pending' } as const;

    async function queued() {
      const fixture = await failing(0);
      fixture.commit.mockResolvedValue([byQueue] as never);
      await leaveUncommitted(fixture, pending);
      const { dependencies, answer } = fixture;
      expect(await outcomes(dependencies)).toMatchObject([
        { kind: 'applied', uncommitted: { code: 'COMMIT_QUEUED' } },
      ]);
      expect(await answer()).toMatchObject({ state: 'applied', reason: { code: 'COMMIT_QUEUED' } });
      expect(answersToCommit([(await fixture.journal.read(ATTEMPT_ID))!], SPEC)).toEqual([]);
      // The queue has it: no agent waits for it.
      await assertAnswersApplied(dependencies, WORKSPACE);

      return fixture;
    }

    it('is done once the queue made it', async () => {
      const { dependencies, state, journal } = await queued();
      state.attribution = { paths: [], incomplete: false };

      expect(await outcomes(dependencies)).toEqual([{ kind: 'applied', postActions: [byQueue] }]);
      expect(journal.settled.has(ATTEMPT_ID)).toBe(true);
    });

    it('is told while Git keeps refusing it', async () => {
      const fixture = await queued();
      const { dependencies, journal } = fixture;
      await leaveUncommitted(fixture, { ...pending, refusals: 5 });

      expect(await outcomes(dependencies)).toMatchObject([
        { uncommitted: { code: 'COMMIT_BLOCKED' } },
      ]);
      expect(answersToCommit([(await journal.read(ATTEMPT_ID))!], SPEC)).toMatchObject([
        { confirmation: { answer: { reason: { code: 'COMMIT_BLOCKED' } } } },
      ]);
    });

    it('is told when they were turned on after its first refusal: the queue does not take it', async () => {
      const fixture = await failing(1);
      const { dependencies, commit, answer } = fixture;
      await outcomes(dependencies);
      expect(await answer()).not.toHaveProperty('reason');
      commit.mockResolvedValue([byQueue] as never);
      await leaveUncommitted(fixture);

      expect(await outcomes(dependencies)).toMatchObject([
        { kind: 'applied', uncommitted: { code: 'COMMIT_BLOCKED' } },
      ]);
      expect(await answer()).toMatchObject({
        state: 'applied',
        reason: { code: 'COMMIT_BLOCKED' },
      });
    });

    it('is left to the queue, which says so itself, once it failed for good', async () => {
      const fixture = await queued();
      const { dependencies, answer } = fixture;
      await leaveUncommitted(fixture, { source: 'journal', change: 'failed', refusals: 5 });

      expect(await outcomes(dependencies)).toEqual([{ kind: 'applied', postActions: [byQueue] }]);
      expect(await answer()).toBeUndefined();
    });
  });

  it('is given up when its Specification is gone', async () => {
    const fixture = await failing(1);
    const { dependencies, answer, workflow } = fixture;
    await outcomes(dependencies);
    await leaveUncommitted(fixture);
    const reads = vi
      .spyOn(workflow.store, 'read')
      .mockRejectedValue(new SpecificationMissingError('It is not in this checkout.'));

    // Its journal still says how the owner decided.
    await expect(withdrawSavedAnswer(dependencies, withdrawal)).rejects.toMatchObject({
      code: 'WORKFLOW_ATTEMPT_MISMATCH',
      decision: 'confirm',
    });
    await outcomes(dependencies);
    expect(await answer()).toBeUndefined();
    reads.mockRestore();
  });

  describe('once its change was undone in Git', () => {
    /** The run reads as it was before the answer was applied. */
    async function undone() {
      const fixture = await working(confirmed);
      const { dependencies, state, workflow } = fixture;
      const before = await workflow.store.read(SPEC);
      state.agentTurn = undefined;
      const postActions = { afterStepFinished: () => Promise.resolve([failure]) };
      const refusing = { ...dependencies, workflow: { ...dependencies.workflow, postActions } };
      await outcomes(refusing);
      const reads = vi.spyOn(workflow.store, 'read').mockResolvedValue(before);

      return { ...fixture, dependencies: refusing, reads, written: observe(fixture) };
    }

    it('is removed and not applied again', async () => {
      const { dependencies, journal, written } = await undone();

      expect(await outcomes(dependencies)).toEqual([{ kind: 'withdrawn' }]);
      expect(await outcomes(dependencies)).toEqual([]);
      expect(written()).toEqual({ changes: [], commits: [] });
      expect((await journal.read(ATTEMPT_ID))?.confirmation).not.toHaveProperty('answer');
    });

    it('is kept while the run does not read, or an agent took the checkout meanwhile', async () => {
      const { dependencies, state, journal, reads, written } = await undone();
      reads.mockRejectedValueOnce(new WorkflowError('WORKFLOW_STATE_CORRUPT', 'It has conflicts.'));
      reads.mockRejectedValueOnce(new WorkflowError('WORKFLOW_STATE_CORRUPT', 'It has conflicts.'));
      expect(await outcomes(dependencies)).toEqual([{ kind: 'waits', waitsFor: 'busy' }]);

      const { answerWait } = dependencies;
      const wait = vi.fn(answerWait).mockImplementationOnce(async (place) => {
        const before = await answerWait(place);
        state.agentTurn = 'agent-turn';

        return before;
      });
      expect(await outcomes({ ...dependencies, answerWait: wait })).toEqual([
        { kind: 'waits', waitsFor: 'agent-turn' },
      ]);
      expect((await journal.read(ATTEMPT_ID))?.confirmation?.answer).toMatchObject({
        state: 'applied',
      });
      expect(written()).toEqual({ changes: [], commits: [] });
    });

    it('is removed by its withdrawal', async () => {
      const { dependencies, journal } = await undone();

      expect(await withdrawSavedAnswer(dependencies, withdrawal)).toMatchObject({
        answer: { decision: 'confirm' },
      });
      expect((await journal.read(ATTEMPT_ID))?.confirmation).not.toHaveProperty('answer');
      expect(await outcomes(dependencies)).toEqual([]);
    });
  });

  it('is too late to withdraw', async () => {
    const { dependencies } = await failing(1);
    await outcomes(dependencies);

    await expect(withdrawSavedAnswer(dependencies, withdrawal)).rejects.toMatchObject({
      code: 'WORKFLOW_ATTEMPT_MISMATCH',
      decision: 'confirm',
    });
  });
});

describe('the withdrawal of a saved answer', () => {
  it('gives the result and the answer back, also when it is asked for twice', async () => {
    const fixture = await working(rejected);
    const { dependencies } = fixture;

    // What was taken back is returned once: nothing keeps it.
    for (const answer of [{ decision: 'reject', feedback: rejection.feedback }, undefined]) {
      expect(await withdrawSavedAnswer(dependencies, withdrawal)).toEqual({
        subject: specification,
        withdrawnAt: expect.any(String) as string,
        ...(answer ? { answer } : {}),
      });
    }

    const shown = await read(dependencies);
    expect(shown.answer).toBeUndefined();
    expect(shown.waiting).toHaveLength(1);
    fixture.state.agentTurn = undefined;
    expect(await outcomes(dependencies)).toEqual([]);
    expect(await positionOf(fixture.workflow, specification)).toEqual(AWAITING);
  });

  it('is too late once an answer was applied, and says how the result was decided', async () => {
    const fixture = await working(rejected);
    fixture.state.agentTurn = undefined;
    await outcomes(fixture.dependencies);

    await expect(withdrawSavedAnswer(fixture.dependencies, withdrawal)).rejects.toMatchObject({
      code: 'WORKFLOW_ATTEMPT_MISMATCH',
      decision: 'reject',
      message: 'Nothing was withdrawn: the result of breakdown-review#1 is rejected already.',
    });
  });

  it('never takes back, or claims to, another answer than the one it names', async () => {
    const fixture = await working(rejected);
    const { dependencies, state } = fixture;
    await withdrawSavedAnswer(dependencies, withdrawal);
    await confirmAgentResult(dependencies, {
      ...(await confirmShown(fixture)),
      requestId: REQUEST_2,
    });

    // The first answer, withdrawn before, and by its id nothing tells it from one never given.
    await expect(withdrawSavedAnswer(dependencies, withdrawal)).rejects.toMatchObject({
      code: 'WORKFLOW_ANSWER_SAVED',
      message: expect.stringContaining('(Confirm), not the one you named') as string,
    });
    state.agentTurn = undefined;
    expect(await outcomes(dependencies)).toMatchObject([{ kind: 'applied' }]);
    await expect(withdrawSavedAnswer(dependencies, withdrawal)).rejects.toMatchObject({
      code: 'WORKFLOW_ATTEMPT_MISMATCH',
      message: expect.stringMatching(
        /^Nothing was withdrawn: .* is confirmed already\.$/u,
      ) as string,
    });
  });

  it('claims nothing while a record that may hold the answer does not read', async () => {
    const fixture = await reviewAwaitingOwner();
    fixture.journal.unreadable.add(ATTEMPT_ID);

    await expect(withdrawSavedAnswer(fixture.dependencies, withdrawal)).rejects.toMatchObject({
      code: 'WORKFLOW_STATE_CORRUPT',
      message: expect.stringContaining(`${ATTEMPT_ID}.json`) as string,
    });
  });

  it.each(['apply first', 'withdraw first'])(
    'lets exactly one of the two win: %s',
    async (order) => {
      const fixture = await working(confirmed);
      const { dependencies, state, workflow } = fixture;
      state.agentTurn = undefined;
      const written = observe(fixture);
      const apply = () => outcomes(dependencies);
      const withdraw = () =>
        withdrawSavedAnswer(dependencies, withdrawal).then(
          () => 'withdrawn',
          () => 'too late',
        );
      const both =
        order === 'apply first'
          ? await Promise.all([apply(), withdraw()])
          : (await Promise.all([withdraw(), apply()])).toReversed();

      const position = await positionOf(workflow, specification);
      expect(both[1]).toBe(position?.state === 'awaiting-confirmation' ? 'withdrawn' : 'too late');
      expect(written().changes).toHaveLength(both[1] === 'withdrawn' ? 0 : 1);
    },
  );
});

describe('a saved answer that cannot be applied', () => {
  it('goes back to the owner with the reason, holds no agent, and can be given again', async () => {
    const fixture = await working(confirmed);
    const { dependencies, state } = fixture;
    // The working agent changed a draft the Confirm would approve.
    fixture.workflow.references.taskDocuments.set('screen', [
      { path: 'task.md', revision: 'b'.repeat(64) },
    ]);
    state.agentTurn = undefined;
    const written = observe(fixture);

    const reason = { code: 'WORKFLOW_CONFIRMATION_CHANGED' };
    expect(await outcomes(dependencies)).toMatchObject([{ kind: 'needs-review', reason }]);
    expect(written()).toEqual({ changes: [], commits: [] });
    const shown = await read(dependencies);
    expect(shown.answer).toMatchObject({ state: 'needs-review', decision: 'confirm', reason });
    expect(shown.waiting).toEqual([
      expect.objectContaining({
        answer: 'needs-review',
        message: expect.stringContaining('was not applied') as string,
      }),
    ]);
    expect(shown.actions).toMatchObject({ confirm: {}, reject: {} });
    expect(shown.actions).not.toHaveProperty('withdrawAnswer');
    await assertAnswersApplied(dependencies, WORKSPACE);
    expect(await outcomes(dependencies)).toEqual([]);

    // Answered again while the next agent works: a new saved answer, applied after it.
    state.agentTurn = 'agent-turn';
    const again = { ...(await confirmShown(fixture)), requestId: REQUEST_2 };
    expect(await confirmAgentResult(dependencies, again)).toMatchObject({
      answer: { state: 'saved', requestId: REQUEST_2 },
    });
    state.agentTurn = undefined;
    expect(await outcomes(dependencies)).toMatchObject([{ kind: 'applied' }]);
    expect(await taskStatuses(fixture)).toEqual({ api: 'ready', screen: 'ready' });
  });

  it('is answered again in a free checkout', async () => {
    const fixture = await working(confirmed);
    fixture.workflow.references.taskDocuments.set('screen', [
      { path: 'task.md', revision: 'b'.repeat(64) },
    ]);
    fixture.state.agentTurn = undefined;
    await outcomes(fixture.dependencies);

    expect(
      await rejectAgentResult(fixture.dependencies, { ...rejection, requestId: REQUEST_2 }),
    ).toMatchObject({ position: { state: 'ready', step: 'breakdown-review' } });
    expect(fixture.journal.settled.get(ATTEMPT_ID)?.confirmation).toEqual({
      state: 'rejected',
      operationIds: expect.any(Array) as string[],
    });
  });
});

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** Tasks `a` and `b`, whose agents' results wait for the owner; `c` has not started. */
async function twoResults(catalogue: ExecutionCatalogue) {
  const fixture = memoryAgentDependencies(catalogue, ATTEMPT_ID);
  const { workflow, claims, state } = fixture;
  await runToBreakdown(workflow);
  await finishStep(workflow, {
    subject: specification,
    step: 'breakdown',
    attempt: 1,
    input: {
      tasks: ['a', 'b', 'c'].map((id) => ({ id, title: id, type: 'implementation' })),
    },
    actor: claude,
  });
  await work(workflow, specification, { result: 'pass' }, owner);

  const actor = (n: number): AgentActor => ({
    class: 'agent',
    details: { archetype: 'implementer', provider: 'codex', sessionId: `session-${n}` },
  });
  const start = async (taskId: string, n: number) => {
    claims.set(uuid(n + 10), { phase: 'dispatched' });
    state.claimDispatched = true;

    return startAgentAttempt(
      { ...fixture.dependencies, newId: () => uuid(n) },
      {
        subject: task(taskId),
        archetype: 'feature',
        actor: actor(n),
        expected: { step: 'implement' },
        workspaceId: WORKSPACE,
        turn: { invocationId: uuid(n + 10), turnId: `turn-${n}` },
      },
    );
  };

  const finish = async (taskId: string, n: number) => {
    await start(taskId, n);
    const invocationId = uuid(n + 10);
    await proposeAgentFinish(fixture.dependencies, {
      turn: {
        attemptId: uuid(n),
        invocationId,
        actor: actor(n),
        subject: task(taskId),
        step: 'implement',
        attempt: 1,
      },
      input: {},
    });
    state.claimDispatched = false;
    await finalizeAgentAttempt(fixture.dependencies, {
      attemptId: uuid(n),
      intent: { operationId: invocationId, ownerId: `session-${n}`, binding: 'c'.repeat(64) },
      receipt: { invocationId, process: 'stopped', outcome: 'completed' },
    });
  };

  await finish('a', 1);
  await finish('b', 2);
  fixture.events.length = 0;

  const answer = async (taskId: string, n: number, decision: 'confirm' | 'reject') => {
    const subject = task(taskId);
    const given = { subject, step: 'implement', attempt: 1, actor: owner, requestId: uuid(n + 20) };
    const { position } = await inspectActions(fixture.dependencies.workflow, subject);
    if (position.kind !== 'awaiting-confirmation') {
      throw new Error(`Nothing awaits the owner (${position.kind}).`);
    }

    return decision === 'confirm'
      ? confirmAgentResult(fixture.dependencies, {
          ...given,
          confirmsDigest: position.confirmsDigest,
        })
      : rejectAgentResult(fixture.dependencies, { ...given, feedback: 'Not yet.' });
  };

  return { ...fixture, answer, start };
}

describe('several results in one checkout', () => {
  let catalogue: ExecutionCatalogue;

  beforeAll(async () => {
    const files = await seedDefinitionFiles();
    files['workflow/task-standard.yaml'] = (files['workflow/task-standard.yaml'] ?? '').replace(
      '        to: { step: review }\n        continuation: auto\n',
      '        to: { step: review }\n        continuation: auto\n        confirmation: owner\n',
    );
    catalogue = resolveExecutionCatalogue(
      await loadDefinitions(new MemoryDefinitionSource(files), createDefaultDefinitionRegistry()),
    );
  });

  it('applies the answers in the order they were given, and no agent starts before them', async () => {
    const fixture = await twoResults(catalogue);
    const { dependencies, state, workflow, answer, start, journal } = fixture;
    state.agentTurn = 'agent-turn';
    await answer('b', 2, 'reject');
    await answer('a', 1, 'confirm');
    state.agentTurn = undefined;
    // Another Task changed meanwhile: neither answer is about it.
    const { task: other } = await inspectActions(workflow, task('c'));
    await editTask(workflow, {
      specId: SPEC,
      taskId: 'c',
      expectedRevision: other?.revision ?? '',
      title: 'C, renamed',
      actor: owner,
    });

    await expect(start('c', 3)).rejects.toMatchObject({ code: 'WORKFLOW_ANSWER_SAVED' });
    expect(journal.journals.has(uuid(3))).toBe(false);
    expect(await positionOf(workflow, task('c'))).toBeUndefined();

    const written = observe(fixture);
    expect((await applySavedAnswers(dependencies)).answers).toMatchObject([
      { subject: task('b'), decision: 'reject', outcome: { kind: 'applied' } },
      { subject: task('a'), decision: 'confirm', outcome: { kind: 'applied' } },
    ]);
    expect(written()).toEqual({
      changes: [
        'reject the result of step implement of task b (attempt 1)',
        'confirm the result of step implement of task a (attempt 1)',
      ],
      commits: ['owner-commit', 'owner-post-action'],
    });
    expect(await positionOf(workflow, task('a'))).toEqual({ state: 'ready', step: 'review' });
    expect(await positionOf(workflow, task('b'))).toEqual({ state: 'ready', step: 'implement' });
    await start('c', 3);
  });

  it('applies the answer of one checkout while a commit holds up another one', async () => {
    const { dependencies, state, answer, journal, workflow } = await twoResults(catalogue);
    state.agentTurn = 'agent-turn';
    await answer('a', 1, 'reject');
    await answer('b', 2, 'reject');
    state.agentTurn = undefined;
    const other = uuid(99);
    await journal.publish({ ...(await journal.read(uuid(2)))!, workspaceId: other });

    const refused = Promise.withResolvers<void>();
    let committing = true;
    const apply = workflow.store.apply.bind(workflow.store);
    vi.spyOn(workflow.store, 'apply').mockImplementation((specId, change) => {
      if (!committing || !change.summary?.includes('task a')) {
        return apply(specId, change);
      }

      refused.resolve();

      return Promise.reject(documentChangeError('busy-commit-in-progress', 'It is committed.'));
    });
    // One run over both, and nobody asks for the second one again.
    let ended = false;
    const everything = applySavedAnswers(dependencies).finally(() => (ended = true));
    await refused.promise;
    await vi.waitFor(async () =>
      expect(await positionOf(workflow, task('b'))).toEqual({ state: 'ready', step: 'implement' }),
    );

    expect(ended).toBe(false);
    expect(await positionOf(workflow, task('a'))).toMatchObject({ state: 'awaiting-confirmation' });

    committing = false;
    expect((await everything).answers).toMatchObject([
      { subject: task('a'), outcome: { kind: 'applied' } },
      { subject: task('b'), outcome: { kind: 'applied' } },
    ]);
  });

  it('keeps what became of the others when the run of one checkout fails', async () => {
    const { dependencies, state, answer, journal } = await twoResults(catalogue);
    state.agentTurn = 'agent-turn';
    await answer('a', 1, 'reject');
    await answer('b', 2, 'reject');
    state.agentTurn = undefined;
    await journal.publish({ ...(await journal.read(uuid(2)))!, workspaceId: uuid(99) });
    const listActive = dependencies.journal.listActive.bind(dependencies.journal);
    vi.spyOn(dependencies.journal, 'listActive')
      .mockImplementationOnce(listActive)
      .mockRejectedValueOnce(new Error('The folder does not read.'));

    expect((await applySavedAnswers(dependencies)).answers).toMatchObject([
      {
        subject: task('a'),
        outcome: { kind: 'failed', reason: { message: 'The folder does not read.' } },
      },
      { subject: task('b'), outcome: { kind: 'applied' } },
    ]);
    // Nothing of it is lost: the next run applies it.
    expect((await applySavedAnswers(dependencies)).answers).toMatchObject([
      { subject: task('a'), outcome: { kind: 'applied' } },
    ]);
  });

  describe('while its Task is not usable in the checkout', () => {
    /** The answer to the result of `a` is saved; from then on the snapshot is what `change` makes of it. */
    async function savedThen(change: (snapshot: ExecutionSnapshot) => ExecutionSnapshot) {
      const fixture = await twoResults(catalogue);
      const { state, workflow, dependencies } = fixture;
      state.agentTurn = 'agent-turn';
      await fixture.answer('a', 1, 'reject');
      state.agentTurn = undefined;
      const read = workflow.store.read.bind(workflow.store);
      vi.spyOn(workflow.store, 'read').mockImplementation(async (specId) =>
        change(await read(specId)),
      );
      const withdraw = () =>
        withdrawSavedAnswer(dependencies, {
          subject: task('a'),
          step: 'implement',
          attempt: 1,
          actor: owner,
          requestId: uuid(21),
        });

      return { ...fixture, withdraw };
    }

    const without = <T extends { readonly value: object }>(entries: readonly T[], key: string) =>
      entries.filter(({ value }) => (value as Record<string, unknown>)[key] !== 'a');
    const returned = { answer: { decision: 'reject', feedback: 'Not yet.' } };

    it.each([
      {
        lacks: 'its Task',
        change: (snapshot: ExecutionSnapshot): ExecutionSnapshot => ({
          ...snapshot,
          manifests: without(snapshot.manifests, 'id'),
          runs: without(snapshot.runs, 'taskId'),
        }),
      },
      {
        lacks: 'the run of its Task',
        change: (snapshot: ExecutionSnapshot): ExecutionSnapshot => ({
          ...snapshot,
          runs: without(snapshot.runs, 'taskId'),
        }),
      },
      {
        lacks: 'the manifest of its Task, whose run says that the result waits',
        change: (snapshot: ExecutionSnapshot): ExecutionSnapshot => ({
          ...snapshot,
          manifests: without(snapshot.manifests, 'id'),
          issues: [{ kind: 'broken', taskId: 'a', reason: 'unregistered-run' }],
        }),
      },
    ])('goes back to the owner when the checkout lacks $lacks', async ({ change }) => {
      const { dependencies, withdraw } = await savedThen(change);

      expect(await outcomes(dependencies)).toMatchObject([{ kind: 'needs-review' }]);
      await assertAnswersApplied(dependencies, WORKSPACE);
      expect(await withdraw()).toMatchObject(returned);
    });

    it('stays saved while the run does not follow from its history', async () => {
      const { dependencies, withdraw } = await savedThen((snapshot) => ({
        ...snapshot,
        runs: snapshot.runs.map((entry) =>
          entry.value.taskId === 'a'
            ? { ...entry, value: { ...entry.value, run: { ...entry.value.run, attempts: [] } } }
            : entry,
        ),
      }));

      expect(await outcomes(dependencies)).toEqual([{ kind: 'waits', waitsFor: 'busy' }]);
      await expect(withdraw()).rejects.toMatchObject({ code: 'WORKFLOW_STATE_CORRUPT' });
    });
  });

  it('applies the others when one cannot be applied', async () => {
    const { dependencies, state, answer, journal } = await twoResults(catalogue);
    state.agentTurn = 'agent-turn';
    await answer('a', 1, 'confirm');
    await answer('b', 2, 'confirm');
    state.agentTurn = undefined;
    // What `a` would confirm is not what the owner was shown.
    const first = (await journal.read(uuid(1)))!;
    await journal.publish({
      ...first,
      confirmation: {
        state: 'pending',
        answer: { ...first.confirmation!.answer!, confirmsDigest: 'f'.repeat(64) },
      },
    });

    expect(await outcomes(dependencies)).toMatchObject([
      { kind: 'needs-review' },
      { kind: 'applied' },
    ]);
  });

  it('starts no agent beside a record that cannot be read: it may hold an answer', async () => {
    const { dependencies, journal } = await twoResults(catalogue);
    journal.unreadable.add(uuid(9));

    expect(await applySavedAnswers(dependencies, WORKSPACE)).toMatchObject({
      answers: [],
      unreadable: [uuid(9)],
    });
    await expect(assertAnswersApplied(dependencies, WORKSPACE)).rejects.toMatchObject({
      code: 'WORKFLOW_STATE_CORRUPT',
      message: expect.stringContaining(
        `${uuid(9)}.json in .nevo/local/state/engine/operations/agent-attempt`,
      ) as string,
    });
    [4, 5, 6, 7].forEach((n) => journal.unreadable.add(uuid(n)));
    await expect(assertAnswersApplied(dependencies, WORKSPACE)).rejects.toThrow('and 2 more in');
  });

  it('waits for the commit of another attempt and for a Git operation, holding nobody', async () => {
    const { dependencies, state, answer, journal } = await twoResults(catalogue);
    state.agentTurn = 'agent-turn';
    await answer('a', 1, 'confirm');
    state.agentTurn = undefined;

    state.gitOperation = { operation: 'merge', mergeHead: 'a'.repeat(40) } as never;
    expect(await outcomes(dependencies)).toEqual([{ kind: 'waits', waitsFor: 'git-operation' }]);
    // What ends the wait has to be able to run, so the answer does not refuse it.
    await assertAnswersApplied(dependencies, WORKSPACE);
    state.gitOperation = undefined;

    const other = (await journal.read(uuid(2)))!;
    const [record, ...rest] = other.postActions!;
    await journal.publish({
      ...other,
      postActions: [
        {
          ...record!,
          state: 'failed',
          outcomes: [
            {
              action: 'attempt-commit',
              status: 'failed',
              code: 'MANUAL_COMMIT_CONFLICT',
            },
          ],
        } as never,
        ...rest,
      ],
    });
    const held = await inspectActions(dependencies.workflow, task('a'));
    expect(held.position).toMatchObject({ answer: { waitsFor: 'attempt-commit' } });
    // It can be taken back meanwhile.
    expect(
      withAttemptCommitWait(held, {
        reason: 'attempt-commit-failed',
        attemptId: uuid(2),
        subject: task('b'),
        step: 'implement',
        attempt: 1,
        stepTitle: 'Implement',
      }).actions,
    ).toEqual({ withdrawAnswer: held.actions.withdrawAnswer });
    expect(await outcomes(dependencies)).toEqual([{ kind: 'waits', waitsFor: 'attempt-commit' }]);
    await assertAnswersApplied(dependencies, WORKSPACE);

    await journal.publish(other);
    expect(await outcomes(dependencies)).toMatchObject([{ kind: 'applied' }]);
  });
});
