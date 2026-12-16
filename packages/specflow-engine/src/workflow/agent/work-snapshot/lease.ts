import type { ResolvedProjectHome } from '../../../project/home/home';
import { withProjectControlLock } from '../../../project/control-lock';
import {
  captureExecutorIdentity,
  judgeExecutor,
  markLeaseActive,
  markLeaseIdle,
  readCheckoutLease,
  removeCheckoutLeaseOf,
  writeCheckoutLease,
  type LeaseErrors,
} from '../../../specs/durable';
import { SpecificationBusyError, WorkflowError } from '../../errors';

/**
 * The checkout lease (ADR 0018 decision 8) for the work operations (#328, ADR 0037): securing,
 * cleaning and restoring files writes the checkout's real index and files, so no commit batch of the
 * document queue and no manual commit may run in that checkout meanwhile. The same lease file the
 * queue and the manual commit take; a holder that may still run makes the operation busy.
 */

const errors: LeaseErrors = {
  invalid: () =>
    new WorkflowError(
      'WORKFLOW_STATE_CORRUPT',
      'The checkout lease is corrupt; the operator must inspect it.',
    ),
};

function busy(): SpecificationBusyError {
  return new SpecificationBusyError(
    'A commit is running in this checkout; retry once it has finished.',
    { cause: 'commit-in-progress' },
  );
}

async function assertFree(context: ResolvedProjectHome, workspaceId: string): Promise<void> {
  const lease = await readCheckoutLease(context, workspaceId, errors);
  if (lease === undefined) {
    return;
  }

  const verdict = await judgeExecutor(lease.executor, await captureExecutorIdentity(), {
    activeInProcess: false,
  });
  if (verdict.kind === 'held') {
    throw busy();
  }
}

/**
 * Inside a control-lock section the caller already holds: refuses while another process may hold
 * the checkout's lease, or this process runs a batch or a commit in it. Nothing can take the lease
 * while the section lasts, so `work` runs without writing one.
 */
export async function inSectionWithoutLease<T>(
  context: ResolvedProjectHome,
  workspaceId: string,
  work: () => Promise<T>,
): Promise<T> {
  if (!markLeaseActive(workspaceId)) {
    throw busy();
  }

  try {
    await assertFree(context, workspaceId);

    return await work();
  } finally {
    markLeaseIdle(workspaceId);
  }
}

/**
 * Outside any lock section: takes the lease in a short control-lock section, runs `work` holding it,
 * then releases it. A crash leaves a lease of a dead executor, which the next holder takes over.
 */
export async function withCheckoutLease<T>(
  context: ResolvedProjectHome,
  workspaceId: string,
  operationId: string,
  work: () => Promise<T>,
): Promise<T> {
  if (!markLeaseActive(workspaceId)) {
    throw busy();
  }

  try {
    await withProjectControlLock(
      context,
      async () => {
        await assertFree(context, workspaceId);
        await writeCheckoutLease(
          context,
          {
            workspaceId,
            executor: await captureExecutorIdentity(),
            batchId: operationId,
            acquiredAt: new Date().toISOString(),
          },
          errors,
        );
      },
      { waitMs: 25000 },
    );
    try {
      return await work();
    } finally {
      await removeCheckoutLeaseOf(context, workspaceId, operationId, errors);
    }
  } finally {
    markLeaseIdle(workspaceId);
  }
}
