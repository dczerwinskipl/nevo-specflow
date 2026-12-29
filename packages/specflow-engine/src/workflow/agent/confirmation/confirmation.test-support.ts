import type { ExecutionCatalogue } from '../../definitions/catalogue';
import { inspectActions } from '../../operations/actions';
import { finishStep } from '../../operations/finish';
import { inspectExecution } from '../../operations/inspect';
import {
  SPEC,
  TWO_TASKS,
  claude,
  owner,
  runToBreakdown,
  seedExecutionCatalogue,
  specification,
} from '../../operations/operations.test-support';
import type { AgentActor } from '../../state/model';
import { finalizeAgentAttempt } from '../finalize/finalize';
import { memoryAgentDependencies } from '../memory.test-support';
import { proposeAgentFinish } from '../proposal/propose';
import { startAgentAttempt } from '../start';

export const WORKSPACE = '1f0c6a52-6a43-4c55-9d3e-1b7a5d2f8c01';
export const ATTEMPT_ID = '2a1d7b63-7b54-4d66-8e4f-2c8b6e3a9d02';
export const INVOCATION = '3b2e8c74-8c65-4e77-9f5a-3d9c7f4bae03';
export const REQUEST_1 = '5d4fae96-ae87-4a99-9b7c-5fbec16dc005';
export const REQUEST_2 = '6e5fbfa7-bf98-4baa-8c8d-6acfd27ed106';

let seed: Promise<ExecutionCatalogue> | undefined;

export const reviewer: AgentActor = {
  class: 'agent',
  details: { archetype: 'reviewer', provider: 'codex', sessionId: 'session-r' },
};
export const REVIEW = { subject: specification, step: 'breakdown-review', attempt: 1 } as const;
export const AWAITING = {
  state: 'awaiting-confirmation',
  step: 'breakdown-review',
  attempt: 1,
} as const;

export type MemoryFixture = ReturnType<typeof memoryAgentDependencies>;

/**
 * The breakdown drafted {@link TWO_TASKS}; an agent reviewed them and proposed `pass`, whose
 * `approve-draft-tasks` is owner authority; its Turn ended and was finalized.
 */
export async function reviewAwaitingOwner(
  input: Parameters<typeof proposeAgentFinish>[1]['input'] = {
    result: 'pass',
    feedback: 'Both Tasks are ready.',
  },
  definitions?: ExecutionCatalogue,
  beforeProposal: (fixture: MemoryFixture) => void = () => undefined,
) {
  const fixture = memoryAgentDependencies(
    definitions ?? (await (seed ??= seedExecutionCatalogue())),
    ATTEMPT_ID,
  );
  const { dependencies, workflow, claims, state } = fixture;
  await runToBreakdown(workflow);
  await finishStep(workflow, {
    subject: specification,
    step: 'breakdown',
    attempt: 1,
    input: { tasks: TWO_TASKS },
    actor: claude,
  });
  claims.set(INVOCATION, { phase: 'dispatched' });
  await startAgentAttempt(dependencies, {
    subject: specification,
    archetype: 'feature',
    actor: reviewer,
    expected: { step: 'breakdown-review' },
    workspaceId: WORKSPACE,
    turn: { invocationId: INVOCATION, turnId: 'turn-1' },
  });
  beforeProposal(fixture);
  const proposed = await proposeAgentFinish(dependencies, {
    turn: { attemptId: ATTEMPT_ID, invocationId: INVOCATION, actor: reviewer, ...REVIEW },
    input,
  });
  state.claimDispatched = false;
  const finalized = await finalizeAgentAttempt(dependencies, {
    attemptId: ATTEMPT_ID,
    intent: { operationId: INVOCATION, ownerId: 'session-r', binding: 'c'.repeat(64) },
    receipt: { invocationId: INVOCATION, process: 'stopped', outcome: 'completed' },
  });
  fixture.events.length = 0;

  return { ...fixture, proposed, finalized };
}

export type Fixture = Awaited<ReturnType<typeof reviewAwaitingOwner>>;

export async function taskStatuses(fixture: { workflow: Parameters<typeof inspectExecution>[0] }) {
  const inspection = await inspectExecution(fixture.workflow, SPEC);

  return Object.fromEntries(
    inspection.tasks.map((entry) => [entry.record.taskId, entry.record.status]),
  );
}

/** The awaited result as the projection shows it to the owner. */
export async function shown(fixture: Pick<Fixture, 'workflow'>) {
  const projection = await inspectActions(fixture.workflow, specification);
  const position = projection.position;
  if (position.kind !== 'awaiting-confirmation') {
    throw new Error(`Nothing awaits a confirmation (${position.kind}).`);
  }

  return position;
}

/** The owner's Confirm of what the projection shows now. */
export async function confirmShown(fixture: Fixture, requestId = REQUEST_1) {
  const { confirmsDigest } = await shown(fixture);

  return { ...REVIEW, actor: owner, requestId, confirmsDigest };
}
