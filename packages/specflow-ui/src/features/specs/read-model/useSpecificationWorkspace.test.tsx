// @vitest-environment jsdom
import { QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { createWorkspaceIntegrationApi } from '../../../../test-support/specs/workspace/api';
import { refreshFailedOf, STALE_AFTER_MS } from '../SpecificationSurface';
import type { SpecificationApi } from './api';
import { invalidateSpecificationWorkspace } from './queries';
import { useSpecificationWorkspace } from './useSpecificationWorkspace';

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
  const { result } = renderHook(() => useSpecificationWorkspace('api-integration', api), {
    wrapper,
  });
  await waitFor(() => expect(result.current.data).toBeDefined());
  const stale = () =>
    refreshFailedOf({
      isError: result.current.isError,
      hasData: Boolean(result.current.data),
      dataUpdatedAt: result.current.dataUpdatedAt,
      errorUpdatedAt: result.current.errorUpdatedAt,
      ownFailedAt: undefined,
    });

  offline = true;
  act(() => onlineManager.setOnline(false));
  // Two background re-reads (every 10 s) while offline: each fails, none waits for the connection,
  // and the notice follows the same bound as for an unreachable Runtime.
  const loadedAt = result.current.dataUpdatedAt;
  for (const elapsed of [10_000, 20_000]) {
    vi.setSystemTime(loadedAt + elapsed);
    await act(() => invalidateSpecificationWorkspace(client, 'api-integration'));
    await waitFor(() => expect(result.current.errorUpdatedAt).toBe(loadedAt + elapsed));
    expect(result.current.isError).toBe(true);
    expect(result.current.data).toBeDefined();
    expect(stale()).toBe(elapsed >= STALE_AFTER_MS);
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
