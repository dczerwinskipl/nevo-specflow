// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HttpClientError } from '@nevo/http-client';
import { ApiError } from '../../../../api';
import { tasksStepOf, useCreateTasks } from './useCreateTasks';

const services = vi.hoisted(() => ({
  specificationActions: vi.fn(),
  returnTo: vi.fn(),
  startAgentExecution: vi.fn(),
}));
const openSession = vi.hoisted(() => vi.fn());
vi.mock('../../../../app/useAppServices', () => ({
  useAppServices: () => ({ taskAuthoringApi: services, workflowExecutionApi: services }),
}));
vi.mock('../agent/useOpenSession', () => ({ useOpenSession: () => openSession }));

const at = (step: string) => ({ position: { kind: 'ready', next: { step: { id: step } } } });
const refused = (outcome: 'not-applied' | 'unknown') =>
  new ApiError({
    kind: outcome === 'unknown' ? 'network' : 'conflict',
    operation: 'workflow.agent-execution',
    outcome,
    retryable: false,
    cause: new HttpClientError('no', { kind: outcome === 'unknown' ? 'network' : 'http' }),
  });

function hook() {
  const client = new QueryClient();
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  return renderHook(() => useCreateTasks('spec-1'), { wrapper }).result;
}

const request = { step: 'plan', reason: 'These notes' };
const run = (result: ReturnType<typeof hook>) =>
  act(() => result.current.create.mutateAsync(request).catch(() => undefined));

beforeEach(() => {
  services.specificationActions.mockResolvedValue(at('acceptance'));
  services.returnTo.mockImplementation(() => {
    services.specificationActions.mockResolvedValue(at('plan'));

    return Promise.resolve({});
  });
  services.startAgentExecution.mockResolvedValue({ sessionId: 'session-1' });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('returns to the step with the reason, starts its agent and opens the Session', async () => {
  await run(hook());
  expect(services.returnTo).toHaveBeenCalledExactlyOnceWith({ specId: 'spec-1' }, request);
  expect(services.startAgentExecution).toHaveBeenCalledExactlyOnceWith(
    { specId: 'spec-1' },
    { requestId: expect.any(String) as string, expected: { step: 'plan' } },
  );
  expect(openSession).toHaveBeenCalledWith('session-1');
});

it('starts no agent when the return is refused', async () => {
  services.returnTo.mockRejectedValue(refused('not-applied'));
  const result = hook();
  await run(result);
  expect(services.startAgentExecution).not.toHaveBeenCalled();
  expect(result.current.returned).toBe(false);
});

it('never returns twice, and repeats a start whose answer was lost as the same request', async () => {
  services.startAgentExecution.mockRejectedValueOnce(refused('unknown'));
  const result = hook();
  await run(result);
  expect(result.current.returned).toBe(true);
  // The start was made after all: the run is no longer ready at the step.
  services.specificationActions.mockResolvedValue({ position: { kind: 'active' } });
  await run(result);
  expect(services.returnTo).toHaveBeenCalledOnce();
  const [first, second] = services.startAgentExecution.mock.calls;
  expect(second).toEqual(first);
});

it('offers the declared step that drafts Tasks, except while an agent or a result would be cut off', () => {
  const projection = (position: object, more: object = {}) =>
    ({
      position,
      actions: {
        return: {
          targets: [
            { step: 'design', title: 'Design', feedback: 'optional' },
            { step: 'plan', title: 'Plan', feedback: 'optional', producesTasks: true },
          ],
        },
      },
      ...more,
    }) as unknown as WorkflowActionProjection;

  expect(tasksStepOf(projection({ kind: 'ready' }))).toEqual({ step: 'plan', title: 'Plan' });
  expect(tasksStepOf(projection({ kind: 'awaiting-confirmation' }))).toBeUndefined();
  expect(tasksStepOf(projection({ kind: 'active' }, { agentAttempt: {} }))).toBeUndefined();
  expect(tasksStepOf(projection({ kind: 'active' }))).toBeDefined();
});
