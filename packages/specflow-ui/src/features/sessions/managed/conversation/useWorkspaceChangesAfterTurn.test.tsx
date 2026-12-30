// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import type { SessionSnapshot } from '@nevo/specflow-contracts/sessions';
import { useCheckoutChanges } from './useCheckoutChanges';
import { useWorkspaceChangesAfterTurn } from './useWorkspaceChangesAfterTurn';

const checkoutGitApi = { state: vi.fn<() => Promise<CheckoutGitState>>() };
vi.mock('../../../../app/useAppServices', () => ({ useAppServices: () => ({ checkoutGitApi }) }));

const file = { path: 'src/auth.ts', kind: 'outside', status: 'M' } as const;
const git = (change: object = {}) =>
  ({
    git: 'on',
    canCommit: true,
    canViewWorktree: true,
    branch: 'spec/auth',
    revision: 'r1',
    files: [file],
    attempts: [],
    waits: {},
    ...change,
  }) as CheckoutGitState;

/** A Turn that edited a file (or only read) and ended as `outcome`. */
const turn = (turnId: string, outcome: string, operation = 'edit') => [
  { id: `${turnId}-w`, turnId, kind: 'work-summary', digest: { opened: { [operation]: 1 } } },
  { id: `${turnId}-o`, turnId, kind: 'outcome', text: { text: outcome } },
];
const session = (...entries: object[]) => ({ entries }) as unknown as SessionSnapshot;

/** What the Session of `spec-s` says of the workspace, from the real query over a fake Runtime. */
function changesAfter(snapshot: SessionSnapshot) {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  return renderHook(
    (current: SessionSnapshot) =>
      useWorkspaceChangesAfterTurn(current, useCheckoutChanges('spec-s')),
    { wrapper, initialProps: snapshot },
  );
}

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

beforeEach(() => {
  checkoutGitApi.state.mockReset().mockImplementation(() => Promise.resolve(git()));
});
afterEach(cleanup);

describe('useWorkspaceChangesAfterTurn over the checkout', () => {
  it('reads the checkout once for a Turn that ended badly, and once more when another Turn ends', async () => {
    const interrupted = turn('a', 'interrupted');
    const { result, rerender } = changesAfter(session(...interrupted));

    await waitFor(() => expect(result.current).toEqual({ count: 1, reviewable: true }));
    await settle();
    expect(checkoutGitApi.state).toHaveBeenCalledTimes(1);

    checkoutGitApi.state.mockImplementation(() => Promise.resolve(git({ files: [] })));
    rerender(session(...interrupted, ...turn('b', 'completed')));

    await waitFor(() => expect(result.current).toEqual({ count: 0, reviewable: false }));
    await settle();
    expect(checkoutGitApi.state).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['every Turn completed', turn('a', 'completed')],
    ['the interrupted Turn only read files', turn('a', 'interrupted', 'read')],
  ])('does not read the checkout when %s', async (_, entries) => {
    changesAfter(session(...entries));

    await settle();
    expect(checkoutGitApi.state).not.toHaveBeenCalled();
  });

  it.each([
    ['status-unreadable', []],
    ['records-unreadable', []],
    ['too-many-files', [file]],
  ])('states no count and keeps the review when the list is %s', async (incompleteCause, files) => {
    checkoutGitApi.state.mockImplementation(() => Promise.resolve(git({ incompleteCause, files })));
    const { result } = changesAfter(session(...turn('a', 'failed')));

    await waitFor(() => expect(result.current).toEqual({ count: undefined, reviewable: true }));
    await settle();
    expect(result.current).toEqual({ count: undefined, reviewable: true });
  });

  it('offers no review where Git is off', async () => {
    checkoutGitApi.state.mockImplementation(() => Promise.resolve({ git: 'off' } as never));
    const { result } = changesAfter(session(...turn('a', 'failed')));

    await waitFor(() => expect(checkoutGitApi.state).toHaveBeenCalled());
    await settle();
    expect(result.current).toBeUndefined();
  });
});
