import type { SpecFlowEngine } from '../../application';
import type { WorkspaceRegistry } from '../../project/workspace/registry/types';
import type { DiscoveredSpecification } from '../discovery';
import { listCloseJournals } from '../lifecycle/journal/store';
import { discoverInUsableWorkspaces } from '../workspaces/inspection';
import type { CheckedOut } from './worktrees';

/** A Specification whose work is on a branch. */
export interface BranchSpecification {
  readonly specId: string;
  /** Absent: its checkout cannot be read. */
  readonly record?: {
    readonly slug: string;
    readonly title: string;
    readonly location: 'active' | 'archive';
  };
}

export interface RepositorySpecifications {
  /** By the id of the checkout they are in. */
  readonly inWorkspace: ReadonlyMap<string, readonly BranchSpecification[]>;
  /** By the name of the branch. */
  readonly onBranch: ReadonlyMap<string, readonly BranchSpecification[]>;
}

/**
 * Which Specifications belong to which branch, without a Git process:
 *
 * - those of a checkout belong to the branch it is on now. Of the main folder only the active ones do,
 *   because it has every archived one as well;
 * - of a checkout that is gone, to the branch Create made for it;
 * - a closed one, to the branch its Close started from. Its worktree is gone by then, and the journal
 *   of the Close is the only record of the branch.
 */
export async function readRepositorySpecifications(
  engine: SpecFlowEngine,
  registry: WorkspaceRegistry,
  worktrees: readonly CheckedOut[],
  integrationBranch: string | undefined,
): Promise<RepositorySpecifications> {
  const [{ discovered, unusable }, journals] = await Promise.all([
    discoverInUsableWorkspaces(engine, registry),
    // A broken journal hides only which closed Specification a branch belonged to.
    listCloseJournals(engine.context).catch(() => []),
  ]);
  const inWorkspace = new Map<string, BranchSpecification[]>();
  const onBranch = new Map<string, BranchSpecification[]>();
  for (const found of discovered) {
    if (found.workspaceId !== registry.primaryWorkspaceId || !isArchived(found)) {
      add(inWorkspace, found.workspaceId, describe(found));
    }
  }

  for (const { specId, workspaceId } of registry.specBindings) {
    if (unusable.has(workspaceId)) {
      add(inWorkspace, workspaceId, { specId });
    }
  }

  const branchNow = new Map(
    worktrees.flatMap(({ worktree, branch }) =>
      worktree.workspaceId === undefined ? [] : [[worktree.workspaceId, branch] as const],
    ),
  );
  for (const workspace of registry.workspaces) {
    const { workspaceId } = workspace;
    const branch = branchNow.has(workspaceId)
      ? branchNow.get(workspaceId)
      : workspace.kind === 'linked'
        ? workspace.branch
        : undefined;
    for (const specification of inWorkspace.get(workspaceId) ?? []) {
      add(onBranch, branch, specification);
    }
  }

  const archived = new Map(discovered.filter(isArchived).map((found) => [found.specId, found]));
  for (const { plan } of journals) {
    if (plan.gitOff || plan.source.branch === integrationBranch) {
      continue;
    }

    const closed = [plan.specId, ...(plan.occupants ?? []).map(({ specId }) => specId)];
    for (const specId of closed) {
      const found = archived.get(specId);
      if (found) {
        add(onBranch, plan.source.branch, describe(found));
      }
    }
  }

  return { inWorkspace, onBranch };
}

const isArchived = (found: DiscoveredSpecification): boolean =>
  found.status === 'available' && found.specification.location === 'archive';

function describe(found: DiscoveredSpecification): BranchSpecification {
  if (found.status !== 'available') {
    return { specId: found.specId };
  }

  const { slug, title, location } = found.specification;

  return { specId: found.specId, record: { slug, title, location } };
}

function add(
  groups: Map<string, BranchSpecification[]>,
  key: string | undefined,
  specification: BranchSpecification,
): void {
  if (key === undefined) {
    return;
  }

  const group = groups.get(key) ?? [];
  if (!group.some(({ specId }) => specId === specification.specId)) {
    groups.set(key, [...group, specification]);
  }
}
