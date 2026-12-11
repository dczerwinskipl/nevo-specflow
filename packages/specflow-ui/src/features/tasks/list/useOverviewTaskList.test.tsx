// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useOverviewTaskList } from './useOverviewTaskList';

const getTaskList = vi.hoisted(() => vi.fn(() => Promise.resolve({ groups: [] })));
vi.mock('../../../app/useAppServices', () => ({
  useAppServices: () => ({ taskApi: { getTaskList } }),
}));

afterEach(() => {
  cleanup();
  getTaskList.mockClear();
});

describe('useOverviewTaskList', () => {
  it('reads on mount and again only when the workspace digest changes, never by polling', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const view = renderHook(({ digest }) => useOverviewTaskList('spec-1', digest), {
      wrapper,
      initialProps: { digest: 'a' },
    });

    await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
    expect(getTaskList).toHaveBeenCalledTimes(1);

    view.rerender({ digest: 'a' });
    expect(getTaskList).toHaveBeenCalledTimes(1);

    // A Task's group or an open attempt's state changed in the workspace: Next is read again.
    view.rerender({ digest: 'b' });
    await waitFor(() => expect(getTaskList).toHaveBeenCalledTimes(2));
  });
});
