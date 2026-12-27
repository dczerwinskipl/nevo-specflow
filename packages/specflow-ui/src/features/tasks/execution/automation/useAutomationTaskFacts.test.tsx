// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { checkoutGitKey } from '../../../git/read-model';
import { useAutomationTaskFacts } from './useAutomationTaskFacts';

const services = vi.hoisted((): { current: unknown } => ({ current: undefined }));
vi.mock('../../../../app/useAppServices', () => ({ useAppServices: () => services.current }));

afterEach(cleanup);

it('says that a Task can start only while no Git operation holds agents', async () => {
  const answer = (waits: object) => ({ git: 'on', files: [], attempts: [], waits });
  let git = answer({ runWithAgent: 'git-operation-in-progress' });
  const task = {
    id: 'a',
    title: 'A',
    status: { id: 'ready', lifecycle: 'open' },
    type: { id: 'implementation', title: 'Implementation' },
    facts: { position: { state: 'not-started' } },
    dependsOn: [],
  };
  services.current = {
    taskApi: { getTaskList: () => Promise.resolve({ groups: [{ tasks: [task] }] }) },
    taskAuthoringApi: { specificationActions: () => new Promise(() => undefined) },
    checkoutGitApi: { state: () => Promise.resolve(git) },
  };
  const client = new QueryClient();
  const { result } = renderHook(() => useAutomationTaskFacts('spec-1', [], true)('a')?.state, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>{children}</LocalizationProvider>
      </QueryClientProvider>
    ),
  });
  await waitFor(() => expect(result.current).toBe('Ready to start'));

  git = answer({});
  await client.invalidateQueries({ queryKey: checkoutGitKey('spec-1') });
  await waitFor(() => expect(result.current).toBe('can start now'));
});
