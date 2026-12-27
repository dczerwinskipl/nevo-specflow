import { beforeAll, describe, expect, it } from 'vitest';

import type { WorkspaceExecutionIntent } from '../../../execution/model';
import type { FindingEntry } from '@nevo/specflow-contracts/documents';
import type { ExecutionCatalogue } from '../../definitions/catalogue';
import { sessionChoices } from '../../continuation/sessions';
import { SpecificationBusyError, WorkflowError } from '../../errors';
import { listFindings } from '../../operations/decide-finding';
import { finishStep } from '../../operations/finish';
import { inspectExecution } from '../../operations/inspect';
import {
  SPEC,
  claude,
  owner,
  positionOf,
  runToBreakdown,
  seedExecutionCatalogue,
  specification,
  task,
  work,
} from '../../operations/operations.test-support';
import { compilePriorWork } from '../../operations/prior-work';
import type { AgentActor, AttemptRecord, WorkflowRun } from '../../state/model';
import type { DirtyPathFact } from '../boundary/attribution';
import { finalizeAgentAttempt } from '../finalize/finalize';
import { agentAttemptHistoryOf, continuesOf } from '../history/attempt';
import { readWorkflowHistory, WORKFLOW_HISTORY_LIMIT } from '../history/workflow';
import { parseAgentAttemptJournal, type AgentAttemptJournal } from '../journal/model';
import { memoryAgentDependencies } from '../memory.test-support';
import { retryAgentAttemptCommit } from '../finalize/post-actions';
import { proposeAgentFinish } from '../proposal/propose';
import { recordAgentOwnerMessage } from '../owner/messages';
import { returnDuringAgentAttempt } from '../owner/return';
import { assertAgentTurnAdmissible } from '../owner/settle';
import { takeOverAgentAttempt } from '../owner/take-over';
import { recoverAgentAttempts } from '../recovery';
import { startAgentAttempt } from '../start';
import { interruptAgentAttempt, type InterruptAgentAttemptInput } from './interrupt';
import { assertNotInterrupted } from './lock-out';
import { interruptOptionOf, interruptedAttemptOf } from './read';
import { isIndexDiverged } from './verify';

let catalogue: ExecutionCatalogue;

beforeAll(async () => {
  catalogue = await seedExecutionCatalogue();
});

const WORKSPACE = '1f0c6a52-6a43-4c55-9d3e-1b7a5d2f8c01';
const ATTEMPT_ID = '2a1d7b63-7b54-4d66-8e4f-2c8b6e3a9d02';
const INVOCATION_1 = '3b2e8c74-8c65-4e77-9f5a-3d9c7f4bae03';
const INVOCATION_2 = '4c3f9d85-9d76-4f88-8a6b-4eadb05cbf04';
const REQUEST = '5d4a0e96-ae87-4a99-9b7c-5fbec16dc005';
const OTHER_REQUEST = '6e5b1fa7-bf98-4baa-8c8d-60cfd27ed106';
const API = task('api');
const implementer: AgentActor = {
  class: 'agent',
  details: { archetype: 'implementer', provider: 'claude', sessionId: 'session-a' },
};
const code = (sha: string, status = ' M'): DirtyPathFact => ({
  path: 'src/a.ts',
  sha256: sha.repeat(64),
  added: false,
  status,
  area: { kind: 'code' },
});

const intentOf = (invocationId: string): WorkspaceExecutionIntent => ({
  operationId: invocationId,
  ownerId: 'session-a',
  binding: 'c'.repeat(64),
});

type Fixture = ReturnType<typeof memoryAgentDependencies>;

/**
 * The agent's attempt of the Task `api` at `implement` whose Turn ended without a result; `work`:
 * it changed `src/a.ts` (Git on).
 */
async function stoppedAttempt(
  options: { work?: boolean; findings?: readonly FindingEntry[] } = {},
): Promise<Fixture> {
  const fixture = memoryAgentDependencies(catalogue, ATTEMPT_ID);
  const { dependencies, claims, state } = fixture;
  await runToBreakdown(dependencies.workflow);
  await finishStep(dependencies.workflow, {
    subject: specification,
    step: 'breakdown',
    attempt: 1,
    input: { tasks: [{ id: 'api', title: 'API', type: 'implementation' }] },
    actor: claude,
  });
  await work(dependencies.workflow, specification, { result: 'pass' }, owner);
  claims.set(INVOCATION_1, { phase: 'dispatched' });
  await startAgentAttempt(dependencies, {
    subject: API,
    actor: implementer,
    expected: { step: 'implement' },
    workspaceId: WORKSPACE,
    turn: { invocationId: INVOCATION_1, turnId: 'turn-1' },
  });
  if (options.work !== false) {
    state.attribution = { paths: [code('b')], incomplete: false };
  } else {
    state.dirtyPaths = [];
    state.attribution = { paths: [], incomplete: false };
  }

  if (options.findings) {
    // Another file changes after the proposal, so it is not applied when the Turn ends.
    await proposeAgentFinish(dependencies, {
      turn: {
        attemptId: ATTEMPT_ID,
        invocationId: INVOCATION_1,
        actor: implementer,
        subject: API,
        step: 'implement',
        attempt: 1,
      },
      input: { result: 'done', findings: options.findings },
      changes: { paths: ['src/a.ts'] },
    });
    state.attribution = {
      paths: [code('b'), { ...code('d'), path: 'src/b.ts' }],
      incomplete: false,
    };
  }

  const finalized = await finalizeAgentAttempt(dependencies, {
    attemptId: ATTEMPT_ID,
    intent: intentOf(INVOCATION_1),
    receipt: { invocationId: INVOCATION_1, process: 'stopped', outcome: 'completed' },
  });
  if (options.findings) {
    expect(finalized.kind).toBe('refused');
    state.attribution = { paths: [code('b')], incomplete: false };
  }

  state.claimDispatched = false;
  // The Specification lies in the checkout (what the interrupt reads its records against).
  (fixture.dependencies as { specification: unknown }).specification = () =>
    Promise.resolve({ directory: 'specs/active/feature', documents: [] });

  return fixture;
}

const journalOf = (fixture: Fixture): AgentAttemptJournal =>
  (fixture.journal.journals.get(ATTEMPT_ID) ?? fixture.journal.settled.get(ATTEMPT_ID))!;

async function digestOf(fixture: Fixture): Promise<string> {
  const option = await interruptOptionOf(fixture.dependencies, journalOf(fixture));
  if (option.kind !== 'available') {
    throw new Error(`The interrupt is unavailable: ${option.reason}`);
  }

  return option.digest;
}

async function interrupt(
  fixture: Fixture,
  input: {
    requestId?: string;
    work?: InterruptAgentAttemptInput['work'];
    digest?: string;
    confirmDestructive?: boolean;
  } = {},
) {
  return interruptAgentAttempt(fixture.dependencies, {
    subject: API,
    step: 'implement',
    attempt: 1,
    actor: owner,
    requestId: input.requestId ?? REQUEST,
    work: input.work ?? 'commit',
    interruptsDigest: input.digest ?? (await digestOf(fixture)),
    ...(input.confirmDestructive ? { confirmDestructive: true } : {}),
  });
}

async function refusalOf(promise: Promise<unknown>): Promise<string> {
  const error: unknown = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  if (!(error instanceof WorkflowError)) {
    throw new Error(`Expected a workflow refusal, got ${String(error)}`);
  }

  return error.code;
}

describe('the owner interrupts an agent attempt (ADR 0036)', () => {
  it('ends it interrupted, rests ready at the step and commits its work as work in progress', async () => {
    const fixture = await stoppedAttempt();
    expect(await interruptOptionOf(fixture.dependencies, journalOf(fixture))).toMatchObject({
      kind: 'available',
      work: 'commit',
      count: 1,
    });

    const result = await interrupt(fixture);

    expect(result).toMatchObject({
      interrupted: { attemptId: ATTEMPT_ID, step: 'implement', attempt: 1 },
      position: { state: 'ready', step: 'implement' },
    });
    expect(await positionOf(fixture.workflow, API)).toMatchObject({
      state: 'ready',
      step: 'implement',
    });
    const journal = journalOf(fixture);
    expect(journal.interruption).toMatchObject({
      state: 'interrupted',
      work: 'commit',
      invocationId: INVOCATION_1,
      judged: { declared: [{ path: 'src/a.ts' }] },
      decision: { by: 'owner' },
    });
    expect(journal.postActions).toEqual([
      expect.objectContaining({
        kind: 'attempt-commit',
        declared: [expect.objectContaining({ path: 'src/a.ts' })] as unknown,
        interrupted: { work: 'commit', by: 'owner' },
      }),
    ]);
    expect(fixture.state.postActionRuns).toHaveLength(1);
    // The journal as written survives a restart.
    expect(parseAgentAttemptJournal(JSON.parse(JSON.stringify(journal)), ATTEMPT_ID)).toEqual(
      journal,
    );
    expect(await interruptedAttemptOf(fixture.dependencies, API)).toMatchObject({
      attemptId: ATTEMPT_ID,
      work: 'commit',
    });
  });

  it('leaves the change of its Task the agent still asked for as a note (ADR 0026 D24)', async () => {
    const fixture = await stoppedAttempt();
    await fixture.journal.publish({
      ...journalOf(fixture),
      taskChanges: [
        {
          proposalId: OTHER_REQUEST,
          invocationId: INVOCATION_1,
          reason: 'It names a removed table.',
          before: 'old',
          baseRevision: 'b'.repeat(64),
          after: 'Use the new table.',
          proposedAt: '2026-12-26T10:00:00.000Z',
          state: 'open',
        },
      ],
    });

    await interrupt(fixture);

    const { notes } = await fixture.workflow.store.readNotes(SPEC);
    expect(notes).toMatchObject([
      { kind: 'issue', body: expect.stringContaining('Use the new table.') as string },
    ]);
    expect(journalOf(fixture).taskChanges).toMatchObject([
      { state: 'closed', noteId: notes[0]!.id },
    ]);
  });

  it('leaves the findings of a proposal that was never applied out of the run (ADR 0040)', async () => {
    const fixture = await stoppedAttempt({
      findings: [{ place: 'src/a.ts', severity: 'blocking', text: 'Broken.' }],
    });
    await interrupt(fixture);
    const { run } = (await inspectExecution(fixture.workflow, SPEC)).tasks[0]!.record;
    expect(run?.attempts[0]?.outcome?.kind).toBe('interrupted');
    expect((await listFindings(fixture.workflow, API)).findings).toEqual([]);
  });

  it('replays the same request and refuses another one', async () => {
    const fixture = await stoppedAttempt();
    const digest = await digestOf(fixture);
    await interrupt(fixture, { digest });

    expect(await interrupt(fixture, { digest })).toMatchObject({ replayed: true });
    expect(await refusalOf(interrupt(fixture, { digest, requestId: OTHER_REQUEST }))).toBe(
      'WORKFLOW_ATTEMPT_MISMATCH',
    );
  });

  it('refuses while the agent works, on a changed attempt, a wrong work and a changed file', async () => {
    const fixture = await stoppedAttempt();
    const digest = await digestOf(fixture);

    fixture.claims.set(INVOCATION_1, { phase: 'dispatched' });
    expect(await refusalOf(interrupt(fixture, { digest }))).toBe('WORKFLOW_SPECIFICATION_BUSY');
    fixture.claims.set(INVOCATION_1, { phase: 'unknown' });
    expect(await refusalOf(interrupt(fixture, { digest }))).toBe('WORKFLOW_SPECIFICATION_BUSY');
    fixture.claims.set(INVOCATION_1, { phase: 'settled' });

    expect(await refusalOf(interrupt(fixture, { digest: 'a'.repeat(64) }))).toBe(
      'WORKFLOW_CONFIRMATION_CHANGED',
    );
    expect(await refusalOf(interrupt(fixture, { digest, work: 'none' }))).toBe(
      'WORKFLOW_INPUT_INVALID',
    );

    fixture.state.attribution = { paths: [code('e')], incomplete: false };
    expect(await refusalOf(interrupt(fixture, { digest }))).toBe('WORKFLOW_INTERRUPT_WORK_CHANGED');
    fixture.state.attribution = { paths: [code('b', 'MM')], incomplete: false };
    expect(await refusalOf(interrupt(fixture, { digest }))).toBe('WORKFLOW_INTERRUPT_WORK_CHANGED');

    expect(
      await refusalOf(
        interruptAgentAttempt(fixture.dependencies, {
          subject: API,
          step: 'implement',
          attempt: 1,
          actor: implementer as never,
          requestId: REQUEST,
          work: 'commit',
          interruptsDigest: digest,
        }),
      ),
    ).toBe('WORKFLOW_EXECUTOR_NOT_ALLOWED');
    // Nothing was recorded by any refusal.
    expect(journalOf(fixture).interruption).toBeUndefined();
  });

  it('ends an attempt that left nothing with work none', async () => {
    const fixture = await stoppedAttempt({ work: false });

    expect(await interruptOptionOf(fixture.dependencies, journalOf(fixture))).toMatchObject({
      kind: 'available',
      work: 'none',
      count: 0,
    });
    expect(await refusalOf(interrupt(fixture, { work: 'commit' }))).toBe('WORKFLOW_INPUT_INVALID');
    await interrupt(fixture, { work: 'none' });
    expect(journalOf(fixture).postActions?.[0]?.interrupted).toEqual({ by: 'owner' });
  });

  it('locks the attempt out once recorded, and recovery completes an interrupt cut short', async () => {
    const fixture = await stoppedAttempt();
    const digest = await digestOf(fixture);
    const store = fixture.dependencies.attributedStore('');
    (fixture.dependencies as { attributedStore: unknown }).attributedStore = () => ({
      ...store,
      apply: () => Promise.reject(new Error('Crash before the run change.')),
    });
    await expect(interrupt(fixture, { digest })).rejects.toThrow('Crash before the run change.');
    expect(journalOf(fixture).interruption?.state).toBe('interrupting');
    expect(await positionOf(fixture.workflow, API)).toMatchObject({ state: 'active' });

    expect(
      await refusalOf(
        takeOverAgentAttempt(fixture.dependencies, {
          subject: API,
          step: 'implement',
          attempt: 1,
          actor: owner,
        }),
      ),
    ).toBe('WORKFLOW_ATTEMPT_INTERRUPTED');
    expect(
      await refusalOf(
        recordAgentOwnerMessage(fixture.dependencies, {
          subject: API,
          attemptId: ATTEMPT_ID,
          messageId: OTHER_REQUEST,
          text: 'Go on.',
        }),
      ),
    ).toBe('WORKFLOW_ATTEMPT_INTERRUPTED');
    expect(
      await refusalOf(
        returnDuringAgentAttempt(fixture.dependencies, {
          subject: API,
          step: 'implement',
          feedback: 'Start over.',
          actor: owner,
        }),
      ),
    ).toBe('WORKFLOW_ATTEMPT_INTERRUPTED');
    expect(
      await refusalOf(assertAgentTurnAdmissible(fixture.dependencies, ATTEMPT_ID, INVOCATION_1)),
    ).toBe('WORKFLOW_ATTEMPT_INTERRUPTED');
    fixture.claims.set(INVOCATION_2, { phase: 'dispatched' });
    fixture.state.claimDispatched = true;
    expect(
      await refusalOf(
        startAgentAttempt(fixture.dependencies, {
          subject: API,
          actor: implementer,
          expected: { step: 'implement', attempt: 1 },
          workspaceId: WORKSPACE,
          turn: { invocationId: INVOCATION_2, turnId: 'turn-2' },
        }),
      ),
    ).toBe('WORKFLOW_ATTEMPT_INTERRUPTED');
    // Another request does not complete it; recovery does.
    expect(await refusalOf(interrupt(fixture, { digest, requestId: OTHER_REQUEST }))).toBe(
      'WORKFLOW_ATTEMPT_MISMATCH',
    );
    (fixture.dependencies as { attributedStore: unknown }).attributedStore = () => store;

    const recovery = await recoverAgentAttempts(fixture.dependencies);

    expect(recovery.failed).toEqual([]);
    expect(await positionOf(fixture.workflow, API)).toMatchObject({
      state: 'ready',
      step: 'implement',
    });
    expect(journalOf(fixture).interruption?.state).toBe('interrupted');
    expect(fixture.state.postActionRuns).toHaveLength(1);
  });

  it('recovery commits nothing when a Turn was bound after the interrupt was recorded', async () => {
    const fixture = await stoppedAttempt();
    const digest = await digestOf(fixture);
    const store = fixture.dependencies.attributedStore('');
    (fixture.dependencies as { attributedStore: unknown }).attributedStore = () => ({
      ...store,
      apply: () => Promise.reject(new Error('Crash before the run change.')),
    });
    await expect(interrupt(fixture, { digest })).rejects.toThrow();
    const journal = journalOf(fixture);
    await fixture.journal.publish({
      ...journal,
      turns: [
        ...journal.turns,
        { ...journal.turns[0]!, invocationId: INVOCATION_2, turnId: 'turn-2' },
      ],
    });
    (fixture.dependencies as { attributedStore: unknown }).attributedStore = () => store;

    const recovery = await recoverAgentAttempts(fixture.dependencies);

    expect(recovery.failed).toEqual([
      expect.objectContaining({ attemptId: ATTEMPT_ID, code: 'WORKFLOW_STATE_CORRUPT' }),
    ]);
    expect(fixture.state.postActionRuns).toEqual([]);
  });

  it('the next attempt continues it in a new Session, linked by record order', async () => {
    const fixture = await stoppedAttempt();
    await interrupt(fixture);
    const snapshot = await fixture.workflow.store.read(API.specId);
    const run = snapshot.runs.find((entry) => entry.value.taskId === 'api')!.value.run;
    const definition = catalogue.workflow(run.workflow.id)!;
    const step = definition.steps.find((entry) => entry.id === 'implement');
    const archetype = catalogue.archetype('implementer');
    if (step?.kind !== 'work' || !archetype) {
      throw new Error('The seed workflow has no implement work step.');
    }

    expect(sessionChoices({ run, definition, step, archetype })).toEqual({
      preferred: { kind: 'fresh' },
      reuse: [],
    });
    fixture.claims.set(INVOCATION_2, { phase: 'dispatched' });
    fixture.state.claimDispatched = true;
    expect(
      await refusalOf(
        startAgentAttempt(fixture.dependencies, {
          subject: API,
          actor: implementer,
          expected: { step: 'implement' },
          workspaceId: WORKSPACE,
          turn: { invocationId: INVOCATION_2, turnId: 'turn-2' },
          launch: { session: { kind: 'reuse', sessionId: 'session-a' } },
        }),
      ),
    ).toBe('WORKFLOW_EXECUTOR_NOT_ALLOWED');

    // A's history: ended interrupted; B's prior work and history name it.
    const record = run.attempts.at(-1)!;
    const history = agentAttemptHistoryOf(record, journalOf(fixture), [], {
      subject: API,
      manifests: [],
    });
    expect(history).toMatchObject({
      ended: 'interrupted',
      interruption: { state: 'interrupted', work: 'commit' },
      work: { commit: { interrupted: { work: 'commit' } } },
    });
    expect(history.events.map((event) => event.kind)).toContain('interrupted');
    const next = { ...record, attempt: 2, sequence: record.sequence + 1, outcome: undefined };
    const withNext = { ...run, attempts: [...run.attempts, next] };
    expect(continuesOf(record, next)).toEqual({
      attemptId: ATTEMPT_ID,
      step: 'implement',
      attempt: 1,
    });
    expect(
      compilePriorWork({
        run: withNext,
        step: 'implement',
        attempt: 2,
        catalogue,
        tasks: [],
        broken: [],
      }).interrupted,
    ).toMatchObject({ total: 1, attempts: [{ attempt: 1, agentAttemptId: ATTEMPT_ID }] });
  });
});

describe('interrupt refusals before anything is recorded', () => {
  type Setup = (fixture: Fixture) => Promise<void> | void;
  // Read past the journal's validation: only the state the refusal reads matters here.
  const publish = (fixture: Fixture, change: Partial<AgentAttemptJournal>) => {
    const base = fixture.dependencies.journal;
    (fixture.dependencies as { journal: unknown }).journal = {
      ...base,
      read: async (id: string) => {
        const journal = await base.read(id);

        return journal && { ...journal, ...change };
      },
    };
  };

  const rows: readonly (readonly [number, string, Setup])[] = [
    [
      3,
      'WORKFLOW_ATTEMPT_COMMIT_REQUIRED',
      (fixture) => {
        (fixture.dependencies.workflow.holds as { attemptCommit: unknown }).attemptCommit = () =>
          Promise.resolve({
            reason: 'attempt-commit-failed',
            attemptId: OTHER_REQUEST,
            subject: { specId: API.specId },
            step: 'breakdown',
            attempt: 1,
            stepTitle: 'Breakdown',
          });
      },
    ],
    [
      4,
      'WORKFLOW_SPECIFICATION_BUSY',
      (fixture) => {
        (fixture.dependencies as { admission: unknown }).admission = () => ({
          admitWrite: () =>
            Promise.reject(
              new SpecificationBusyError('Another agent works in the checkout.', {
                cause: 'agent-turn',
                sessionId: 'session-b',
              }),
            ),
        });
      },
    ],
    [
      7,
      'WORKFLOW_SPECIFICATION_BUSY',
      (fixture) => {
        fixture.state.openWrites = ['op-1'];
      },
    ],
    [
      8,
      'WORKFLOW_SUSPENSION_HELD',
      (fixture) => publish(fixture, { proposal: { state: 'held' } as never }),
    ],
    [
      9,
      'WORKFLOW_POSITION_INVALID',
      (fixture) => publish(fixture, { proposal: { state: 'pending' } as never }),
    ],
    [
      10,
      'WORKFLOW_POSITION_INVALID',
      (fixture) =>
        publish(fixture, {
          returnRequest: { state: 'requested', step: 'implement', requestedAt: 't' } as never,
        }),
    ],
    [
      12,
      'WORKFLOW_STATE_CORRUPT',
      (fixture) => {
        fixture.state.attribution = { paths: [code('b')], incomplete: true };
      },
    ],
  ];

  it.each(rows)('row %i refuses %s and records nothing', async (_row, refusal, setup) => {
    const fixture = await stoppedAttempt();
    fixture.claims.set(INVOCATION_1, { phase: 'settled' });
    const digest = await digestOf(fixture);
    await setup(fixture);

    expect(await refusalOf(interrupt(fixture, { digest }))).toBe(refusal);
    expect(journalOf(fixture).interruption).toBeUndefined();
    expect(fixture.state.postActionRuns).toEqual([]);
  });
});

it('waits for an unfinished Git operation whatever happens to the work, before the decision is recorded', async () => {
  const fixture = await stoppedAttempt();
  fixture.claims.set(INVOCATION_1, { phase: 'settled' });
  const digest = await digestOf(fixture);
  fixture.state.gitOperation = { kind: 'merge', startedBy: 'git' };

  for (const work of ['commit', 'set-aside', 'discard', 'none'] as const) {
    expect(
      await refusalOf(interrupt(fixture, { digest, work, confirmDestructive: true })),
      work,
    ).toBe('WORKFLOW_GIT_OPERATION_IN_PROGRESS');
  }

  expect(journalOf(fixture).interruption).toBeUndefined();

  // The same decision goes through once the operation ended.
  fixture.state.gitOperation = undefined;
  await interrupt(fixture, { digest });
  expect(journalOf(fixture).interruption?.state).toBe('interrupted');
});

describe('the lock-out of an interrupted attempt', () => {
  const journal = (
    interruption: AgentAttemptJournal['interruption'],
    postActions?: AgentAttemptJournal['postActions'],
  ) => ({ step: 'implement', attempt: 1, interruption, ...(postActions ? { postActions } : {}) });

  it.each([
    ['interrupting', journal({ state: 'interrupting' } as never), 'repeat the interrupt'],
    ['interrupted', journal({ state: 'interrupted' } as never), 'Run the step again'],
    [
      'interrupted with a failed commit',
      journal({ state: 'interrupted' } as never, [{ state: 'failed' }] as never),
      'retry the commit',
    ],
  ])('refuses while %s, naming what to do', (_state, value, remedy) => {
    expect(() => {
      assertNotInterrupted(value);
    }).toThrow(expect.objectContaining({ code: 'WORKFLOW_ATTEMPT_INTERRUPTED' }) as Error);
    expect(() => {
      assertNotInterrupted(value);
    }).toThrow(remedy);
  });

  it('lets an attempt that was never interrupted through', () => {
    expect(() => {
      assertNotInterrupted(journal(undefined));
    }).not.toThrow();
    expect(() => {
      assertNotInterrupted(undefined);
    }).not.toThrow();
  });
});

describe('Retry commit of an interrupted attempt', () => {
  it('runs the work-in-progress commit again after it failed', async () => {
    const fixture = await stoppedAttempt();
    fixture.state.postActionResults = [
      {
        action: 'attempt-commit',
        status: 'failed',
        code: 'DOCUMENT_COMMIT_REFUSED',
        message: 'No.',
      },
    ];
    await interrupt(fixture);
    expect(journalOf(fixture).postActions).toMatchObject([{ state: 'failed' }]);
    expect(await positionOf(fixture.workflow, API)).toMatchObject({
      state: 'ready',
      step: 'implement',
    });

    fixture.state.postActionResults = [{ action: 'attempt-commit', status: 'completed' }];
    const retried = await retryAgentAttemptCommit(fixture.dependencies, {
      subject: API,
      step: 'implement',
      attempt: 1,
      actor: owner,
    });

    expect(retried.postActions).toEqual([{ action: 'attempt-commit', status: 'completed' }]);
    expect(fixture.state.postActionRuns).toHaveLength(2);
    expect(journalOf(fixture).postActions).toMatchObject([
      { state: 'done', interrupted: { work: 'commit', by: 'owner' } },
    ]);
  });
});

describe('a partially staged file', () => {
  it('is diverged when both the index and the worktree changed it, or its status is unknown', () => {
    expect(isIndexDiverged({ status: ' M' })).toBe(false);
    expect(isIndexDiverged({ status: 'M ' })).toBe(false);
    expect(isIndexDiverged({ status: '??' })).toBe(false);
    expect(isIndexDiverged({ status: 'MM' })).toBe(true);
    expect(isIndexDiverged({ status: 'AM' })).toBe(true);
    expect(isIndexDiverged({})).toBe(true);
  });
});

describe('the Workflow history of interrupted attempts', () => {
  /** The history of the Task `api` with the records `change` makes of its one interrupted attempt. */
  async function historyWith(change: (interrupted: AttemptRecord) => Partial<WorkflowRun>) {
    const fixture = await stoppedAttempt();
    await interrupt(fixture);
    const snapshot = await fixture.workflow.store.read(API.specId);
    const runs = snapshot.runs.map((entry) => {
      const { run } = entry.value;

      return {
        ...entry,
        value: { ...entry.value, run: { ...run, ...change(run.attempts.at(-1)!) } },
      };
    });
    const history = await readWorkflowHistory(
      {
        catalogue: fixture.dependencies.workflow.catalogue,
        store: { ...fixture.workflow.store, read: () => Promise.resolve({ ...snapshot, runs }) },
      },
      API,
      { journal: () => Promise.resolve(journalOf(fixture)), ledger: () => Promise.resolve([]) },
    );

    return {
      history,
      continued: history.items.flatMap((item) =>
        item.kind === 'attempt' ? [[item.attempt, item.agent?.continues?.attempt]] : [],
      ),
    };
  }

  const active = (record: AttemptRecord, attempt: number, sequence: number): AttemptRecord => {
    const { endedAt: _endedAt, outcome: _outcome, ...started } = record;

    return { ...started, attempt, sequence };
  };

  it('links each attempt to the interrupted one before it', async () => {
    const { continued } = await historyWith((first) => ({
      attempts: [
        { ...first, sequence: 1 },
        { ...first, attempt: 2, sequence: 2 },
        active(first, 3, 3),
      ],
      position: { state: 'active', step: first.step, attempt: 3 },
    }));

    expect(continued).toEqual([
      [3, 2],
      [2, 1],
      [1, undefined],
    ]);
  });

  it('does not link an attempt to the one interrupted before the owner returned the step', async () => {
    const { continued } = await historyWith((first) => ({
      attempts: [{ ...first, sequence: 1 }, active(first, 2, 3)],
      returns: [
        {
          sequence: 2,
          at: first.startedAt,
          from: { state: 'ready', step: first.step },
          to: first.step,
          feedback: 'Start over.',
        },
      ],
      position: { state: 'active', step: first.step, attempt: 2 },
    }));

    expect(continued).toEqual([
      [2, undefined],
      [1, undefined],
    ]);
  });

  it('links the oldest attempt shown and names the steps finished before it', async () => {
    const count = WORKFLOW_HISTORY_LIMIT + 1;
    const { history, continued } = await historyWith((first) => ({
      attempts: [
        {
          ...first,
          sequence: 1,
          finishedBy: first.actor!,
          outcome: { kind: 'transition', transition: 'implemented', result: 'done', artifacts: [] },
        },
        ...Array.from({ length: count }, (_, index) => ({
          ...first,
          step: 'review',
          attempt: index + 1,
          sequence: index + 2,
        })),
      ],
      position: { state: 'ready', step: 'review' },
    }));

    expect(history.items).toHaveLength(WORKFLOW_HISTORY_LIMIT);
    expect(continued.at(-1)).toEqual([2, 1]);
    expect(history.truncated).toBe(true);
    expect(history.finishedEarlier).toEqual(['implement', 'review']);
  });
});
