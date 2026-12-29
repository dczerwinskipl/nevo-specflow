import { useEffect } from 'react';
import {
  currentChangeRequest,
  type ChangeRequest,
  type ChangeRequestDetails,
  type HostingFailure,
  type HostingProvider,
  type SpecChangeRequests,
} from '@nevo/specflow-contracts/specs';
import { isApiError } from '../../../api';
import { useChangeRequestDetails, useChangeRequests } from '../read-model';
import { isShown, mayStillCome, useMergeRun } from './merge/mergeRun';
import type { PullRequestRead } from './merge/PullRequestMerge';

type AvailableList = Extract<SpecChangeRequests, { status: 'available' }>;
type AvailableDetails = Extract<ChangeRequestDetails, { status: 'available' }>;

/** What the page is about: one pull request, or why there is none. */
export type CiPageContent =
  /** `denied`: the user may not see it. */
  | { readonly kind: 'loading' | 'unread' | 'denied' }
  | {
      readonly kind: 'none';
      /** Whose word to say it with, when it is known. */
      readonly provider: HostingProvider | undefined;
    }
  | {
      readonly kind: 'unreadable';
      readonly provider: HostingProvider;
      readonly failure: HostingFailure;
    }
  | {
      readonly kind: 'change-request';
      readonly provider: HostingProvider;
      readonly changeRequests: readonly ChangeRequest[];
      readonly selected: ChangeRequest;
      readonly integration: string | undefined;
      /** `loading`: not read yet; `undefined`: the host does not give them. */
      readonly checks: AvailableDetails['checks'] | 'loading';
      readonly skipHint: AvailableDetails['skipHint'];
      readonly readAt: string | undefined;
      readonly failure: HostingFailure | undefined;
      /** The Runtime itself did not answer for this one. */
      readonly unread: boolean;
      /** What the caller may do in SpecFlow. */
      readonly can: AvailableList['can'];
      /** What is next once the Specification's current one is merged; absent for any other. */
      readonly next: AfterMerge | undefined;
    };

/** What the list says about the branch after a merge. */
export interface AfterMerge {
  readonly create: AvailableList['create'];
  readonly behind: number | undefined;
  readonly base: string;
}

/** The one the address names, else the Specification's current one. */
export function selectedOf(
  changeRequests: readonly ChangeRequest[],
  number: number | undefined,
): ChangeRequest | undefined {
  return (
    changeRequests.find((one) => one.number === number) ?? currentChangeRequest(changeRequests)
  );
}

function contentOf(
  list: SpecChangeRequests | undefined,
  listError: Error | null,
  listed: ChangeRequest | undefined,
  details: ChangeRequestDetails | undefined,
  detailsFailed: boolean,
): CiPageContent {
  if (!list) {
    return {
      kind: !listError
        ? 'loading'
        : isApiError(listError) && listError.kind === 'forbidden'
          ? 'denied'
          : 'unread',
    };
  }

  if (list.status === 'unavailable') {
    return { kind: 'none', provider: list.provider };
  }

  const { provider, failure, changeRequests, integration, can, create, behind } = list;
  if (!listed) {
    return failure ? { kind: 'unreadable', provider, failure } : { kind: 'none', provider };
  }

  const read = details?.status === 'available' ? details : undefined;
  // The newer of the two: the details are read again while checks run.
  const selected = read?.changeRequest ?? listed;

  const isCurrent = currentChangeRequest(changeRequests)?.number === selected.number;

  return {
    kind: 'change-request',
    provider,
    changeRequests: changeRequests.map((one) => (one.number === selected.number ? selected : one)),
    selected,
    integration,
    checks: details === undefined && !detailsFailed ? 'loading' : read?.checks,
    skipHint: read?.skipHint,
    // Without its details yet, what is shown is the list's.
    readAt: read?.changeRequest ? read.readAt : list.readAt,
    failure: read ? read.failure : failure,
    unread: detailsFailed,
    can,
    next:
      isCurrent && selected.state === 'merged' && selected.base === integration
        ? { create, behind, base: selected.base }
        : undefined,
  };
}

export function useCiPage(specId: string, number: number | undefined) {
  const list = useChangeRequests(specId);
  const listed =
    list.data?.status === 'available' ? selectedOf(list.data.changeRequests, number) : undefined;
  // Its changes render the page, and so the interval of the read.
  const run = useMergeRun(specId, listed?.number)?.run;
  const details = useChangeRequestDetails(specId, listed?.number, {
    awaited: (answer, at) =>
      answer?.status === 'available'
        ? mayStillCome(specId, listed?.number, answer.changeRequest, {
            at,
            failed: answer.failure && 'host',
          })
        : mayStillCome(specId, listed?.number),
  });
  const read: PullRequestRead = {
    at: Math.max(details.dataUpdatedAt, details.errorUpdatedAt),
    failed: details.isError
      ? 'specflow'
      : details.data?.status === 'available' && details.data.failure
        ? 'host'
        : undefined,
    again: async () => {
      const { data, error } = await details.refetch();

      return error
        ? { error }
        : data?.status !== 'available'
          ? {}
          : data.failure
            ? { failure: data.failure }
            : { changeRequest: data.changeRequest };
    },
  };

  // Another tab has read how the merge ended: this one reads it too, before it offers a merge again.
  const endedAt = run?.ended ?? 0;
  const shown = details.data?.status === 'available' ? details.data.changeRequest : undefined;
  const isBehind =
    run !== undefined && read.at > 0 && read.at < endedAt && shown && !isShown(run, shown, read);
  const { refetch: readDetails } = details;
  useEffect(() => {
    if (isBehind) {
      void readDetails();
    }
  }, [isBehind, readDetails]);

  // A merge the checks show and the list does not yet: what is next comes with the list.
  const ended =
    details.data?.status === 'available' && listed?.state === 'open'
      ? details.data.changeRequest?.state
      : undefined;
  const isListBehind = ended !== undefined && ended !== 'open';
  const { refetch: readList } = list;
  useEffect(() => {
    if (isListBehind) {
      void readList();
    }
  }, [isListBehind, readList]);

  return {
    read,
    content: contentOf(list.data, list.error, listed, details.data, details.isError),
    refresh: () => {
      void list.refetch();
      if (listed) {
        void details.refetch();
      }
    },
    refreshing: list.isFetching || details.isFetching,
  };
}
