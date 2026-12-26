// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { DecisionCarrier } from '@nevo/specflow-contracts/documents';
import type { AgentOption } from '@nevo/specflow-contracts/workflow';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HttpClientError } from '@nevo/http-client';
import { ApiError } from '../../../../api';
import { useCarryOutDecision } from './useCarryOutDecision';

const carryOut = vi.hoisted(() => vi.fn());
const openSession = vi.hoisted(() => vi.fn());
vi.mock('../../../../app/useAppServices', () => ({
  useAppServices: () => ({ agentNotesApi: { carryOut } }),
}));
vi.mock('../agent/useOpenSession', () => ({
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

const target = {
  noteId: 'note-1',
  title: '404 or 410?',
  decisionId: 'decision-1',
  agentKnown: true,
};

const waiting: DecisionCarrier = { kind: 'owner', reason: 'automation-off' };

function Screen({
  run,
  carrier = waiting,
}: {
  readonly run: typeof target;
  readonly carrier?: DecisionCarrier;
}) {
  const carry = useCarryOutDecision('spec-1', () => ({ decisionId: 'decision-1', carrier }));

  return (
    <>
      <button onClick={() => carry.run(run)}>Run</button>
      <p>{carry.failureOf(run.noteId) ? 'failed' : 'fine'}</p>
      {carry.dialog}
    </>
  );
}

function show(run: typeof target) {
  const client = new QueryClient();
  const screenOf = (carrier?: DecisionCarrier) => (
    <QueryClientProvider client={client}>
      <Screen run={run} {...(carrier ? { carrier } : {})} />
    </QueryClientProvider>
  );
  const { rerender } = render(screenOf());

  return (carrier: DecisionCarrier) => rerender(screenOf(carrier));
}

const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
    await Promise.resolve();
  });
const failure = (
  outcome: 'not-applied' | 'unknown',
  code?: string,
  agent?: Partial<Extract<AgentOption, { kind: 'unavailable' }>>,
) =>
  new ApiError({
    kind: outcome === 'unknown' ? 'network' : 'conflict',
    operation: 'notes.carryOut',
    outcome,
    retryable: false,
    ...(code ? { status: 409, code } : {}),
    cause: new HttpClientError(
      'no',
      code
        ? { kind: 'http', status: 409, data: { error: code, details: { agent } } }
        : { kind: 'network' },
    ),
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

const requestIds = () =>
  carryOut.mock.calls.map(([, , body]) => (body as { readonly requestId: string }).requestId);

it.each([
  ['its limit', { reason: 'provider-not-ready', cause: 'provider-limit' }],
  ['not signed in', { reason: 'provider-not-ready', detail: 'Sign in first.' }],
  ['no model', { reason: 'model-missing' }],
] as const)('asks which agent when only another one can start: %s', async (_why, agent) => {
  carryOut.mockRejectedValueOnce(
    failure('not-applied', 'WORKFLOW_AGENT_UNAVAILABLE', { kind: 'unavailable', ...agent }),
  );
  show(target);
  await press('Run');

  expect(await screen.findByRole('button', { name: 'Choose for 404 or 410?' })).toBeTruthy();
});

it.each([
  ['checkout-busy', {}],
  ['agent-limit', {}],
  ['provider-not-ready', { cause: 'sessions-disabled' }],
  ['provider-not-ready', { checking: true }],
] as const)('only says why when no other agent could start: %s %o', async (reason, facts) => {
  carryOut.mockRejectedValueOnce(
    failure('not-applied', 'WORKFLOW_AGENT_UNAVAILABLE', { kind: 'unavailable', reason, ...facts }),
  );
  show(target);
  await press('Run');

  expect(await screen.findByText('failed')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Choose/ })).toBeNull();
});

it('forgets the failure once the owner is not the one who starts it', async () => {
  carryOut.mockRejectedValueOnce(failure('not-applied', 'WORKFLOW_NOTE_STATE_INVALID'));
  const carriedBy = show(target);
  await press('Run');
  expect(await screen.findByText('failed')).toBeTruthy();

  carriedBy({ kind: 'step', step: 'design', title: 'Design' });
  expect(await screen.findByText('fine')).toBeTruthy();
  carriedBy(waiting);
  expect(screen.getByText('fine')).toBeTruthy();
});

it('starts a new agent once the Session of a lost answer ended', async () => {
  carryOut.mockRejectedValueOnce(failure('unknown'));
  const carriedBy = show(target);
  await press('Run');
  expect(await screen.findByText('failed')).toBeTruthy();

  carriedBy({ kind: 'owner', reason: 'not-carried-out', sessionId: 'session-1' });
  expect(await screen.findByText('fine')).toBeTruthy();
  await press('Run');

  await waitFor(() => expect(carryOut).toHaveBeenCalledTimes(2));
  const [first, second] = requestIds();
  expect(second).not.toBe(first);
});

it('never starts a second agent after a lost answer', async () => {
  carryOut.mockRejectedValueOnce(failure('unknown'));
  show(target);
  await press('Run');
  expect(await screen.findByText('failed')).toBeTruthy();
  await press('Run');

  await waitFor(() => expect(carryOut).toHaveBeenCalledTimes(2));
  const [first, second] = requestIds();
  expect(second).toBe(first);
});
