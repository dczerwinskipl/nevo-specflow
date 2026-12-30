// @vitest-environment jsdom
import type { SpecChangeRequests } from '@nevo/specflow-contracts/specs';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { createSpecFlowAppServices } from '../../../../services';
import { fakeBranchUpdateApi } from '../../branch-update/BranchUpdate.stories-support';
import { fakeChangeRequestsApi } from '../../change-requests/changeRequests.stories-support';
import { changeRequestKeys } from '../../read-model';
import { fakeBranchRemoteApi } from '../../remote/remote.stories-support';
import {
  SPEC,
  comparisonOf,
  gitOf,
  previewOf,
  pullOf,
  remoteOf,
  requestsOf,
  statusOf,
} from '../reads.stories-support';
import { useComparisonWithHost } from './useComparisonWithHost';
import { useRepositoryReads } from './useRepositoryReads';

afterEach(cleanup);

const HOST_UNREAD = comparisonOf({ integration: { state: 'unknown', reason: 'host-unread' } });

function readPage(status = statusOf(previewOf())) {
  const comparison = vi.fn(() => HOST_UNREAD);
  let answer: (list: SpecChangeRequests) => void = () => undefined;
  const list = () => new Promise<SpecChangeRequests>((resolve) => (answer = resolve));
  const services = createSpecFlowAppServices({
    checkoutGitApi: {
      state: () => Promise.resolve(gitOf()),
      commit: () => Promise.reject(new Error('Nothing is committed here')),
    },
    branchUpdateApi: fakeBranchUpdateApi(status, { comparison }),
    branchRemoteApi: fakeBranchRemoteApi(remoteOf()),
    changeRequestsApi: { ...fakeChangeRequestsApi('running'), list },
  });
  const client = createSpecFlowQueryClient();
  const { result } = renderHook(
    () => {
      const page = useRepositoryReads(SPEC);
      useComparisonWithHost(page.reads);

      return page;
    },
    {
      wrapper: ({ children }: { readonly children: ReactNode }) => (
        <QueryClientProvider client={client}>
          <TestServicesRouterContext services={services}>{children}</TestServicesRouterContext>
        </QueryClientProvider>
      ),
    },
  );
  const answers = async (requests: SpecChangeRequests) => {
    act(() => answer(requests));
    await waitFor(() => expect(result.current.reads.requests).toEqual(requests));
  };

  return { result, comparison, client, answers };
}

describe('the comparison with the integration branch', () => {
  it('is read once more when the host answers after it, and not with every answer', async () => {
    const page = readPage();
    await waitFor(() => expect(page.result.current.reads.comparison).toBeDefined());
    expect(page.comparison).toHaveBeenCalledTimes(1);

    await page.answers(requestsOf([pullOf()]));
    await waitFor(() => expect(page.comparison).toHaveBeenCalledTimes(2));

    act(() => void page.client.invalidateQueries({ queryKey: changeRequestKeys.list(SPEC) }));
    await page.answers(requestsOf([pullOf({ headline: 'ci-passed' })]));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(page.comparison).toHaveBeenCalledTimes(2);
  });

  it('is not read for somebody who may not see it', async () => {
    const page = readPage({ ...statusOf(previewOf()), canCompare: false });
    await page.answers(requestsOf([pullOf()]));
    await waitFor(() => expect(page.result.current.unread.size).toBe(0));

    expect(page.comparison).not.toHaveBeenCalled();
  });
});
