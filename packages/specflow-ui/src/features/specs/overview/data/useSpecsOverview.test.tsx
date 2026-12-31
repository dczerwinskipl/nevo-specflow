// @vitest-environment jsdom
import { QueryClientProvider, focusManager } from '@tanstack/react-query';
import { HttpClientError } from '@nevo/http-client';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { SpecificationClosing } from '@nevo/specflow-contracts/specs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../../api';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { createSpecsFixture } from '../../../../../test-support/specs/overview/fixtures';
import { closings } from '../../../git/next-action/closing.stories-support';
import { workspaceKeys } from '../../../workspaces/read-model';
import type { SpecsOverviewApi } from './api';
import { specsOverviewKeys } from './queries';
import { useSpecsOverview } from './useSpecsOverview';

function render(getOverview: SpecsOverviewApi['getOverview'], seed = false) {
  const client = createSpecFlowQueryClient();
  if (seed)
  // Cached long ago: mounting refreshes it, so a failing read is a failed refresh.
  {
    client.setQueryData(specsOverviewKeys.collection('current'), createSpecsFixture('current'), {
      updatedAt: 0,
    });
  }

  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  return renderHook(() => useSpecsOverview({ getOverview }, 'current'), { wrapper });
}

const apiError = (kind: ApiError['kind'], status: number) =>
  new ApiError({
    kind,
    operation: 'specs.overview',
    outcome: 'not-applied',
    retryable: false,
    status,
  });

describe('useSpecsOverview', () => {
  it('shows the rows once read', async () => {
    const { result } = render(() => Promise.resolve(createSpecsFixture('current')));
    await waitFor(() => expect(result.current.state.projection).toBeDefined());
    expect(result.current.state.error).toBe(false);
  });

  it('reports a forbidden read as access denied and keeps no rows on screen', async () => {
    const { result } = render(() => Promise.reject(apiError('forbidden', 403)), true);
    await waitFor(() => expect(result.current.state.error).toBe(true));
    expect(result.current.state.accessDenied).toBe(true);
    expect(result.current.state.projection).toBeUndefined();
  });

  it('keeps the rows and reports a plain failure when a refresh fails', async () => {
    const { result } = render(() => Promise.reject(apiError('server', 500)), true);
    await waitFor(() => expect(result.current.state.error).toBe(true));
    expect(result.current.state.accessDenied).toBe(false);
    expect(result.current.state.projection).toBeDefined();
  });

  it('understands an unclassified client error too (an injected adapter)', async () => {
    const { result } = render(
      () =>
        Promise.reject(
          new HttpClientError('x', { kind: 'http', status: 403, data: { error: 'forbidden' } }),
        ),
      true,
    );
    await waitFor(() => expect(result.current.state.accessDenied).toBe(true));
  });
});

describe('a list that shows a closing', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    focusManager.setFocused(undefined);
  });
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  /** The current list with one Specification that is being closed; `closing` can be changed. */
  function list(first: SpecificationClosing | undefined) {
    const { items, ...rest } = createSpecsFixture('current');
    const shown = { closing: first };
    const getOverview = vi.fn(() => {
      const [one, ...others] = items;
      const { closing } = shown;

      return Promise.resolve({
        ...rest,
        items: [{ ...one!, ...(closing ? { closing } : {}) }, ...others],
      });
    });
    const client = createSpecFlowQueryClient();
    client.setQueryData(specsOverviewKeys.collection('archive'), createSpecsFixture('archive'));
    client.setQueryData(workspaceKeys.list, {});
    const refreshing: boolean[] = [];
    const { result, unmount } = renderHook(
      () => {
        const overview = useSpecsOverview({ getOverview }, 'current');
        refreshing.push(overview.state.refreshing);

        return overview;
      },
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      },
    );
    const outdated = () =>
      [specsOverviewKeys.collection('archive'), workspaceKeys.list].map(
        (key) => client.getQueryState(key)?.isInvalidated,
      );

    return { shown, getOverview, outdated, result, refreshing, unmount };
  }

  it('is read every 10 s until it ended, and then the archive and the worktrees are read again', async () => {
    // By the clock of the scenarios it goes on.
    const { shown, getOverview, outdated, result, refreshing, unmount } = list(
      closings['ci-running'](),
    );
    await pass(0);
    getOverview.mockClear();
    await pass(30_000);
    expect(getOverview).toHaveBeenCalledTimes(3);
    expect(outdated()).toEqual([false, false]);
    // Only a refresh that a person asked for is shown.
    expect(refreshing).not.toContain(true);
    act(() => result.current.refresh());
    await pass(0);
    expect(refreshing).toContain(true);
    expect(result.current.state.refreshing).toBe(false);

    shown.closing = undefined;
    await pass(10_000);
    expect(outdated()).toEqual([true, true]);
    getOverview.mockClear();
    await pass(60_000);
    expect(getOverview).not.toHaveBeenCalled();
    unmount();
  });

  it.each([
    ['none', undefined, 0],
    ['one that waits for a person', closings.review(), 1],
    ['one that goes on', closings['ci-running'](), 1],
    ['a worktree that a program uses', closings['worktree-in-use'](), 1],
    ['a removal that was cut off', { ...closings.worktree(), cleanup: 'interrupted' as const }, 1],
    [
      'files to decide about',
      { ...closings.worktree(), cleanup: 'files-need-decision' as const },
      0,
    ],
  ])(
    'is read on a return to the page only with a closing: %s',
    async (_name, closing, onReturn) => {
      const { getOverview, unmount } = list(closing);
      await pass(0);
      focusManager.setFocused(false);
      getOverview.mockClear();
      await pass(60_000);
      expect(getOverview).not.toHaveBeenCalled();
      focusManager.setFocused(true);
      await pass(0);
      expect(getOverview).toHaveBeenCalledTimes(onReturn);
      unmount();
    },
  );

  it.each([
    ['the closing waits for a person', closings.review()],
    ['a program uses the worktree', closings['worktree-in-use']()],
  ])('is not read by time while %s', async (_name, closing) => {
    const { getOverview, unmount } = list(closing);
    await pass(0);
    getOverview.mockClear();
    await pass(60_000);
    expect(getOverview).not.toHaveBeenCalled();
    unmount();
  });
});
