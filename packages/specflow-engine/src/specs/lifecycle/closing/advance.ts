import type { SpecFlowEngine } from '../../../application';
import type { CloseFilesChoice } from '../cleanup/model';
import { readCloseJournal } from '../journal/store';
import { CloseOperationError, type CloseJournal } from '../model';

/** What {@link advanceClosing} came to. */
export interface ClosingInProgress {
  readonly status: 'in-progress';
  readonly journal: CloseJournal;
}

/** Takes a Close through a change request as far as it can go now. */
export async function advanceClosing(
  engine: SpecFlowEngine,
  operationId: string,
  _files?: CloseFilesChoice,
): Promise<ClosingInProgress> {
  const journal = await readCloseJournal(engine.context, operationId);
  if (journal?.plan.via === undefined) {
    throw new CloseOperationError('CLOSE_CONFLICT', 'It is no Close through a change request.');
  }

  return { status: 'in-progress', journal };
}
