import { SpecCapabilities } from '@nevo/specflow-contracts/specs';
import { readBranchUpdateOccupants, type SpecFlowEngine } from '@nevo/specflow-engine';
import type { FastifyRequest } from 'fastify';

import { specScope } from '../scope';

/**
 * Requires `capability` on every Specification of the checkout of `specId`: they share its branch.
 * The route has checked `specId` itself. Answers those Specifications.
 */
export async function authorizeCheckout(
  request: FastifyRequest,
  engine: SpecFlowEngine,
  specId: string,
  capability: 'UpdateBranch' | 'PushBranch' | 'MergeChangeRequest',
): Promise<readonly string[]> {
  const occupants = (await readBranchUpdateOccupants(engine, specId)).map((each) => each.specId);
  for (const occupant of occupants) {
    if (occupant !== specId) {
      request.authz.require({
        resource: SpecCapabilities,
        capability: SpecCapabilities.capabilities[capability],
        scope: specScope(engine.context.project.projectId, occupant),
      });
    }
  }

  return occupants;
}
