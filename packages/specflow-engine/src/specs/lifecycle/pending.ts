import type { SpecFlowEngine } from '../../application';
import { listCloseJournals } from './journal/store';
import {
  CloseOperationError,
  isCleanupPending,
  isCloseEffective,
  type CloseJournal,
} from './model';
import type { CloseRequest } from './preflight';

/**
 * The Close of a Specification that is still to be finished: one that stopped on its way, before one
 * whose archive is not merged, before one that only has a worktree to remove.
 */
export async function findPendingClose(
  engine: SpecFlowEngine,
  specId: string,
): Promise<CloseJournal | undefined> {
  const { specBindings } = await engine.readRegistry();
  const binding = specBindings.find((item) => item.specId === specId);
  const journals = (await listCloseJournals(engine.context)).filter((journal) =>
    concerns(journal, specId),
  );

  return (
    journals.find((journal) => !isCloseEffective(journal.stage)) ??
    // The Close that merges the archive binds the Specification to another checkout.
    journals.find(
      ({ stage, plan }) =>
        stage === 'archived-linked-awaiting-integration' &&
        binding?.workspaceId === plan.source.workspaceId &&
        binding.generation === plan.bindingGeneration,
    ) ??
    journals.find((journal) => isCleanupPending(journal.stage))
  );
}

/**
 * Refuses a new Close (`CLOSE_OPERATION_PENDING`) while an earlier one has to be finished instead.
 * A merged worktree that is still on disk does not stop the Specification from being closed later.
 */
export async function assertNoPendingClose(
  engine: SpecFlowEngine,
  request: CloseRequest,
): Promise<void> {
  const pending = (await listCloseJournals(engine.context)).find(
    (journal) =>
      journal.plan.operationId !== request.operationId &&
      isSameSubject(journal, request) &&
      (!isCloseEffective(journal.stage) ||
        (isCleanupPending(journal.stage) && journal.plan.kind === 'specification-close')),
  );
  if (pending) {
    throw new CloseOperationError('CLOSE_OPERATION_PENDING', 'An earlier Close is not finished.', {
      heldBy: { kind: 'close', operationId: pending.plan.operationId },
      explained: true,
    });
  }
}

function isSameSubject(journal: CloseJournal, request: CloseRequest): boolean {
  return request.kind === 'workspace-close'
    ? journal.plan.source.workspaceId === request.workspaceId
    : concerns(journal, request.specId);
}

function concerns({ plan }: CloseJournal, specId: string): boolean {
  return (
    plan.specId === specId || (plan.occupants ?? []).some((occupant) => occupant.specId === specId)
  );
}
