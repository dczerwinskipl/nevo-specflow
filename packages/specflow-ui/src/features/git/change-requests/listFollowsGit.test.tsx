// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import type {
  BranchRemoteState,
  BranchUpdateStatusView,
  SpecChangeRequests,
} from '@nevo/specflow-contracts/specs';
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
import { useBranchPush, useFetchFromRemote, usePulls, useRemoteRead } from '../remote/queries';
import {
  AGENT_TURN,
  fakeBranchRemoteApi,
  REMOTE_HEAD,
  remoteBranchOf,
  remoteOf,
  remoteScenarios,
} from '../remote/remote.stories-support';
import type { RemoteState } from '../remote/remoteView';
import { fakeChangeRequestsApi, github } from './changeRequests.stories-support';

const SPEC = 'nevo-6';
const CHECKOUT: Extract<CheckoutGitState, { git: 'on' }> = {
  git: 'on',
  canCommit: true,
  canViewWorktree: true,
  branch: 'feature/calendar',
  head: REMOTE_HEAD,
  revision: 'r1',
  files: [],
  attempts: [],
  waits: {},
};
type Preview = Extract<BranchUpdateStatusView, { kind: 'preview' }>['preview'];
type Offer = Extract<SpecChangeRequests, { status: 'available' }>['create'];
/** What the Runtime answers about the checkout, the branch, its remote and a new pull request. */
interface Answers {
  readonly checkout: typeof CHECKOUT;
  readonly branch: BranchUpdateStatusView;
  readonly remote: BranchRemoteState;
  readonly create: Offer;
}

/** The preview of an update, with what a test changes. */
const previewWith = (change: Partial<Preview>): BranchUpdateStatusView => {
  const status = branchUpdateScenarios.behind();
  if (status.kind !== 'preview') {
    throw new Error('Expected a preview.');
  }

  return { ...status, preview: { ...status.preview, ...change } };
};

beforeEach(() => stubLayoutApis());
afterEach(cleanup);

/** The Repository page's list beside its Git actions; `reads`: how often the list was asked for. */
async function besideList(
  remote: Parameters<typeof fakeBranchRemoteApi>[1] = {},
  opened: Partial<Answers> = {},
  /** How long an update takes. */
  updating: () => Promise<void> = () => Promise.resolve(),
) {
  const against = remoteScenarios['to-push']();
  let now: Answers = {
    checkout: CHECKOUT,
    branch: branchUpdateScenarios.behind(),
    remote: against,
    create: 'update-first',
    ...opened,
  };
  const list = vi.fn<ChangeRequestsApi['list']>(() =>
    Promise.resolve({
      status: 'available',
      provider: github,
      changeRequests: [],
      can: { push: true, merge: true },
      ...(now.create === undefined ? {} : { create: now.create }),
    }),
  );
  const status = vi.fn(() => Promise.resolve(now.branch));
  const state = vi.fn(() => Promise.resolve(now.checkout));
  const updates = fakeBranchUpdateApi(now.branch);
  const services = createSpecFlowAppServices({
    changeRequestsApi: { ...fakeChangeRequestsApi('none'), list },
    branchUpdateApi: {
      ...updates,
      status,
      update: (...request) => updating().then(() => updates.update(...request)),
    },
    branchRemoteApi: {
      ...fakeBranchRemoteApi(against, remote),
      state: () => Promise.resolve(now.remote),
    },
    checkoutGitApi: {
      state,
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
      against: useRemoteRead(SPEC),
      push: useBranchPush(SPEC),
      pull: usePulls(SPEC),
      remote: useFetchFromRemote(SPEC, against, { paused: true, onFetched: () => undefined }),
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

  await waitFor(() => expect(result.current.list.data).toBeDefined());
  await waitFor(() => expect(result.current.checkout.state).toBeDefined());
  await waitFor(() => expect(result.current.branch.data).toBeDefined());
  await waitFor(() => expect(result.current.against.data).toBeDefined());

  return {
    actions: () => result.current,
    /** The Runtime answers differently from now on. */
    changeTo: (create: Offer) => {
      now = { ...now, create };
    },
    /** What the checkout, the branch and its remote say from now on. */
    becomes: (next: Partial<Answers>) => {
      now = { ...now, ...next };
    },
    /** Something happened elsewhere, and the page reads the checkout by itself. */
    readCheckout: (checkout: typeof CHECKOUT = now.checkout) => {
      now = { ...now, checkout };

      return act(() => result.current.checkout.refetch());
    },
    list,
    /** From now on no read answers. */
    readsHang: () => {
      for (const read of [list, status, state]) {
        read.mockReturnValue(new Promise<never>(() => undefined));
      }
    },
    shown,
    reads: () => list.mock.calls.length,
    branchReads: () => status.mock.calls.length,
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

/** The action of the page that runs; Fetch says only that. */
const isRunning = ({ update, push, pull, remote }: Actions) =>
  [...Object.values(update), push, pull.branch, pull.integration].some(
    ({ isPending }) => isPending,
  ) || remote.fetching;

it.each(Object.keys(ACTIONS))('ends %s with its answer, before any read', async (name) => {
  const page = await besideList();
  page.readsHang();
  act(() => ACTIONS[name]!(page.actions()));
  expect(isRunning(page.actions())).toBe(false);
  await waitFor(() => expect(page.branchReads()).toBe(2));

  expect(isRunning(page.actions())).toBe(false);
});

it.each(Object.keys(ACTIONS))('reads the branch once after %s, which moved it', async (name) => {
  const page = await besideList();
  const head = 'b2'.repeat(20);
  page.becomes({
    checkout: { ...CHECKOUT, head },
    branch: previewWith({ head }),
    remote: remoteOf('to-push', { branch: remoteBranchOf('to-push', { head }) }),
  });
  act(() => ACTIONS[name]!(page.actions()));

  await waitFor(() => expect(page.actions().checkout.state?.head).toBe(head));
  await waitFor(() => expect(page.actions().branch.data).toEqual(previewWith({ head })));
  await waitFor(() => expect(page.actions().checkout.isFetching).toBe(false));
  expect(page.branchReads()).toBe(2);
  // The next read of the checkout finds nothing that the page does not show.
  await page.readCheckout();
  expect(page.branchReads()).toBe(2);
});

it('follows what somebody else did while the reads after its own action ran', async () => {
  const page = await besideList();
  act(() => ACTIONS.Push!(page.actions()));
  await waitFor(() => expect(page.branchReads()).toBe(2));

  const head = 'c3'.repeat(20);
  page.becomes({ branch: previewWith({ head }) });
  await page.readCheckout({ ...CHECKOUT, head });
  await waitFor(() => expect(page.actions().branch.data).toEqual(previewWith({ head })));
  expect(page.branchReads()).toBe(3);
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

  const UPDATED = { ...CHECKOUT, head: 'b2'.repeat(20) };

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
    page.becomes({ checkout: UPDATED, branch: branchUpdateScenarios['up-to-date']() });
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

  await waitFor(() => expect(page.actions().branch.data).toEqual(conflict));
  await waitFor(() => expect(page.shown()).toBeUndefined());
  expect(page.reads()).toBe(2);
});

describe('what this page did not start', () => {
  const MOVED = 'b2'.repeat(20);
  const HELD: RemoteState['blockers'][number] = {
    kind: 'operation-in-progress',
    summary: 'Another SpecFlow operation holds this checkout.',
    reason: 'It is not finished.',
    remedy: 'Let it finish, then push.',
  };
  const held = previewWith({ blockers: [HELD] });
  const updated = previewWith({ head: MOVED });
  const against = (head: string, blockers: RemoteState['blockers'] = []): RemoteState =>
    remoteOf('to-push', {
      fetch: { at: '2026-12-27T10:00:00.000Z' },
      branch: remoteBranchOf('to-push', { head }),
      blockers,
    });
  type Page = Awaited<ReturnType<typeof besideList>>;
  const blockers = (page: Page) => {
    const { data } = page.actions().against;

    return data?.remote ? data.blockers.map(({ kind }) => kind) : undefined;
  };

  it('is followed in every fact: an update between two reads of the checkout', async () => {
    const page = await besideList();
    page.becomes({ branch: updated, remote: against(MOVED), create: 'available' });
    await page.readCheckout({ ...CHECKOUT, head: MOVED });

    await waitFor(() => expect(page.shown()).toBe('available'));
    await waitFor(() => expect(page.actions().branch.data).toEqual(updated));
    await waitFor(() => expect(page.actions().against.data).toEqual(against(MOVED)));
    expect(page.reads()).toBe(2);
  });

  it('is followed after a reload while the update is being checked', async () => {
    const page = await besideList(
      {},
      {
        checkout: { ...CHECKOUT, holder: 'operation' },
        branch: held,
        remote: against(REMOTE_HEAD, [HELD]),
      },
    );
    page.becomes({ branch: updated, remote: against(MOVED), create: 'available' });
    await page.readCheckout({ ...CHECKOUT, head: MOVED });

    await waitFor(() => expect(page.shown()).toBe('available'));
    await waitFor(() => expect(page.actions().branch.data).toEqual(updated));
    await waitFor(() => expect(blockers(page)).toEqual([]));
  });

  it('gives Push back after a reload during the merge', async () => {
    const page = await besideList(
      {},
      {
        checkout: { ...CHECKOUT, head: MOVED, holder: 'operation' },
        branch: updated,
        remote: against(MOVED, [HELD]),
        create: 'available',
      },
    );
    expect(blockers(page)).toEqual(['operation-in-progress']);
    page.becomes({ remote: against(MOVED) });
    await page.readCheckout({ ...CHECKOUT, head: MOVED });

    await waitFor(() => expect(blockers(page)).toEqual([]));
  });

  it('is followed when its end and the new commit come in two reads', async () => {
    const page = await besideList(
      {},
      { checkout: { ...CHECKOUT, holder: 'operation' }, remote: against(REMOTE_HEAD, [HELD]) },
    );
    page.becomes({ remote: against(REMOTE_HEAD) });
    await page.readCheckout(CHECKOUT);
    await waitFor(() => expect(blockers(page)).toEqual([]));

    page.becomes({ branch: updated, remote: against(MOVED), create: 'available' });
    await page.readCheckout({ ...CHECKOUT, head: MOVED });
    await waitFor(() => expect(page.shown()).toBe('available'));
    await waitFor(() => expect(page.actions().against.data).toEqual(against(MOVED)));
  });

  it('is followed when an agent ends its work, without focus', async () => {
    const page = await besideList(
      {},
      {
        checkout: { ...CHECKOUT, holder: 'agent' },
        remote: against(REMOTE_HEAD, [AGENT_TURN]),
        create: 'agent-working',
      },
    );
    page.becomes({ remote: against(REMOTE_HEAD), create: 'available' });
    await page.readCheckout(CHECKOUT);

    await waitFor(() => expect(page.shown()).toBe('available'));
    await waitFor(() => expect(blockers(page)).toEqual([]));
    expect(page.reads()).toBe(2);
  });

  // The page opened just as it ended: the checkout answered after it, the others before.
  it.each<[string, Partial<Answers>]>([
    ['a preview of the old commit', { checkout: { ...CHECKOUT, head: MOVED } }],
    ['the remote of the old commit', { branch: updated, checkout: { ...CHECKOUT, head: MOVED } }],
    ['Push blocked by an operation', { remote: against(REMOTE_HEAD, [HELD]) }],
    ['Update blocked by an operation', { branch: held }],
    ['Push blocked by an agent', { remote: against(REMOTE_HEAD, [AGENT_TURN]) }],
    ['a pull request that waits for an agent', { create: 'agent-working' }],
    ['an update that is over', { branch: branchUpdateScenarios.conflicts() }],
  ])('does not stay with %s that an earlier read left', async (_name, opened) => {
    const page = await besideList({}, opened);
    const { head } = opened.checkout ?? CHECKOUT;
    page.becomes({
      branch: previewWith({ head }),
      remote: against(head!),
      create: 'available',
    });
    await page.readCheckout();

    await waitFor(() => expect(page.shown()).toBe('available'));
    await waitFor(() => expect(page.actions().branch.data).toEqual(previewWith({ head })));
    await waitFor(() => expect(page.actions().against.data).toEqual(against(head!)));
    const reads = page.reads();
    await page.readCheckout();
    expect(page.reads()).toBe(reads);
  });

  it('is asked for once when the answers go on contradicting each other', async () => {
    const page = await besideList({}, { remote: against(REMOTE_HEAD, [AGENT_TURN]) });
    for (let read = 0; read < 4; read += 1) {
      await page.readCheckout();
    }

    expect(page.reads()).toBe(2);
    expect(page.branchReads()).toBe(2);
  });

  it('is not asked for at every read of a stopped rebase, whose HEAD is not the branch', async () => {
    const page = await besideList();
    const rebase = {
      ...CHECKOUT,
      head: 'c3'.repeat(20),
      operation: { kind: 'rebase', startedBy: 'git' },
    } as const;
    await page.readCheckout(rebase);
    await waitFor(() => expect(page.reads()).toBe(2));
    for (let read = 0; read < 4; read += 1) {
      await page.readCheckout();
    }

    expect(page.reads()).toBe(2);
    expect(page.branchReads()).toBe(2);

    await page.readCheckout({ ...rebase, head: 'd4'.repeat(20) });
    expect(page.reads()).toBe(3);
  });

  it('leaves the branch under the dialog of its own update until that answers', async () => {
    let answer: () => void = () => undefined;
    const page = await besideList({}, {}, () => new Promise((resolve) => (answer = resolve)));
    act(() => ACTIONS['Update branch']!(page.actions()));
    await page.readCheckout({ ...CHECKOUT, holder: 'operation' });
    await page.readCheckout({ ...CHECKOUT, head: MOVED, holder: 'operation' });
    expect(page.branchReads()).toBe(1);
    expect(page.reads()).toBe(1);

    page.becomes({ checkout: { ...CHECKOUT, head: MOVED }, branch: updated, create: 'available' });
    act(() => answer());
    await waitFor(() => expect(page.actions().branch.data).toEqual(updated));
    expect(page.branchReads()).toBe(2);
    await waitFor(() => expect(page.shown()).toBe('available'));
  });

  it('is not asked for at all when the page opens during a rebase', async () => {
    const page = await besideList(
      {},
      {
        checkout: {
          ...CHECKOUT,
          head: 'c3'.repeat(20),
          operation: { kind: 'rebase', startedBy: 'git' },
        },
      },
    );
    await page.readCheckout();
    await page.readCheckout();
    expect(page.reads()).toBe(1);
  });
});
