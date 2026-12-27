import type { SpecFlowEngine } from '../../application';
import { mapBounded, READ_GIT_CONCURRENCY } from '../../concurrency';
import { runReadRequest } from '../../project/request-verification-memo';
import { gitOperationIn } from '../../version-control/git/unfinished-operation';
import { matchesBranchPattern } from '../../version-control/commits/branch-patterns';
import { readProjectGitPolicy } from '../../version-control/worktrees/config';
import type { GitWorktreePolicy } from '../../version-control/worktrees/policy';
import { aheadBehind, attachedBranch, resolveBranchUpdateTarget } from '../branch-update';
import { discoverSpecifications, type DiscoveredSpecification } from '../discovery';
import { integrationBranchOf, resolveIntegrationBranch } from '../integration-branch';

/** A Specification's checkout as its change requests need it. */
export interface ChangeRequestBranch {
  /** The checkout. */
  readonly root: string;
  /**
   * Also while a rebase of it stops: that detaches HEAD, and the host knows nothing of it.
   * Absent: another detached HEAD, the integration branch or a protected one. Change requests from these
   * do not belong to one Specification.
   */
  readonly branch?: string;
  readonly integration?: string;
}

/** A Specification's own branch and the one it is merged into. */
export interface SpecificationBranch {
  readonly branch: string;
  readonly integration?: string;
}

/** Refuses as the branch update does: Git off, or no available checkout of an active Specification. */
export function readChangeRequestBranch(
  engine: SpecFlowEngine,
  specId: string,
): Promise<ChangeRequestBranch> {
  return runReadRequest(async () => {
    const { root, integration, policy } = await resolveBranchUpdateTarget(engine, specId);
    const target = 'missing' in integration ? undefined : integration.branch;
    const branch = ownBranch(await currentBranch(root), target, policy);

    return {
      root,
      ...(branch !== undefined ? { branch } : {}),
      ...(target !== undefined ? { integration: target } : {}),
    };
  });
}

/**
 * How many commits of its integration branch the branch does not have, counted as Update branch does:
 * on the remote as of the last fetch. `undefined` without a branch of its own or an integration branch.
 */
export function readCommitsBehind(
  engine: SpecFlowEngine,
  specId: string,
): Promise<number | undefined> {
  return runReadRequest(async () => {
    const { root, integration, policy } = await resolveBranchUpdateTarget(engine, specId);
    if ('missing' in integration) {
      return undefined;
    }

    const branch = ownBranch(await currentBranch(root), integration.branch, policy);
    const { commit } = await resolveIntegrationBranch(root, integration, policy);
    if (branch === undefined || commit === undefined) {
      return undefined;
    }

    // Not from HEAD: a rebase moves it before the branch.
    return (await aheadBehind(root, `refs/heads/${branch}`, commit)).behind;
  });
}

/**
 * The branch of every active Specification `isIncluded` admits. One without an available checkout or
 * without a branch of its own is left out.
 */
export function listChangeRequestBranches(
  engine: SpecFlowEngine,
  isIncluded: (specId: string) => boolean,
): Promise<ReadonlyMap<string, SpecificationBranch>> {
  return runReadRequest(async () => {
    const { policy } = await readProjectGitPolicy(engine.context);
    if (!policy.enabled) {
      return new Map();
    }

    const [{ workspaces }, discovered] = await Promise.all([
      engine.readRegistry(),
      discoverSpecifications(engine, isIncluded),
    ]);
    const active = discovered.filter(
      (entry): entry is Extract<DiscoveredSpecification, { status: 'available' }> =>
        entry.status === 'available' && entry.specification.location === 'active',
    );
    const roots = [...new Set(active.map((entry) => entry.workspaceRoot))];
    const attached = new Map(
      await mapBounded(roots, READ_GIT_CONCURRENCY, async (root) => {
        return [root, await currentBranch(root)] as const;
      }),
    );

    return new Map(
      active.flatMap(({ specId, workspaceId, workspaceRoot }) => {
        const workspace = workspaces.find((entry) => entry.workspaceId === workspaceId);
        const integration = workspace && integrationBranchOf(workspace, policy)?.branch;
        const branch = ownBranch(attached.get(workspaceRoot), integration, policy);

        return branch === undefined
          ? []
          : [[specId, { branch, ...(integration !== undefined ? { integration } : {}) }] as const];
      }),
    );
  });
}

/** The branch HEAD is on, or the one an unfinished rebase works on. */
const currentBranch = async (root: string): Promise<string | undefined> =>
  (await attachedBranch(root)) ?? (await gitOperationIn(root))?.branch;

export function ownBranch(
  branch: string | undefined,
  integration: string | undefined,
  policy: GitWorktreePolicy,
): string | undefined {
  return branch === undefined ||
    branch === integration ||
    branch === policy.integrationTargetBranch ||
    policy.commits.protectedBranches.some((pattern) => matchesBranchPattern(pattern, branch))
    ? undefined
    : branch;
}
