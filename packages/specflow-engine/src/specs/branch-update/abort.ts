/**
 * Abort (#264): `git merge --abort` after confirmation, with what it verified and left behind.
 */
import type { SpecFlowEngine } from '../../application';
import { gitOperationState, resolveCommit, statusEntries } from './git';
import { branchUpdateError, type BranchUpdateJournal } from './model';
import { assertNoTurn, runAbortStep, settleFromEvidence, type BranchUpdateHooks } from './steps';
import { type BranchUpdateOperationView, inProcess, openJournal, viewOf } from './operation-view';
import { readinessOf } from './readiness';
import { movedToRefusal } from './resolver';

/** What Abort verified, and what it left in the checkout (never deleted). */
export interface BranchUpdateAbortReport {
  readonly operation: BranchUpdateOperationView;
  /** HEAD is the commit the update started on. */
  readonly headRestored: boolean;
  /** No merge is in progress any more. */
  readonly mergeStateCleared: boolean;
  /** Untracked files left in the checkout (for example created while resolving). */
  readonly untrackedLeft: readonly string[];
  /** Tracked files that still differ from HEAD. */
  readonly modifiedLeft: readonly string[];
}

/**
 * Aborts the update (`git merge --abort`): allowed while no Turn holds the checkout. When resolution
 * edits exist (a conflict file resolved or staged, a change outside the conflicts) it needs
 * `confirmDestructive`. From `recovery-required` it is allowed only after a recheck confirms Git's
 * own merge state of this update (it then goes back to `conflicts` first).
 */
export async function abortBranchUpdate(
  engine: SpecFlowEngine,
  input: {
    readonly specId: string;
    readonly operationId: string;
    readonly confirmDestructive?: boolean;
  },
  hooks: BranchUpdateHooks = {},
): Promise<BranchUpdateAbortReport> {
  let journal = await openJournal(engine, input.specId, input.operationId);
  if (journal.stage !== 'conflicts' && journal.stage !== 'recovery-required') {
    throw branchUpdateError(
      'BRANCH_UPDATE_STATE_INVALID',
      `The branch update is ${journal.stage}: it cannot be aborted.`,
      { stage: journal.stage },
    );
  }

  return inProcess(journal.operationId, async () => {
    // Git holding the index lock is its own refusal, whatever stage the evidence would decide.
    if ((await gitOperationState(journal.plan.root)).indexLocked) {
      throw indexLockedAbort();
    }

    journal = await settleFromEvidence(engine, journal);
    if (journal.stage === 'recovery-required') {
      throw branchUpdateError(
        'BRANCH_UPDATE_ABORT_BLOCKED',
        "The checkout is not in this update's merge state, so SpecFlow cannot abort it safely. Check the facts and recover it.",
        { reason: 'recovery-unsafe', facts: journal.facts },
      );
    }

    if (journal.stage !== 'conflicts') {
      // Committed or aborted with plain Git meanwhile: nothing left to abort.
      return reportOf(engine, journal);
    }

    // Read early for a clear refusal; the abort's publication checks it again under the lock.
    await assertNoTurn(engine, journal.plan.workspaceId, 'BRANCH_UPDATE_ABORT_BLOCKED');
    if ((await gitOperationState(journal.plan.root)).indexLocked) {
      throw indexLockedAbort();
    }

    const readiness = await readinessOf(engine, journal, {});
    const edits =
      readiness.conflicts.some((state) => state.edited) || readiness.outsideChanges.length > 0;
    if (edits && input.confirmDestructive !== true) {
      throw branchUpdateError(
        'BRANCH_UPDATE_ABORT_BLOCKED',
        'Abort discards the resolution of the conflicts and the changes staged since the merge; ' +
          'untracked files stay. Confirm to abort.',
        {
          reason: 'confirmation-required',
          resolved: readiness.conflicts.filter((state) => state.edited).map((state) => state.path),
          outside: readiness.outsideChanges,
        },
      );
    }

    const settled = await runAbortStep(engine, journal, hooks).catch(movedToRefusal);

    return reportOf(engine, settled);
  });
}

function indexLockedAbort() {
  return branchUpdateError(
    'BRANCH_UPDATE_ABORT_BLOCKED',
    'Git holds the index lock of this checkout: retry when it is released.',
    { reason: 'index-locked' },
  );
}

async function reportOf(
  engine: SpecFlowEngine,
  journal: BranchUpdateJournal,
): Promise<BranchUpdateAbortReport> {
  const root = journal.plan.root;
  const state = await gitOperationState(root);
  const status = await statusEntries(root);

  return {
    operation: await viewOf(engine, journal),
    headRestored: (await resolveCommit(root, 'HEAD')) === journal.plan.head,
    mergeStateCleared: state.mergeHead === undefined,
    untrackedLeft: status.filter((entry) => entry.status === '??').map((entry) => entry.path),
    modifiedLeft: status.filter((entry) => entry.status !== '??').map((entry) => entry.path),
  };
}
