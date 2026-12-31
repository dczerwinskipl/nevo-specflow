import type {
  BranchMerge,
  ChangeRequestReference,
  CommitCount,
  ProjectBranch,
  ProjectChangeRequests,
  ProjectRepository,
} from '@nevo/specflow-contracts/specs';

/** How the commits of a branch stand against the project's remote. */
export type BranchWork =
  /** The integration branch has all of it. */
  | { readonly kind: 'merged'; readonly changeRequest: ChangeRequestReference }
  /** The remote has every commit. */
  | { readonly kind: 'pushed' }
  /** Commits that are nowhere else. `partial`: at least this many. */
  | { readonly kind: 'unpushed'; readonly count: number; readonly partial: boolean }
  /** The remote does not have them, and nobody could say whether they were merged. */
  | { readonly kind: 'not-on-remote'; readonly count: number; readonly partial: boolean }
  /** They were not counted. */
  | { readonly kind: 'unknown' }
  /** The project has no remote to compare with. */
  | { readonly kind: 'no-remote' };

/**
 * The one rule of what is not pushed: commits that the project's remote does not have and that were not
 * merged, also of a branch that was deleted there or never pushed.
 */
export function workOf(
  notOnRemote: CommitCount | undefined,
  merge: BranchMerge['state'] | undefined,
  changeRequest?: ChangeRequestReference,
): BranchWork {
  if (merge === 'merged' && changeRequest) {
    return { kind: 'merged', changeRequest };
  }

  if (notOnRemote === undefined) {
    return { kind: 'no-remote' };
  }

  if ('unknown' in notOnRemote) {
    return { kind: 'unknown' };
  }

  const { count, partial = false } = notOnRemote;

  return count === 0
    ? { kind: partial ? 'unknown' : 'pushed' }
    : { kind: merge === 'not-merged' ? 'unpushed' : 'not-on-remote', count, partial };
}

/** One branch as the lists show it. */
export interface BranchEntry {
  readonly branch: ProjectBranch;
  readonly work: BranchWork;
  readonly isIntegration: boolean;
  /**
   * The active Specification whose Branch page is the page of this branch. None of the integration
   * branch, and none without a worktree: then the Specification has no Branch page.
   */
  readonly specId?: string;
}

/** The Specification whose page a branch or a worktree opens; a closed one has no Branch page. */
export const activeSpecification = ({
  specifications,
}: Pick<ProjectBranch, 'specifications'>): string | undefined =>
  specifications.find(({ record }) => record?.location === 'active')?.specId;

/** Both reads together: a merge is known only of the commit that the branch is at now. */
export function branchEntries(
  { branches, integration }: Pick<ProjectRepository, 'branches' | 'integration'>,
  host: ProjectChangeRequests | undefined,
): readonly BranchEntry[] {
  const merges = new Map(
    host?.status === 'available' ? host.merges.branches.map((merge) => [merge.name, merge]) : [],
  );

  return branches.entries.map((branch) => {
    const isIntegration = branch.name === integration?.branch;
    const found = merges.get(branch.name);
    const merge = found?.head === branch.head ? found : undefined;
    // Everybody's: work of a Specification that is on it does not make it that Specification's.
    const hasPage = !isIntegration && branch.worktree !== undefined && !branch.worktree.missing;
    const specId = hasPage ? activeSpecification(branch) : undefined;

    return {
      branch,
      isIntegration,
      work: workOf(
        branch.notOnRemote,
        // It is where others are merged into: what it has of its own was merged nowhere.
        isIntegration ? 'not-merged' : merge?.state,
        merge?.state === 'merged' ? merge.changeRequest : undefined,
      ),
      ...(specId === undefined ? {} : { specId }),
    };
  });
}

/** What the page says of the branches besides the integration branch. */
export interface BranchSummary {
  /** With commits that may be nowhere else, the newest first. */
  readonly waiting: readonly BranchEntry[];
  /** Of `waiting`, the host said of at least one that it was not merged. */
  readonly isSomeUnmerged: boolean;
  /** Of `waiting`, nobody could say of at least one whether it was merged. */
  readonly mayBeMerged: boolean;
  /** Their commits were not counted. */
  readonly uncounted: number;
  /** Besides the integration branch. */
  readonly others: number;
}

export function summaryOf(entries: readonly BranchEntry[], total: number): BranchSummary {
  const others = entries.filter(({ isIntegration }) => !isIntegration);
  const waiting = others.filter(
    ({ work }) => work.kind === 'unpushed' || work.kind === 'not-on-remote',
  );

  return {
    waiting,
    isSomeUnmerged: waiting.some(({ work }) => work.kind === 'unpushed'),
    mayBeMerged: waiting.some(({ work }) => work.kind === 'not-on-remote'),
    uncounted: others.filter(({ work }) => work.kind === 'unknown').length,
    others: total - (entries.length - others.length),
  };
}
