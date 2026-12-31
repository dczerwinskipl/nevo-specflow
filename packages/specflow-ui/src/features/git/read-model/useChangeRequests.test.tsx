// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { SpecificationClosing } from '@nevo/specflow-contracts/specs';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createWorkspaceIntegrationApi } from '../../../../test-support/specs/workspace/api';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { createSpecFlowAppServices } from '../../../services';
import { useSpecificationWorkspace, type SpecificationApi } from '../../specs/read-model';
import { fakeChangeRequestsApi } from '../change-requests/changeRequests.stories-support';
import { closings } from '../next-action/closing.stories-support';
import { requestsOf } from '../repository/reads.stories-support';
import { changeRequestKeys } from './keys';
import { useChangeRequests } from './useChangeRequests';

const SPEC = 'api-integration';

afterEach(cleanup);

/** The workspace, and the list whose `withheld` the test changes. */
async function open(closing?: SpecificationClosing) {
  const api = createWorkspaceIntegrationApi();
  const workspace = vi.fn<SpecificationApi['getSpecificationWorkspace']>(async (...args) => ({
    ...(await api.getSpecificationWorkspace(...args)),
    ...(closing ? { closing } : {}),
  }));
  const said: { withheld?: 'closing' } = {};
  const services = createSpecFlowAppServices({
    specificationApi: { getSpecificationWorkspace: workspace },
    changeRequestsApi: {
      ...fakeChangeRequestsApi(),
      list: () =>
        Promise.resolve(requestsOf([], { can: { push: !said.withheld, merge: false, ...said } })),
    },
  });
  const client = createSpecFlowQueryClient();
  const { result } = renderHook(
    () => ({ workspace: useSpecificationWorkspace(SPEC), list: useChangeRequests(SPEC) }),
    {
      wrapper: ({ children }: { readonly children: ReactNode }) => (
        <QueryClientProvider client={client}>
          <TestServicesRouterContext services={services}>{children}</TestServicesRouterContext>
        </QueryClientProvider>
      ),
    },
  );
  await waitFor(() => {
    expect(result.current.workspace.data).toBeDefined();
    expect(result.current.list.data).toBeDefined();
  });
  const readList = async (withheld?: 'closing') => {
    delete said.withheld;
    Object.assign(said, withheld ? { withheld } : {});
    await act(() => client.refetchQueries({ queryKey: changeRequestKeys.list(SPEC) }));
    await waitFor(() => expect(result.current.workspace.isRefetching).toBe(false));
  };

  return { workspace, readList };
}

it('reads the workspace again once for a closing that only the list tells of', async () => {
  const { workspace, readList } = await open();
  expect(workspace).toHaveBeenCalledTimes(1);

  await readList();
  expect(workspace).toHaveBeenCalledTimes(1);

  await readList('closing');
  expect(workspace).toHaveBeenCalledTimes(2);
  // The workspace did not have it: nothing asks on and on.
  await readList('closing');
  await readList('closing');
  expect(workspace).toHaveBeenCalledTimes(2);

  // Cancelled, and started anew.
  await readList();
  await readList('closing');
  expect(workspace).toHaveBeenCalledTimes(3);
});

it('reads no workspace again that has the closing', async () => {
  const { workspace, readList } = await open(closings['ci-running']());
  await readList('closing');
  expect(workspace).toHaveBeenCalledTimes(1);
});
