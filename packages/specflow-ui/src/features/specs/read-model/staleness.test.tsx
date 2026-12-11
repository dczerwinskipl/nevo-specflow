// @vitest-environment jsdom
import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { useRefreshFailed } from './staleness';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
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
