// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { createSpecFlowI18n } from '../../../../i18n';
import { createSpecFlowAppServices } from '../../../../services';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { formatResetTime, type ManagedSessionsApi } from '../../../sessions';
import { useResumeBlocked } from './switchAgent';

afterEach(cleanup);

const NOW = Date.parse('2026-12-24T12:00:00Z');
const UNTIL = '2026-12-24T17:00:00Z';
const row = (taskId: string, provider: string, state = 'stopped') => ({
  taskId,
  state,
  activityAt: '2026-12-24T11:00:00Z',
  stop: { cause: 'owner-stopped' as const },
  actor: { provider },
});

function blockedOf(startHeld: ProviderDescriptor['startHeld'], works: ReturnType<typeof row>[]) {
  const providers = vi.fn(() =>
    Promise.resolve({
      items: [
        { providerId: 'claude', ...(startHeld ? { startHeld } : {}) },
        { providerId: 'codex' },
      ],
    }),
  );
  const services = createSpecFlowAppServices({
    managedSessionsApi: { providers } as unknown as ManagedSessionsApi,
  });
  const client = createSpecFlowQueryClient();
  const t = createSpecFlowI18n('en').t as TFunction;
  const { result } = renderHook(() => useResumeBlocked('S1', works, t, 'en-GB', NOW), {
    wrapper: ({ children }: { readonly children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <TestServicesRouterContext services={services}>{children}</TestServicesRouterContext>
      </QueryClientProvider>
    ),
  });

  return { result, providers };
}

describe('why Resume agent of a stopped row is blocked', () => {
  it('is the hold of its provider, whatever stopped the row itself', async () => {
    const works = [row('T-1', 'claude'), row('T-2', 'codex'), row('T-3', 'claude', 'working')];
    const { result } = blockedOf({ cause: 'provider-limit', until: UNTIL }, works);

    await waitFor(() =>
      expect(result.current(works[0]!)).toBe(
        `Provider limit · ${formatResetTime(UNTIL, 'en-GB', NOW)}`,
      ),
    );
    expect(result.current(works[1]!)).toBeUndefined();
    expect(result.current(works[2]!)).toBeUndefined();
  });

  it('says only that the agent is unavailable to someone who may not see limits', async () => {
    const works = [row('T-1', 'claude')];
    const { result } = blockedOf({}, works);

    await waitFor(() => expect(result.current(works[0]!)).toBe('Unavailable now'));
  });

  it('asks nothing while no row is stopped', () => {
    const { providers } = blockedOf(undefined, [row('T-1', 'claude', 'working')]);

    expect(providers).not.toHaveBeenCalled();
  });
});
