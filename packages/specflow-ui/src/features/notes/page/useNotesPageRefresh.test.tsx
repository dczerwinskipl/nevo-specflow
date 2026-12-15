// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OVERVIEW_REFRESH_MS } from '../../tasks/execution/specification/useSpecificationOverviewRefresh';
import { agentNotesKey } from '../read-model';
import { useNotesPageRefresh } from './useNotesPageRefresh';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function renderNotesPage(notes: () => Promise<unknown>) {
  function Page() {
    useQuery({ queryKey: agentNotesKey('spec-1'), queryFn: notes });
    useNotesPageRefresh('spec-1');

    return null;
  }

  render(
    <QueryClientProvider client={new QueryClient()}>
      <Page />
    </QueryClientProvider>,
  );
}

describe('useNotesPageRefresh', () => {
  it("reads the notes again on the Overview's cadence while the page is visible", async () => {
    vi.useFakeTimers();
    const notes = vi.fn(() => Promise.resolve({ notes: [], total: 0 }));
    renderNotesPage(notes);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(notes).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(OVERVIEW_REFRESH_MS - 1);
    });
    expect(notes).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(notes).toHaveBeenCalledTimes(2);
  });

  it('does not read them while the page is hidden', async () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const notes = vi.fn(() => Promise.resolve({ notes: [], total: 0 }));
    renderNotesPage(notes);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(OVERVIEW_REFRESH_MS * 2);
    });
    expect(notes).toHaveBeenCalledTimes(1);
  });
});
