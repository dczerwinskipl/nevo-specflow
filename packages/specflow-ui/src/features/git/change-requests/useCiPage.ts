import type {
  ChangeRequest,
  ChangeRequestDetails,
  HostingFailure,
  HostingProvider,
  SpecChangeRequests,
} from '@nevo/specflow-contracts/specs';
import { useChangeRequestDetails, useChangeRequests } from '../read-model';

type AvailableDetails = Extract<ChangeRequestDetails, { status: 'available' }>;

/** What the page is about: one pull request, or why there is none. */
export type CiPageContent =
  | { readonly kind: 'loading' | 'unread' }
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
    };

/** The one the address names, else the newest open one, else the newest. */
export function selectedOf(
  changeRequests: readonly ChangeRequest[],
  number: number | undefined,
): ChangeRequest | undefined {
  return (
    changeRequests.find((one) => one.number === number) ??
    changeRequests.find(({ state }) => state === 'open') ??
    changeRequests[0]
  );
}

function contentOf(
  list: SpecChangeRequests | undefined,
  listFailed: boolean,
  listed: ChangeRequest | undefined,
  details: ChangeRequestDetails | undefined,
  detailsFailed: boolean,
): CiPageContent {
  if (!list) {
    return { kind: listFailed ? 'unread' : 'loading' };
  }

  if (list.status === 'unavailable') {
    return { kind: 'none', provider: list.provider };
  }

  const { provider, failure, changeRequests, integration } = list;
  if (!listed) {
    return failure ? { kind: 'unreadable', provider, failure } : { kind: 'none', provider };
  }

  const read = details?.status === 'available' ? details : undefined;
  // The newer of the two: the details are read again while checks run.
  const selected = read?.changeRequest ?? listed;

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
  };
}

export function useCiPage(specId: string, number: number | undefined) {
  const list = useChangeRequests(specId);
  const listed =
    list.data?.status === 'available' ? selectedOf(list.data.changeRequests, number) : undefined;
  const details = useChangeRequestDetails(specId, listed?.number);

  return {
    content: contentOf(list.data, list.isError, listed, details.data, details.isError),
    refresh: () => {
      void list.refetch();
      if (listed) {
        void details.refetch();
      }
    },
    refreshing: list.isFetching || details.isFetching,
  };
}
