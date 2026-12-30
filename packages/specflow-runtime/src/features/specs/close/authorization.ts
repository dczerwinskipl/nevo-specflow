import {
  planPublicCloseOperation,
  type PlanPublicCloseOptions,
  type PublicClosePlan,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import { ProjectGitCapabilities, SpecCapabilities } from '@nevo/specflow-contracts/specs';
import type { FastifyRequest } from 'fastify';

import { requireCapability, type RequestAuthorization } from '../../auth';
import { specScope } from '../scope';

export type SpecCloseKind = 'worktree-close' | 'specification-close';

/** The Specification-scoped grant of each kind of Close; it comes before every read of a Close. */
export function closeGrants(projectId: () => string | undefined) {
  const scope = (request: FastifyRequest) =>
    specScope(projectId(), (request.params as { specId: string }).specId);
  const { CloseWorktree, CloseSpecification } = SpecCapabilities.capabilities;

  return {
    'worktree-close': requireCapability({
      resource: SpecCapabilities,
      capability: CloseWorktree,
      scope,
    }),
    'specification-close': requireCapability({
      resource: SpecCapabilities,
      capability: CloseSpecification,
      scope,
    }),
  };
}

export function projectIntegrationAllowed(request: FastifyRequest, engine: SpecFlowEngine): void {
  request.authz.require({
    resource: ProjectGitCapabilities,
    capability: ProjectGitCapabilities.capabilities.Integrate,
    scope: { projectId: engine.context.project.projectId },
  });
}

/** Whether a person who started a Close through a pull request still may, as the routes ask it. */
export function mayCloseThroughRequest(
  authz: RequestAuthorization,
  projectId: string,
  specId: string,
): boolean {
  return (
    authz.can({
      resource: SpecCapabilities,
      capability: SpecCapabilities.capabilities.CloseSpecification,
      scope: specScope(projectId, specId),
    }) &&
    authz.can({
      resource: ProjectGitCapabilities,
      capability: ProjectGitCapabilities.capabilities.Integrate,
      scope: { projectId },
    })
  );
}

/** Strong project-wide grant, independent of ordinary Git integration permission. */
export function projectWorkspaceCloseAllowed(
  request: FastifyRequest,
  engine: SpecFlowEngine,
): void {
  request.authz.require({
    resource: ProjectGitCapabilities,
    capability: ProjectGitCapabilities.capabilities.CloseWorkspace,
    scope: { projectId: engine.context.project.projectId },
  });
}

export async function authorizedPlan(
  request: FastifyRequest,
  engine: SpecFlowEngine,
  kind: SpecCloseKind,
  specId: string,
  operationId: string,
  integrateToTargetBranch?: boolean,
  finishAfterExternalMerge?: boolean,
  options: PlanPublicCloseOptions = {},
): Promise<PublicClosePlan> {
  // Spec-scoped authentication precedes every operation-id/immutable-journal read.
  // Integration authority follows the Engine's immutable retry plan, not a
  // caller-supplied selector that could turn off whole-branch checks.
  const plan = await planPublicCloseOperation(
    engine,
    kind === 'worktree-close'
      ? {
          kind,
          operationId,
          specId,
          ...(finishAfterExternalMerge === undefined ? {} : { finishAfterExternalMerge }),
        }
      : // Specification Close never accepts finishAfterExternalMerge (owner decision 2026-11-20);
        // the schema already rejects a body that sends it, so it is never forwarded here.
        {
          kind,
          operationId,
          specId,
          ...(integrateToTargetBranch === undefined ? {} : { integrateToTargetBranch }),
        },
    options,
  );
  if (plan.integrationRequired) {
    projectIntegrationAllowed(request, engine);
  }

  return plan;
}
