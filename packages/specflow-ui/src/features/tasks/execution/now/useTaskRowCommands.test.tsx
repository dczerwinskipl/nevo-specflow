// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { expect, it, vi } from 'vitest';

import '../../../../i18n';
import { agentAttemptProjection } from '../agent/agentAttempt.stories-support';
import { useTaskRowCommands } from './useTaskRowCommands';

const services = vi.hoisted(() => ({
  taskAuthoringApi: { taskActions: vi.fn() },
  workflowExecutionApi: {},
  managedSessionsApi: { reconcile: vi.fn(() => Promise.resolve()) },
}));
vi.mock('../../../../app/useAppServices', () => ({ useAppServices: () => services }));
vi.mock('../agent/modelTitles', () => ({ useAgentTitles: () => ({ catalogue: {} }) }));
vi.mock('../agent/useOpenSession', () => ({ useOpenSession: () => vi.fn() }));

it.each([
  ['unknown', 1, 0],
  ['unrecorded', 0, 1],
] as const)(
  'checks the outcome of an attempt whose Turn is %s where it can be known',
  async (state, reconciled, opened) => {
    vi.clearAllMocks();
    services.taskAuthoringApi.taskActions.mockResolvedValue(agentAttemptProjection(state));
    const client = new QueryClient();
    const { result } = renderHook(() => useTaskRowCommands('spec'), {
      wrapper: ({ children }: PropsWithChildren) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    const openTask = vi.fn();
    act(() => result.current.checkOutcome.mutate({ taskId: 't-04', openTask }));

    await waitFor(() => expect(result.current.checkOutcome.isSuccess).toBe(true));
    expect(services.managedSessionsApi.reconcile).toHaveBeenCalledTimes(reconciled);
    expect(openTask).toHaveBeenCalledTimes(opened);
  },
);
