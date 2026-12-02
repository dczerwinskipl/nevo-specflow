import { useQuery, useQueryClient } from '@tanstack/react-query';

import { useRouter } from '@tanstack/react-router';
import type { SpecFlowAppServices } from '../../../services';
import { specsWorkspaceOperation, type SpecificationApi } from './api';
import { specificationKeys } from './queries';
import { asApiError } from '../../../api';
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
    queryFn: async ({ signal }) =>
      mapWorkspaceResponse(
        await (api ?? requireServices(router).specificationApi).getSpecificationWorkspace(
          specId,
          signal,
        ),
      ),
    enabled: Boolean(specId),
    // A first read waits for the connection ("Waiting for connection"). Once the Workspace is shown,
    // its re-reads run even while the browser says it is offline, so they fail as they do when the
    // Runtime cannot be reached and every reader says its data may be out of date (dogfood 5b N2);
    // paused, they would raise nothing and the page would look current.
    networkMode: queryClient.getQueryData(queryKey) === undefined ? 'online' : 'always',
    // Read again as soon as the connection is back (`always` would turn this off).
    refetchOnReconnect: true,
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
    refetch: query.refetch,
  };
}

function requireServices(router: ReturnType<typeof useRouter> | undefined): SpecFlowAppServices {
  const services = (
    router?.options.context as { readonly services?: SpecFlowAppServices } | undefined
  )?.services;
  if (!services) {
    throw new Error('useSpecificationWorkspace requires the SpecFlow Router context');
  }

  return services;
}
