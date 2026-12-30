import { useQueryClient } from '@tanstack/react-query';
import type { HostingProvider, SpecificationClosing } from '@nevo/specflow-contracts/specs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNow } from '../../../shared/operations/panel/relativeTime';
import { useSpecificationWorkspace } from '../../specs/read-model';
import { useSpecificationActions } from '../../tasks/read-model';
import { changeRequestKeys, useChangeRequests, useCheckoutGitState } from '../read-model';
import { useRemoteRead } from '../remote/queries';
import { useFetchOfMerge } from '../remote/useFetchOfMerge';
import { pageActions } from '../repository/model/actions';
import { modelOf, type RepositoryModel } from '../repository/model/model';
import { useComparisonWithHost } from '../repository/reads/useComparisonWithHost';
import { useRepositoryReads, type PageReads } from '../repository/reads/useRepositoryReads';
import type { NextAction } from './action';
import { integratingPullOf, nextAction, type NextFacts } from './nextAction';

export interface NextOfBranch {
  readonly next: NextAction;
  /** `next` is of before a read that is on its way: it is shown, and does not start. */
  readonly isHeld: boolean;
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
    workspace?.hasCheckout === true &&
    workspace.closedAt === undefined
  );
}

/** Whether the project merges the branch through a pull request, and not SpecFlow here. */
export function useMergesThroughRequests(
  specId: string,
  { enabled }: { readonly enabled: boolean },
): boolean {
  const { data } = useRemoteRead(specId, { enabled });

  return data?.remote ? data.closesLocally !== true : false;
}

/** Whether something that was read is of before an operation, or of another commit than the checkout has. */
function oldOf({ reads, waiting, isOld, isReading }: PageReads, head: string | undefined) {
  const isOther = reads.git?.head !== undefined && head !== undefined && reads.git.head !== head;
  if (isOld) {
    return 'failed';
  }

  return isOther || waiting.size > 0 ? (isReading ? 'reading' : 'failed') : undefined;
}

/**
 * A push or a pull goes on being shown while what it did is read: its answer stands at its button, and
 * would be gone with it.
 */
function useKeptWhileRead(next: NextAction): Pick<NextOfBranch, 'next' | 'isHeld'> {
  const [kept, setKept] = useState<NextAction | undefined>(undefined);
  const isReading = next.kind === 'reading';
  const step = next.action?.do;
  const own = step === 'push' || step === 'pull' ? next : undefined;
  if (!isReading && JSON.stringify(own) !== JSON.stringify(kept)) {
    setKept(own);
  }

  return isReading && kept ? { next: kept, isHeld: true } : { next, isHeld: false };
}

/**
 * Collects what {@link nextAction} decides on; it decides nothing itself. `known`: a closing that the
 * workspace does not have yet, such as the one that the Close dialog just started.
 */
export function useNextAction(specId: string, known?: SpecificationClosing): NextOfBranch {
  const { i18n } = useTranslation();
  const now = useNow();
  const client = useQueryClient();
  const workspace = useSpecificationWorkspace(specId).data;
  const page = useRepositoryReads(specId);
  const { reads, unread, isComparingAgain, waiting, isOld } = page;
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
      integratingPullOf(model, reads) === undefined &&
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
  const facts: NextFacts = {
    closing: known ?? workspace?.closing,
    unread: {
      files: unread.has('files'),
      others: unread.size > 0 || isFetchingMerge || isOutdated || isJudgedAgain,
    },
    isGitFailed: isFailed,
    old: oldOf(page, model.head),
    closesHere:
      workspace?.checkout?.kind === 'primary' ||
      remote?.remote === null ||
      (remote?.remote ? remote.closesLocally === true : false),
    reads,
    model,
    states: pageActions(model, reads, { waiting, isOld }).states,
    now,
    locale: i18n.language,
  };

  return {
    model,
    provider: reads.requests?.provider,
    ...useKeptWhileRead(nextAction(facts)),
  };
}
