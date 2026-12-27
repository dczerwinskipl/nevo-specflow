// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import type { SpecChangeRequests } from '@nevo/specflow-contracts/specs';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { createSpecFlowAppServices } from '../../../services';
import {
  branchUpdateScenarios,
  fakeBranchUpdateApi,
} from '../branch-update/BranchUpdate.stories-support';
import { useBranchUpdateCommands } from '../branch-update/queries';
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
async function besideList(remote: Parameters<typeof fakeBranchRemoteApi>[1] = {}) {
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
  let checkout = CHECKOUT;
  const state = remoteScenarios['to-push']();
  const services = createSpecFlowAppServices({
    changeRequestsApi: { ...fakeChangeRequestsApi('none'), list },
    branchUpdateApi: fakeBranchUpdateApi(branchUpdateScenarios.behind()),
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

  return {
    actions: () => result.current,
    /** The Runtime answers differently from now on. */
    changeTo: (next: typeof create) => {
      create = next;
    },
    /** Something happened in a terminal, and the page reads the checkout by itself. */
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
