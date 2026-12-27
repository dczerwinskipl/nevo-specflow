import { gitOperationRemedy } from '../../../version-control/git/unfinished-operation';
import { GitOperationInProgressError } from '../../errors';
import type { AgentAttemptDependencies } from '../dependencies';

/**
 * Refuses (`WORKFLOW_GIT_OPERATION_IN_PROGRESS`) what an unfinished Git operation in the checkout
 * would leave without its commit; `refused` says what did not happen. Read-only and lock-free.
 */
export async function assertNoGitOperation(
  { boundary }: Pick<AgentAttemptDependencies, 'boundary'>,
  workspaceId: string,
  refused: string,
): Promise<void> {
  const operation = await boundary.unfinishedGitOperation(workspaceId);
  if (operation !== undefined) {
    throw new GitOperationInProgressError(
      `${refused}: ${gitOperationRemedy(operation)}`,
      operation,
    );
  }
}
