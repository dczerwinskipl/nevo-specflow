import type {
  ChangeRequest,
  HostingProvider,
  SpecChangeRequests,
} from '@nevo/specflow-contracts/specs';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { useSpecificationWorkspace } from '../../../specs/read-model';
import {
  branchUpdateKeys,
  isAgentWorking,
  useAwaitedRead,
  useCheckoutGitState,
} from '../../read-model';
import { useRemoteRead } from '../../remote/queries';
import { modelOf } from '../model/model';
import {
  awaitedCi,
  isLeftOutKnown,
  leftOutside,
  outdatedOf,
  readyToMerge,
  type AwaitedCi,
  type LeftOutside,
  type PullModel,
  type PullSummary,
} from '../model/pulls';
import { hostAfterPush, usePushedHere } from './afterPush';
import { useCheckoutFiles } from './useCheckoutFiles';

/** What CI/CD says of a pull request beside what the host does, with the rules of the Branch page. */
export interface PullFacts {
  /** Something of it is still read: what is not outside, or not ready, can be by the next answer. */
  readonly isReading: boolean;
  /** The commits and the files that it leaves out; absent also where nobody knows. */
  readonly leftOut: LeftOutside | undefined;
  /** Without it `leftOut` says nothing: a read failed, or is of before a push. */
  readonly isLeftOutKnown: boolean;
  /** What it leaves out can still grow. */
  readonly isAgentWorking: boolean;
  /** The host speaks of another commit: this stands in place of whether it can be merged. */
  readonly outdated: PullSummary | undefined;
  /** This stands in place of the result of CI. */
  readonly awaitedCi: AwaitedCi | undefined;
  /** That the host would merge it; absent: it does not say so. */
  readonly readiness: PullSummary | undefined;
}

export interface JudgedPull {
  readonly changeRequest: ChangeRequest;
  readonly provider: HostingProvider;
  readonly can: Extract<SpecChangeRequests, { status: 'available' }>['can'];
  /** What the host says is of before, because of a read that failed. */
  readonly isOld: boolean;
}

/**
 * The facts of one pull request of a Specification. Of the checkout it takes the files and what works
 * there, and of the remote its commits: neither the comparison with the integration branch nor the
 * state of an update, which take Git seconds. Nothing is read on an interval for it.
 */
export function usePullFacts(
  specId: string,
  judged: JudgedPull | undefined,
): PullFacts | undefined {
  const now = useNow();
  const { closing, closedAt } = useSpecificationWorkspace(specId).data ?? {};
  const remote = useRemoteRead(specId);
  const git = useCheckoutGitState(specId, {
    onlyDuringOperation: true,
    enabled: judged !== undefined,
  });
  const files = useCheckoutFiles(specId, git);
  const afterRemote = useAwaitedRead(specId, branchUpdateKeys.remote(specId));
  const checkout = git.state;
  const model: PullModel = modelOf({
    ref: specId,
    git: checkout,
    areFilesRead: checkout !== undefined && !files.isUnread && !files.isFailed && !git.isAwaited,
    worktree: files.list ?? checkout?.files,
    remote: remote.data,
    isRemoteRead: !remote.isError && afterRemote?.holds !== true,
    status: undefined,
    comparison: undefined,
    isComparing: false,
    requests: undefined,
    arePullsRead: judged?.isOld === false,
    incoming: undefined,
    own: undefined,
  });
  const sentAt = usePushedHere(specId, model);
  if (!judged) {
    return undefined;
  }

  const { changeRequest: pull, provider, can } = judged;
  const isOpen = pull.state === 'open';
  const version = {
    list: { provider },
    pushed: hostAfterPush({ model, pull, sentAt, afterRemote, now }),
    hasPushed: sentAt !== undefined,
  };

  return {
    isReading:
      files.isUnread ||
      !remote.isFetched ||
      [git.isAwaited, afterRemote?.holds].includes(true) ||
      version.pushed === 'reading',
    leftOut: leftOutside(model, pull, version),
    isLeftOutKnown: isLeftOutKnown(model, version),
    isAgentWorking: isAgentWorking(checkout),
    outdated: isOpen ? outdatedOf(model, pull, version) : undefined,
    awaitedCi: isOpen ? awaitedCi(model, pull, version) : undefined,
    readiness: isOpen
      ? readyToMerge(model, pull, {
          list: { provider, can, failure: undefined },
          isClosing: (closing ?? closedAt) !== undefined,
        })
      : undefined,
  };
}
