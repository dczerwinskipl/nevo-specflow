// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpClientError } from '@nevo/http-client';
import type {
  ProviderDescriptor,
  SessionListItem,
  SessionListPage,
} from '@nevo/specflow-contracts/sessions';
import { sessionAssociationKeys } from '../associations/queries';
import { useSpecificationSessionList } from './useSpecificationSessionList';

const list = vi.hoisted(() => vi.fn<() => Promise<SessionListPage>>());
const providers = vi.hoisted(() => vi.fn<() => Promise<{ items: ProviderDescriptor[] }>>());

vi.mock('../../../app/useAppServices', () => ({
  useAppServices: () => ({
    sessionAssociationsApi: { list },
    managedSessionsApi: { providers },
  }),
}));

afterEach(() => {
  list.mockReset();
  providers.mockReset();
});

const row = (
  sessionId: string,
  readiness: SessionListItem['readiness'],
  providerId = 'antigravity',
): SessionListItem => ({
  sessionId,
  providerId,
  readiness,
  createdAt: '2026-11-08T10:00:00Z',
  updatedAt: '2026-11-08T10:00:00Z',
  lastActivityAt: '2026-11-08T10:00:00Z',
  association: { kind: 'specification', specId: 'spec-1', taskIds: [] },
});

const provider = (
  readiness: ProviderDescriptor['readiness'],
  providerId = 'antigravity',
): ProviderDescriptor => ({
  providerId,
  title: providerId === 'claude' ? 'Claude Code' : 'Antigravity',
  readiness,
  models: [],
  modes: ['workspace-write'],
  capabilities: {
    cancel: true,
    questions: true,
    permissions: true,
    resume: true,
    modelOverride: true,
    effortOverride: true,
  },
});

function createWrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  return { client, wrapper };
}

describe('useSpecificationSessionList readiness refresh', () => {
  it('refetches once when unknown rows settle to ready via a single provider check', async () => {
    list
      .mockResolvedValueOnce({ items: [row('s-1', 'unknown'), row('s-2', 'unknown')] })
      .mockResolvedValueOnce({ items: [row('s-1', 'ready'), row('s-2', 'ready')] });
    providers.mockResolvedValueOnce({ items: [provider('ready')] });
    const { wrapper } = createWrapper();

    const { result } = renderHook(() => useSpecificationSessionList('spec-1', 'current'), {
      wrapper,
    });

    await waitFor(() =>
      expect(result.current).toMatchObject({
        status: 'ready',
        rows: [
          expect.objectContaining({ sessionId: 's-1', readiness: 'ready' }),
          expect.objectContaining({ sessionId: 's-2', readiness: 'ready' }),
        ],
      }),
    );
    expect(providers).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('refetches once when unknown rows settle to confirmed unavailable', async () => {
    list
      .mockResolvedValueOnce({ items: [row('s-1', 'unknown')] })
      .mockResolvedValueOnce({ items: [row('s-1', 'unavailable')] });
    providers.mockResolvedValueOnce({ items: [provider('unavailable')] });
    const { wrapper } = createWrapper();

    const { result } = renderHook(() => useSpecificationSessionList('spec-1', 'current'), {
      wrapper,
    });

    await waitFor(() =>
      expect(result.current).toMatchObject({
        status: 'ready',
        rows: [expect.objectContaining({ sessionId: 's-1', readiness: 'unavailable' })],
      }),
    );
    expect(providers).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('does not permanently suppress provider recheck after a failed refresh', async () => {
    list
      .mockResolvedValueOnce({ items: [row('s-1', 'unknown')] })
      .mockResolvedValueOnce({ items: [row('s-1', 'unknown')] })
      .mockResolvedValueOnce({ items: [row('s-1', 'ready')] });
    providers
      .mockRejectedValueOnce(new Error('network error'))
      .mockResolvedValueOnce({ items: [provider('ready')] });
    const { client, wrapper } = createWrapper();

    const { result } = renderHook(() => useSpecificationSessionList('spec-1', 'current'), {
      wrapper,
    });

    await waitFor(() => expect(providers).toHaveBeenCalledTimes(1));
    expect(result.current).toMatchObject({
      status: 'ready',
      rows: [expect.objectContaining({ sessionId: 's-1', readiness: 'unknown' })],
    });

    // A subsequent list refresh (e.g. tab return / retry) triggers providers() again.
    await client.invalidateQueries({
      queryKey: sessionAssociationKeys.list('spec-1', 'current'),
    });

    await waitFor(() =>
      expect(result.current).toMatchObject({
        status: 'ready',
        rows: [expect.objectContaining({ sessionId: 's-1', readiness: 'ready' })],
      }),
    );
    expect(providers).toHaveBeenCalledTimes(2);
    expect(list).toHaveBeenCalledTimes(3);
  });

  it('does not loop when Antigravity remains unknown while another provider is ready', async () => {
    list.mockResolvedValue({
      items: [row('s-1', 'unknown', 'antigravity'), row('s-2', 'ready', 'claude')],
    });
    providers.mockResolvedValue({
      items: [provider('unknown', 'antigravity'), provider('ready', 'claude')],
    });
    const { wrapper } = createWrapper();

    const { result } = renderHook(() => useSpecificationSessionList('spec-1', 'current'), {
      wrapper,
    });

    await waitFor(() => expect(providers).toHaveBeenCalledTimes(1));
    // Give any accidental refetch a tick to fire — it must not loop.
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(list).toHaveBeenCalledTimes(1);
    expect(providers).toHaveBeenCalledTimes(1);
    expect(result.current).toMatchObject({
      status: 'ready',
      rows: [
        expect.objectContaining({ sessionId: 's-1', readiness: 'unknown' }),
        expect.objectContaining({ sessionId: 's-2', readiness: 'ready' }),
      ],
    });
  });

  it('bounds automatic refetch to once when the catalogue returns unavailable but the list stays unknown', async () => {
    list.mockResolvedValue({
      items: [row('s-1', 'unknown', 'antigravity')],
    });
    providers.mockResolvedValue({
      items: [provider('unavailable', 'antigravity')],
    });
    const { wrapper } = createWrapper();

    const { result } = renderHook(() => useSpecificationSessionList('spec-1', 'current'), {
      wrapper,
    });

    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(providers).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledTimes(2);
    expect(result.current).toMatchObject({
      status: 'ready',
      rows: [expect.objectContaining({ sessionId: 's-1', readiness: 'unknown' })],
    });
  });
});

describe('useSpecificationSessionList error handling', () => {
  const httpError = (status: number, code?: string) =>
    new HttpClientError(`HTTP ${status}`, {
      kind: 'http',
      status,
      ...(code ? { data: { error: 'session_error', code } } : {}),
    });

  it('drops previously displayed rows on 403 or 404 refetch refusal and keeps them on transient failure', async () => {
    // 1. 403 on refetch after authorized data was displayed -> forbidden
    list
      .mockResolvedValueOnce({ items: [row('s-1', 'ready', 'claude')] })
      .mockRejectedValueOnce(httpError(403));
    const forbidden = createWrapper();
    const first = renderHook(() => useSpecificationSessionList('spec-1', 'current'), {
      wrapper: forbidden.wrapper,
    });
    await waitFor(() => expect(first.result.current.status).toBe('ready'));
    await forbidden.client.invalidateQueries({
      queryKey: sessionAssociationKeys.list('spec-1', 'current'),
    });
    await waitFor(() => expect(first.result.current.status).toBe('forbidden'));

    // 2. 404 on refetch after authorized data was displayed -> failed
    list
      .mockResolvedValueOnce({ items: [row('s-1', 'ready', 'claude')] })
      .mockRejectedValueOnce(httpError(404));
    const notFound = createWrapper();
    const second = renderHook(() => useSpecificationSessionList('spec-1', 'current'), {
      wrapper: notFound.wrapper,
    });
    await waitFor(() => expect(second.result.current.status).toBe('ready'));
    await notFound.client.invalidateQueries({
      queryKey: sessionAssociationKeys.list('spec-1', 'current'),
    });
    await waitFor(() => expect(second.result.current.status).toBe('failed'));

    // 3. Transient network failure on refetch -> keeps previously displayed rows
    list
      .mockResolvedValueOnce({ items: [row('s-1', 'ready', 'claude')] })
      .mockRejectedValueOnce(new Error('network error'));
    const transient = createWrapper();
    const third = renderHook(() => useSpecificationSessionList('spec-1', 'current'), {
      wrapper: transient.wrapper,
    });
    await waitFor(() => expect(third.result.current.status).toBe('ready'));
    await transient.client.invalidateQueries({
      queryKey: sessionAssociationKeys.list('spec-1', 'current'),
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(third.result.current).toMatchObject({
      status: 'ready',
      rows: [expect.objectContaining({ sessionId: 's-1', readiness: 'ready' })],
    });
  });
});
