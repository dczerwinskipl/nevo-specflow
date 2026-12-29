import type { FindingEntry } from '@nevo/specflow-contracts/documents';
import { beforeAll, describe, expect, it } from 'vitest';

import type { WorkspaceExecutionIntent } from '../../../execution/model';
import { createDefaultDefinitionRegistry } from '../../../definitions/shipped-registry';
import { loadDefinitions } from '../../../specs/definitions/loader';
import { MemoryDefinitionSource } from '../../../specs/definitions/test-support';
import { resolveExecutionCatalogue, type ExecutionCatalogue } from '../../definitions/catalogue';
import { WorkflowError } from '../../errors';
import { inspectActions } from '../../operations/actions';
import { listFindings } from '../../operations/decide-finding';
import { finishStep } from '../../operations/finish';
import {
  claude,
  owner,
  positionOf,
  runToBreakdown,
  seedDefinitionFiles,
  seedExecutionCatalogue,
  specification,
  SPEC,
  task,
  work,
} from '../../operations/operations.test-support';
import { startTaskExecution } from '../../operations/start';
import { setTaskStatus } from '../../operations/task-status';
import type { AgentActor } from '../../state/model';
import { heldSuspensionsOf, specificationWaitOf } from '../../attempt-commit-admission';
import { confirmAgentResult, rejectAgentResult } from '../confirmation/confirmation';
import { readStepContext } from '../context/read';
import { attemptCommitHoldsOf } from '../finalize/attempt-commit/holds';
import { finalizeAgentAttempt } from '../finalize/finalize';
import { recoverAgentAttempts } from '../recovery';
import { parseAgentAttemptJournal } from '../journal/model';
import { memoryAgentDependencies } from '../memory.test-support';
import { returnDuringAgentAttempt } from '../owner/return';
import { takeOverAgentAttempt } from '../owner/take-over';
import { proposeAgentFinish, type AgentTurnIdentity } from '../proposal/propose';
import { startAgentAttempt } from '../start';
import { heldSuspensionDigest, SUSPENSION_REJECTED_CODE } from './held';

/** The seed definitions whose `blocked-by-specification` delegates the commit (`work.delegated`). */
async function delegatingCatalogue(): Promise<ExecutionCatalogue> {
  const files = await seedDefinitionFiles();
  const workflow = files['workflow/task-standard.yaml'] ?? '';
  const escalation = ['        feedback: required', '        escalate: true', ''].join('\n');
  expect(workflow).toContain(escalation);
  files['workflow/task-standard.yaml'] = workflow.replace(
    escalation,
    `${escalation}        work: { delegated: [commit] }${'\n'}`,
  );
  const loaded = await loadDefinitions(
    new MemoryDefinitionSource(files),
    createDefaultDefinitionRegistry(),
  );
  expect([...(loaded.invalid.get('workflow') ?? [])]).toEqual([]);

  return resolveExecutionCatalogue(loaded);
}

let catalogue: ExecutionCatalogue;
let delegating: ExecutionCatalogue;

beforeAll(async () => {
  [catalogue, delegating] = await Promise.all([seedExecutionCatalogue(), delegatingCatalogue()]);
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
const code = (sha: string) => ({
  path: 'src/a.ts',
  sha256: sha.repeat(64),
  added: false,
  area: { kind: 'code' as const },
});
const SUSPEND = { result: 'needs-spec-change', feedback: 'The API contract is undecided.' };

const intentOf = (invocationId: string): WorkspaceExecutionIntent => ({
  operationId: invocationId,
  ownerId: 'session-a',
  binding: 'c'.repeat(64),
});
const finalizeInput = (invocationId = INVOCATION_1) => ({
  attemptId: ATTEMPT_ID,
  intent: intentOf(invocationId),
  receipt: { invocationId, process: 'stopped' as const, outcome: 'completed' as const },
});
const turn = (invocationId = INVOCATION_1): AgentTurnIdentity => ({
  attemptId: ATTEMPT_ID,
  invocationId,
  actor: implementer,
  subject: API,
  step: 'implement',
  attempt: 1,
});

type Fixture = ReturnType<typeof memoryAgentDependencies>;

/**
 * The agent's attempt of the Task `api` proposed to suspend `implement` (`blocked-by-specification`,
 * an escalation) and its Turn ended; `work`: it changed `src/a.ts` (declared, Git on).
 */
async function suspendedTurn(
  options: {
    work?: boolean;
    oversize?: boolean;
    catalogue?: ExecutionCatalogue;
    findings?: readonly FindingEntry[];
  } = {},
): Promise<Fixture> {
  const fixture = memoryAgentDependencies(options.catalogue ?? catalogue, ATTEMPT_ID);
  const { dependencies, claims, state } = fixture;
  // Two independent Tasks in the Specification's checkout: `api` and `docs`.
  await runToBreakdown(dependencies.workflow);
  await finishStep(dependencies.workflow, {
    subject: specification,
    step: 'breakdown',
    attempt: 1,
    input: {
      tasks: [
        { id: 'api', title: 'API', type: 'implementation' },
        { id: 'docs', title: 'Docs', type: 'implementation' },
      ],
    },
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
    state.attribution = {
      paths: [options.oversize ? { ...code('b'), oversize: true } : code('b')],
      incomplete: false,
    };
  }

  await proposeAgentFinish(dependencies, {
    turn: turn(),
    input: { ...SUSPEND, ...(options.findings ? { findings: options.findings } : {}) },
    ...(options.work !== false ? { changes: { paths: ['src/a.ts'] } } : {}),
  });
  state.claimDispatched = false;

  return fixture;
}

const journalOf = (fixture: Fixture) =>
  fixture.journal.journals.get(ATTEMPT_ID) ?? fixture.journal.settled.get(ATTEMPT_ID);

/** The owner's Confirm of the held suspension as shown (its digest). */
function confirm(
  fixture: Fixture,
  requestId = REQUEST,
  digest?: string,
  work?: 'commit' | 'set-aside' | 'discard',
) {
  return confirmAgentResult(fixture.dependencies, {
    subject: API,
    step: 'implement',
    attempt: 1,
    actor: owner,
    requestId,
    confirmsDigest: digest ?? heldSuspensionDigest(journalOf(fixture)!),
    ...(work ? { work, confirmDestructive: true } : {}),
  });
}

/** The owner's Reject of the held suspension as shown (its digest). */
function reject(fixture: Fixture, requestId = REQUEST, digest?: string) {
  return rejectAgentResult(fixture.dependencies, {
    subject: API,
    step: 'implement',
    attempt: 1,
    actor: owner,
    requestId,
    feedback: 'Use the contract from the overview.',
    rejectsDigest: digest ?? heldSuspensionDigest(journalOf(fixture)!),
  });
}

/** The owner continues the attempt with a second Turn. */
async function continueAttempt(fixture: Fixture) {
  fixture.claims.set(INVOCATION_2, { phase: 'dispatched' });
  fixture.state.claimDispatched = true;
  await startAgentAttempt(fixture.dependencies, {
    subject: API,
    actor: implementer,
    expected: { step: 'implement', attempt: 1 },
    workspaceId: WORKSPACE,
    turn: { invocationId: INVOCATION_2, turnId: 'turn-2' },
  });
}

async function holdsOf(fixture: Fixture) {
  const holds = attemptCommitHoldsOf(await fixture.journal.listActive(), WORKSPACE, []);
  if (!holds.readable) {
    throw new Error('The attempt journals are unreadable.');
  }

  return holds;
}

/** The workflow dependencies with the held suspensions read from the attempt journals. */
const withHeldSuspensions = (fixture: Fixture) => ({
  ...fixture.dependencies.workflow,
  holds: {
    ...fixture.workflow.holds,
    heldSuspensions: async () => heldSuspensionsOf(await holdsOf(fixture)),
  },
});

describe('a suspension with uncommitted work (#328 S3a)', () => {
  it('is held inside the open attempt: nothing published or committed, its paths held', async () => {
    const fixture = await suspendedTurn();

    expect(await finalizeAgentAttempt(fixture.dependencies, finalizeInput())).toMatchObject({
      kind: 'held',
      transition: 'blocked-by-specification',
    });

    expect(await positionOf(fixture.workflow, API)).toMatchObject({
      state: 'active',
      step: 'implement',
      attempt: 1,
    });
    expect(journalOf(fixture)).toMatchObject({
      proposal: { state: 'held', judged: { declared: [{ path: 'src/a.ts' }] } },
      suspension: { state: 'held', stepTitle: 'Implement' },
    });
    expect(fixture.state.postActionRuns).toEqual([]);
    expect(fixture.claims.get(INVOCATION_1)?.phase).toBe('settled');
    const holds = await holdsOf(fixture);
    expect(holds.holds).toEqual([
      expect.objectContaining({
        wait: expect.objectContaining({ reason: 'held-suspension', step: 'implement' }) as unknown,
        paths: ['src/a.ts'],
      }),
    ]);
    // The held attempt waits for the owner's decision, not for its commit: the Specification's other
    // workflow writes stay possible.
    expect(specificationWaitOf(holds, API.specId)).toBeUndefined();
    // Its finalize run again (a lost response) changes nothing.
    expect((await finalizeAgentAttempt(fixture.dependencies, finalizeInput())).kind).toBe('held');
  });

  it('its journal survives a restart as written, and a held proposal without its suspension never loads', async () => {
    const fixture = await suspendedTurn();
    await finalizeAgentAttempt(fixture.dependencies, finalizeInput());
    const held = journalOf(fixture)!;
    const stored: unknown = JSON.parse(JSON.stringify(held));

    expect(parseAgentAttemptJournal(stored, ATTEMPT_ID)).toEqual(held);
    const { suspension: _dropped, ...withoutSuspension } = held;
    expect(() =>
      parseAgentAttemptJournal(JSON.parse(JSON.stringify(withoutSuspension)), ATTEMPT_ID),
    ).toThrow(WorkflowError);
  });

  it.each(['owner-rejected', 'attempt-ended'] as const)(
    'gives the next attempt its findings as unconfirmed, never in effect: %s',
    async (refused) => {
      const fixture = await suspendedTurn({
        findings: [{ place: 'src/a.ts', severity: 'minor', text: 'The name misleads.' }],
      });
      await finalizeAgentAttempt(fixture.dependencies, finalizeInput());
      if (refused === 'owner-rejected') {
        await reject(fixture);
      }

      await takeOverAgentAttempt(fixture.dependencies, {
        subject: API,
        step: 'implement',
        attempt: 1,
        actor: owner,
      });

      const { workflow, context } = fixture.dependencies;
      const next = await readStepContext(workflow, context, API);
      expect(next.attempt).toBe(2);
      expect(next.unconfirmedFindings).toMatchObject([
        {
          attempt: 1,
          ended: 'taken-over',
          refused,
          findings: [{ change: 'raised', place: 'src/a.ts', text: 'The name misleads.' }],
        },
      ]);
      expect(next.findings).toBeUndefined();
      expect((await listFindings(fixture.workflow, API)).findings).toEqual([]);

      // Without the journal (another clone) the context is read all the same.
      fixture.journal.journals.clear();
      fixture.journal.settled.clear();
      expect(await readStepContext(workflow, context, API)).not.toHaveProperty(
        'unconfirmedFindings',
      );
    },
  );

  it('refuses Continue, Return and a second Confirm request while held; take over ends it', async () => {
    const fixture = await suspendedTurn();
    await finalizeAgentAttempt(fixture.dependencies, finalizeInput());

    await expect(continueAttempt(fixture)).rejects.toMatchObject({
      code: 'WORKFLOW_SUSPENSION_HELD',
    });
    await expect(
      returnDuringAgentAttempt(fixture.dependencies, {
        subject: API,
        step: 'implement',
        actor: owner,
      }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_SUSPENSION_HELD' });
    await expect(confirm(fixture, REQUEST, 'f'.repeat(64))).rejects.toMatchObject({
      code: 'WORKFLOW_CONFIRMATION_CHANGED',
    });
    // Cancel or hold of the Task: finishing or returning the step is impossible while it is held,
    // so the refusal names what is possible.
    for (const status of ['cancelled', 'on-hold'] as const) {
      const refused = setTaskStatus(withHeldSuspensions(fixture), {
        specId: SPEC,
        taskId: 'api',
        status,
        reason: 'Not now.',
        actor: owner,
      });
      await expect(refused).rejects.toMatchObject({ code: 'WORKFLOW_SUSPENSION_HELD' });
      await expect(refused).rejects.toThrow(
        /Confirm the suspension.*reject it.*take the attempt over/u,
      );
    }

    await takeOverAgentAttempt(fixture.dependencies, {
      subject: API,
      step: 'implement',
      attempt: 1,
      actor: owner,
    });
    // Ended, not dropped: the history still says the agent proposed it before the take-over.
    expect(journalOf(fixture)?.suspension?.state).toBe('taken-over');
    expect(journalOf(fixture)?.proposal?.state).toBe('refused');
    expect(parseAgentAttemptJournal(journalOf(fixture), ATTEMPT_ID)).toEqual(journalOf(fixture));
    expect(fixture.state.postActionRuns).toEqual([]);
    expect((await holdsOf(fixture)).holds).toEqual([]);
  });

  it('the projection offers its decision with the held work; no other attempt starts in the checkout', async () => {
    const fixture = await suspendedTurn();
    await finalizeAgentAttempt(fixture.dependencies, finalizeInput());
    const workflow = {
      ...fixture.dependencies.workflow,
      holds: {
        ...fixture.workflow.holds,
        heldSuspensions: async () => heldSuspensionsOf(await holdsOf(fixture)),
      },
    };

    const projection = await inspectActions(workflow, API);

    expect(projection.heldSuspension).toMatchObject({
      attemptId: ATTEMPT_ID,
      step: 'implement',
      attempt: 1,
      transition: { id: 'blocked-by-specification' },
      feedback: SUSPEND.feedback,
      paths: ['src/a.ts'],
      count: 1,
      confirmsDigest: heldSuspensionDigest(journalOf(fixture)!),
    });
    expect(projection.actions.confirm).toEqual({ step: 'implement', attempt: 1 });
    expect(projection.attention).toMatchObject({
      reason: 'awaiting-confirmation',
      confirmationAttempt: { step: 'implement', attempt: 1 },
    });
    const docs = await inspectActions(workflow, task('docs'));
    expect(docs.actions.start?.unavailable).toEqual({ reason: 'held-suspension' });
    await expect(
      startTaskExecution(workflow, { specId: SPEC, taskId: 'docs', actor: owner }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_SUSPENSION_HELD' });
  });

  it('Confirm publishes the escalation and commits the work in progress once, replayed by the same request', async () => {
    const fixture = await suspendedTurn();
    await finalizeAgentAttempt(fixture.dependencies, finalizeInput());

    const confirmed = await confirm(fixture);

    expect(confirmed).toMatchObject({ transition: 'blocked-by-specification' });
    expect(confirmed.replayed).toBeUndefined();
    expect(fixture.state.postActionRuns).toHaveLength(1);
    expect(journalOf(fixture)).toMatchObject({
      proposal: { state: 'finalized' },
      suspension: { state: 'confirmed', decision: { actor: owner } },
      postActions: [
        {
          kind: 'attempt-commit',
          state: 'done',
          suspended: { work: 'commit', by: 'owner' },
          declared: [{ path: 'src/a.ts' }],
        },
      ],
    });
    const finished = fixture.workflow.store.applied.length;

    // The same request again (a lost response) replays; another request is a mismatch.
    expect((await confirm(fixture)).replayed).toBe(true);
    expect(fixture.workflow.store.applied).toHaveLength(finished);
    expect(fixture.state.postActionRuns).toHaveLength(1);
    await expect(confirm(fixture, OTHER_REQUEST)).rejects.toMatchObject({
      code: 'WORKFLOW_ATTEMPT_MISMATCH',
    });
    await expect(reject(fixture, OTHER_REQUEST)).rejects.toBeInstanceOf(WorkflowError);
  });

  it('a Confirm interrupted after its record completes at recovery, without a second commit', async () => {
    const fixture = await suspendedTurn();
    await finalizeAgentAttempt(fixture.dependencies, finalizeInput());
    const attributed = fixture.dependencies.attributedStore.bind(fixture.dependencies);
    let crashes = 1;
    fixture.dependencies.attributedStore = (executionId) => {
      const store = attributed(executionId);

      return {
        ...store,
        apply(specId, change) {
          if (crashes > 0) {
            crashes -= 1;

            return Promise.reject(new Error('Crash before the publication.'));
          }

          return store.apply(specId, change);
        },
      };
    };

    await expect(confirm(fixture)).rejects.toThrow('Crash before the publication.');
    expect(journalOf(fixture)?.suspension?.state).toBe('confirming');
    // Still held: no new attempt starts and nothing was committed.
    expect((await holdsOf(fixture)).holds.map((hold) => hold.wait.reason)).toEqual([
      'held-suspension',
    ]);
    expect(fixture.state.postActionRuns).toEqual([]);

    await recoverAgentAttempts(fixture.dependencies);

    expect(journalOf(fixture)?.suspension?.state).toBe('confirmed');
    expect(fixture.state.postActionRuns).toHaveLength(1);
    // The owner's Confirm sent again finds it done: a replay, no second commit.
    expect((await confirm(fixture)).replayed).toBe(true);
    expect(fixture.state.postActionRuns).toHaveLength(1);
  });

  it('Confirm refuses work changed since the agent stopped; nothing is committed', async () => {
    const fixture = await suspendedTurn();
    await finalizeAgentAttempt(fixture.dependencies, finalizeInput());
    fixture.state.attribution = { paths: [code('e')], incomplete: false };

    await expect(confirm(fixture)).rejects.toMatchObject({
      code: 'WORKFLOW_SUSPENDED_WORK_CHANGED',
      message: expect.stringContaining('src/a.ts') as unknown,
    });
    expect(journalOf(fixture)?.suspension?.state).toBe('held');
    expect(fixture.state.postActionRuns).toEqual([]);
  });

  it('Confirm waits for an unfinished Git operation whatever happens to the work, undecided', async () => {
    const fixture = await suspendedTurn();
    await finalizeAgentAttempt(fixture.dependencies, finalizeInput());
    fixture.state.gitOperation = { kind: 'merge', startedBy: 'git' };

    for (const work of ['commit', 'set-aside', 'discard'] as const) {
      await expect(confirm(fixture, REQUEST, undefined, work), work).rejects.toMatchObject({
        code: 'WORKFLOW_GIT_OPERATION_IN_PROGRESS',
      });
    }

    expect(journalOf(fixture)?.suspension?.state).toBe('held');

    fixture.state.gitOperation = undefined;
    await confirm(fixture);
    expect(journalOf(fixture)?.suspension?.state).toBe('confirmed');
  });

  it('Confirm of work too large to verify names Reject and Take over, never "confirm again"', async () => {
    const fixture = await suspendedTurn({ oversize: true });
    await finalizeAgentAttempt(fixture.dependencies, finalizeInput());
    expect(journalOf(fixture)?.suspension?.state).toBe('held');

    const refused = confirm(fixture);
    await expect(refused).rejects.toMatchObject({ code: 'WORKFLOW_SUSPENDED_WORK_CHANGED' });
    await expect(refused).rejects.toThrow(/too large to verify.*reject it.*take the attempt over/u);
    await expect(refused).rejects.not.toThrow(/confirm again/u);
    expect(fixture.state.postActionRuns).toEqual([]);
  });

  it('Reject refuses the proposal and queues the reason; the same attempt continues', async () => {
    const fixture = await suspendedTurn();
    await finalizeAgentAttempt(fixture.dependencies, finalizeInput());

    const rejected = await reject(fixture);

    expect(rejected).toMatchObject({ continues: { step: 'implement', attempt: 1 } });
    expect(journalOf(fixture)).toMatchObject({
      proposal: { state: 'refused', refusal: { code: SUSPENSION_REJECTED_CODE } },
      suspension: { state: 'rejected' },
      ownerMessages: [
        {
          state: 'queued',
          text: expect.stringContaining('Use the contract from the overview.') as unknown,
        },
      ],
    });
    expect(fixture.state.postActionRuns).toEqual([]);
    expect((await holdsOf(fixture)).holds.map((hold) => hold.wait.reason)).not.toContain(
      'held-suspension',
    );
    expect((await reject(fixture)).replayed).toBe(true);
    expect(journalOf(fixture)?.ownerMessages).toHaveLength(1);

    // A Continue refused (the agent's file changed since) leaves the attempt as it is, resumable.
    fixture.state.attribution = { paths: [code('e')], incomplete: false };
    await expect(continueAttempt(fixture)).rejects.toMatchObject({
      code: 'WORKFLOW_BASELINE_CHANGED',
    });
    expect(await positionOf(fixture.workflow, API)).toMatchObject({ state: 'active', attempt: 1 });
    fixture.state.attribution = { paths: [code('b')], incomplete: false };
    await continueAttempt(fixture);
    expect(journalOf(fixture)?.turns).toHaveLength(2);
  });

  it.each(['confirm', 'reject'] as const)(
    'its findings take effect with Confirm; after Reject the agent is told they do not: %s',
    async (decision) => {
      const fixture = await suspendedTurn({
        findings: [{ place: 'src/a.ts', severity: 'minor', text: 'The name misleads.' }],
      });
      await finalizeAgentAttempt(fixture.dependencies, finalizeInput());
      const findings = async () => (await listFindings(fixture.workflow, API)).findings;
      expect(await findings()).toEqual([]);
      // The owner sees what Confirm also applies, with the id it gets.
      expect(
        (await inspectActions(withHeldSuspensions(fixture), API)).heldSuspension?.findings,
      ).toEqual([
        {
          id: 'F1',
          change: 'raised',
          place: 'src/a.ts',
          severity: 'minor',
          text: 'The name misleads.',
        },
      ]);

      if (decision === 'confirm') {
        await confirm(fixture);
        expect(await findings()).toMatchObject([{ id: 'F1', state: 'open' }]);
      } else {
        await reject(fixture);
        expect(await findings()).toEqual([]);
        expect(journalOf(fixture)?.ownerMessages?.[0]?.text).toContain(
          'The finding entry of that finish is not in effect: pass again, with your next finish',
        );
      }
    },
  );

  it('a retried Reject never rejects the suspension the attempt proposed after it', async () => {
    const fixture = await suspendedTurn();
    await finalizeAgentAttempt(fixture.dependencies, finalizeInput());
    const shown = heldSuspensionDigest(journalOf(fixture)!);

    // A Reject names the suspension it decides.
    await expect(
      rejectAgentResult(fixture.dependencies, {
        subject: API,
        step: 'implement',
        attempt: 1,
        actor: owner,
        requestId: OTHER_REQUEST,
        feedback: 'Use the contract from the overview.',
      }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_INPUT_INVALID' });

    await reject(fixture, REQUEST, shown);
    // Its answer was lost; the attempt continued and the agent proposed the same suspension again.
    await continueAttempt(fixture);
    await proposeAgentFinish(fixture.dependencies, {
      turn: turn(INVOCATION_2),
      input: SUSPEND,
      changes: { paths: ['src/a.ts'] },
    });
    fixture.state.claimDispatched = false;
    await finalizeAgentAttempt(fixture.dependencies, finalizeInput(INVOCATION_2));
    expect(journalOf(fixture)?.suspension?.state).toBe('held');
    expect(heldSuspensionDigest(journalOf(fixture)!)).not.toBe(shown);

    // The retry of the first Reject is refused; the new suspension still waits for the owner.
    await expect(reject(fixture, REQUEST, shown)).rejects.toMatchObject({
      code: 'WORKFLOW_CONFIRMATION_CHANGED',
    });
    expect(journalOf(fixture)).toMatchObject({
      proposal: { state: 'held' },
      suspension: { state: 'held' },
    });
    expect(journalOf(fixture)?.ownerMessages).toHaveLength(1);
  });

  it('a failed commit of the confirmed work waits as any failed attempt commit, retried, never redone', async () => {
    const fixture = await suspendedTurn();
    await finalizeAgentAttempt(fixture.dependencies, finalizeInput());
    fixture.state.postActionResults = [
      { action: 'attempt-commit', status: 'failed', code: 'GIT_FAILED', message: 'Git failed.' },
    ];

    const confirmed = await confirm(fixture);

    expect(confirmed).toMatchObject({ postActions: [{ status: 'failed' }] });
    expect(journalOf(fixture)?.suspension?.state).toBe('confirmed');
    // The suspension is decided; the commit's own wait takes over its paths.
    expect((await holdsOf(fixture)).holds.map((hold) => hold.wait.reason)).toEqual([
      'attempt-commit-failed',
    ]);
    expect((await confirm(fixture)).replayed).toBe(true);
  });

  it('a definition that delegates the commit publishes at once, labelled by the definition', async () => {
    const fixture = await suspendedTurn({ catalogue: delegating });

    expect((await finalizeAgentAttempt(fixture.dependencies, finalizeInput())).kind).toBe(
      'finished',
    );
    expect(journalOf(fixture)?.suspension).toBeUndefined();
    expect(journalOf(fixture)?.postActions).toMatchObject([
      { kind: 'attempt-commit', suspended: { work: 'commit', by: 'definition' } },
    ]);
  });

  it('without work, takes effect at once and labels the commit suspended', async () => {
    const fixture = await suspendedTurn({ work: false });

    expect(await finalizeAgentAttempt(fixture.dependencies, finalizeInput())).toMatchObject({
      kind: 'finished',
      transition: 'blocked-by-specification',
    });
    expect(journalOf(fixture)?.suspension).toBeUndefined();
    expect(journalOf(fixture)?.postActions).toMatchObject([
      { kind: 'attempt-commit', suspended: {} },
    ]);
    expect(await positionOf(fixture.workflow, API)).not.toMatchObject({ state: 'active' });
  });
});
