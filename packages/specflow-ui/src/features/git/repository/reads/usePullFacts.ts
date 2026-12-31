import type {
  ChangeRequest,
  HostingProvider,
  SpecChangeRequests,
} from '@nevo/specflow-contracts/specs';
import { useSpecificationWorkspace } from '../../../specs/read-model';
import {
  branchUpdateKeys,
  checkoutGitKey,
  isAgentWorking,
  useAwaitedRead,
  useCheckoutGitState,
} from '../../read-model';
import { useFetchFromRemote, useRemoteRead } from '../../remote/queries';
import { modelOf } from '../model/model';
import {
  awaitedCi,
  leftOutside,
  mergeFacts,
  outdatedOf,
  readyToMerge,
  type AwaitedCi,
  type LeftOutside,
  type MergeJudge,
  type PullModel,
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
}

export interface JudgedPull {
  readonly changeRequest: ChangeRequest;
  readonly provider: HostingProvider;
  readonly can: Extract<SpecChangeRequests, { status: 'available' }>['can'];
  /** What the host says is of before, because of a read that failed. */
  readonly isOld: boolean;
  /** The one the branch is about now: what is outside is not said of an older one that ended. */
  readonly isCurrent: boolean;
}

const keep = () => undefined;

/**
 * The facts of one pull request of a Specification. Of the checkout it takes the files and what works
 * there, and of the remote its commits: neither the comparison with the integration branch nor the
 * state of an update, which take Git seconds. Nothing is read on an interval for it. It fetches as the
 * Branch page does, when the page opens and on focus: only then it is known which commit is newer.
 */
export function usePullFacts(
  specId: string,
  judged: JudgedPull | undefined,
): PullFacts | undefined {
  const { closing, closedAt } = useSpecificationWorkspace(specId).data ?? {};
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
  const model: PullModel = modelOf({
    ref: specId,
    git: checkout,
    areFilesRead: checkout !== undefined && !files.isUnread && !files.isFailed && !git.isAwaited,
    worktree: files.files,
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
  const afterPush = useAfterPush(specId, { model, pull: judged?.changeRequest, afterRemote });
  if (!judged) {
    return undefined;
  }

  const { changeRequest: pull, provider, can } = judged;
  const isOpen = pull.state === 'open';
  const version = {
    list: { provider },
    ...afterPush,
    fetch: refreshing ? ('running' as const) : undefined,
  };
  const saysOutside = isOpen || judged.isCurrent;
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
  };
}
