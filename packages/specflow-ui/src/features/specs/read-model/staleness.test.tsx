// @vitest-environment jsdom
import {
  defaultScheduler,
  notifyManager,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { useRefreshFailed } from './staleness';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  notifyManager.setScheduler(defaultScheduler);
});

// T3 review M4: the Task page's projection is never polled, so a time rule made the first failed
// read after old data stale at once. Only two failed reads in a row (or the owner's failed Refresh) do.
it('stays fresh after one failed read of old data, is stale after two in a row, fresh after a good one', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  let failing = false;
  const client = createSpecFlowQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(
    () => {
      const read = useQuery({
        queryKey: ['staleness'],
        queryFn: () => (failing ? Promise.reject(new Error('down')) : Promise.resolve('read')),
      });

      return {
        read,
        stale: useRefreshFailed({
          queryKey: ['staleness'],
          isError: read.isError,
          hasData: read.data !== undefined,
          dataUpdatedAt: read.dataUpdatedAt,
          errorUpdateCount: read.errorUpdateCount,
        }),
      };
    },
    { wrapper },
  );
  await waitFor(() => expect(result.current.read.data).toBe('read'));
  const reread = async (count: number) => {
    await act(() => client.invalidateQueries({ queryKey: ['staleness'] }));
    await waitFor(() => expect(result.current.read.errorUpdateCount).toBe(count));
  };

  failing = true;
  // The data is an hour old: age alone never makes the page stale.
  vi.setSystemTime(Date.now() + 60 * 60_000);
  await reread(1);
  expect(result.current.read.isError).toBe(true);
  expect(result.current.stale).toBe(false);

  await reread(2);
  expect(result.current.stale).toBe(true);

  failing = false;
  await act(() => client.invalidateQueries({ queryKey: ['staleness'] }));
  await waitFor(() => expect(result.current.read.isError).toBe(false));
  expect(result.current.stale).toBe(false);

  // After a good read, one failure is again only one.
  failing = true;
  await reread(3);
  expect(result.current.stale).toBe(false);
});

// T5 review B1: a good read and the next failure can reach React in one render (TanStack batches
// observer notifications). The failure after the good read still counts as one, the next as two.
it('counts a failure that reaches React in the same render as the good read before it', async () => {
  let failing = false;
  const client = createSpecFlowQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(
    () => {
      const read = useQuery({
        queryKey: ['staleness-batched'],
        queryFn: () => (failing ? Promise.reject(new Error('down')) : Promise.resolve('read')),
      });

      return {
        read,
        stale: useRefreshFailed({
          queryKey: ['staleness-batched'],
          isError: read.isError,
          hasData: read.data !== undefined,
          dataUpdatedAt: read.dataUpdatedAt,
          errorUpdateCount: read.errorUpdateCount,
        }),
      };
    },
    { wrapper },
  );
  await waitFor(() => expect(result.current.read.data).toBe('read'));
  const reread = () => client.refetchQueries({ queryKey: ['staleness-batched'] });

  failing = true;
  await act(reread);
  await waitFor(() => expect(result.current.read.errorUpdateCount).toBe(1));

  // Hold the observer notifications: the good read and the next failure land together.
  const held: (() => void)[] = [];
  notifyManager.setScheduler((notify) => held.push(notify));
  failing = false;
  await reread();
  failing = true;
  await reread();
  notifyManager.setScheduler(defaultScheduler);
  act(() => {
    held.splice(0).forEach((notify) => {
      notify();
    });
  });
  expect(result.current.read.errorUpdateCount).toBe(2);
  expect(result.current.stale).toBe(false);

  await act(reread);
  await waitFor(() => expect(result.current.read.errorUpdateCount).toBe(3));
  expect(result.current.stale).toBe(true);
});

// A good read while no page reads the query (another observer, a prefetch) still resets the count:
// the page that comes back sees only the failure after it.
it('counts from a good read that landed while the page was away', async () => {
  let failing = false;
  const key = ['staleness-away'];
  const client = createSpecFlowQueryClient();
  const queryFn = () => (failing ? Promise.reject(new Error('down')) : Promise.resolve('read'));
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const page = () =>
    renderHook(
      () => {
        // No re-read on mount: the page shows what the cache holds.
        const read = useQuery({ queryKey: key, queryFn, staleTime: Infinity });

        return {
          read,
          stale: useRefreshFailed({
            queryKey: key,
            isError: read.isError,
            hasData: read.data !== undefined,
            dataUpdatedAt: read.dataUpdatedAt,
            errorUpdateCount: read.errorUpdateCount,
          }),
        };
      },
      { wrapper },
    );
  const reread = () => client.refetchQueries({ queryKey: key });

  const first = page();
  await waitFor(() => expect(first.result.current.read.data).toBe('read'));
  failing = true;
  await act(reread);
  await act(reread);
  await waitFor(() => expect(first.result.current.read.errorUpdateCount).toBe(2));
  expect(first.result.current.stale).toBe(true);
  first.unmount();

  // Away: a good read, then one failure.
  failing = false;
  await reread();
  failing = true;
  await reread();
  expect(client.getQueryState(key)?.errorUpdateCount).toBe(3);

  const second = page();
  expect(second.result.current.read.isError).toBe(true);
  expect(second.result.current.stale).toBe(false);
});
