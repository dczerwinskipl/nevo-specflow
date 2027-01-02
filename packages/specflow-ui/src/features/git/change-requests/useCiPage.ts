import {
  currentChangeRequest,
  type ChangeRequest,
  type ChangeRequestDetails,
  type HostingFailure,
  type HostingProvider,
  type SpecChangeRequests,
} from '@nevo/specflow-contracts/specs';
import { isApiError } from '../../../api';
import { useChangeRequests } from '../read-model';
import { usePullFacts } from '../repository/reads/usePullFacts';
import { usePullRequestRead } from './usePullRequestRead';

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
      /** The Specification's current one, not an older one chosen in the select. */
      readonly isCurrent: boolean;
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
    isCurrent,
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
  const { read, details } = usePullRequestRead(specId, listed);
  const content = contentOf(list.data, list.error, listed, details.data, details.isError);

  return {
    read,
    content,
    /** What the branch here adds to what the host says of the chosen one; absent without one. */
    facts: usePullFacts(
      specId,
      content.kind === 'change-request'
        ? {
            changeRequest: content.selected,
            provider: content.provider,
            integration: content.integration,
            can: content.can,
            isOld: content.failure !== undefined || content.unread,
            isCurrent: content.isCurrent,
          }
        : undefined,
    ),
    refresh: () => {
      void list.refetch();
      if (listed) {
        void details.refetch();
      }
    },
    refreshing: list.isFetching || details.isFetching,
  };
}
