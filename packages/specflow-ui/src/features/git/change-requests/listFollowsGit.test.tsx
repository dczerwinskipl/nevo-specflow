// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import type { BranchUpdateStatusView, SpecChangeRequests } from '@nevo/specflow-contracts/specs';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { createSpecFlowAppServices } from '../../../services';
import {
  branchUpdateScenarios,
  fakeBranchUpdateApi,
  operationOf,
} from '../branch-update/BranchUpdate.stories-support';
import { useBranchUpdateCommands, useBranchUpdateStatus } from '../branch-update/queries';
import { useChangeRequests, useCheckoutGitState, type ChangeRequestsApi } from '../read-model';
import { useBranchPush, useFetchFromRemote, usePulls } from '../remote/queries';
import { fakeBranchRemoteApi, remoteScenarios } from '../remote/remote.stories-support';
import { fakeChangeRequestsApi, github } from './changeRequests.stories-support';

const SPEC = 'nevo-6';
const CHECKOUT: Extract<CheckoutGitState, { git: 'on' }> = {
  git: 'on',
  branch: 'feature/calendar',
  revision: 'r1',
  files: [],
  incomplete: false,
  attempts: [],
  waits: {},
};

beforeEach(() => stubLayoutApis());
afterEach(cleanup);

/** The Repository page's list beside its Git actions; `reads`: how often the list was asked for. */
async function besideList(
  remote: Parameters<typeof fakeBranchRemoteApi>[1] = {},
  opened: { checkout?: typeof CHECKOUT; branch?: BranchUpdateStatusView } = {},
) {
  let create: Extract<SpecChangeRequests, { status: 'available' }>['create'] = 'update-first';
  const list = vi.fn<ChangeRequestsApi['list']>(() =>
    Promise.resolve({
      status: 'available',
      provider: github,
      changeRequests: [],
      can: { push: true, merge: true },
      ...(create === undefined ? {} : { create }),
    }),
  );
  let { checkout = CHECKOUT, branch = branchUpdateScenarios.behind() } = opened;
  const status = vi.fn(() => Promise.resolve(branch));
  const state = remoteScenarios['to-push']();
  const services = createSpecFlowAppServices({
    changeRequestsApi: { ...fakeChangeRequestsApi('none'), list },
    branchUpdateApi: { ...fakeBranchUpdateApi(branch), status },
    branchRemoteApi: fakeBranchRemoteApi(state, remote),
    checkoutGitApi: {
      state: () => Promise.resolve(checkout),
      commit: () => Promise.reject(new Error('No commit in this test')),
    },
  });
  const client = createSpecFlowQueryClient();
  const { result } = renderHook(
    () => ({
      list: useChangeRequests(SPEC),
      checkout: useCheckoutGitState(SPEC),
      branch: useBranchUpdateStatus(SPEC),
      update: useBranchUpdateCommands(SPEC),
      push: useBranchPush(SPEC),
      pull: usePulls(SPEC),
      remote: useFetchFromRemote(SPEC, state, { paused: true, onFetched: () => undefined }),
    }),
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>
          <TestServicesRouterContext services={services}>{children}</TestServicesRouterContext>
        </QueryClientProvider>
      ),
    },
  );
  const shown = () => {
    const { data } = result.current.list;

    return data?.status === 'available' ? data.create : undefined;
  };

  await waitFor(() => expect(shown()).toBe('update-first'));
  await waitFor(() => expect(result.current.checkout.state).toBeDefined());
  await waitFor(() => expect(result.current.branch.data).toBeDefined());

  return {
    actions: () => result.current,
    /** The Runtime answers differently from now on. */
    changeTo: (next: typeof create) => {
      create = next;
    },
    /** What the checkout and the branch say from now on. */
    becomes: (now: { checkout?: typeof checkout; branch?: typeof branch }) => {
      ({ checkout = checkout, branch = branch } = now);
    },
    /** Something happened elsewhere, and the page reads the checkout by itself. */
    readCheckout: (now: typeof checkout) => {
      checkout = now;

      return act(() => result.current.checkout.refetch());
    },
    list,
    shown,
    reads: () => list.mock.calls.length,
  };
}

type Actions = ReturnType<Awaited<ReturnType<typeof besideList>>['actions']>;

const ACTIONS: Record<string, (actions: Actions) => void> = {
  'Update branch': ({ update }) => update.update.mutate({} as never),
  Continue: ({ update }) => update.continue.mutate({ operationId: 'op' } as never),
  Abort: ({ update }) => update.abort.mutate({ operationId: 'op', confirmDestructive: true }),
  'Check again': ({ update }) => update.recover.mutate({ operationId: 'op' }),
  'Stop and abort': ({ update }) => update.stopAndAbort.mutate({ operationId: 'op' } as never),
  Pull: ({ pull }) => pull.branch.mutate({ head: 'a1' } as never),
  'Pull of the integration branch': ({ pull }) => pull.integration.mutate({} as never),
  Push: ({ push }) => push.mutate({ head: 'a1' } as never),
  Fetch: ({ remote }) => remote.fetch(),
};

it.each(Object.keys(ACTIONS))(
  'says after %s what the Runtime offers now, with one read',
  async (name) => {
    const page = await besideList();
    page.changeTo('available');
    act(() => ACTIONS[name]!(page.actions()));

    await waitFor(() => expect(page.shown()).toBe('available'));
    expect(page.reads()).toBe(2);
  },
);

it('takes the offer away when the action left the branch in a conflict', async () => {
  const page = await besideList();
  page.changeTo(undefined);
  act(() => ACTIONS['Update branch']!(page.actions()));

  await waitFor(() => expect(page.shown()).toBeUndefined());
});

it('reads it again also after a push that was refused', async () => {
  const page = await besideList({ pushFails: new Error('The remote has newer commits.') });
  page.changeTo('pull-first');
  act(() => ACTIONS.Push!(page.actions()));

  await waitFor(() => expect(page.shown()).toBe('pull-first'));
  expect(page.reads()).toBe(2);
});

it('does not hold the action until the host answered', async () => {
  const page = await besideList();
  page.list.mockReturnValue(new Promise(() => undefined));
  act(() => ACTIONS['Update branch']!(page.actions()));

  await waitFor(() => expect(page.actions().update.update.isSuccess).toBe(true));
  expect(page.reads()).toBe(2);
});

it('follows a rebase that began and ended in a terminal, and not every file that changes', async () => {
  const page = await besideList();
  await page.readCheckout({ ...CHECKOUT, revision: 'r2' });
  expect(page.reads()).toBe(1);

  page.changeTo(undefined);
  await page.readCheckout({ ...CHECKOUT, operation: { kind: 'rebase', startedBy: 'git' } });
  await waitFor(() => expect(page.shown()).toBeUndefined());

  page.changeTo('available');
  await page.readCheckout(CHECKOUT);
  await waitFor(() => expect(page.shown()).toBe('available'));
  expect(page.reads()).toBe(3);
});

describe('an update of another window, or from before a reload', () => {
  const MERGING = { ...CHECKOUT, operation: { kind: 'merge', startedBy: 'specflow' } } as const;

  it('is followed when it completes', async () => {
    const page = await besideList({}, { checkout: MERGING });
    page.changeTo('available');
    await page.readCheckout(CHECKOUT);

    await waitFor(() => expect(page.shown()).toBe('available'));
    expect(page.reads()).toBe(2);
  });

  it('is followed when it stops in a conflict', async () => {
    const page = await besideList();
    page.changeTo(undefined);
    await page.readCheckout(MERGING);

    await waitFor(() => expect(page.shown()).toBeUndefined());
    expect(page.reads()).toBe(2);
  });

  it('is followed when the checkout was not read during its merge', async () => {
    const page = await besideList(
      {},
      {
        branch: {
          kind: 'operation',
          operation: operationOf({ stage: 'reserved', conflicts: [] }),
          canUpdate: true,
          canCompare: true,
        },
      },
    );
    page.changeTo('available');
    page.becomes({ branch: branchUpdateScenarios['up-to-date']() });
    await act(() => page.actions().branch.refetch());

    await waitFor(() => expect(page.shown()).toBe('available'));
    expect(page.reads()).toBe(2);
  });
});

it('ends an action with the conflict it left on the page', async () => {
  const page = await besideList();
  const conflict = branchUpdateScenarios.conflicts();
  page.becomes({
    checkout: { ...CHECKOUT, operation: { kind: 'merge', startedBy: 'specflow' } },
    branch: conflict,
  });
  page.changeTo(undefined);
  act(() => ACTIONS['Update branch']!(page.actions()));

  await waitFor(() => expect(page.actions().update.update.isSuccess).toBe(true));
  expect(page.actions().branch.data).toEqual(conflict);
  await waitFor(() => expect(page.shown()).toBeUndefined());
  // Its command and the checkout, where the merge is new, each ask for it.
  expect(page.reads()).toBe(3);
});
