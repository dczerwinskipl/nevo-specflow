// @vitest-environment jsdom
import type { Automation } from '@nevo/specflow-contracts/automation';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { checkoutGitKey } from '../../../git/read-model';
import { automationKeys, useAutomation } from './useAutomation';

const services = vi.hoisted((): { current: unknown } => ({ current: undefined }));
vi.mock('../../../../app/useAppServices', () => ({ useAppServices: () => services.current }));

afterEach(cleanup);

it('reads the checkout again once the next start is being made: the work before it is committed', async () => {
  let answer: Automation = {
    specId: 'spec-1',
    revision: 1,
    state: 'on',
    tasks: ['a'],
    standing: { number: 1, kind: 'running', since: '2026-12-25T10:00:00Z' },
    needsYou: [],
    queued: [],
    starts: 1,
    missing: [],
    progress: { completed: 0, total: 1 },
    capabilities: { manage: true },
  };
  const state = vi.fn(() => Promise.resolve(answer));
  services.current = { automationApi: { state } };
  const readCheckout = vi.fn(() => Promise.resolve({}));
  const client = new QueryClient();
  renderHook(
    () => {
      useQuery({ queryKey: checkoutGitKey('spec-1'), queryFn: readCheckout });

      return useAutomation('spec-1');
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  await waitFor(() => expect(client.getQueryData(automationKeys.state('spec-1'))).toBe(answer));
  const readAgain = () =>
    act(() => client.invalidateQueries({ queryKey: automationKeys.state('spec-1') }));

  await readAgain();
  expect(readCheckout).toHaveBeenCalledTimes(1);

  answer = { ...answer, starting: true };
  await readAgain();
  await waitFor(() => expect(readCheckout).toHaveBeenCalledTimes(2));
});
