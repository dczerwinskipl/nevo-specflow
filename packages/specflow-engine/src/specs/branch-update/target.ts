import type { SpecFlowEngine } from '../../application';
import {
  inspectRegisteredWorkspace,
  resolveSpecWorkspaceId,
} from '../../project/workspace/registry/registry';
import type {
  WorkspaceRegistration,
  WorkspaceRegistry,
} from '../../project/workspace/registry/types';
import { readProjectGitPolicy } from '../../version-control/worktrees/config';
import type { GitWorktreePolicy } from '../../version-control/worktrees/policy';
import { resolveSpecification } from '../discovery';
import type { CloseRepositoryBlocker } from '../lifecycle/model';
import { targetMissingBlocker } from '../lifecycle/preflight';
import { listWorkspaceSpecifications } from '../repository';
import { branchUpdateError, type IntegrationSource } from './model';

/** A Specification of the checkout, with the directory of its own records. */
export interface BranchUpdateOccupant {
  readonly specId: string;
  /** `specs/active/<slug>`. */
  readonly directory: string;
}

/** What an update of a Specification's branch acts on, resolved from the registry and the policy. */
export interface BranchUpdateTarget {
  readonly specId: string;
  readonly registry: WorkspaceRegistry;
  readonly workspace: WorkspaceRegistration;
  /** The verified checkout root. */
  readonly root: string;
  /** Every active Specification of the checkout (sorted by id), the asking one included. */
  readonly occupants: readonly BranchUpdateOccupant[];
  readonly policy: GitWorktreePolicy;
  readonly configRevision: string;
  /** The integration branch, resolved in Close's order (ADR 0038 D1), or the blocker that says none is. */
  readonly integration:
    | { readonly branch: string; readonly source: IntegrationSource }
    | { readonly missing: CloseRepositoryBlocker };
}

/**
 * Every active Specification of the checkout `specId` is in (sorted, `specId` included): an update
 * of a shared checkout changes the branch of each of them.
 */
export async function readBranchUpdateOccupants(
  engine: SpecFlowEngine,
  specId: string,
): Promise<readonly BranchUpdateOccupant[]> {
  return (await resolveBranchUpdateTarget(engine, specId)).occupants;
}

/**
 * Resolves the checkout, its Specifications and the integration branch of `specId`:
 *
 * 1. a linked workspace with a pinned `integrationDestination` → its branch;
 * 2. else `git.integrationTargetBranch` of the Project Home policy;
 * 3. else the `integration-target-missing` blocker with the candidate branches (never `main` assumed).
 *
 * Refuses `BRANCH_UPDATE_GIT_OFF` with Git off and `BRANCH_UPDATE_UNAVAILABLE` when the
 * Specification or its checkout cannot be used. Reads only.
 */
export async function resolveBranchUpdateTarget(
  engine: SpecFlowEngine,
  specId: string,
): Promise<BranchUpdateTarget> {
  const { policy, revision } = await readProjectGitPolicy(engine.context);
  if (!policy.enabled) {
    throw branchUpdateError(
      'BRANCH_UPDATE_GIT_OFF',
      'Git is off for this project: there is no branch to update. Turn Git on to use it.',
    );
  }

  const canonical = await resolveSpecification(engine, specId);
  if (canonical.status !== 'available' || canonical.specification.location !== 'active') {
    throw branchUpdateError(
      'BRANCH_UPDATE_UNAVAILABLE',
      'Only an active Specification whose checkout is available has a branch to update.',
    );
  }

  const registry = await engine.readRegistry();
  const inspected = await inspectRegisteredWorkspace(
    engine.context,
    registry,
    canonical.workspaceId,
  );
  if (inspected.status !== 'available') {
    throw branchUpdateError(
      'BRANCH_UPDATE_UNAVAILABLE',
      `The checkout of this Specification is not available: ${inspected.reason}`,
    );
  }

  const workspace = inspected.workspace;
  const occupants = (await listWorkspaceSpecifications(inspected.root))
    .filter(
      (entry) =>
        entry.location === 'active' &&
        resolveSpecWorkspaceId(registry, entry.specId) === workspace.workspaceId,
    )
    .map((entry) => ({ specId: entry.specId, directory: 'specs/active/' + entry.slug }))
    .sort((a, b) => (a.specId < b.specId ? -1 : a.specId > b.specId ? 1 : 0));
  if (!occupants.some((entry) => entry.specId === specId)) {
    throw branchUpdateError(
      'BRANCH_UPDATE_UNAVAILABLE',
      'The Specification is not in its registered checkout.',
    );
  }

  const pinned = workspace.kind === 'linked' ? workspace.integrationDestination?.branch : undefined;
  const integration =
    pinned !== undefined
      ? { branch: pinned, source: 'pinned' as const }
      : policy.integrationTargetBranch !== undefined
        ? { branch: policy.integrationTargetBranch, source: 'configured' as const }
        : { missing: await targetMissingBlocker(registry, workspace, policy, undefined) };

  return {
    specId,
    registry,
    workspace,
    root: inspected.root,
    occupants,
    policy,
    configRevision: revision,
    integration,
  };
}
