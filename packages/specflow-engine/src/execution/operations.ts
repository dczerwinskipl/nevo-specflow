import { isDeepStrictEqual } from 'node:util';
import type { SpecFlowEngine } from '../application';
import { holdsProjectControlLock, withProjectControlLock } from '../project/control-lock';
import { readWorkspaceRegistry, verifyWorkspaceRoot } from '../project/workspace/registry/registry';
import type { WorkspaceRegistry } from '../project/workspace/registry/types';
import { unfinishedGitOperationOf } from '../specs/coordination/git-operation';
import { gitOperationRemedy } from '../version-control/git/unfinished-operation';
import { assertSharedResourcesAvailable } from '../specs/coordination/resources';
import { listExecutionJournals, publishExecutionJournal, readExecutionJournal } from './journal';
import {
  executionResources,
  validateExecutionIntent,
  validateExecutionReceipt,
  WorkspaceExecutionError,
  type WorkspaceExecutionIntent,
  type WorkspaceExecutionJournal,
  type WorkspaceExecutionReceipt,
} from './model';

/**
 * Where the execution runs: the Engine's own checkout by default, or another registered workspace
 * of the project (a Specification's worktree) named by id. The claim is that checkout's
 * (`executionResources`): executions in different checkouts run concurrently.
 */
export interface WorkspaceExecutionTarget {
  readonly workspaceId?: string;
  /**
   * The Specification whose workspace this is: admission re-checks, under the control lock, that the
   * Specification is still bound to it, so a rebind after the caller resolved it is never claimed.
   */
  readonly specId?: string;
}

/** The Specification's binding (else the primary checkout) still names the claimed workspace. */
function assertSpecificationBinding(
  registry: WorkspaceRegistry,
  target: WorkspaceExecutionTarget,
  workspace: ClaimWorkspace,
  code: 'EXECUTION_CONFLICT' | 'EXECUTION_RECOVERY_REQUIRED' = 'EXECUTION_CONFLICT',
) {
  if (target.specId === undefined) {
    return;
  }

  const bound =
    registry.specBindings.find((binding) => binding.specId === target.specId)?.workspaceId ??
    registry.primaryWorkspaceId;
  if (bound !== workspace.workspaceId) {
    throw new WorkspaceExecutionError(
      code,
      'The Specification is no longer bound to the execution workspace.',
    );
  }
}

type ClaimWorkspace = WorkspaceExecutionJournal['workspace'];

/** The claimed workspace as the registry holds it now; an unknown id is a conflict. */
function targetWorkspace(
  engine: SpecFlowEngine,
  registry: WorkspaceRegistry,
  target: WorkspaceExecutionTarget,
): ClaimWorkspace {
  const workspaceId = target.workspaceId ?? engine.workspace.workspaceId;
  const registered = registry.workspaces.find((item) => item.workspaceId === workspaceId);
  if (!registered) {
    throw new WorkspaceExecutionError('EXECUTION_CONFLICT', 'Workspace incarnation changed.');
  }

  // The Engine's own checkout must still be the incarnation it was opened in.
  if (
    workspaceId === engine.workspace.workspaceId &&
    (registered.root !== engine.workspace.root ||
      registered.instanceId !== engine.workspace.instanceId)
  ) {
    throw new WorkspaceExecutionError('EXECUTION_CONFLICT', 'Workspace incarnation changed.');
  }

  return {
    workspaceId: registered.workspaceId,
    root: registered.root,
    ...(registered.instanceId ? { instanceId: registered.instanceId } : {}),
  };
}

function matching(
  record: WorkspaceExecutionJournal,
  intent: WorkspaceExecutionIntent,
  workspace: ClaimWorkspace,
) {
  if (
    !isDeepStrictEqual(record.intent, intent) ||
    !isDeepStrictEqual(record.workspace, workspace)
  ) {
    throw new WorkspaceExecutionError(
      'EXECUTION_CONFLICT',
      'Execution identity or workspace binding changed.',
    );
  }
}

/** The registered workspace still is the incarnation the claim names. */
function assertSameIncarnation(
  engine: SpecFlowEngine,
  registry: WorkspaceRegistry,
  target: WorkspaceExecutionTarget,
  expected: ClaimWorkspace,
) {
  if (!isDeepStrictEqual(targetWorkspace(engine, registry, target), expected)) {
    throw new WorkspaceExecutionError('EXECUTION_CONFLICT', 'Workspace incarnation changed.');
  }
}

/**
 * A durable claim precedes any native process or side effect; retries only read the same claim.
 * `admissible` judges, inside the admission's control-lock section and before a new claim is
 * recorded, whether its owner may still run (an agent attempt's Turn: the attempt is unresolved);
 * it must not take the lock, and a refusal it throws admits nothing.
 *
 * `maxConcurrent` is the host's limit of executions running at once in the project (provider
 * processes and CPU, not a safety rule): a new claim is refused with `EXECUTION_LIMIT` while that
 * many others are `admitted` or `dispatched`. A claim in `unknown` does not count: its Turn has
 * ended, it holds only its checkout. A conflict on the checkout is reported before the limit.
 *
 * A checkout in the middle of a Git operation admits only the resolver of SpecFlow's own merge
 * (`EXECUTION_GIT_OPERATION_IN_PROGRESS`), before any conflict on it.
 *
 * No agent starts before the owner's saved answers in the checkout were dealt with
 * (`WORKFLOW_ANSWER_SAVED`, ADR 0049): the host applies them and asks again. An answer that waits for
 * something else refuses nobody, so what ends that wait can run.
 */
export async function admitWorkspaceExecution(
  engine: SpecFlowEngine,
  intent: WorkspaceExecutionIntent,
  target: WorkspaceExecutionTarget = {},
  options: {
    readonly admissible?: () => Promise<void>;
    readonly maxConcurrent?: number;
    /**
     * Runs in the admission's control-lock section after every check passed, right before the
     * claim is published (it must not take the lock): what must be recorded exactly when the claim
     * is, like a branch update resolver's agent. A refusal it throws admits nothing.
     */
    readonly beforePublish?: () => Promise<void>;
    /**
     * The claim is recorded only to settle it (a Turn a crash left before its admission): what an
     * agent may not start in does not concern it.
     */
    readonly startsNoAgent?: true;
  } = {},
): Promise<WorkspaceExecutionJournal> {
  validateExecutionIntent(intent);
  const registry = await engine.readRegistry();
  const workspace = targetWorkspace(engine, registry, target);
  if (workspace.workspaceId !== engine.workspace.workspaceId) {
    // Another checkout than the Engine's own: verified on disk and in Git before it is claimed.
    const registered = registry.workspaces.find(
      (item) => item.workspaceId === workspace.workspaceId,
    )!;
    try {
      await verifyWorkspaceRoot(engine.context, registered.root, registered);
    } catch {
      throw new WorkspaceExecutionError(
        'EXECUTION_CONFLICT',
        'The execution workspace is not available.',
      );
    }
  }

  return withProjectControlLock(engine.context, async () => {
    const existing = await readExecutionJournal(engine.context, intent.operationId);
    if (existing) {
      matching(existing, intent, workspace);

      return existing;
    }

    await options.admissible?.();
    const latest = await readWorkspaceRegistry(engine.context);
    assertSameIncarnation(engine, latest, target, workspace);
    // Only this claim's own facts must still hold: the workspace incarnation and the
    // Specification's binding. Other changes of the registry (a Create or Close in another
    // checkout while agents run elsewhere, ADR 0028) do not concern it.
    assertSpecificationBinding(latest, target, workspace);
    if (options.startsNoAgent !== true) {
      await assertNoGitOperation(engine, intent, workspace);
    }

    const record: WorkspaceExecutionJournal = {
      version: 1,
      projectId: engine.context.project.projectId,
      gitInstanceId: engine.context.project.gitInstanceId,
      intent: structuredClone(intent),
      workspace,
      registryRevision: latest.revision,
      resources: [...executionResources(workspace.workspaceId)],
      phase: 'admitted',
    };
    await assertSharedResourcesAvailable(engine.context, record.resources, {
      kind: 'external',
      operationId: intent.operationId,
      ...(intent.branchUpdateOperationId !== undefined
        ? {
            branchUpdate: {
              operationId: intent.branchUpdateOperationId,
              sessionId: intent.ownerId,
            },
          }
        : {}),
    });
    if (options.startsNoAgent !== true) {
      await engine.savedAnswers?.assertApplied(workspace.workspaceId);
    }

    if (options.maxConcurrent !== undefined) {
      await assertBelowExecutionLimit(engine, options.maxConcurrent);
    }

    await options.beforePublish?.();
    await publishExecutionJournal(engine.context, record);

    return record;
  });
}

/**
 * The resolver a branch update admits (its claim and `beforePublish` tell it is the current one) works
 * on the merge itself; every other agent waits until the operation ended.
 */
async function assertNoGitOperation(
  engine: SpecFlowEngine,
  intent: WorkspaceExecutionIntent,
  workspace: ClaimWorkspace,
): Promise<void> {
  const operation = await unfinishedGitOperationOf(engine.context, workspace);
  if (
    operation === undefined ||
    (operation.startedBy === 'specflow' && intent.branchUpdateOperationId !== undefined)
  ) {
    return;
  }

  throw new WorkspaceExecutionError(
    'EXECUTION_GIT_OPERATION_IN_PROGRESS',
    `No agent was started: ${gitOperationRemedy(operation)}`,
    { kind: operation.kind, startedBy: operation.startedBy },
  );
}

/** Refuses (`EXECUTION_LIMIT`) while `limit` executions are running. Caller holds the control lock. */
async function assertBelowExecutionLimit(engine: SpecFlowEngine, limit: number): Promise<void> {
  let running = 0;
  for await (const execution of listExecutionJournals(engine.context, true)) {
    if (execution.phase === 'admitted' || execution.phase === 'dispatched') {
      running += 1;
    }
  }

  if (running >= limit) {
    throw new WorkspaceExecutionError(
      'EXECUTION_LIMIT',
      `${String(running)} agents are already working in this project, its limit ` +
        `(sessions.maxConcurrentAgents: ${String(limit)}). Start this one when another stops.`,
    );
  }
}

type ExecutionUpdate = (record: WorkspaceExecutionJournal) => WorkspaceExecutionJournal;

async function transition(
  engine: SpecFlowEngine,
  intent: WorkspaceExecutionIntent,
  target: WorkspaceExecutionTarget,
  update: ExecutionUpdate,
): Promise<WorkspaceExecutionJournal> {
  validateExecutionIntent(intent);
  const workspace = targetWorkspace(engine, await engine.readRegistry(), target);

  return withProjectControlLock(engine.context, () =>
    transitionInSection(engine, intent, target, workspace, update),
  );
}

/** The lock-held half of {@link transition}: the caller holds the project control lock. */
async function transitionInSection(
  engine: SpecFlowEngine,
  intent: WorkspaceExecutionIntent,
  target: WorkspaceExecutionTarget,
  workspace: ClaimWorkspace,
  update: ExecutionUpdate,
): Promise<WorkspaceExecutionJournal> {
  const record = await readExecutionJournal(engine.context, intent.operationId);
  if (!record) {
    throw new WorkspaceExecutionError(
      'EXECUTION_RECOVERY_REQUIRED',
      'Execution admission is missing.',
    );
  }

  matching(record, intent, workspace);
  const latest = await readWorkspaceRegistry(engine.context);
  // A rebind or a new incarnation of the claimed workspace under a running agent is never accepted;
  // other registry changes (another checkout's Create or Close) are (ADR 0028).
  assertSameIncarnation(engine, latest, target, workspace);
  assertSpecificationBinding(latest, target, workspace, 'EXECUTION_RECOVERY_REQUIRED');

  const result = update(record);
  if (!isDeepStrictEqual(result, record)) {
    await publishExecutionJournal(engine.context, result);
  }

  return result;
}

/** Runtime must await this boundary BEFORE invoking the provider driver. */
export function markWorkspaceExecutionDispatched(
  engine: SpecFlowEngine,
  intent: WorkspaceExecutionIntent,
  target: WorkspaceExecutionTarget = {},
) {
  return transition(engine, intent, target, (record) => {
    if (record.phase !== 'admitted') {
      throw new WorkspaceExecutionError(
        'EXECUTION_RECOVERY_REQUIRED',
        'Execution cannot dispatch in its current phase.',
      );
    }

    return { ...record, phase: 'dispatched' };
  });
}

export function markWorkspaceExecutionUnknown(
  engine: SpecFlowEngine,
  intent: WorkspaceExecutionIntent,
  target: WorkspaceExecutionTarget = {},
) {
  return transition(engine, intent, target, (record) =>
    record.phase === 'settled' ? record : { ...record, phase: 'unknown' },
  );
}

/** Only an admission whose native-process boundary was never crossed can be abandoned without a receipt. */
export function abandonWorkspaceExecutionAdmission(
  engine: SpecFlowEngine,
  intent: WorkspaceExecutionIntent,
  target: WorkspaceExecutionTarget = {},
) {
  return transition(engine, intent, target, (record) => {
    if (record.phase === 'settled' && record.settlement?.kind === 'not-dispatched') {
      return record;
    }

    if (record.phase !== 'admitted') {
      throw new WorkspaceExecutionError(
        'EXECUTION_RECOVERY_REQUIRED',
        'Possibly dispatched execution requires positive settlement evidence.',
      );
    }

    return { ...record, phase: 'settled', settlement: { kind: 'not-dispatched' } };
  });
}

/** Trusted Runtime boundary only: no HTTP force-success/failure operation is exposed. */
export function settleWorkspaceExecution(
  engine: SpecFlowEngine,
  intent: WorkspaceExecutionIntent,
  receipt: WorkspaceExecutionReceipt,
  target: WorkspaceExecutionTarget = {},
) {
  assertReceiptOf(intent, receipt);

  return transition(engine, intent, target, settlementOf(receipt));
}

/**
 * {@link settleWorkspaceExecution} inside a project control-lock section the caller already holds
 * (the control lock is not re-entrant): the finalize section of an agent attempt publishes its step
 * state and then settles the claim in one section (`workflow/agent/finalize`). It never takes the
 * lock; called without it, it refuses before reading anything.
 */
export async function settleWorkspaceExecutionInSection(
  engine: SpecFlowEngine,
  intent: WorkspaceExecutionIntent,
  receipt: WorkspaceExecutionReceipt,
  target: WorkspaceExecutionTarget = {},
): Promise<WorkspaceExecutionJournal> {
  if (!holdsProjectControlLock(engine.context)) {
    throw new Error('The lock-held settlement runs inside a project control-lock section.');
  }

  validateExecutionIntent(intent);
  assertReceiptOf(intent, receipt);
  const workspace = targetWorkspace(engine, await engine.readRegistry(), target);

  return transitionInSection(engine, intent, target, workspace, settlementOf(receipt));
}

function assertReceiptOf(intent: WorkspaceExecutionIntent, receipt: WorkspaceExecutionReceipt) {
  validateExecutionReceipt(receipt);
  if (receipt.invocationId !== intent.operationId) {
    throw new WorkspaceExecutionError(
      'EXECUTION_CONFLICT',
      'Settlement belongs to another invocation.',
    );
  }
}

/** The native-result settlement: idempotent for the same receipt, never of an undispatched claim. */
function settlementOf(receipt: WorkspaceExecutionReceipt): ExecutionUpdate {
  return (record) => {
    const settlement = { kind: 'native-result' as const, receipt: structuredClone(receipt) };
    if (record.phase === 'settled') {
      if (!isDeepStrictEqual(record.settlement, settlement)) {
        throw new WorkspaceExecutionError(
          'EXECUTION_CONFLICT',
          'Settled execution receipt cannot change.',
        );
      }

      return record;
    }

    if (record.phase === 'admitted') {
      throw new WorkspaceExecutionError(
        'EXECUTION_CONFLICT',
        'Undispatched execution cannot have a native result.',
      );
    }

    return { ...record, phase: 'settled', settlement };
  };
}
