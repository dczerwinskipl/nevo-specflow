import type {
  ChangeRequest,
  HostingProvider,
  SpecChangeRequests,
} from '@nevo/specflow-contracts/specs';
import type { Message } from '../../../../i18n/message';
import { useSpecificationWorkspace } from '../../../specs/read-model';
import {
  branchUpdateKeys,
  checkoutGitKey,
  isAgentWorking,
  useAwaitedRead,
  useCheckoutGitState,
} from '../../read-model';
import { useBranchUpdateStatus } from '../../branch-update/queries';
import { useFetchFromRemote, useRemoteRead } from '../../remote/queries';
import { useFetchOfCommit } from '../../remote/useFetchOfCommit';
import { updateState, type ActionState } from '../model/actions';
import { modelOf } from '../model/model';
import {
  awaitedCi,
  hasConflict,
  isConflictSolvedHere,
  isOfOtherCommit,
  leftOutside,
  mergeFacts,
  needsUpdate,
  outdatedOf,
  readyToMerge,
  unsettledText,
  type AwaitedCi,
  type LeftOutside,
  type MergeJudge,
  type PullSummary,
} from '../model/pulls';
import { useAfterPush } from './afterPush';
import { useCheckoutFiles } from './useCheckoutFiles';

/** What CI/CD says of a pull request beside what the host does, with the rules of the Branch page. */
export interface PullFacts extends MergeJudge {
  /** Something of it is still read: what is not outside, or not ready, can be by the next answer. */
  readonly isReading: boolean;
  /** The commits and the files that it leaves out; `unknown`: nobody can say whether there are any. */
  readonly leftOut: LeftOutside | 'unknown' | undefined;
  /** The host speaks of another commit: this stands in place of whether it can be merged. */
  readonly outdated: PullSummary | undefined;
  /** This stands in place of the result of CI. */
  readonly awaitedCi: AwaitedCi | undefined;
  /** That the host would merge it; absent: it does not say so. */
  readonly readiness: PullSummary | undefined;
  /** Why it is not all there is, although it leaves nothing out. */
  readonly unsettled: Message | undefined;
  /** Only the host still has the conflict: a merge is open here, or is done and not pushed. */
  readonly conflictHere: 'merging' | 'merged' | undefined;
  /** Update branch, with a reason of its own when it waits. */
  readonly update: ActionState;
  /** Absent also while HEAD is on none, and after a Close. */
  readonly branch: string | undefined;
  /** Whether this person may open the changes, and there is a Branch page with them. */
  readonly canViewChanges: boolean;
}

export interface JudgedPull {
  readonly changeRequest: ChangeRequest;
  readonly provider: HostingProvider;
  readonly integration: string | undefined;
  readonly can: Extract<SpecChangeRequests, { status: 'available' }>['can'];
  /** What the host says is of before, because of a read that failed. */
  readonly isOld: boolean;
  /** The one the branch is about now: what is outside is not said of an older one that ended. */
  readonly isCurrent: boolean;
}

const keep = () => undefined;

/**
 * The facts of one pull request of a Specification. Of the checkout it takes the files and what works
 * there, and of the remote its commits, and not the comparison with the integration branch, which takes
 * Git seconds. The state of an update is read only where the page offers one: it waits for the same
 * reasons as on the Branch page, and somebody can have solved a conflict here since. Nothing is read on
 * an interval for it. It fetches as the Branch page does, when the page opens and on focus: only then it
 * is known which commit is newer. It fetches once more for a commit that the host names since.
 */
export function usePullFacts(
  specId: string,
  judged: JudgedPull | undefined,
): PullFacts | undefined {
  const { closing, closedAt, hasCheckout } = useSpecificationWorkspace(specId).data ?? {};
  // Without a worktree of its own, as after a Close, what is read here is of the main folder.
  const hasBranch = hasCheckout !== false;
  const remote = useRemoteRead(specId);
  const git = useCheckoutGitState(specId, {
    onlyDuringOperation: true,
    enabled: judged !== undefined,
  });
  const files = useCheckoutFiles(specId, git);
  const afterRemote = useAwaitedRead(specId, branchUpdateKeys.remote(specId));
  const afterCheckout = useAwaitedRead(specId, checkoutGitKey(specId));
  const { refreshing } = useFetchFromRemote(specId, remote.data?.remote ? remote.data : undefined, {
    paused: judged === undefined,
    onFetched: keep,
  });
  const checkout = git.state;
  const isUpdateOffered =
    judged?.isOld === false &&
    judged.changeRequest.state === 'open' &&
    judged.changeRequest.base === judged.integration &&
    needsUpdate(judged.changeRequest);
  const conflicts = isUpdateOffered && judged.isCurrent && hasConflict(judged.changeRequest);
  // A merge that is open here says it already.
  const isMerging = checkout?.operation?.kind === 'merge';
  const isUpdateRead = isUpdateOffered && checkout !== undefined && !checkout.operation;
  const status = useBranchUpdateStatus(specId, { enabled: isUpdateRead });
  const reads = {
    ref: specId,
    git: checkout,
    areFilesRead: checkout !== undefined && !files.isUnread && !files.isFailed && !git.isAwaited,
    worktree: files.files,
    remote: remote.data,
    isRemoteRead: !remote.isError && afterRemote?.holds !== true,
    status: isUpdateRead ? status.data : undefined,
    comparison: undefined,
    isComparing: false,
    requests: undefined,
    arePullsRead: judged?.isOld === false,
    incoming: undefined,
    own: undefined,
  };
  const model = modelOf(reads);
  const afterPush = useAfterPush(specId, { model, pull: judged?.changeRequest, afterRemote });
  // After an own push the host is the one that is late, and before the first fetch nobody knows. A
  // commit that is here was pushed from here, and the read after the push that still runs has it.
  const isCommitMissing =
    judged?.changeRequest.state === 'open' &&
    !judged.isOld &&
    !refreshing &&
    afterPush.pushed === undefined &&
    remote.data?.remote != null &&
    remote.data.can.fetch &&
    judged.changeRequest.headCommit !== model.head &&
    isOfOtherCommit(model, judged.changeRequest);
  const fetchesCommit = useFetchOfCommit(
    specId,
    isCommitMissing ? judged.changeRequest.headCommit : undefined,
  );
  if (!judged) {
    return undefined;
  }

  const { changeRequest: pull, provider, can } = judged;
  const isOpen = pull.state === 'open';
  const version = {
    list: { provider },
    ...afterPush,
    fetch: refreshing || fetchesCommit ? ('running' as const) : undefined,
  };
  const saysOutside = hasBranch && (isOpen || judged.isCurrent);
  // One that failed is not on its way: what it would say is not known.
  const isReading =
    files.isUnread ||
    !remote.isFetched ||
    [afterCheckout, afterRemote].some((read) => read?.holds && read.state === 'reading') ||
    afterPush.pushed === 'reading';
  const isUnknown =
    !isReading && (!model.areFilesKnown || !model.isRemoteKnown || afterPush.pushed === 'failed');

  const merging = {
    list: { provider, can, failure: undefined },
    isClosing: (closing ?? closedAt) !== undefined,
  };

  return {
    isReading,
    ofMerge: (shown) =>
      mergeFacts(
        model,
        { shown, pull },
        { ...version, ...merging },
        isReading ? 'reading' : 'unknown',
      ),
    leftOut: !saysOutside ? undefined : isUnknown ? 'unknown' : leftOutside(model, pull, version),
    isAgentWorking: isAgentWorking(checkout),
    outdated: isOpen ? outdatedOf(model, pull, version) : undefined,
    awaitedCi: isOpen ? awaitedCi(model, pull, version) : undefined,
    readiness: isOpen ? readyToMerge(model, pull, merging) : undefined,
    unsettled: isOpen && hasBranch ? unsettledText(model) : undefined,
    conflictHere: !conflicts
      ? undefined
      : isMerging || (isUpdateRead && status.data?.kind === 'operation')
        ? 'merging'
        : isUpdateRead && status.data && isConflictSolvedHere(model, pull)
          ? 'merged'
          : undefined,
    // Not offered before it is known what it waits for, and that nobody solves the conflict here.
    update:
      isUpdateOffered && (files.isUnread || (isUpdateRead && status.isPending))
        ? { kind: 'held' }
        : updateState(model, reads),
    branch: hasBranch ? checkout?.branch : undefined,
    canViewChanges: hasBranch && checkout?.canViewWorktree === true,
  };
}
