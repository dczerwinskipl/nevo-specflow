// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ChangeRequestDetails } from '@nevo/specflow-contracts/specs';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { createSpecFlowAppServices } from '../../../services';
import {
  changeRequest,
  check,
  fakeChangeRequestsApi,
  github,
  summary,
} from '../change-requests/changeRequests.stories-support';
import { useChangeRequestDetails, type ChangeRequestsApi } from '../read-model';
import { useBranchPush } from './queries';
import { fakeBranchRemoteApi, remoteScenarios } from './remote.stories-support';

const MINUTE = 60_000;

beforeEach(() => {
  stubLayoutApis();
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const answer = (state: 'passed' | 'expected'): ChangeRequestDetails => ({
  status: 'available',
  provider: github,
  changeRequest: changeRequest(82, 'One', {
    ci: summary(state === 'passed' ? 'passed' : 'running', state === 'passed' ? 1 : 0, 1),
  }),
  checks: [check('build', state)],
});

/** Reads one pull request beside the owner's push, which takes three minutes. */
function follow(state: 'passed' | 'expected') {
  const details = vi.fn<ChangeRequestsApi['details']>(() => Promise.resolve(answer(state)));
  const remote = fakeBranchRemoteApi(remoteScenarios['to-push']());
  const services = createSpecFlowAppServices({
    changeRequestsApi: { ...fakeChangeRequestsApi('passed'), details },
    branchRemoteApi: {
      ...remote,
      push: async (...args) => {
        await new Promise((resolve) => setTimeout(resolve, 3 * MINUTE));

        return remote.push(...args);
      },
    },
  });
  const client = createSpecFlowQueryClient();
  const { result } = renderHook(
    () => {
      useChangeRequestDetails('nevo-6', 82);

      return useBranchPush('nevo-6');
    },
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>
          <TestServicesRouterContext services={services}>{children}</TestServicesRouterContext>
        </QueryClientProvider>
      ),
    },
  );
  /** How often it was read since the last call, `time` from now included. */
  const reads = async (time: number) => {
    await act(() => vi.advanceTimersByTimeAsync(time));
    const { length } = details.mock.calls;
    details.mockClear();

    return length;
  };

  return { reads, push: () => act(() => result.current.mutate({} as never)) };
}

it('waits two minutes for a check that may never come', async () => {
  const { reads } = follow('expected');

  expect(await reads(500)).toBe(1);
  expect(await reads(2 * MINUTE)).toBe(8);
  expect(await reads(10 * MINUTE)).toBe(0);
});

it('reads at once after a push and follows for two minutes, however long the push took', async () => {
  const { reads, push } = follow('passed');

  expect(await reads(500)).toBe(1);
  expect(await reads(MINUTE)).toBe(0);
  push();
  expect(await reads(3 * MINUTE - 1000)).toBe(0);
  expect(await reads(2000)).toBe(1);
  expect(await reads(2 * MINUTE)).toBeGreaterThanOrEqual(7);
  expect(await reads(10 * MINUTE)).toBe(0);
});
