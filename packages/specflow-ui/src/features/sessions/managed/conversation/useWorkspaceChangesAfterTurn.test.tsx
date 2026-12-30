// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import type { SessionSnapshot } from '@nevo/specflow-contracts/sessions';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { checkoutGitKey } from '../../../git/read-model';
import { useCheckoutChanges } from './useCheckoutChanges';
import {
  useWorkspaceChangesAfterTurn,
  type WorkspaceChangesNow,
  type WorkspaceChangesSource,
} from './useWorkspaceChangesAfterTurn';

const checkoutGitApi = { state: vi.fn<(specId: string) => Promise<CheckoutGitState>>() };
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
  const client = createSpecFlowQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  return renderHook(
    (current: SessionSnapshot) =>
      useWorkspaceChangesAfterTurn(current, useCheckoutChanges('spec-s')),
    { wrapper, initialProps: snapshot },
  );
}

const filesOf = (count: number) =>
  git({ files: Array.from({ length: count }, (_, index) => ({ ...file, path: `${index}.ts` })) });

/**
 * The route, whose query it is, with the Session as its child, whose effects run first. `said` has
 * what every render of the Session said.
 */
function openRoute(client = createSpecFlowQueryClient()) {
  const said: (WorkspaceChangesNow | undefined)[] = [];
  const interrupted = session(...turn('a', 'interrupted'));
  const completed = session(...turn('a', 'completed'));

  function Session({
    snapshot,
    source,
  }: {
    readonly snapshot: SessionSnapshot;
    readonly source: WorkspaceChangesSource | undefined;
  }) {
    said.push(useWorkspaceChangesAfterTurn(snapshot, source));

    return null;
  }

  function Route({ specId, needs = true }: { readonly specId?: string; readonly needs?: boolean }) {
    return (
      <Session snapshot={needs ? interrupted : completed} source={useCheckoutChanges(specId)} />
    );
  }

  const at = (props: Parameters<typeof Route>[0]) => (
    <QueryClientProvider client={client}>
      <Route {...props} />
    </QueryClientProvider>
  );
  const { rerender } = render(at({}));

  return {
    said,
    /** The same route, now of this Specification. */
    open: async (specId: string, needs?: boolean) => {
      said.length = 0;
      rerender(at({ specId, ...(needs === undefined ? {} : { needs }) }));
      await settle();
    },
  };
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

  it('does not count a read that began before the last Turn ended', async () => {
    const interrupted = turn('a', 'interrupted');
    const { promise: early, resolve: answerEarly } = Promise.withResolvers<CheckoutGitState>();
    checkoutGitApi.state.mockImplementationOnce(() => early);
    const { result, rerender } = changesAfter(session(...interrupted));
    await settle();

    checkoutGitApi.state.mockImplementation(() => Promise.resolve(filesOf(5)));
    rerender(session(...interrupted, ...turn('b', 'interrupted')));
    await settle();
    answerEarly(filesOf(0));
    await settle();

    expect(result.current).toEqual({ count: 5, reviewable: true });
    expect(checkoutGitApi.state).toHaveBeenCalledTimes(2);
  });

  it('reads the checkout of a Specification that is known late, once', async () => {
    checkoutGitApi.state.mockImplementation(() => Promise.resolve(filesOf(5)));
    const { open, said } = openRoute();

    await settle();
    expect(checkoutGitApi.state).not.toHaveBeenCalled();
    await open('spec-s');

    expect(checkoutGitApi.state.mock.calls.map(([specId]) => specId)).toEqual(['spec-s']);
    expect(said.at(-1)).toEqual({ count: 5, reviewable: true });
  });

  it('never states a cached count of a Specification that is known late', async () => {
    const client = createSpecFlowQueryClient();
    client.setQueryData(checkoutGitKey('spec-s'), filesOf(0));
    checkoutGitApi.state.mockImplementation(() => Promise.resolve(filesOf(5)));
    const { open, said } = openRoute(client);

    await open('spec-s');

    expect(checkoutGitApi.state.mock.calls.map(([specId]) => specId)).toEqual(['spec-s']);
    expect(said.at(-1)).toEqual({ count: 5, reviewable: true });
    expect(said.map((now) => now?.count)).not.toContain(0);
  });

  it('reads again for another Specification and on the way back', async () => {
    const files: Record<string, number> = { 'spec-1': 0, 'spec-2': 2 };
    checkoutGitApi.state.mockImplementation((specId) => Promise.resolve(filesOf(files[specId]!)));
    const { open, said } = openRoute();

    await open('spec-1');
    expect(said.at(-1)).toEqual({ count: 0, reviewable: false });
    await open('spec-2');
    expect(said.at(-1)).toEqual({ count: 2, reviewable: true });
    expect(said.map((now) => now?.count)).not.toContain(0);

    files['spec-1'] = 5;
    await open('spec-1');
    expect(said.at(-1)).toEqual({ count: 5, reviewable: true });
    expect(said.map((now) => now?.count)).not.toContain(0);
    expect(checkoutGitApi.state.mock.calls.map(([specId]) => specId)).toEqual([
      'spec-1',
      'spec-2',
      'spec-1',
    ]);
  });

  it('does not read on the way back when no Turn of that Session needs it', async () => {
    const { open } = openRoute();
    await open('spec-1');
    await open('spec-2');

    await open('spec-1', false);

    expect(checkoutGitApi.state).toHaveBeenCalledTimes(2);
  });

  it('offers no review where Git is off', async () => {
    checkoutGitApi.state.mockImplementation(() => Promise.resolve({ git: 'off' } as never));
    const { result } = changesAfter(session(...turn('a', 'failed')));

    await waitFor(() => expect(checkoutGitApi.state).toHaveBeenCalled());
    await settle();
    expect(result.current).toBeUndefined();
  });
});
