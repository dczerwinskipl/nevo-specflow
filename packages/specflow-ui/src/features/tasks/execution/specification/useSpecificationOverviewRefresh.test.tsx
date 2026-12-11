// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { agentNotesKey } from '../../../notes/read-model';
import {
  OVERVIEW_REFRESH_MS,
  useSpecificationOverviewRefresh,
} from './useSpecificationOverviewRefresh';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('useSpecificationOverviewRefresh', () => {
  it("reads the Specification's agent notes again with the Overview", async () => {
    vi.useFakeTimers();
    const notes = vi.fn(() => Promise.resolve({ notes: [], total: 0 }));
    function Overview() {
      useQuery({ queryKey: agentNotesKey('spec-1'), queryFn: notes });
      useSpecificationOverviewRefresh('spec-1');

      return null;
    }

    render(
      <QueryClientProvider client={new QueryClient()}>
        <Overview />
      </QueryClientProvider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(notes).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(OVERVIEW_REFRESH_MS);
    });
    expect(notes).toHaveBeenCalledTimes(2);
  });
});
