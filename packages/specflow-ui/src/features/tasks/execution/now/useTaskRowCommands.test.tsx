// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { expect, it, vi } from 'vitest';

import '../../../../i18n';
import { agentAttemptProjection } from '../agent/agentAttempt.stories-support';
import { lostAnswer, stillUnknownAnswer } from '../agent/checkTurnOutcome.test-support';
import { workflowRefusalKey, workflowRefusalOf } from '../refusal';
import { SessionMissing, useTaskRowCommands } from './useTaskRowCommands';

const services = vi.hoisted(() => ({
  taskAuthoringApi: { taskActions: vi.fn() },
  workflowExecutionApi: {},
  managedSessionsApi: { reconcile: vi.fn(() => Promise.resolve()) },
}));
vi.mock('../../../../app/useAppServices', () => ({ useAppServices: () => services }));
vi.mock('../agent/modelTitles', () => ({ useAgentTitles: () => ({ catalogue: {} }) }));
vi.mock('../agent/useOpenSession', () => ({ useOpenSession: () => vi.fn() }));

it('asks nothing about an agent whose Session is missing, and says so', async () => {
  vi.clearAllMocks();
  const given = agentAttemptProjection('unknown');
  const attempt = given.agentAttempt!;
  services.taskAuthoringApi.taskActions.mockResolvedValue({
    ...given,
    agentAttempt: { ...attempt, turn: { ...attempt.turn, turnId: '' } },
  });
  const client = new QueryClient();
  const { result } = renderHook(() => useTaskRowCommands('spec'), {
    wrapper: ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  act(() => result.current.checkOutcome.mutate('t-04'));

  await waitFor(() => expect(result.current.failureOf('t-04')).toBeInstanceOf(SessionMissing));
  expect(services.managedSessionsApi.reconcile).not.toHaveBeenCalled();
});

it.each([
  ['a check without proof', stillUnknownAnswer, 'outcomeStillUnknown'],
  ['a lost answer', lostAnswer, 'outcomeUnknown'],
] as const)('explains %s for what it is', async (_, answer, key) => {
  vi.clearAllMocks();
  services.taskAuthoringApi.taskActions.mockResolvedValue(agentAttemptProjection('unknown'));
  services.managedSessionsApi.reconcile.mockRejectedValueOnce(answer());
  const client = new QueryClient();
  const { result } = renderHook(() => useTaskRowCommands('spec'), {
    wrapper: ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  act(() => result.current.checkOutcome.mutate('t-04'));

  await waitFor(() => expect(result.current.failureOf('t-04')).toBeDefined());
  expect(workflowRefusalKey(workflowRefusalOf(result.current.failureOf('t-04')))).toBe(
    `workflowExecution.refusal.${key}`,
  );
});

it.each([
  ['unknown', 1, 'success'],
  ['unrecorded', 0, 'error'],
] as const)(
  'checks the outcome of an attempt whose Turn is %s where it can be known',
  async (state, reconciled, status) => {
    vi.clearAllMocks();
    services.taskAuthoringApi.taskActions.mockResolvedValue(agentAttemptProjection(state));
    const client = new QueryClient();
    const { result } = renderHook(() => useTaskRowCommands('spec'), {
      wrapper: ({ children }: PropsWithChildren) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    act(() => result.current.checkOutcome.mutate('t-04'));

    await waitFor(() => expect(result.current.checkOutcome.status).toBe(status));
    expect(services.managedSessionsApi.reconcile).toHaveBeenCalledTimes(reconciled);
  },
);
