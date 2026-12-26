// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HttpClientError } from '@nevo/http-client';
import { ApiError } from '../../../../api';
import {
  AgentChoiceNeededError,
  TasksStepGoneError,
  tasksStepOf,
  useCreateTasks,
} from './useCreateTasks';

const services = vi.hoisted(() => ({
  specificationActions: vi.fn(),
  returnTo: vi.fn(),
  checkAgentExecution: vi.fn(),
  startAgentExecution: vi.fn(),
}));
const openSession = vi.hoisted(() => vi.fn());
vi.mock('../../../../app/useAppServices', () => ({
  useAppServices: () => ({ taskAuthoringApi: services, workflowExecutionApi: services }),
}));
vi.mock('../agent/useOpenSession', () => ({ useOpenSession: () => openSession }));

const targets = [
  { step: 'design', title: 'Design', feedback: 'optional' },
  { step: 'plan', title: 'Plan', feedback: 'optional', producesTasks: true },
];
const at = (step: string) => ({
  position: { kind: 'ready', next: { step: { id: step } } },
  actions: { return: { targets } },
});
const working = { ...at('plan'), position: { kind: 'active' }, agentAttempt: {} };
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

    return Promise.resolve({ kind: 'returned' });
  });
  services.checkAgentExecution.mockResolvedValue({
    position: { step: 'plan' },
    agent: {
      kind: 'available',
      session: { preferred: { kind: 'reuse', sessionId: 'planner' }, reuse: [] },
    },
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
    {
      requestId: expect.any(String) as string,
      expected: { step: 'plan' },
      session: { kind: 'reuse', sessionId: 'planner' },
    },
  );
  expect(openSession).toHaveBeenCalledWith('session-1');
});

it('starts no agent when the return is refused', async () => {
  services.returnTo.mockRejectedValue(refused('not-applied'));
  const result = hook();
  await run(result);
  expect(services.startAgentExecution).not.toHaveBeenCalled();
  expect(result.current.locked).toBe(false);
});

it('never returns twice, and repeats a start whose answer was lost as the same request', async () => {
  services.startAgentExecution.mockRejectedValueOnce(refused('unknown'));
  const result = hook();
  await run(result);
  expect(result.current.locked).toBe(true);
  // The start was made after all: the run is no longer ready at the step.
  services.specificationActions.mockResolvedValue(working);
  await run(result);
  expect(services.returnTo).toHaveBeenCalledOnce();
  const [first, second] = services.startAgentExecution.mock.calls;
  expect(second).toEqual(first);
});

it('gives the request as a message when the run waits at the step already', async () => {
  services.specificationActions.mockResolvedValue(at('plan'));
  const result = hook();
  await run(result);
  expect(services.returnTo).not.toHaveBeenCalled();
  expect(services.startAgentExecution.mock.calls[0]?.[1]).toMatchObject({
    message: request.reason,
  });
});

it('tells the agent the request also after a return whose answer was lost', async () => {
  services.returnTo.mockImplementationOnce(() => {
    services.specificationActions.mockResolvedValue(at('plan'));

    return Promise.reject(refused('unknown'));
  });
  const result = hook();
  await run(result);
  expect(services.startAgentExecution).not.toHaveBeenCalled();
  await run(result);
  expect(services.returnTo).toHaveBeenCalledOnce();
  expect(services.startAgentExecution).toHaveBeenCalledOnce();
});

it('cuts off no agent that started while the dialog was open', async () => {
  services.specificationActions.mockResolvedValue(working);
  const result = hook();
  await run(result);
  expect(services.returnTo).not.toHaveBeenCalled();
  expect(services.startAgentExecution).not.toHaveBeenCalled();
  await waitFor(() => expect(result.current.create.error).toBeInstanceOf(TasksStepGoneError));
});

it('does not return again after a refused start, and starts the agent the owner chose', async () => {
  services.startAgentExecution.mockRejectedValueOnce(refused('not-applied'));
  const result = hook();
  await run(result);
  // Somebody else started the step meanwhile: only the start may be refused, nothing returns.
  services.specificationActions.mockResolvedValue(working);
  await act(() =>
    result.current.create.mutateAsync({ ...request, agent: { provider: 'other', model: 'm' } }),
  );
  expect(services.returnTo).toHaveBeenCalledOnce();
  const [first, second] = services.startAgentExecution.mock.calls.map((call) => call[1] as object);
  expect(second).toMatchObject({ session: { kind: 'fresh' }, provider: 'other', model: 'm' });
  expect((second as { requestId: string }).requestId).not.toBe(
    (first as { requestId: string }).requestId,
  );
});

it.each([
  ['has no agent', { kind: 'available', providerRequired: true }],
  ['has no model', { kind: 'available', modelRequired: true }],
  [
    'cannot continue its Session',
    {
      kind: 'available',
      session: {
        preferred: { kind: 'reuse', sessionId: 'planner' },
        reuse: [{ sessionId: 'planner', available: false }],
      },
    },
  ],
])('asks for an agent when the step %s, and returns once', async (_name, agent) => {
  services.checkAgentExecution.mockResolvedValue({ position: { step: 'plan' }, agent });
  const result = hook();
  await run(result);
  expect(services.startAgentExecution).not.toHaveBeenCalled();
  await waitFor(() => expect(result.current.create.error).toBeInstanceOf(AgentChoiceNeededError));
  await act(() =>
    result.current.create.mutateAsync({ ...request, agent: { provider: 'other', model: 'm' } }),
  );
  expect(services.returnTo).toHaveBeenCalledOnce();
  expect(services.startAgentExecution).toHaveBeenCalledOnce();
});

it('repeats a lost start of a chosen agent as it was', async () => {
  services.specificationActions.mockResolvedValue(at('plan'));
  services.startAgentExecution.mockRejectedValueOnce(refused('unknown'));
  const chosen = { ...request, agent: { provider: 'other', model: 'm' } };
  const result = hook();
  await act(() => result.current.create.mutateAsync(chosen).catch(() => undefined));
  await waitFor(() => expect(result.current.locked).toBe(true));
  services.specificationActions.mockResolvedValue(working);
  await act(() => result.current.create.mutateAsync(chosen));
  const [first, second] = services.startAgentExecution.mock.calls;
  expect(second).toEqual(first);
});

it('offers the declared step that drafts Tasks, except while an agent or a result would be cut off', () => {
  const projection = (position: object, more: object = {}) =>
    ({
      position,
      actions: { return: { targets } },
      ...more,
    }) as unknown as WorkflowActionProjection;

  expect(tasksStepOf(projection({ kind: 'ready' }))).toEqual({ step: 'plan', title: 'Plan' });
  expect(tasksStepOf(projection({ kind: 'awaiting-confirmation' }))).toBeUndefined();
  expect(tasksStepOf(projection({ kind: 'active' }, { agentAttempt: {} }))).toBeUndefined();
  expect(tasksStepOf(projection({ kind: 'active' }))).toBeDefined();
});
