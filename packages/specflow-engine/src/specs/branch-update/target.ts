import type { DocumentErrorCode } from '@nevo/specflow-contracts/documents';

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
import type { HidingRules } from '../../workflow/checkout-git/commit-changes/hidden';
import type { GitWorktreePolicy } from '../../version-control/worktrees/policy';
import { readLocalBranch } from '../../version-control/git/local-branch';
import { samePath } from '../../version-control/git/checkouts';
import { resolveSpecification } from '../discovery';
import { DocumentError } from '../document-rules/errors';
import type { CloseRepositoryBlocker } from '../lifecycle/model';
import { findCloseAwaitingMerge, isUnmergedArchive } from '../lifecycle/pending';
import { targetMissingBlocker } from '../lifecycle/preflight';
import { integrationBranchOf, type IntegrationBranch } from '../integration-branch';
import {
  findWorktreeOf,
  readRepositoryWorktrees,
  type RepositoryWorktree,
} from '../project-repository/worktrees';
import { listWorkspaceSpecifications } from '../repository';
import { verifyWorkspacesForRead } from '../workspaces/inspection';
import { attachedBranch, currentBranch, resolveCommit } from './git';
import {
  BranchUpdateError,
  branchUpdateError,
  resourcesForBranchUpdate,
  type BranchUpdateErrorCode,
} from './model';

/** A Specification of the checkout, with the directory of its own records. */
export interface BranchUpdateOccupant {
  readonly specId: string;
  /** `specs/active/<slug>`, or `specs/archive/<slug>` of an archived one that is not merged. */
  readonly directory: string;
  /** The `specs/active/<slug>` of an archived one: the integration branch still has its records there. */
  readonly formerDirectory?: string;
}

/**
 * Whose branch a read is about: a Specification's, by its id, or one of the repository, by its name.
 * An update takes the id alone.
 */
export type BranchRef = string | { readonly branch: string };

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
 * A branch of the repository by its name. What is known here can be over at once: a write resolves it
 * again under the control lock and asks whether SpecFlow writes to it at all. `root` is the main folder of
 * the project, which can be on another branch, so nothing here may ask for HEAD. It has no
 * `occupants`: which Specifications it has is not known here, and their records are files as any other.
 */
export interface NamedBranchTarget extends BranchFacts {
  readonly named: {
    readonly name: string;
    /** Its commit when it was resolved. During a rebase the one from before. */
    readonly head: string;
    /** Absent: it is checked out nowhere. */
    readonly checkout?: NamedCheckout;
  };
}

/** The checkout of a branch, also one SpecFlow does not know. */
export interface NamedCheckout {
  /** For reads in it, unless the `worktree` is `missing`: never a part of an answer. */
  readonly root: string;
  readonly worktree: RepositoryWorktree;
  /** The commit it is on, from the list of worktrees; absent: HEAD is on no branch, as during a rebase. */
  readonly head?: string;
  readonly workspace?: WorkspaceRegistration;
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

/**
 * What hides files of the branch: the rules of its folder, or of its last commit when it has none. A
 * branch by its name can lack rules the main folder has, so those hold for it too.
 */
export function hidingRulesOf({ root, named }: BranchTarget): readonly HidingRules[] {
  if (named === undefined) {
    return [{ root }];
  }

  const { head, checkout } = named;

  return checkout === undefined || checkout.worktree.missing
    ? [{ root }, { root, commit: head }]
    : [...new Set([root, checkout.root])].map((folder) => ({ root: folder }));
}

/** What an operation on `branch`, the one of the target, would claim. */
export function resourcesOf(target: BranchTarget, branch: string): readonly string[] {
  const workspace = target.named ? target.named.checkout?.workspace : target.workspace;

  return resourcesForBranchUpdate({
    ...(workspace ? { workspaceId: workspace.workspaceId } : {}),
    branch,
    occupants: target.occupants.map(({ specId }) => specId),
  });
}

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
 * with Git off. For a branch by its name the ones SpecFlow has in its checkout, also those it cannot
 * find there any more: none in a checkout it does not know.
 */
export function readCheckoutSpecifications(
  engine: SpecFlowEngine,
  ref: BranchRef,
): Promise<readonly string[]> {
  return runReadRequest(async () => {
    if (typeof ref !== 'string') {
      const { registry, named, root } = await openNamedBranch(engine, ref);
      const { checkout } = named;
      if (checkout === undefined || checkout.worktree.missing) {
        return [];
      }

      const found = checkout.workspace
        ? await occupantsOf(engine, registry, checkout.workspace, checkout.root)
        : [];

      return withBoundTo(registry, checkout.root, root, found);
    }

    const specId = ref;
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

async function readEnabledPolicy(engine: SpecFlowEngine) {
  const read = await readProjectGitPolicy(engine.context);
  if (!read.policy.enabled) {
    throw branchUpdateError(
      'BRANCH_UPDATE_GIT_OFF',
      'Git is off for this project: there is no branch to update. Turn Git on to use it.',
    );
  }

  return read;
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
 *
 * A branch by its name is `BRANCH_UPDATE_INVALID` when Git gives no branch such a name,
 * `BRANCH_UPDATE_NOT_FOUND` when there is none, and `BRANCH_UPDATE_UNAVAILABLE` when it only stands for
 * another one. Its integration branch is the one of a checkout SpecFlow knows, else the project's.
 */
export function resolveBranchUpdateTarget(
  engine: SpecFlowEngine,
  specId: string,
): Promise<BranchUpdateTarget>;
export function resolveBranchUpdateTarget(
  engine: SpecFlowEngine,
  ref: Exclude<BranchRef, string>,
): Promise<NamedBranchTarget>;
export function resolveBranchUpdateTarget(
  engine: SpecFlowEngine,
  ref: BranchRef,
): Promise<BranchTarget>;
export function resolveBranchUpdateTarget(
  engine: SpecFlowEngine,
  ref: BranchRef,
): Promise<BranchTarget> {
  return typeof ref === 'string'
    ? resolveSpecificationTarget(engine, ref)
    : runReadRequest(() => readNamedTarget(engine, ref.branch));
}

const REFUSED: Partial<Record<BranchUpdateErrorCode, readonly [DocumentErrorCode, string]>> = {
  BRANCH_UPDATE_GIT_OFF: ['SPEC_SOURCE_UNAVAILABLE', 'git-off'],
  BRANCH_UPDATE_INVALID: ['DOCUMENT_OPERATION_INVALID', 'branch-invalid'],
  BRANCH_UPDATE_NOT_FOUND: ['COMMIT_NOT_FOUND', 'branch-not-found'],
  BRANCH_UPDATE_UNAVAILABLE: ['SPEC_SOURCE_UNAVAILABLE', 'branch-unavailable'],
};

/** As {@link resolveBranchUpdateTarget}, with its refusals in the terms of the reads of commits and files. */
export async function openNamedBranch(
  engine: SpecFlowEngine,
  ref: Exclude<BranchRef, string>,
): Promise<NamedBranchTarget> {
  try {
    return await resolveBranchUpdateTarget(engine, ref);
  } catch (error) {
    const refused = error instanceof BranchUpdateError ? REFUSED[error.code] : undefined;
    if (refused === undefined) {
      throw error;
    }

    const [code, cause] = refused;

    throw new DocumentError(code, (error as BranchUpdateError).message, { cause });
  }
}

async function readNamedTarget(engine: SpecFlowEngine, name: string): Promise<NamedBranchTarget> {
  const { policy, revision } = await readEnabledPolicy(engine);
  const root = engine.context.project.homeRoot;
  const found = await readLocalBranch(root, name);
  switch (found.kind) {
    case 'malformed':
      throw branchUpdateError('BRANCH_UPDATE_INVALID', 'This is not a name of a Git branch.');
    case 'missing':
      throw branchUpdateError('BRANCH_UPDATE_NOT_FOUND', `There is no branch ${name}.`);
    case 'symbolic':
      throw branchUpdateError(
        'BRANCH_UPDATE_UNAVAILABLE',
        `${name} only stands for another branch. Open that one.`,
      );
    case 'branch':
  }

  const registry = await engine.readRegistry();
  const { unusable } = await verifyWorkspacesForRead(engine, registry);
  const checkedOut = await findWorktreeOf(
    root,
    await readRepositoryWorktrees(engine, registry, unusable),
    name,
  );
  const workspaceOf = (id: string | undefined) =>
    registry.workspaces.find(({ workspaceId }) => workspaceId === id);
  const workspace = workspaceOf(checkedOut?.worktree.workspaceId);
  const integration = integrationBranchOf(workspace, policy) ?? {
    missing: await targetMissingBlocker(
      registry,
      workspace ?? workspaceOf(registry.primaryWorkspaceId)!,
      policy,
      name,
    ),
  };

  return {
    registry,
    root,
    occupants: [],
    policy,
    configRevision: revision,
    integration,
    named: {
      name,
      head: found.head,
      ...(checkedOut
        ? {
            checkout: {
              root: checkedOut.root,
              worktree: checkedOut.worktree,
              ...(checkedOut.detached ? {} : { head: checkedOut.head }),
              ...(workspace ? { workspace } : {}),
            },
          }
        : {}),
    },
  };
}

async function resolveSpecificationTarget(
  engine: SpecFlowEngine,
  specId: string,
): Promise<BranchUpdateTarget> {
  const { policy, revision } = await readEnabledPolicy(engine);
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

/**
 * The ids of `found` and of every Specification bound to the folder `checkout`: its files there, or
 * what makes the folder a checkout of SpecFlow, can be deleted and not committed, and the deletion
 * shows all of them. Not one that is archived in the `main` folder, which keeps its binding.
 */
async function withBoundTo(
  registry: WorkspaceRegistry,
  checkout: string,
  main: string,
  found: readonly BranchUpdateOccupant[],
): Promise<readonly string[]> {
  const here = new Set(
    registry.workspaces
      .filter(({ root }) => samePath(root, checkout))
      .map(({ workspaceId }) => workspaceId),
  );
  const ids = new Set(found.map(({ specId }) => specId));
  const lost = registry.specBindings.filter(
    ({ specId, workspaceId }) => here.has(workspaceId) && !ids.has(specId),
  );
  if (lost.length > 0) {
    const archived = new Set(
      (await listWorkspaceSpecifications(main))
        .filter(({ location }) => location === 'archive')
        .map(({ specId }) => specId),
    );
    for (const { specId } of lost) {
      if (!archived.has(specId)) {
        ids.add(specId);
      }
    }
  }

  return [...ids].sort();
}

/** `asking` is one of them even when its Close is finished and only archived it. */
async function occupantsOf(
  engine: SpecFlowEngine,
  registry: WorkspaceRegistry,
  workspace: WorkspaceRegistration,
  root: string,
  asking?: string,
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
