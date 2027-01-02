import { useQueryClient } from '@tanstack/react-query';
import type {
  ChangeRequest,
  HostingProvider,
  SpecificationClosing,
} from '@nevo/specflow-contracts/specs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNow } from '../../../shared/operations/panel/relativeTime';
import { useSpecificationWorkspace } from '../../specs/read-model';
import { useSpecificationActions } from '../../tasks/read-model';
import { isShown, progressOf, useMergeRun } from '../change-requests/merge/mergeRun';
import {
  changeRequestKeys,
  useChangeRequests,
  useCheckoutGitState,
  type BranchRef,
  type NamedBranch,
} from '../read-model';
import { useRemoteRead } from '../remote/queries';
import { useFetchOfMerge } from '../remote/useFetchOfMerge';
import { pageActions } from '../repository/model/actions';
import {
  modelOf,
  openPullOf,
  type ActionReads,
  type RepositoryModel,
} from '../repository/model/model';
import { useAfterPush } from '../repository/reads/afterPush';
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
 * before that Now is about the next step of the workflow. Work that is being closed is finished,
 * wherever its workflow stands.
 */
export function useIsWorkFinished(specId: string): boolean {
  const { data } = useSpecificationActions(specId);
  const workspace = useSpecificationWorkspace(specId).data;

  return (
    workspace?.hasCheckout === true &&
    workspace.closedAt === undefined &&
    (workspace.closing !== undefined ||
      (data?.position.kind === 'terminal' && !data.position.abandonment))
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
function oldOf(
  { reads, waiting, isOld, isReading }: PageReads<ActionReads>,
  head: string | undefined,
) {
  const isOther = reads.git?.head !== undefined && head !== undefined && reads.git.head !== head;
  if (isOld) {
    return 'failed';
  }

  return isOther || waiting.size > 0 ? (isReading ? 'reading' : 'failed') : undefined;
}

/**
 * An action goes on being shown while what it did is read: its answer stands at its button, and would
 * be gone with it. In Now only of what its button does itself, for which the place is not held.
 */
function useKeptWhileRead(
  next: NextAction,
  keeps: (step: string | undefined) => boolean,
): Pick<NextOfBranch, 'next' | 'isHeld'> {
  const [kept, setKept] = useState<NextAction | undefined>(undefined);
  const isReading = next.kind === 'reading';
  const own = keeps(next.action?.do) ? next : undefined;
  if (!isReading && JSON.stringify(own) !== JSON.stringify(kept)) {
    setKept(own);
  }

  return isReading && kept ? { next: kept, isHeld: true } : { next, isHeld: false };
}

type BranchFacts = Omit<NextFacts, 'states' | 'closing' | 'isGitFailed' | 'closesHere'>;

/** The merge of the open pull request that was asked for, as the last read of the list tells of it. */
function useAskedMerge(
  ref: BranchRef,
  pull: ChangeRequest | undefined,
  now: number,
): NextFacts['mergeRun'] {
  const run = useMergeRun(ref, pull?.number);
  const { data, isError, dataUpdatedAt, errorUpdatedAt } = useChangeRequests(ref);
  const read = {
    at: Math.max(dataUpdatedAt, errorUpdatedAt),
    failed: isError
      ? ('specflow' as const)
      : data?.status === 'available' && data.failure
        ? ('host' as const)
        : undefined,
  };

  return run && pull && !isShown(run.run, pull, read)
    ? { progress: progressOf(run, read), isOverdue: now >= run.run.until }
    : undefined;
}

/** What {@link nextAction} decides on of every branch, where its pull requests are read already. */
function useBranchFacts(
  ref: BranchRef,
  page: PageReads<ActionReads>,
  model: NextFacts['model'],
  /** The open pull request that the place is about, where it is not the one a Close needs. */
  about?: ChangeRequest,
): BranchFacts {
  const { i18n } = useTranslation();
  const now = useNow();
  const client = useQueryClient();
  const { reads, unread, isComparingAgain } = page;
  const pull = about ?? integratingPullOf(model, reads);
  const mergeRun = useAskedMerge(ref, pull, now);
  const afterPush = useAfterPush(ref, { model, pull, afterRemote: page.afterRemote });
  const { isFetching, isError } = useChangeRequests(ref);
  const integration = model.comparison?.integration;
  // The checkout changed after the list was read. A read that nothing asked for, such as on a return
  // to the window, does not make it outdated, and one that failed marks the list the same way.
  const isOutdated =
    isFetching &&
    !isError &&
    client.getQueryState(changeRequestKeys.list(ref))?.isInvalidated === true;
  const isJudgedAgain =
    isComparingAgain && integration?.state === 'unknown' && integration.reason === 'host-unread';

  return {
    unread: { files: unread.has('files'), others: unread.size > 0 || isOutdated || isJudgedAgain },
    old: oldOf(page, model.head),
    reads,
    model,
    about,
    mergeRun,
    afterPush,
    now,
    locale: i18n.language,
  };
}

/** Those, and what only the work of a Specification has. */
function useNextFacts(
  specId: string,
  page: PageReads,
  model: RepositoryModel,
  about?: ChangeRequest,
): Omit<NextFacts, 'states'> {
  const facts = useBranchFacts(specId, page, model, about);
  const workspace = useSpecificationWorkspace(specId).data;
  const { isFailed } = useCheckoutGitState(specId);
  const { remote } = page.reads;

  return {
    ...facts,
    closing: workspace?.closing,
    isGitFailed: isFailed,
    closesHere:
      workspace?.checkout?.kind === 'primary' ||
      remote?.remote === null ||
      (remote?.remote ? remote.closesLocally === true : false),
  };
}

/** The next action for the Branch page, which has read everything and knows what its buttons do. */
export function useNextOfPage(
  specId: string,
  page: PageReads,
  { model, states }: Pick<NextFacts, 'states'> & { readonly model: RepositoryModel },
): Pick<NextOfBranch, 'next' | 'isHeld'> {
  const facts = useNextFacts(specId, page, model, openPullOf(model));

  return useKeptWhileRead(nextAction({ ...facts, states }), () => true);
}

/**
 * The same of a branch by its name. Nothing is closed there: when the integration branch has all of
 * it, nothing is next.
 */
export function useNextOfNamedPage(
  ref: NamedBranch,
  page: PageReads<ActionReads>,
  { model, states }: Pick<NextFacts, 'model' | 'states'>,
): Pick<NextOfBranch, 'next' | 'isHeld'> {
  const facts = useBranchFacts(ref, page, model, openPullOf(model));
  const { next, isHeld } = useKeptWhileRead(
    nextAction({
      ...facts,
      isGitFailed: !page.reads.areFilesRead,
      closesHere: false,
      states,
    }),
    () => true,
  );
  const { waitsFor, action: _close, ...rest } = next;

  return { next: waitsFor === 'close' ? rest : next, isHeld };
}

const isDoneInNow = (step: string | undefined) =>
  step === 'push' || step === 'pull' || step === 'mark-ready';

/**
 * Collects what {@link nextAction} decides on; it decides nothing itself. `known`: a closing that the
 * workspace does not have yet, such as the one that the Close dialog just started.
 */
export function useNextAction(specId: string, known?: SpecificationClosing): NextOfBranch {
  const page = useRepositoryReads(specId);
  const { reads, waiting, isOld } = page;
  useComparisonWithHost(reads);
  const model = modelOf(reads);
  const requests = reads.requests?.status === 'available' ? reads.requests : undefined;
  const isFetchingMerge = useFetchOfMerge(
    specId,
    requests?.create === 'update-first' &&
      (requests.behind ?? 0) === 0 &&
      integratingPullOf(model, reads) === undefined &&
      model.comparison?.integration.state !== 'integrated',
  );
  const { closing, unread, ...facts } = useNextFacts(specId, page, model);
  const next = nextAction({
    ...facts,
    closing: known ?? closing,
    unread: { ...unread, others: unread.others || isFetchingMerge },
    states: pageActions(model, reads, { waiting, isOld }).states,
  });

  return { model, provider: reads.requests?.provider, ...useKeptWhileRead(next, isDoneInNow) };
}
