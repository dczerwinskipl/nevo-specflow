import type { SpecFlowEngine } from '../../application';
import {
  inspectRegisteredWorkspace,
  resolveSpecWorkspaceId,
} from '../../project/workspace/registry/registry';
import { runReadRequest } from '../../project/request-verification-memo';
import type {
  WorkspaceRegistration,
  WorkspaceRegistry,
} from '../../project/workspace/registry/types';
import { readProjectGitPolicy } from '../../version-control/worktrees/config';
import type { GitWorktreePolicy } from '../../version-control/worktrees/policy';
import { resolveSpecification } from '../discovery';
import { DocumentError } from '../document-rules/errors';
import type { CloseRepositoryBlocker } from '../lifecycle/model';
import { findCloseAwaitingMerge, isUnmergedArchive } from '../lifecycle/pending';
import { targetMissingBlocker } from '../lifecycle/preflight';
import { integrationBranchOf, type IntegrationBranch } from '../integration-branch';
import { listWorkspaceSpecifications } from '../repository';
import { attachedBranch, currentBranch, resolveCommit } from './git';
import { branchUpdateError } from './model';

/** A Specification of the checkout, with the directory of its own records. */
export interface BranchUpdateOccupant {
  readonly specId: string;
  /** `specs/active/<slug>`, or `specs/archive/<slug>` of an archived one that is not merged. */
  readonly directory: string;
  /** The `specs/active/<slug>` of an archived one: the integration branch still has its records there. */
  readonly formerDirectory?: string;
}

/** What every read of a branch needs, whoever made the branch. */
interface BranchFacts {
  readonly registry: WorkspaceRegistry;
  /** Where Git is asked. */
  readonly root: string;
  /** The Specifications of the checkout the update concerns (sorted by id), the asking one included. */
  readonly occupants: readonly BranchUpdateOccupant[];
  readonly policy: GitWorktreePolicy;
  readonly configRevision: string;
  /** The integration branch, resolved in Close's order (ADR 0038 D1), or the blocker that says none is. */
  readonly integration: IntegrationBranch | { readonly missing: CloseRepositoryBlocker };
}

/**
 * What an update of a Specification's branch acts on, resolved from the registry and the policy. `root`
 * is the verified root of its checkout, and the branch is the one checked out there.
 */
export interface BranchUpdateTarget extends BranchFacts {
  readonly specId: string;
  readonly workspace: WorkspaceRegistration;
  readonly named?: undefined;
}

/**
 * A branch of the repository by its name, for reads: no operation takes one. `root` is the main folder
 * of the project, which can be on another branch, so nothing here may ask for HEAD. It has no
 * `occupants`: which Specifications it has is not known here, and their records are files as any other.
 */
export interface NamedBranchTarget extends BranchFacts {
  readonly named: {
    readonly name: string;
    /** Its commit when it was resolved. During a rebase the one from before. */
    readonly head: string;
  };
}

export type BranchTarget = BranchUpdateTarget | NamedBranchTarget;

/** The commit a read of the branch starts from; `undefined`: the checkout has none. */
export const headOf = ({ root, named }: BranchTarget): Promise<string | undefined> =>
  named ? Promise.resolve(named.head) : resolveCommit(root, 'HEAD');

/** {@link attachedBranch} of the checkout, or the branch that was named. */
export const attachedBranchOf = ({ root, named }: BranchTarget): Promise<string | undefined> =>
  named ? Promise.resolve(named.name) : attachedBranch(root);

/** {@link currentBranch} of the checkout, or the branch that was named. */
export const currentBranchOf = ({ root, named }: BranchTarget): Promise<string | undefined> =>
  named ? Promise.resolve(named.name) : currentBranch(root);

/** The folders with the records of the checkout's Specifications, also where they were before a Close. */
export const recordDirectoriesOf = ({
  occupants,
}: Pick<BranchTarget, 'occupants'>): readonly string[] =>
  occupants.flatMap(({ directory, formerDirectory }) =>
    formerDirectory === undefined ? [directory] : [directory, formerDirectory],
  );

/**
 * Every Specification of the checkout `specId` is in that is active or whose Close waits for its
 * merge (sorted, `specId` included): an update of a shared checkout changes the branch of each of
 * them.
 */
export async function readBranchUpdateOccupants(
  engine: SpecFlowEngine,
  specId: string,
): Promise<readonly BranchUpdateOccupant[]> {
  return (await resolveBranchUpdateTarget(engine, specId)).occupants;
}

/**
 * The ids of the Specifications whose uncommitted work the checkout of `specId` can hold: `specId` and
 * the occupants {@link readBranchUpdateOccupants} names. Whatever the state of its branch, and also
 * with Git off.
 */
export function readCheckoutSpecifications(
  engine: SpecFlowEngine,
  specId: string,
): Promise<readonly string[]> {
  return runReadRequest(async () => {
    const found = await resolveSpecification(engine, specId);
    const registry = await engine.readRegistry();
    const workspace = registry.workspaces.find(
      ({ workspaceId }) => workspaceId === found.workspaceId,
    );
    if (found.status !== 'available' || !workspace) {
      throw new DocumentError(
        'SPEC_SOURCE_UNAVAILABLE',
        'The checkout of the Specification is unavailable.',
        { cause: 'checkout-unavailable' },
      );
    }

    const occupants = await occupantsOf(engine, registry, workspace, found.workspaceRoot, specId);

    return [...new Set([specId, ...occupants.map((occupant) => occupant.specId)])];
  });
}

/**
 * Resolves the checkout, its Specifications and the integration branch of `specId`:
 *
 * 1. a linked workspace with a pinned `integrationDestination` → its branch;
 * 2. else `git.integrationTargetBranch` of the Project Home policy;
 * 3. else the `integration-target-missing` blocker with the candidate branches (never `main` assumed).
 *
 * Refuses `BRANCH_UPDATE_GIT_OFF` with Git off and `BRANCH_UPDATE_UNAVAILABLE` when the
 * Specification or its checkout cannot be used. An archived Specification is accepted only while
 * it is in the linked worktree its Close archived it in, not merged (ADR 0045). Reads only.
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
  if (canonical.status !== 'available') {
    throw branchUpdateError(
      'BRANCH_UPDATE_UNAVAILABLE',
      'The checkout of this Specification is not available.',
    );
  }

  const registry = await engine.readRegistry();
  const { location } = canonical.specification;
  if (location === 'archive' && !(await isUnmergedArchive(engine, registry, specId))) {
    throw branchUpdateError(
      'BRANCH_UPDATE_UNAVAILABLE',
      'This Specification is archived. Its branch can be updated only until it is merged.',
    );
  }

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
  const occupants = await occupantsOf(engine, registry, workspace, inspected.root, specId);
  if (!occupants.some((entry) => entry.specId === specId)) {
    throw branchUpdateError(
      'BRANCH_UPDATE_UNAVAILABLE',
      'The Specification is not in its registered checkout.',
    );
  }

  const integration = integrationBranchOf(workspace, policy) ?? {
    missing: await targetMissingBlocker(registry, workspace, policy, undefined),
  };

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

/** `asking` is one of them even when its Close is finished and only archived it. */
async function occupantsOf(
  engine: SpecFlowEngine,
  registry: WorkspaceRegistry,
  workspace: WorkspaceRegistration,
  root: string,
  asking: string,
): Promise<BranchUpdateOccupant[]> {
  const occupants: BranchUpdateOccupant[] = [];
  for (const { specId, slug, location } of await listWorkspaceSpecifications(root)) {
    if (resolveSpecWorkspaceId(registry, specId) !== workspace.workspaceId) {
      continue;
    }

    const active = 'specs/active/' + slug;
    if (location === 'active') {
      occupants.push({ specId, directory: active });
    } else if (
      workspace.kind === 'linked' &&
      (specId === asking || (await findCloseAwaitingMerge(engine, registry, specId)))
    ) {
      occupants.push({
        specId,
        directory: 'specs/archive/' + slug,
        formerDirectory: active,
      });
    }
  }

  return occupants.sort((a, b) => (a.specId < b.specId ? -1 : a.specId > b.specId ? 1 : 0));
}
