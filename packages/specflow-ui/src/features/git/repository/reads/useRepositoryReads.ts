import { useMemo } from 'react';
import type { RepositoryBranchWorktree } from '@nevo/specflow-contracts/specs';
import {
  useBranchCommits,
  useBranchComparison,
  useBranchUpdateStatus,
  useIncomingCommits,
} from '../../branch-update/queries';
import {
  branchUpdateKeys,
  changeRequestKeys,
  ofBranch,
  useAwaitedRead,
  useLastAnswer,
  useChangeRequests,
  useCheckoutGitState,
  useNamedCheckout,
  useUnreadBranch,
  type AwaitedRead,
  type BranchRef,
  type NamedBranch,
} from '../../read-model';
import { isClosingStopped } from '../../next-action/closing';
import { useRemoteRead } from '../../remote/queries';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { useSpecificationWorkspace } from '../../../specs/read-model';
import type { ActionId } from '../model/actions';
import type {
  BranchCheckout,
  BranchReads,
  GitOn,
  ListedBranch,
  RepositoryReads,
} from '../model/model';
import type { SelectionReads, Unread } from '../model/selection';
import { inTreeOrder, useSourceFiles } from './sourceFiles';

/**
 * What the page could not read, the one thing it says of it: `repository`, nothing of it is known;
 * `old`, it is as before, read at `readAt`.
 */
export type NotRead = 'repository' | 'files' | 'remote' | 'old';

export interface PageReads<Reads extends BranchReads = RepositoryReads> {
  readonly reads: Reads;
  /** The first reads that are not there yet. */
  readonly unread: SelectionReads['unread'];
  /** The branch could not be read even once: the page has nothing to show of it. */
  readonly failure: { readonly error: unknown } | undefined;
  /** A read after an operation of this page failed. */
  readonly isOld: boolean;
  readonly notRead: NotRead | undefined;
  /** Whether there are pull requests, or how they are now. */
  readonly arePullsUnread: boolean;
  readonly readAt: number;
  readonly readAgain: () => void;
  readonly isReading: boolean;
  /** The comparison is read, also when there is one already. */
  readonly isComparingAgain: boolean;
  /** Of the branch against its remote: what this page did last, until it is read again. */
  readonly afterRemote: AwaitedRead | undefined;
  readonly afterUpdate: AwaitedRead | undefined;
  /** When this page last began, finished or aborted an update (0: never). */
  readonly updated: {
    readonly at: number;
    /** What it did to the branch is read. */
    readonly isRead: boolean;
  };
  /** Actions that wait for a read after this page's last operation. */
  readonly waiting: ReadonlySet<ActionId>;
  /** The pull requests are of before the page's last operation. */
  readonly isHostAwaited: boolean;
}

const isAfterUpdate = (read: AwaitedRead | undefined) =>
  read?.after.some((one) => one === 'update' || one === 'pull-and-merge') === true;

/** The read of the checkout of the branch, as {@link useCheckoutGitState} gives it. */
type CheckoutRead<Checkout extends BranchCheckout = BranchCheckout> = Pick<
  ReturnType<typeof useCheckoutGitState>,
  'isFetched' | 'isFetching' | 'isFailed' | 'isAwaited'
> &
  Pick<BranchReads, 'noFolder' | 'listed'> & {
    readonly state: Checkout | undefined;
    readonly refetch: () => unknown;
  };

/** Everything the Repository page reads of a Specification's checkout, branch and pull requests. */
export function useRepositoryReads(specId: string): PageReads {
  const page = useReads(specId, useCheckoutGitState(specId));
  const now = useNow();
  const { closedAt, closing } = useSpecificationWorkspace(specId).data ?? {};

  return {
    ...page,
    reads: {
      ...page.reads,
      close:
        (closedAt ?? closing?.closedAt)
          ? 'done'
          : closing && (isClosingStopped(closing, now) ? 'stopped' : 'going-on'),
    },
  };
}

/** Everything the page of a branch by its name reads of the branch and its pull requests. */
export function useNamedBranchReads(
  ref: NamedBranch,
  listed: ListedBranch,
): PageReads<BranchReads> & {
  readonly checkout: RepositoryBranchWorktree | undefined;
  /** The repository has no branch of this name. */
  readonly isUnknown: boolean;
} {
  const { data, ...checkout } = useNamedCheckout(ref);

  return {
    ...useReads(ref, { ...checkout, ...checkoutOf(ref, data), listed }),
    checkout: data,
    isUnknown: checkout.isUnknown,
  };
}

/** Where the branch is checked out, in the terms of the page. */
export function checkoutOf(
  { branch }: NamedBranch,
  checkout: RepositoryBranchWorktree | undefined,
): Pick<CheckoutRead, 'state' | 'noFolder'> {
  if (checkout?.state !== 'present') {
    return {
      state: checkout && { branch, files: [] },
      noFolder: checkout && (checkout.state === 'none' ? 'not-checked-out' : 'missing'),
    };
  }

  const { uncommittedFiles, canViewWorktree, worktree, head } = checkout;

  return {
    state: {
      branch,
      files: [],
      unnamedFiles: uncommittedFiles,
      canViewWorktree,
      isForeign: worktree.kind === 'linked' && worktree.workspaceId === undefined,
      ...(head === undefined ? {} : { head }),
      ...(worktree.rebasing ? { operation: { kind: 'rebase', startedBy: 'git' } } : {}),
    },
  };
}

/** The reads that every branch has. `git`: of its checkout, which is read by the caller. */
function useReads(ref: string, git: CheckoutRead<GitOn>): PageReads;
function useReads(ref: NamedBranch, git: CheckoutRead): PageReads<BranchReads>;
function useReads(ref: BranchRef, git: CheckoutRead): PageReads<BranchReads> {
  const status = useBranchUpdateStatus(ref);
  const remote = useRemoteRead(ref);
  const requests = useChangeRequests(ref, { follow: true });
  const preview = status.data?.kind === 'preview' ? status.data.preview : undefined;
  const { behind = 0, ahead = 0 } = preview?.relation ?? {};
  const comparison = useBranchComparison(ref, {
    // The integration branch has nothing to be compared with.
    head:
      preview?.relation && status.data?.canCompare !== false && git.listed?.isIntegration !== true
        ? preview.head
        : undefined,
    tip: preview?.integration?.commit,
  });
  const isMerging =
    status.data?.kind === 'operation' && status.data.operation.stage === 'conflicts';
  const incoming = useIncomingCommits(ref, behind > 0 || isMerging);
  const hasNoRemote = remote.data?.remote === null;
  // While an update is open there is no comparison that would count them.
  const own = useBranchCommits(
    ref,
    (hasNoRemote && ahead > 0) || status.data?.kind === 'operation',
  );
  const checkout = git.state;
  // The list that names every file also says what they hold: it takes the right to read them.
  const isListRead =
    checkout?.canViewWorktree === true &&
    (checkout.incompleteCause !== undefined || (checkout.unnamedFiles ?? 0) > 0);
  const worktree = useSourceFiles(
    ref,
    isListRead ? { kind: 'worktree', ...ofBranch(ref) } : undefined,
  );
  const listed = worktree.files ?? checkout?.files;
  const files = useMemo(() => listed && inTreeOrder(listed), [listed]);

  const afterUpdate = useAwaitedRead(ref, branchUpdateKeys.status(ref));
  const afterRemote = useAwaitedRead(ref, branchUpdateKeys.remote(ref));
  const afterHost = useAwaitedRead(ref, changeRequestKeys.list(ref));
  const isOld = useUnreadBranch(ref);
  const lastUpdate = useLastAnswer(ref, 'update', 'pull-and-merge');
  const awaitsUpdate =
    isAfterUpdate(afterUpdate) ||
    // One that failed says so itself; it does not hold up what is known.
    (afterRemote?.state === 'reading' && isAfterUpdate(afterRemote));

  // Not `isPending`: one that failed is pending again with its next read, and what the page shows
  // without it stays.
  const unread = new Set<Unread>();
  if (!git.isFetched) {
    unread.add('checkout');
  }

  if (!git.isFetched || (isListRead && !worktree.files && !worktree.isFailed)) {
    unread.add('files');
  }

  if (status.isPending || !remote.isFetched || (hasNoRemote && ahead > 0 && !own.isFetched)) {
    unread.add('branch');
  }

  if (!requests.isFetched) {
    unread.add('pulls');
  }

  // Disabled, it is pending too: nothing to compare is an answer.
  if (comparison.isLoading) {
    unread.add('comparison');
  }

  const waiting = new Set<ActionId>();
  if (git.isAwaited) {
    waiting.add('commit');
  }

  if (afterRemote?.holds) {
    waiting.add('push').add('pull');
  }

  if (afterUpdate?.holds) {
    waiting.add('update');
  }

  if (afterHost?.holds) {
    waiting.add('create');
  }

  const areFilesFailed =
    git.isFailed ||
    // Git named none of them, and could not say that there are none.
    (checkout?.incompleteCause !== undefined && !worktree.files && checkout.files.length === 0);
  const areFilesUnread = areFilesFailed && !unread.has('files');
  // Without data a read that failed is pending again with its next one, and is still unread.
  const arePullsFailed = requests.isError || (requests.isFetched && requests.data === undefined);
  const isRemoteUnread = remote.isError || (remote.isFetched && remote.data === undefined);
  const failure = status.isError && status.data === undefined ? { error: status.error } : undefined;
  const notRead: NotRead | undefined =
    failure || (!isOld && areFilesUnread && isRemoteUnread)
      ? 'repository'
      : isOld
        ? 'old'
        : areFilesUnread
          ? 'files'
          : isRemoteUnread
            ? 'remote'
            : status.isError
              ? 'old'
              : undefined;

  const reads: BranchReads = {
    ref,
    // The list is what is there; the number is of the read before it.
    git: checkout && worktree.files ? { ...checkout, unnamedFiles: undefined } : checkout,
    noFolder: git.noFolder,
    listed: git.listed,
    areFilesRead: !areFilesFailed,
    // Without the whole list the page has the first ones, as the checkout's state names them.
    worktree: checkout?.incompleteCause && !worktree.files ? undefined : files,
    status: status.data,
    remote: remote.data,
    isRemoteRead: !isRemoteUnread,
    comparison: comparison.data,
    isComparing: comparison.isLoading,
    requests: requests.data,
    arePullsRead: !arePullsFailed,
    incoming: incoming.data,
    own: own.data?.pages[0],
  };

  return {
    reads,
    unread,
    failure,
    isOld,
    notRead,
    // Old data says so once, for all of them.
    arePullsUnread: arePullsFailed && !(isOld && requests.data !== undefined),
    readAt: status.dataUpdatedAt,
    readAgain: () => {
      for (const read of [git, status, remote, requests]) {
        void read.refetch();
      }

      if (isListRead) {
        worktree.readAgain();
      }

      if (comparison.isError) {
        void comparison.refetch();
      }
    },
    isReading: [git, status, remote, requests].some(({ isFetching }) => isFetching),
    isComparingAgain: comparison.isFetching,
    afterRemote,
    afterUpdate,
    updated: { at: lastUpdate, isRead: !awaitsUpdate },
    waiting,
    isHostAwaited: afterHost?.holds === true,
  };
}
