import type { SpecFlowEngine } from '../application';
import { resolveSpecification } from '../specs/discovery';
import {
  attemptCommitState,
  namedAttempt,
  NO_ATTEMPT_COMMIT_HOLDS,
  type AttemptCommitHolds,
  type AttemptCommitPathHold,
  type SpecificationAttemptCommitWait,
} from '../specs/uncommitted/attempts';
import { WorkflowError } from './errors';
import type { ExecutionHolds } from './operations/loaded-execution';
import type { ExecutionChange, WorkflowStore } from './state/store';

/**
 * The admission of a workflow write against the agent attempts whose own commit (D15) still waits
 * (Git on): while a finished attempt of a Specification (or of one of its Tasks) has its commit
 * pending or failed, its documents, Task drafts and execution state are uncommitted ledger entries
 * that the attempt commit takes, and only it. Every workflow write of that Specification would write
 * into those entries (the run records, the Task index, the Task files), so the attempt commit would
 * refuse them as mixed (`ATTEMPT_COMMIT_MIXED_AUTHORS`) and the owner's commit could not take them
 * either. So each such write is refused before anything is written, naming the attempt: the owner
 * retries its commit first. Other Specifications are unaffected: their workflow writes never touch
 * another Specification's paths.
 *
 * One rule for every writer: the execution store applies it to every change (start, finish, return,
 * wait re-evaluation, abandon, Confirm, Reject, Task create, edit, removal and status, an agent's
 * start), and the owner decisions on an agent's result ask it before they plan.
 */

/** The refusal while the holds cannot be read: whether an attempt's commit waits is unknown. */
export function unreadableAttemptJournals(): WorkflowError {
  return new WorkflowError(
    'WORKFLOW_STATE_CORRUPT',
    "An agent attempt's record cannot be read, so SpecFlow cannot tell whether the commit of its " +
      "work still waits. Repair or remove the unreadable record under the project's local state, " +
      'then try again.',
  );
}

/**
 * The workflow admission's view of the attempt commit holds of a checkout (the Engine's one answer,
 * `SpecFlowEngine.attemptCommitHolds`): the oldest waiting attempt of the Specification `specId` (of
 * the Specification itself or of one of its Tasks), or `undefined`. `WORKFLOW_STATE_CORRUPT` when
 * the holds cannot be read. Pure.
 */
export function specificationWaitOf(
  holds: AttemptCommitHolds,
  specId: string,
  ownExecution?: string,
): SpecificationAttemptCommitWait | undefined {
  if (!holds.readable) {
    throw unreadableAttemptJournals();
  }

  // A held suspension (`held-suspension`) holds its paths only: the owner's Confirm and Reject, and
  // the workflow writes of the Specification's other subjects, go on (ADR 0026 D15 amendment). A
  // write made for one of the waiting attempt's own Turns (`ownExecution`: the run change of the
  // owner's interrupt, ADR 0036) is that attempt's own entry, which its commit takes: never refused
  // by its own wait.
  return holds.holds.find(
    (hold) =>
      hold.wait.subject.specId === specId &&
      hold.wait.reason !== 'held-suspension' &&
      (ownExecution === undefined || !hold.invocations.has(ownExecution)),
  )?.wait;
}

/**
 * The suspensions held for the owner in the checkout of `holds` (any Specification bound to it),
 * oldest attempt first. `WORKFLOW_STATE_CORRUPT` when the holds cannot be read. Pure.
 */
export function heldSuspensionsOf(holds: AttemptCommitHolds): readonly AttemptCommitPathHold[] {
  if (!holds.readable) {
    throw unreadableAttemptJournals();
  }

  return holds.holds.filter((hold) => hold.wait.reason === 'held-suspension');
}

/**
 * {@link heldSuspensionsOf} of the Specification's own checkout: every suspension held there, of
 * this Specification or another one bound to the same checkout. Empty for a Specification whose
 * source is unavailable.
 */
export async function checkoutHeldSuspensions(
  engine: SpecFlowEngine,
  specId: string,
): Promise<readonly AttemptCommitPathHold[]> {
  const found = await resolveSpecification(engine, specId);
  if (found.status !== 'available') {
    return [];
  }

  return heldSuspensionsOf(
    (await engine.attemptCommitHolds?.(found.workspaceId)) ?? NO_ATTEMPT_COMMIT_HOLDS,
  );
}

/**
 * Every suspension held for the owner in the project, of every checkout (#378): one read of the
 * attempt journals (`SpecFlowEngine.projectHeldSuspensions`; none where no workflow is composed).
 * `WORKFLOW_STATE_CORRUPT` when one cannot be read, as {@link heldSuspensionsOf}.
 */
export async function projectHeldSuspensions(
  engine: SpecFlowEngine,
): Promise<readonly SpecificationAttemptCommitWait[]> {
  const held = (await engine.projectHeldSuspensions?.()) ?? { readable: true, waits: [] };
  if (!held.readable) {
    throw unreadableAttemptJournals();
  }

  return held.waits;
}

/**
 * {@link specificationWaitOf} of the holds of the Specification's own checkout (resolved here, so an
 * Engine opened on another checkout asks the right one). `undefined` for a Specification whose
 * source is unavailable: nothing of its workflow can be read or written then either.
 */
export async function specificationAttemptCommitWait(
  engine: SpecFlowEngine,
  specId: string,
  ownExecution?: string,
): Promise<SpecificationAttemptCommitWait | undefined> {
  const found = await resolveSpecification(engine, specId);
  if (found.status !== 'available') {
    return undefined;
  }

  const holds = (await engine.attemptCommitHolds?.(found.workspaceId)) ?? NO_ATTEMPT_COMMIT_HOLDS;

  return specificationWaitOf(holds, specId, ownExecution);
}

/** The refusal of a workflow write while `wait` holds the Specification. */
export function attemptCommitRequired(wait: SpecificationAttemptCommitWait): WorkflowError {
  const named = namedAttempt(wait);
  const state = attemptCommitState(wait);

  return new WorkflowError(
    'WORKFLOW_ATTEMPT_COMMIT_REQUIRED',
    `The commit of the agent's work in ${named} ${state}. Nothing of this Specification's workflow ` +
      'can change until it is committed, so that the agent and you never share an uncommitted file: ' +
      'retry the commit of that attempt, then try again.',
  );
}

/**
 * Refuses (`WORKFLOW_ATTEMPT_COMMIT_REQUIRED`) while an agent attempt of the Specification waits for
 * its commit.
 */
export async function assertNoAttemptCommitWait(
  holds: Pick<ExecutionHolds, 'attemptCommit'> | undefined,
  specId: string,
): Promise<void> {
  const wait = await holds?.attemptCommit?.(specId);
  if (wait !== undefined) {
    throw attemptCommitRequired(wait);
  }
}

/** Whether a change writes nothing (a replay): it is admitted whatever waits. */
function writesNothing(change: ExecutionChange): boolean {
  return (
    change.specification === undefined &&
    change.index === undefined &&
    (change.manifests ?? []).length === 0 &&
    (change.runs ?? []).length === 0 &&
    (change.documents ?? []).length === 0 &&
    (change.notes ?? []).length === 0 &&
    (change.noteEvents ?? []).length === 0
  );
}

/**
 * The store refusing every change of a Specification while one of its agent attempts waits for its
 * commit (see the module). Checked at `apply`, inside `serialize`, before anything is written. The
 * store of a running agent Turn or of its finalize (an owned claim) is not guarded: such a Turn was
 * admitted before any attempt of the project finished (one claim at a time), it writes only its own
 * attempt's entries, and refusing its finalize would hold its claim, which every commit (the waiting
 * attempt's Retry included) waits for.
 */
export function guardAttemptCommits(
  store: WorkflowStore,
  holds: Pick<ExecutionHolds, 'attemptCommit'>,
): WorkflowStore {
  return {
    read: (specId) => store.read(specId),
    taskFiles: (specId, taskId) => store.taskFiles(specId, taskId),
    taskFolderExists: (specId, taskId) => store.taskFolderExists(specId, taskId),
    readNotes: (specId, only) => store.readNotes(specId, only),
    async apply(specId, change) {
      if (!writesNothing(change)) {
        await assertNoAttemptCommitWait(holds, specId);
      }

      return store.apply(specId, change);
    },
  };
}
