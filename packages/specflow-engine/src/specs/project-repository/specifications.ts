import type { SpecFlowEngine } from '../../application';
import type { WorkspaceRegistry } from '../../project/workspace/registry/types';
import type { ListedSpecification } from '../discovery';
import { listCloseJournals } from '../lifecycle/journal/store';
import { isCloseEffective, type CloseJournal } from '../lifecycle/model';
import { discoverInUsableWorkspaces } from '../workspaces/inspection';
import type { LocalBranch } from './refs';
import type { CheckedOut } from './worktrees';

/** A Specification whose work is on a branch. */
export interface BranchSpecification {
  readonly specId: string;
  /** Absent: its files are not there to read, or could not be read. */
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
  /** The ids of the ones a Close is done with, also where no files of them are there to say so. */
  readonly closed: ReadonlySet<string>;
  /** Something could not be read, so a branch may have Specifications that are not here. */
  readonly incomplete: boolean;
}

/**
 * Which Specifications belong to which branch, without a Git process:
 *
 * - those of a checkout belong to the branch it is on or rebases now. Of the main folder only the
 *   active ones do, because it has every archived one as well;
 * - of a checkout that is gone or on no branch, to the branch Create made for it;
 * - a closed one, to the branch its Close started from. Its worktree is gone by then, and the journal
 *   of the Close is the only record of the branch.
 */
export async function readRepositorySpecifications(
  engine: SpecFlowEngine,
  registry: WorkspaceRegistry,
  {
    unusable,
    worktrees,
    branches,
    integrationBranch,
  }: {
    /** The ids of the registered checkouts that failed their verification. */
    readonly unusable: ReadonlySet<string>;
    readonly worktrees: readonly CheckedOut[];
    readonly branches: readonly Pick<LocalBranch, 'name' | 'head'>[];
    readonly integrationBranch: string | undefined;
  },
): Promise<RepositorySpecifications> {
  // A broken manifest of the main folder or a broken journal fails its whole list, and must not take the
  // branches away.
  const [discovered, journals] = await Promise.all([
    discoverInUsableWorkspaces(engine, registry, unusable).catch(() => undefined),
    listCloseJournals(engine.context).catch(() => undefined),
  ]);
  const isPrimary = (workspaceId: string) => workspaceId === registry.primaryWorkspaceId;
  const inWorkspace = new Map<string, BranchSpecification[]>();
  const onBranch = new Map<string, BranchSpecification[]>();
  for (const found of discovered ?? []) {
    if (!isPrimary(found.workspaceId) || isIn(found, 'active')) {
      add(inWorkspace, found.workspaceId, describe(found));
    }
  }

  for (const { specId, workspaceId } of registry.specBindings) {
    if (!isPrimary(workspaceId) && (discovered === undefined || unusable.has(workspaceId))) {
      add(inWorkspace, workspaceId, { specId });
    }
  }

  const branchNow = new Map(
    worktrees.map(({ worktree, branch }) => [worktree.workspaceId, branch] as const),
  );
  for (const workspace of registry.workspaces) {
    const { workspaceId } = workspace;
    const branch =
      branchNow.get(workspaceId) ?? (workspace.kind === 'linked' ? workspace.branch : undefined);
    for (const specification of inWorkspace.get(workspaceId) ?? []) {
      add(onBranch, branch, specification);
    }
  }

  const closed = new Set<string>();
  const known = new Map(discovered?.map((found) => [found.specId, found]));
  for (const { branch, specIds, isEffective } of closesOf(branches, journals ?? [])) {
    if (branch === integrationBranch) {
      continue;
    }

    for (const specId of specIds) {
      const found = known.get(specId);
      // The main folder may be on a branch older than the archive.
      const isNotThere =
        isEffective && found?.status === 'manifest_missing' && isPrimary(found.workspaceId);
      if (found && (isIn(found, 'archive') || isNotThere)) {
        add(onBranch, branch, describe(found));
        if (isEffective) {
          closed.add(specId);
        }
      }
    }
  }

  return {
    inWorkspace,
    onBranch,
    closed,
    incomplete:
      discovered === undefined ||
      journals === undefined ||
      discovered.some(({ status }) => status === 'workspace_unusable'),
  };
}

/**
 * The Closes that left a branch where it is now. A branch made later under the name of a deleted one
 * has another head, and nothing to do with its Close. A worktree with several Specifications is closed
 * as a whole, and that Close names them all.
 */
function closesOf(
  branches: readonly Pick<LocalBranch, 'name' | 'head'>[],
  journals: readonly CloseJournal[],
): readonly BranchClose[] {
  const heads = new Map(branches.map(({ name, head }) => [name, head]));

  return journals.flatMap(({ plan, stage, archive }) => {
    if (plan.gitOff) {
      return [];
    }

    const { branch, head } = plan.source;
    const now = heads.get(branch);
    if (now === undefined || (now !== head && now !== archive?.committedHead)) {
      return [];
    }

    const specIds = [plan.specId, ...(plan.occupants ?? []).map(({ specId }) => specId)];

    return [{ branch, specIds, isEffective: isCloseEffective(stage) }];
  });
}

interface BranchClose {
  readonly branch: string;
  readonly specIds: readonly string[];
  readonly isEffective: boolean;
}

const isIn = (found: ListedSpecification, location: 'active' | 'archive'): boolean =>
  found.status === 'available' && found.specification.location === location;

function describe(found: ListedSpecification): BranchSpecification {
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
