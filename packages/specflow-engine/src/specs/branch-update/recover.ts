/**
 * Recover (#264) and the resumption of open updates at Runtime start.
 */
import type { SpecFlowEngine } from '../../application';
import { judgeExecutor, ownExecutorIdentity } from '../durable';
import { gitOperationState, holdBridge, listBridgeRefs, releaseBridge } from './git';
import { listBranchUpdateJournalsDetailed, transitionBranchUpdateJournal } from './journal-store';
import { BRANCH_UPDATE_STAGE_FACTS, branchUpdateError } from './model';
import { nowIso, settleFromEvidence, type BranchUpdateHooks } from './steps';
import { type BranchUpdateOperationView, inProcess, openJournal, viewOf } from './operation-view';

/**
 * Check again: decides the update's stage from Git evidence (crash cuts, a merge committed or
 * aborted with plain Git). A stage the Engine was changing Git in is taken over only when the
 * process that ran it is provably gone (`confirmStopped` asserts it where that cannot be proven).
 * `release` ends a `recovery-required` update without any Git effect (SpecFlow stops tracking it),
 * only while no Git operation is in progress in the checkout.
 */
export async function recoverBranchUpdate(
  engine: SpecFlowEngine,
  input: {
    readonly specId: string;
    readonly operationId: string;
    readonly release?: boolean;
    readonly confirmStopped?: boolean;
  },
  hooks: BranchUpdateHooks = {},
): Promise<BranchUpdateOperationView> {
  const journal = await openJournal(engine, input.specId, input.operationId);
  if (BRANCH_UPDATE_STAGE_FACTS[journal.stage].settled) {
    if (journal.plan.bridge !== undefined) {
      await releaseBridge(journal.plan.root, journal.operationId);
    }

    return viewOf(engine, journal);
  }

  return inProcess(journal.operationId, async () => {
    if (journal.plan.bridge !== undefined) {
      await holdBridge(journal.plan.root, journal.operationId, journal.plan.bridge.commit);
    }

    if (input.release === true) {
      if (journal.stage !== 'recovery-required') {
        throw branchUpdateError(
          'BRANCH_UPDATE_STATE_INVALID',
          'Only an update that needs recovery can be released.',
        );
      }

      const state = await gitOperationState(journal.plan.root);
      if (
        state.mergeHead !== undefined ||
        state.otherOperation !== undefined ||
        state.indexLocked
      ) {
        throw branchUpdateError(
          'BRANCH_UPDATE_RECOVERY_REQUIRED',
          'A Git operation is still in progress in this checkout: finish or abort it with Git first.',
          { facts: state },
        );
      }

      const released = await transitionBranchUpdateJournal(
        engine.context,
        journal.operationId,
        ['recovery-required'],
        'aborted',
        { outcome: 'released' },
        nowIso(),
      );

      return viewOf(engine, released);
    }

    if (BRANCH_UPDATE_STAGE_FACTS[journal.stage].mutating && journal.executor !== undefined) {
      const verdict = await judgeExecutor(journal.executor, await ownExecutorIdentity(), {
        activeInProcess: false,
        ...(input.confirmStopped === true ? { confirmStopped: true } : {}),
      });
      if (verdict.kind === 'held') {
        throw branchUpdateError(
          'BRANCH_UPDATE_BUSY',
          'Another SpecFlow process may still be running this update. Retry when it has stopped, ' +
            'or confirm that it has stopped.',
          { executor: verdict.state },
        );
      }
    }

    return viewOf(engine, await settleFromEvidence(engine, journal, hooks));
  });
}

/**
 * At Runtime start: decides every update left in a stage the Engine was changing Git in, from Git
 * evidence. `conflicts` and `recovery-required` wait for the owner. Never throws for one update.
 */
export async function resumeBranchUpdates(
  engine: SpecFlowEngine,
): Promise<readonly BranchUpdateOperationView[]> {
  const resumed: BranchUpdateOperationView[] = [];
  const { journals, unsupported } = await listBranchUpdateJournalsDetailed(engine.context);
  // A bridge ref whose update is not open any more (a crash between settling and its release). A
  // journal this Engine cannot read may still be an open update's: its ref is kept.
  const open = new Set([
    ...journals
      .filter((journal) => !BRANCH_UPDATE_STAGE_FACTS[journal.stage].settled)
      .map((journal) => journal.operationId),
    ...unsupported,
  ]);
  for (const operationId of await listBridgeRefs(engine.workspace.root).catch(() => [])) {
    if (!open.has(operationId)) {
      await releaseBridge(engine.workspace.root, operationId).catch(() => undefined);
    }
  }

  for (const journal of journals) {
    if (!BRANCH_UPDATE_STAGE_FACTS[journal.stage].mutating) {
      continue;
    }

    try {
      resumed.push(
        await recoverBranchUpdate(engine, {
          specId: journal.plan.specId,
          operationId: journal.operationId,
        }),
      );
    } catch {
      // Left for the owner's recovery.
    }
  }

  return resumed;
}
