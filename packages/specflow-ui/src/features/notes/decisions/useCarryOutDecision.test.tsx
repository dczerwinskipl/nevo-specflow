// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HttpClientError } from '@nevo/http-client';
import { ApiError } from '../../../api';
import { useCarryOutDecision, type CarryOutTarget } from './useCarryOutDecision';

const carryOut = vi.hoisted(() => vi.fn());
const openSession = vi.hoisted(() => vi.fn());
vi.mock('../../../app/useAppServices', () => ({
  useAppServices: () => ({ agentNotesApi: { carryOut } }),
}));
vi.mock('../../tasks/execution/agent/useOpenSession', () => ({
  useOpenSession: () => openSession,
}));
vi.mock('./RunDecisionDialog', () => ({
  RunDecisionDialog: ({
    title,
    onStart,
  }: {
    readonly title: string | undefined;
    readonly onStart: (agent: { readonly provider: string }) => void;
  }) =>
    title ? (
      <button onClick={() => onStart({ provider: 'codex' })}>Choose for {title}</button>
    ) : null,
}));

const target: CarryOutTarget = {
  noteId: 'note-1',
  title: '404 or 410?',
  decisionId: 'decision-1',
  agentKnown: true,
};

function Screen({ run }: { readonly run: CarryOutTarget }) {
  const carry = useCarryOutDecision('spec-1');

  return (
    <>
      <button onClick={() => carry.run(run)}>Run</button>
      <p>{carry.failureOf(run.noteId) ? 'failed' : 'fine'}</p>
      {carry.dialog}
    </>
  );
}

const show = (run: CarryOutTarget) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Screen run={run} />
    </QueryClientProvider>,
  );
const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
    await Promise.resolve();
  });
const failure = (outcome: 'not-applied' | 'unknown', code?: string) =>
  new ApiError({
    kind: outcome === 'unknown' ? 'network' : 'conflict',
    operation: 'notes.carryOut',
    outcome,
    retryable: false,
    ...(code ? { status: 409, code } : {}),
    cause: new HttpClientError('no', code ? { kind: 'http', status: 409 } : { kind: 'network' }),
  });

beforeEach(() => {
  carryOut.mockResolvedValue({ sessionId: 'session-1', turnId: 'turn-1' });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('starts the agent that asked at once and opens its Session', async () => {
  show(target);
  await press('Run');

  expect(carryOut).toHaveBeenCalledWith('spec-1', 'note-1', {
    requestId: expect.any(String) as string,
    decision: 'decision-1',
  });
  await waitFor(() => expect(openSession).toHaveBeenCalledWith('session-1'));
});

it('asks which agent when none is known', async () => {
  show({ ...target, agentKnown: false });
  await press('Run');
  expect(carryOut).not.toHaveBeenCalled();

  await press('Choose for 404 or 410?');
  expect(carryOut).toHaveBeenCalledWith(
    'spec-1',
    'note-1',
    expect.objectContaining({ provider: 'codex' }),
  );
});

it('asks which agent when the one that asked cannot start now', async () => {
  carryOut.mockRejectedValueOnce(failure('not-applied', 'WORKFLOW_AGENT_UNAVAILABLE'));
  show(target);
  await press('Run');

  expect(await screen.findByRole('button', { name: 'Choose for 404 or 410?' })).toBeTruthy();
});

it('never starts a second agent after a lost answer', async () => {
  carryOut.mockRejectedValueOnce(failure('unknown'));
  show(target);
  await press('Run');
  expect(await screen.findByText('failed')).toBeTruthy();
  await press('Run');

  await waitFor(() => expect(carryOut).toHaveBeenCalledTimes(2));
  const [first, second] = carryOut.mock.calls.map(
    ([, , body]) => (body as { readonly requestId: string }).requestId,
  );
  expect(second).toBe(first);
});
