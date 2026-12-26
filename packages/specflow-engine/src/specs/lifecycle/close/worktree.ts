import type { SpecFlowEngine } from '../../../application';
import type { CloseFilesChoice } from '../cleanup/model';
import { cleanUpClosedWorktree, type FinishedClose } from '../cleanup/resume';
import { CloseOperationError, isCleanupPending, type CloseJournal } from '../model';
import { reserveCloseOperation } from '../reservation';
import { advanceCloseIntegration } from './integration';
import { requireQuietCheckoutBeforeClose } from '../checkout-quiescence';
import { releaseRefusedClose, type HeldClose } from './release';

/** Merges the admitted worktree and removes it; a refusal releases the operation and is thrown. */
async function finishAdmitted(
  engine: SpecFlowEngine,
  admitted: CloseJournal,
  files: CloseFilesChoice | undefined,
): Promise<FinishedClose> {
  const { operationId } = admitted.plan;
  const held: HeldClose = { journal: admitted };
  let journal: CloseJournal;
  try {
    await requireQuietCheckoutBeforeClose(engine, admitted);
    journal = await advanceCloseIntegration(engine, held);
  } catch (error) {
    await releaseRefusedClose(engine, held).catch(() => undefined);

    throw error;
  }

  if (journal.stage !== 'completed' && !isCleanupPending(journal.stage)) {
    throw new CloseOperationError(
      'CLOSE_RECOVERY_REQUIRED',
      'Close is nonterminal; reconcile its exact Git/registry effect before continuing.',
    );
  }

  return cleanUpClosedWorktree(engine, operationId, files);
}

/**
 * T13 Engine application operation; owns the whole single-identity lifecycle.
 * It does not archive, alter status or inspect any workflow exit gate.
 *
 * Incompletely observed Git mutations remain owned and fail closed; they need
 * explicit operator reconciliation, not automatic retry after restart.
 */
export async function closeWorktree(
  engine: SpecFlowEngine,
  request: {
    readonly operationId: string;
    readonly specId: string;
    /** Person-initiated: finish after the content was already merged externally (#157). */
    readonly finishAfterExternalMerge?: boolean;
    readonly files?: CloseFilesChoice;
  },
): Promise<FinishedClose> {
  const admitted = await reserveCloseOperation(engine, { ...request, kind: 'worktree-close' });

  return finishAdmitted(engine, admitted.journal, request.files);
}

/**
 * I03: explicit workspace-scoped Close. The registry, not the caller, chooses
 * every canonical occupant. Publication is once per branch and the subsequent
 * CAS transfers every pinned binding together before the worktree is removed.
 */
export async function closeWorkspace(
  engine: SpecFlowEngine,
  request: {
    readonly operationId: string;
    readonly workspaceId: string;
    readonly files?: CloseFilesChoice;
  },
): Promise<FinishedClose> {
  const admitted = await reserveCloseOperation(engine, { ...request, kind: 'workspace-close' });

  return finishAdmitted(engine, admitted.journal, request.files);
}
