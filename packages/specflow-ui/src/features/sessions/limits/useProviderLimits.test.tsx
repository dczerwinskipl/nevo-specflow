// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ProviderLimits } from '@nevo/specflow-contracts/sessions';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../api';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { providerLimitsScenario } from './providerLimits.stories-support';
import {
  useProviderLimits,
  useProviderLimitsState,
  type ProviderLimitsSource,
} from './useProviderLimits';

const clients: ReturnType<typeof createSpecFlowQueryClient>[] = [];
afterEach(() => {
  cleanup();
  clients.forEach((client) => client.clear());
  clients.length = 0;
});
function setup() {
  const client = createSpecFlowQueryClient();
  clients.push(client);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  return { client, wrapper };
}

const failure = (kind: 'network' | 'forbidden' | 'unauthenticated') =>
  new ApiError({ kind, operation: 'sessions', outcome: 'not-applied', retryable: true });
const key = (scope: string) => ['session-provider-limits', scope];

// The existing fixture includes real provider readings; zero is still authoritative data.
function readings(): ProviderLimits {
  const value = providerLimitsScenario('typical');
  const first = value.items[0]!.limits;
  if (first.status === 'available') {
    first.value.windows[0]!.used = '0';
  }

  return value;
}

describe('provider limits query lifecycle', () => {
  it('distinguishes no source, first pending, successful empty, and missing provider data', async () => {
    const { wrapper } = setup();
    const pending = Promise.withResolvers<ProviderLimits>();
    const read = vi.fn(() => pending.promise);
    const source = { queryKey: ['empty'], read };
    const { result, rerender } = renderHook(
      ({ source }: { source: ProviderLimitsSource | undefined }) => useProviderLimitsState(source),
      { initialProps: { source: undefined as ProviderLimitsSource | undefined }, wrapper },
    );
    expect(result.current).toEqual({ status: 'no-source' });
    expect(read).not.toHaveBeenCalled();
    rerender({ source });
    expect(result.current).toEqual({ status: 'pending' });
    await act(async () => {
      pending.resolve({ items: [] });
      await pending.promise;
    });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.readings?.size).toBe(0);
    expect(result.current.readings?.get('missing')).toBeUndefined();
  });

  it('keeps genuine zero and per-reading freshness verbatim, separate from request state', async () => {
    const { wrapper } = setup();
    const value = readings();
    const source = { queryKey: ['zero'], read: vi.fn().mockResolvedValue(value) };
    const { result } = renderHook(() => useProviderLimitsState(source), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    const first = value.items[0]!;
    expect(result.current.readings?.get(first.providerId)).toEqual(first.limits);
    expect(result.current.readings?.get('missing')).toBeUndefined();
    if (first.limits.status === 'available') {
      expect(first.limits.value.windows[0]!.used).toBe('0');
    }
  });

  it('reports an initial error without inventing readings or retrying', async () => {
    const { wrapper } = setup();
    const source = {
      queryKey: ['initial-error'],
      read: vi.fn().mockRejectedValueOnce(failure('network')).mockResolvedValue(readings()),
    };
    const { result } = renderHook(() => useProviderLimitsState(source), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('initial-error'));
    expect(result.current.readings).toBeUndefined();
    expect(source.read).toHaveBeenCalledTimes(1);

    act(() => {
      if (result.current.status === 'initial-error') {
        result.current.retry();
      }
    });
    await waitFor(() => expect(result.current.status).toBe('ready'));
  });

  it('retains the same safe readings during refresh and a transient refresh failure', async () => {
    const { client, wrapper } = setup();
    const value = readings();
    const pending = Promise.withResolvers<ProviderLimits>();
    const source = {
      queryKey: ['retained'],
      read: vi
        .fn()
        .mockResolvedValueOnce(value)
        .mockImplementationOnce(() => pending.promise),
    };
    const { result } = renderHook(() => useProviderLimitsState(source), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    const previous = result.current.readings;
    let refresh: Promise<void>;
    act(() => {
      refresh = client.refetchQueries({ queryKey: key('retained') });
    });
    await waitFor(() => expect(result.current.status).toBe('refreshing'));
    expect(result.current.readings).toEqual(previous);
    await act(async () => {
      pending.reject(failure('network'));
      await refresh;
    });
    await waitFor(() => expect(result.current.status).toBe('refresh-error'));
    expect(result.current.readings).toEqual(previous);
    expect(source.read).toHaveBeenCalledTimes(2);
  });

  it.each(['forbidden', 'unauthenticated'] as const)(
    'removes output on %s despite retained cache, including during another read',
    async (kind) => {
      const { client, wrapper } = setup();
      const value = readings();
      const next = Promise.withResolvers<ProviderLimits>();
      const source = {
        queryKey: [kind],
        read: vi
          .fn()
          .mockResolvedValueOnce(value)
          .mockRejectedValueOnce(failure(kind))
          .mockImplementationOnce(() => next.promise),
      };
      const { result } = renderHook(
        () => ({ state: useProviderLimitsState(source), legacy: useProviderLimits(source) }),
        { wrapper },
      );
      await waitFor(() => expect(result.current.state.status).toBe('ready'));
      await act(async () => client.refetchQueries({ queryKey: key(kind) }));
      await waitFor(() => expect(result.current.state).toEqual({ status: 'denied' }));
      expect(result.current.legacy).toBeUndefined();
      expect(client.getQueryData(key(kind))).toEqual(value);
      let refresh: Promise<void>;
      act(() => {
        refresh = client.refetchQueries({ queryKey: key(kind) });
      });
      expect(result.current.state).toEqual({ status: 'denied' });
      expect(result.current.legacy).toBeUndefined();
      await act(async () => {
        next.resolve({ items: [] });
        await refresh;
      });
      await waitFor(() => expect(result.current.state.status).toBe('ready'));
      expect(result.current.state.readings?.size).toBe(0);
    },
  );

  it('never carries an old source into a new key, even when the old request resolves late', async () => {
    const { client, wrapper } = setup();
    client.setQueryData(key('project-a'), readings());
    const old = Promise.withResolvers<ProviderLimits>();
    const next = Promise.withResolvers<ProviderLimits>();
    const source = { queryKey: ['project-a'], read: vi.fn(() => old.promise) };
    const replacement = { queryKey: ['project-b'], read: vi.fn(() => next.promise) };
    const { result, rerender } = renderHook(({ source }) => useProviderLimitsState(source), {
      initialProps: { source },
      wrapper,
    });
    expect(result.current.status).toBe('refreshing');
    expect(result.current.readings?.size).toBeGreaterThan(0);
    rerender({ source: replacement });
    expect(result.current).toEqual({ status: 'pending' });
    await act(async () => {
      old.resolve(readings());
      await old.promise;
    });
    expect(result.current).toEqual({ status: 'pending' });
    await act(async () => {
      next.resolve({ items: [] });
      await next.promise;
    });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.readings?.size).toBe(0);
  });

  it('shares cached readings and one in-flight read between legacy and lifecycle consumers', async () => {
    const { client, wrapper } = setup();
    const value = readings();
    client.setQueryData(key('shared'), value);
    const pending = Promise.withResolvers<ProviderLimits>();
    const source = { queryKey: ['shared'], read: vi.fn(() => pending.promise) };
    const { result } = renderHook(
      () => ({ state: useProviderLimitsState(source), legacy: useProviderLimits(source) }),
      { wrapper },
    );
    expect(result.current.state.status).toBe('refreshing');
    expect(result.current.legacy).toEqual(result.current.state.readings);
    expect(source.read).toHaveBeenCalledTimes(1);
    expect(source.read).toHaveBeenLastCalledWith(expect.any(AbortSignal));
    await act(async () => {
      pending.resolve({ items: [] });
      await pending.promise;
    });
    await waitFor(() => expect(result.current.state.status).toBe('ready'));
    expect(result.current.legacy?.size).toBe(0);
    expect(source.read).toHaveBeenCalledTimes(1);
  });
});
