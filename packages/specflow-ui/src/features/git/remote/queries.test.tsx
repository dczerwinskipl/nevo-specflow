// @vitest-environment jsdom
import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it } from 'vitest';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import {
  branchUpdateScenarios,
  branchUpdateServices,
  fakeBranchUpdateApi,
} from '../branch-update/BranchUpdate.stories-support';
import { branchUpdateKeys } from '../read-model';
import { useFetchFromRemote } from './queries';
import { fakeBranchRemoteApi, remoteOf } from './remote.stories-support';

afterEach(cleanup);

const SPEC = 'spec-1';

it('does not take a first read that began before its own fetch for what the fetch brought', async () => {
  const state = remoteOf('in-sync');
  const services = branchUpdateServices(
    fakeBranchUpdateApi(branchUpdateScenarios.behind()),
    undefined,
    undefined,
    {
      ...fakeBranchRemoteApi(state),
      fetch: () =>
        Promise.resolve({ ...state, fetch: { at: new Date(Date.now() + 60_000).toISOString() } }),
    },
  );
  const client = createSpecFlowQueryClient();
  const reads: ((what: string) => void)[] = [];
  const { result } = renderHook(
    () => ({
      status: useQuery({
        queryKey: branchUpdateKeys.status(SPEC),
        queryFn: () => new Promise<string>((resolve) => reads.push(resolve)),
      }),
      remote: useFetchFromRemote(SPEC, state, { paused: false, onFetched: () => undefined }),
    }),
    {
      wrapper: ({ children }: { readonly children: ReactNode }) => (
        <QueryClientProvider client={client}>
          <TestServicesRouterContext services={services}>{children}</TestServicesRouterContext>
        </QueryClientProvider>
      ),
    },
  );

  await waitFor(() => expect(reads).toHaveLength(2));
  reads[0]!('before the fetch');
  reads[1]!('after the fetch');
  await waitFor(() => expect(result.current.status.data).toBe('after the fetch'));
  await waitFor(() => expect(result.current.remote.refreshing).toBe(false));
});
