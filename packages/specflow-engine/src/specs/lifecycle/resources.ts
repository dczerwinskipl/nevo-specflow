import type { ResolvedProjectHome } from '../../project/home/home';
import {
  agentTurnClaimMessage,
  assertSharedResourcesAvailable,
  readExecutionClaimOn,
  SharedResourceError,
} from '../coordination/resources';
import type { ClaimSelf } from '../durable';
import { CloseOperationError, type ClosePlan } from './model';

export {
  resourcesForCreate,
  sortedResources,
  overlaps,
  type MutationResource,
} from '../coordination/resources';

/** Lifecycle error mapping at the Close boundary, not within Create. */
export async function assertResourcesAvailable(
  context: ResolvedProjectHome,
  resources: readonly string[],
  self?: ClaimSelf,
): Promise<void> {
  try {
    await assertSharedResourcesAvailable(context, resources, self);
  } catch (error) {
    if (error instanceof SharedResourceError) {
      throw new CloseOperationError(
        error.code === 'RESOURCE_CONFLICT' ? 'CLOSE_CONFLICT' : 'CLOSE_JOURNAL_CORRUPT',
        error.message,
        error.holder ? { heldBy: error.holder } : {},
      );
    }

    throw error;
  }
}

/**
 * For a preview: refuses as {@link assertResourcesAvailable} does at the admission while an agent Turn
 * holds the checkout the Close merges into, or archives in when that is the primary checkout.
 */
export async function assertNoAgentInTarget(
  context: ResolvedProjectHome,
  { target }: ClosePlan,
): Promise<void> {
  const holder =
    target && (await readExecutionClaimOn(context, ['checkout:' + target.workspaceId]));
  if (holder) {
    throw new CloseOperationError('CLOSE_CONFLICT', agentTurnClaimMessage(holder.phase), {
      heldBy: holder,
    });
  }
}
