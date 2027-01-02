// @vitest-environment jsdom
import { QueryClientProvider, focusManager, onlineManager } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { SpecificationClosing } from '@nevo/specflow-contracts/specs';
import { afterEach, describe, expect, it, onTestFinished, vi, type Mock } from 'vitest';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { createWorkspaceIntegrationApi } from '../../../../test-support/specs/workspace/api';
import { closings } from '../../git/next-action/closing.stories-support';
import { useSpecificationOverviewRefresh } from '../../tasks/execution/specification/useSpecificationOverviewRefresh';
import { STALE_AFTER_FAILURES, useRefreshFailed } from './staleness';
import type { SpecificationApi } from './api';
import { workspaceKeys } from '../../workspaces/read-model';
import { invalidateSpecificationWorkspace, specificationKeys, specsOverviewKeys } from './queries';
import { useSpecificationWorkspace } from './useSpecificationWorkspace';

const SPEC = 'api-integration';

afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
  vi.useRealTimers();
});

// Dogfood 5b N2: while the browser was offline the Overview's re-reads paused instead of failing,
// so it kept "Agent working" without the stale notice an unreachable Runtime shows.
it('fails the re-reads of a loaded Workspace while the browser is offline, then recovers on reconnect', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const workspace = createWorkspaceIntegrationApi();
  let offline = false;
  const api = {
    getSpecificationWorkspace: vi.fn((specId: string, signal?: AbortSignal) =>
      offline
        ? Promise.reject(new TypeError('Failed to fetch'))
        : workspace.getSpecificationWorkspace(specId, signal),
    ),
  } as unknown as SpecificationApi;
  const client = createSpecFlowQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(
    () => {
      const read = useSpecificationWorkspace('api-integration', api);

      return {
        ...read,
        stale: useRefreshFailed({
          queryKey: specificationKeys.detail('api-integration'),
          isError: read.isError,
          hasData: Boolean(read.data),
          dataUpdatedAt: read.dataUpdatedAt,
          errorUpdateCount: read.errorUpdateCount,
        }),
      };
    },
    { wrapper },
  );
  await waitFor(() => expect(result.current.data).toBeDefined());
  const stale = () => result.current.stale;

  offline = true;
  act(() => onlineManager.setOnline(false));
  // Two background re-reads (every 10 s) while offline: each fails, none waits for the connection,
  // and the notice follows the same rule as for an unreachable Runtime (two failed reads in a row).
  const loadedAt = result.current.dataUpdatedAt;
  for (const [index, elapsed] of [10_000, 20_000].entries()) {
    vi.setSystemTime(loadedAt + elapsed);
    await act(() => invalidateSpecificationWorkspace(client, 'api-integration'));
    await waitFor(() => expect(result.current.errorUpdatedAt).toBe(loadedAt + elapsed));
    expect(result.current.isError).toBe(true);
    expect(result.current.data).toBeDefined();
    expect(stale()).toBe(index + 1 >= STALE_AFTER_FAILURES);
  }

  offline = false;
  act(() => onlineManager.setOnline(true));
  await waitFor(() => expect(result.current.isError).toBe(false));
  expect(stale()).toBe(false);
});

it('still waits for the connection before a first read', async () => {
  onlineManager.setOnline(false);
  const read = vi.fn();
  const api = { getSpecificationWorkspace: read } as unknown as SpecificationApi;
  const client = createSpecFlowQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useSpecificationWorkspace('api-integration', api), {
    wrapper,
  });
  await waitFor(() => expect(result.current.fetchStatus).toBe('paused'));
  expect(read).not.toHaveBeenCalled();
});

describe('while the Specification is being closed', () => {
  const going = closings.cancelling();
  const closed = closings['main-behind']();

  /** How often a minute of a visible or hidden page reads the workspace again. */
  async function readsInAMinute(
    closing: SpecificationClosing | undefined,
    page: () => void,
    during: (read: Mock) => Promise<unknown> = () => vi.advanceTimersByTimeAsync(60_000),
  ) {
    vi.useFakeTimers();
    const workspace = await createWorkspaceIntegrationApi().getSpecificationWorkspace(SPEC);
    const read = vi.fn(() => Promise.resolve({ ...workspace, ...(closing ? { closing } : {}) }));
    const api = { getSpecificationWorkspace: read } as unknown as SpecificationApi;
    const client = createSpecFlowQueryClient();
    renderHook(
      () => {
        useSpecificationWorkspace(SPEC, api);
        useSpecificationWorkspace(SPEC, api);
        page();
      },
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      },
    );
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    read.mockClear();
    await act(async () => void (await during(read)));

    return read.mock.calls.length;
  }

  it.each([
    ['goes on', going, 6],
    ['does its last steps', closings.worktree(), 6],
    ['is over, with the worktree left', closed, 0],
    [
      'is over, with files to decide about',
      { ...closings.worktree(), cleanup: 'files-in-use' as const },
      0,
    ],
    ['is not there', undefined, 0],
  ])('is read again on every page as long as the closing %s', async (_state, closing, reads) => {
    expect(await readsInAMinute(closing, () => undefined)).toBe(reads);
  });

  it('is not read more often on a page that reads it again itself', async () => {
    expect(await readsInAMinute(going, () => useSpecificationOverviewRefresh(SPEC))).toBe(6);
  });

  it('is read at once on a return to the page, and one that is not being closed when it is stale', async () => {
    onTestFinished(() => focusManager.setFocused(undefined));
    const readsOnReturn = (closing: SpecificationClosing | undefined, away = 5_000) =>
      readsInAMinute(
        closing,
        () => undefined,
        async (read) => {
          focusManager.setFocused(false);
          await vi.advanceTimersByTimeAsync(away);
          read.mockClear();
          focusManager.setFocused(true);
          await vi.advanceTimersByTimeAsync(0);
        },
      );

    expect(await readsOnReturn(going)).toBe(1);
    expect(await readsOnReturn(closed)).toBe(0);
    // SpecFlow removes the worktree later.
    expect(await readsOnReturn(closings['worktree-in-use']())).toBe(1);
    expect(await readsOnReturn(undefined)).toBe(0);
    // Somebody can have started to close it elsewhere.
    expect(await readsOnReturn(undefined, 40_000)).toBe(1);
  });

  it('has the lists and the worktrees read again when it ended in the background', async () => {
    const workspace = await createWorkspaceIntegrationApi().getSpecificationWorkspace(SPEC);
    let closing: SpecificationClosing | undefined = going;
    const api = {
      getSpecificationWorkspace: () =>
        Promise.resolve({ ...workspace, ...(closing ? { closing } : {}) }),
    } as unknown as SpecificationApi;
    const client = createSpecFlowQueryClient();
    const lists = [
      specsOverviewKeys.collection('current'),
      specsOverviewKeys.collection('archive'),
      workspaceKeys.list,
    ];
    const outdated = () => {
      const states = lists.map((key) => client.getQueryState(key)?.isInvalidated);
      lists.forEach((key) => client.setQueryData(key, {}));

      return states;
    };

    outdated();
    const { result } = renderHook(() => useSpecificationWorkspace(SPEC, api), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    await waitFor(() => expect(result.current.data?.closing).toBeDefined());
    const readAgain = () => act(() => result.current.refetch());
    await readAgain();
    expect(outdated()).toEqual([false, false, false]);

    closing = closings.worktree();
    await readAgain();
    expect(outdated()).toEqual([true, true, true]);
    await readAgain();
    expect(outdated()).toEqual([false, false, false]);

    closing = undefined;
    await readAgain();
    expect(outdated()).toEqual([true, true, true]);
  });

  it('is not read in a hidden tab', async () => {
    focusManager.setFocused(false);
    onTestFinished(() => focusManager.setFocused(undefined));
    expect(await readsInAMinute(going, () => undefined)).toBe(0);
  });
});
