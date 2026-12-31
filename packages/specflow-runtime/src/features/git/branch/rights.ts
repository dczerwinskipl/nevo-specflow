import { RepositoryCapabilities } from '@nevo/specflow-contracts/documents';
import type { FastifyRequest } from 'fastify';

import { requireCapability } from '../../auth';
import { SpecCapabilities, type ProjectIdSource } from '../../specs';

/** The rights to what a caller does with a branch, the same ones as for a Specification's. */
export type BranchRight = 'PushBranch' | 'UpdateBranch' | 'MergeChangeRequest';

/**
 * Who may do what with a branch by its name. It belongs to no Specification, so every right is asked for
 * at the project: one that somebody has on some Specifications gives nothing here.
 */
export function branchRights(projectId: ProjectIdSource) {
  const scope = (): Readonly<Record<string, string>> => {
    const project = projectId();

    return project === undefined ? {} : { projectId: project };
  };

  const view = requireCapability({
    resource: RepositoryCapabilities,
    capability: RepositoryCapabilities.capabilities.View,
    scope,
  });

  return {
    /** What every route asks for: `repository.view`. */
    view,
    toWrite: (right: BranchRight) => [
      view,
      requireCapability({
        resource: SpecCapabilities,
        capability: SpecCapabilities.capabilities[right],
        scope,
      }),
    ],
    can: (request: FastifyRequest, right: BranchRight): boolean =>
      projectId() !== undefined &&
      request.authz.can({
        resource: SpecCapabilities,
        capability: SpecCapabilities.capabilities[right],
        scope: scope(),
      }),
  };
}
