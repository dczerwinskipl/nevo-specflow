// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { agentNotesKey } from '../../../notes/read-model';
import { automationKeys } from '../automation/useAutomation';
import {
  OVERVIEW_REFRESH_MS,
  useSpecificationOverviewRefresh,
} from './useSpecificationOverviewRefresh';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('useSpecificationOverviewRefresh', () => {
  it.each([
    ["the Specification's agent notes", agentNotesKey('spec-1')],
    ['the state of automation', automationKeys.state('spec-1')],
  ])('reads %s again with the Overview', async (_name, queryKey) => {
    vi.useFakeTimers();
    const read = vi.fn(() => Promise.resolve({}));
    function Overview() {
      useQuery({ queryKey, queryFn: read });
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
    expect(read).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(OVERVIEW_REFRESH_MS);
    });
    expect(read).toHaveBeenCalledTimes(2);
  });
});
