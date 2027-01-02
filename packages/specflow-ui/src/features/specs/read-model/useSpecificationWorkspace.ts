import { useQuery, useQueryClient } from '@tanstack/react-query';

import { useRouter } from '@tanstack/react-router';
import type { SpecFlowAppServices } from '../../../services';
import { specsWorkspaceOperation, type SpecificationApi } from './api';
import { workspaceKeys } from '../../workspaces/read-model';
import { closingRefresh, hasClosingEnded, isClosingUnderWay, isRemovedLater } from './closing';
import { specificationKeys, specsOverviewKeys } from './queries';
import { asApiError } from '../../../api';
import { liveReadNetwork } from '../../../shared/http/liveReads';
import type { SpecificationWorkspaceData } from './model';
import { mapWorkspaceResponse } from './mapWorkspaceResponse';

export interface UseSpecificationWorkspaceResult {
  readonly data: SpecificationWorkspaceData | undefined;
  readonly isLoading: boolean;
  readonly fetchStatus?: 'fetching' | 'paused' | 'idle';
  readonly isPending: boolean;
  readonly isRefetching: boolean;
  readonly isError: boolean;
  readonly status: 'pending' | 'error' | 'success';
  readonly error: unknown;
  readonly errorStatus: number | undefined;
  readonly isDomainNotFound: boolean;
  /** When the last successful read landed (0 before one). */
  readonly dataUpdatedAt: number;
  /** When the last failed read settled (0 before one). */
  readonly errorUpdatedAt: number;
  /** Every failed read so far (the stale rule counts those since the last good one). */
  readonly errorUpdateCount: number;
  /** Reads again; resolves with whether that read failed. */
  readonly refetch: () => Promise<{ readonly isError: boolean }>;
}

export function useSpecificationWorkspace(
  specId: string,
  api?: SpecificationApi,
): UseSpecificationWorkspaceResult {
  // Services are resolved lazily inside the query function, so observers that are disabled
  // (no matched Specification) or rendered outside a routed context never need them.
  const router = useRouter({ warn: false });
  const queryClient = useQueryClient();
  const queryKey = specificationKeys.detail(specId);

  const query = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const read = mapWorkspaceResponse(
        await (api ?? requireServices(router).specificationApi).getSpecificationWorkspace(
          specId,
          signal,
        ),
      );
      const before = queryClient.getQueryData<SpecificationWorkspaceData>(queryKey)?.closing;
      if (hasClosingEnded(before, read.closing)) {
        void queryClient.invalidateQueries({ queryKey: specsOverviewKeys.all });
        void queryClient.invalidateQueries({ queryKey: workspaceKeys.list });
      }

      return read;
    },
    enabled: Boolean(specId),
    // Every page takes its actions back until the closing ends or is cancelled, which nobody tells it.
    refetchInterval: ({ state }) => refreshOf(state.data).interval,
    refetchOnWindowFocus: ({ state }) => refreshOf(state.data).onReturn,
    ...liveReadNetwork(queryClient, queryKey),
  });

  const failure = asApiError(query.error, { operation: specsWorkspaceOperation, method: 'GET' });
  const isDomainNotFound = failure?.status === 404 && failure.code === 'specification_not_found';
  const errorStatus = failure?.status;

  return {
    data: query.data,
    isLoading: query.isLoading,
    fetchStatus: query.fetchStatus,
    isPending: query.isPending,
    isRefetching: query.isRefetching,
    isError: query.isError,
    status: query.status,
    error: query.error,
    errorStatus,
    isDomainNotFound,
    dataUpdatedAt: query.dataUpdatedAt,
    errorUpdatedAt: query.errorUpdatedAt,
    errorUpdateCount: query.errorUpdateCount,
    refetch: query.refetch,
  };
}

/**
 * On a return to the page it is read again also without a closing, once it is stale: somebody can
 * have started one elsewhere. A closing that can have moved on is read at once.
 */
const refreshOf = (data: SpecificationWorkspaceData | undefined) => {
  const isUnderWay = isClosingUnderWay(data?.closing);

  return {
    interval: closingRefresh(isUnderWay).interval,
    onReturn: closingRefresh(isUnderWay || isRemovedLater(data?.closing)).onReturn || true,
  };
};

function requireServices(router: ReturnType<typeof useRouter> | undefined): SpecFlowAppServices {
  const services = (
    router?.options.context as { readonly services?: SpecFlowAppServices } | undefined
  )?.services;
  if (!services) {
    throw new Error('useSpecificationWorkspace requires the SpecFlow Router context');
  }

  return services;
}
