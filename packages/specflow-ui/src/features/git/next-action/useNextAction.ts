import { useQueryClient } from '@tanstack/react-query';
import type { HostingProvider } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { useNow } from '../../../shared/operations/panel/relativeTime';
import { useSpecificationWorkspace } from '../../specs/read-model';
import { useSpecificationActions } from '../../tasks/read-model';
import { changeRequestKeys, useChangeRequests, useCheckoutGitState } from '../read-model';
import { useFetchOfMerge } from '../remote/useFetchOfMerge';
import { pageActions } from '../repository/model/actions';
import { modelOf, openPullOf, type RepositoryModel } from '../repository/model/model';
import { useComparisonWithHost } from '../repository/reads/useComparisonWithHost';
import { useRepositoryReads } from '../repository/reads/useRepositoryReads';
import { nextAction, type NextAction } from './nextAction';

export interface NextOfBranch {
  readonly next: NextAction;
  readonly model: RepositoryModel;
  /** Whose words to use for a pull request. */
  readonly provider: HostingProvider | undefined;
}

/**
 * Whether the work of the Specification is finished and not closed, so that it has a next action:
 * before that Now is about the next step of the workflow.
 */
export function useIsWorkFinished(specId: string): boolean {
  const { data } = useSpecificationActions(specId);
  const workspace = useSpecificationWorkspace(specId).data;

  return (
    data?.position.kind === 'terminal' &&
    !data.position.abandonment &&
    workspace?.hasCheckout === true
  );
}

/** Collects what {@link nextAction} decides on; it decides nothing itself. */
export function useNextAction(specId: string): NextOfBranch {
  const { i18n } = useTranslation();
  const now = useNow();
  const client = useQueryClient();
  const workspace = useSpecificationWorkspace(specId).data;
  const { reads, unread, isComparingAgain } = useRepositoryReads(specId);
  useComparisonWithHost(reads);
  const { isFailed } = useCheckoutGitState(specId);
  const { isFetching, isError } = useChangeRequests(specId);
  const model = modelOf(reads);
  const requests = reads.requests?.status === 'available' ? reads.requests : undefined;
  const integration = model.comparison?.integration;
  const isFetchingMerge = useFetchOfMerge(
    specId,
    requests?.create === 'update-first' &&
      (requests.behind ?? 0) === 0 &&
      openPullOf(model) === undefined &&
      integration?.state !== 'integrated',
  );
  // The checkout changed after the list was read. A read that nothing asked for, such as on a return
  // to the window, does not make it outdated, and one that failed marks the list the same way.
  const isOutdated =
    isFetching &&
    !isError &&
    client.getQueryState(changeRequestKeys.list(specId))?.isInvalidated === true;
  const isJudgedAgain =
    isComparingAgain && integration?.state === 'unknown' && integration.reason === 'host-unread';
  const remote = reads.remote;

  return {
    model,
    provider: reads.requests?.provider,
    next: nextAction({
      closing: workspace?.closing,
      unread: {
        files: unread.has('files'),
        others: unread.size > 0 || isFetchingMerge || isOutdated || isJudgedAgain,
      },
      isGitFailed: isFailed,
      closesHere:
        workspace?.checkout?.kind === 'primary' ||
        remote?.remote === null ||
        (remote?.remote ? remote.closesLocally === true : false),
      reads,
      model,
      states: pageActions(model, reads).states,
      now,
      locale: i18n.language,
    }),
  };
}
