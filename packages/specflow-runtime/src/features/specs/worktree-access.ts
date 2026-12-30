import { RepositoryCapabilities } from '@nevo/specflow-contracts/documents';
import { SpecCapabilities } from '@nevo/specflow-contracts/specs';
import type { Scope } from '@nevo/authorization';

import type { RequestAuthorization } from '../auth';
import { specScope } from './scope';

const { View, ViewWorktree } = RepositoryCapabilities.capabilities;

/** The Specifications of a checkout, whose uncommitted work it can hold. */
export type CheckoutSpecifications = () => Promise<readonly string[]>;

const ofProject = (projectId: string | undefined) => {
  const scope: Scope = projectId === undefined ? {} : { projectId };

  return [View, ViewWorktree].map((capability) => ({
    resource: RepositoryCapabilities,
    capability,
    scope,
  }));
};

const ofSpecifications = (projectId: string | undefined, specIds: readonly string[]) =>
  specIds.map((specId) => ({
    resource: SpecCapabilities,
    capability: SpecCapabilities.capabilities.View,
    scope: specScope(projectId, specId),
  }));

/**
 * Who reads what the uncommitted files of a Specification's checkout hold (ADR 0039): who may read the
 * project's repository and its uncommitted files, both at the project, and may see every Specification
 * of the checkout, because the files can be the work of any of them. The only place that says it; the
 * route has checked `spec.view` on the Specification it names.
 */
export async function canViewWorktree(
  authz: RequestAuthorization,
  projectId: string | undefined,
  specifications: CheckoutSpecifications,
): Promise<boolean> {
  return (
    projectId !== undefined &&
    ofProject(projectId).every((check) => authz.can(check)) &&
    ofSpecifications(projectId, await specifications()).every((check) => authz.can(check))
  );
}

/** Refuses a caller for whom {@link canViewWorktree} is false; the project first, without a read. */
export async function requireViewWorktree(
  authz: RequestAuthorization,
  projectId: string | undefined,
  specifications: CheckoutSpecifications,
): Promise<void> {
  ofProject(projectId).forEach((check) => authz.require(check));
  ofSpecifications(projectId, await specifications()).forEach((check) => authz.require(check));
}
