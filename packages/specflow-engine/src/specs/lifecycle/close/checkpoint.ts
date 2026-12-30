import { isDeepStrictEqual } from 'node:util';

import type { SpecFlowEngine } from '../../../application';
import { withProjectControlLock } from '../../../project/control-lock';
import { deleteCloseJournal, publishCloseJournal, readCloseJournal } from '../journal/store';
import { CloseOperationError, type CloseJournal, type CloseOperationErrorCode } from '../model';

interface CheckpointGuard {
  readonly onConflict: string;
  readonly onConflictCode?: CloseOperationErrorCode;
  readonly onReadbackFailure: string;
  readonly verifyCurrent?: (current: CloseJournal) => Promise<void>;
}

/**
 * Close-only journal compare-and-publish. All eligibility checks supplied by
 * the phase execute under the same Project Home lock as the journal CAS.
 *
 * Never perform Git, filesystem effects, or process waits in verifyCurrent.
 * Their physical proofs belong before this checkpoint or to later recovery.
 */
export function publishCloseCheckpoint(
  engine: SpecFlowEngine,
  expected: CloseJournal,
  next: CloseJournal,
  guard: CheckpointGuard,
): Promise<CloseJournal> {
  return withProjectControlLock(engine.context, () =>
    publishCheckpointUnderLock(engine, expected, next, guard),
  );
}

/** {@link publishCloseCheckpoint} for a caller that holds the control lock, which nobody takes twice. */
export async function publishCheckpointUnderLock(
  engine: SpecFlowEngine,
  expected: CloseJournal,
  next: CloseJournal,
  guard: CheckpointGuard,
): Promise<CloseJournal> {
  if (
    next.plan.operationId !== expected.plan.operationId ||
    next.projectId !== expected.projectId ||
    next.gitInstanceId !== expected.gitInstanceId
  ) {
    throw new CloseOperationError('CLOSE_CONFLICT', 'Close checkpoint identity changed.');
  }

  const current = await readCloseJournal(engine.context, expected.plan.operationId);
  if (!current || !isDeepStrictEqual(current, expected)) {
    throw new CloseOperationError(guard.onConflictCode ?? 'CLOSE_CONFLICT', guard.onConflict);
  }

  await guard.verifyCurrent?.(current);
  await publishCloseJournal(engine.context, next);
  const recorded = await readCloseJournal(engine.context, expected.plan.operationId);
  if (!recorded || !isDeepStrictEqual(recorded, next)) {
    throw new CloseOperationError('CLOSE_RECOVERY_REQUIRED', guard.onReadbackFailure);
  }

  return recorded;
}

/**
 * Ends a Close that changed nothing by deleting its journal, and with it every claim. Compared like
 * a checkpoint: a journal that another call moved on in the meantime stays.
 */
export async function withdrawClose(engine: SpecFlowEngine, expected: CloseJournal): Promise<void> {
  const { operationId } = expected.plan;
  await withProjectControlLock(engine.context, async () => {
    const current = await readCloseJournal(engine.context, operationId);
    if (!isDeepStrictEqual(current, expected)) {
      throw new CloseOperationError('CLOSE_CONFLICT', 'Close journal changed before withdrawal.');
    }

    await deleteCloseJournal(engine.context, operationId);
  });
}
