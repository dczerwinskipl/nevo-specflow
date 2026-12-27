import {
  useQuery,
  useQueryClient,
  type Query,
  type QueryClient,
  type QueryKey,
} from '@tanstack/react-query';
import { useState } from 'react';
import type {
  ChangeRequestDetails,
  ChangeRequestOverview,
  SpecChangeRequests,
} from '@nevo/specflow-contracts/specs';
import { useAppServices } from '../../../app/useAppServices';
import {
  detailsActivity,
  FOLLOW_MS,
  listActivity,
  nextRefresh,
  OVERVIEW_FOLLOW_MS,
  overviewActivity,
  type CiActivity,
} from './changeRequestRefresh';

export const changeRequestKeys = {
  all: (specId: string) => ['git', 'change-requests', specId] as const,
  list: (specId: string) => ['git', 'change-requests', specId, 'list'] as const,
  details: (specId: string, number: number) =>
    ['git', 'change-requests', specId, 'details', number] as const,
  listed: ['git', 'listed-change-requests'] as const,
};

const pushedAtKey = (specId: string) => ['git', 'pushed-at', specId] as const;
const lastPushAt = (queryClient: QueryClient, specId: string) =>
  queryClient.getQueryData<number>(pushedAtKey(specId));

/** The branch was pushed just now: new checks are expected, so they are read again and followed. */
export function followBranchPush(queryClient: QueryClient, specId: string): void {
  queryClient.setQueryData(pushedAtKey(specId), Date.now());
  void queryClient.invalidateQueries({ queryKey: changeRequestKeys.all(specId) });
}

type Answer = SpecChangeRequests | ChangeRequestDetails | ChangeRequestOverview;

/** Remembers since when each read has been waiting for a check: no answer says it. */
function createWaitingClock() {
  let started: { readonly read: string; readonly at: number } | undefined;

  return (read: string, activity: CiActivity, now: number): number | undefined => {
    started =
      activity !== 'pending' ? undefined : started?.read === read ? started : { read, at: now };

    return started?.at;
  };
}

function useFollowing<T extends Answer>(
  activityOf: (answer: T) => CiActivity,
  /** `specId`: after a push of its branch new checks are expected. */
  { specId, pause }: { readonly specId?: string; readonly pause?: number },
) {
  const queryClient = useQueryClient();
  const [waitingSince] = useState(createWaitingClock);

  return ({ queryHash, state: { data } }: Query<T, Error, T, QueryKey>): number | false => {
    if (!data || data.status === 'unavailable') {
      return false;
    }

    const now = Date.now();
    const activity = activityOf(data);
    const since = [
      waitingSince(queryHash, activity, now),
      specId === undefined ? undefined : lastPushAt(queryClient, specId),
    ].filter((at) => at !== undefined);

    return nextRefresh({
      activity,
      failure: data.failure,
      waitingSince: since.length > 0 ? Math.max(...since) : undefined,
      now,
      ...(pause === undefined ? {} : { pause }),
    });
  };
}

export interface UseChangeRequestsOptions {
  readonly enabled?: boolean;
  /** Reads again while checks run: a screen that shows their result. */
  readonly follow?: boolean;
}

/** The pull requests of the Specification's branch, newest first. */
export function useChangeRequests(
  specId: string,
  { enabled = true, follow = false }: UseChangeRequestsOptions = {},
) {
  const { changeRequestsApi } = useAppServices();
  const following = useFollowing<SpecChangeRequests>(listActivity, { specId });

  return useQuery<SpecChangeRequests, Error, SpecChangeRequests, QueryKey>({
    queryKey: changeRequestKeys.list(specId),
    queryFn: ({ signal }) => changeRequestsApi.list(specId, signal),
    enabled,
    staleTime: FOLLOW_MS,
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: follow ? following : false,
  });
}

/** The current pull request of each active Specification: one read for the whole list. */
export function useListedChangeRequests({ enabled }: { readonly enabled: boolean }) {
  const { changeRequestsApi } = useAppServices();
  const following = useFollowing<ChangeRequestOverview>(overviewActivity, {
    pause: OVERVIEW_FOLLOW_MS,
  });

  return useQuery<ChangeRequestOverview, Error, ChangeRequestOverview, QueryKey>({
    queryKey: changeRequestKeys.listed,
    queryFn: ({ signal }) => changeRequestsApi.current(signal),
    enabled,
    staleTime: OVERVIEW_FOLLOW_MS,
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: following,
  });
}

/** What the list of Specifications read about one, if it did; `null`: its branch has none. */
export function useKnownChangeRequest(specId: string) {
  const answer = useQueryClient().getQueryData<ChangeRequestOverview>(changeRequestKeys.listed);
  if (answer?.status !== 'available' || answer.failure || !answer.readAt) {
    return undefined;
  }

  const known = answer.specifications.find((one) => one.specId === specId);

  return known
    ? {
        provider: answer.provider,
        changeRequest: known.changeRequest,
        integration: known.integration,
      }
    : null;
}

/** One pull request with its checks. */
export function useChangeRequestDetails(specId: string, number: number | undefined) {
  const { changeRequestsApi } = useAppServices();
  const following = useFollowing<ChangeRequestDetails>(detailsActivity, { specId });

  return useQuery<ChangeRequestDetails, Error, ChangeRequestDetails, QueryKey>({
    queryKey: changeRequestKeys.details(specId, number ?? 0),
    queryFn: ({ signal }) => changeRequestsApi.details(specId, number ?? 0, signal),
    enabled: number !== undefined,
    staleTime: FOLLOW_MS,
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: following,
  });
}
