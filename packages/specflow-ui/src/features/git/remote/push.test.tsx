// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { BranchRemoteErrorBody } from '@nevo/specflow-contracts/specs';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import {
  RepositoryScreenFixture,
  branchUpdateScenarios,
  branchUpdateServices,
  fakeBranchUpdateApi,
} from '../branch-update/BranchUpdate.stories-support';
import {
  HOOK_REFUSAL,
  REMOTE_HEAD,
  fakeBranchRemoteApi,
  remoteOf,
  remoteRefusal,
} from './remote.stories-support';
import type { RemoteState } from './remoteView';

afterEach(cleanup);

function renderScreen(state: RemoteState, options: Parameters<typeof fakeBranchRemoteApi>[1] = {}) {
  stubLayoutApis();
  const calls: { name: string; input?: unknown }[] = [];
  const services = branchUpdateServices(
    fakeBranchUpdateApi(branchUpdateScenarios.behind()),
    undefined,
    undefined,
    fakeBranchRemoteApi(state, { ...options, calls }),
  );
  render(
    <QueryClientProvider client={createSpecFlowQueryClient()}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <RepositoryScreenFixture />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );

  return { pushes: () => calls.filter(({ name }) => name === 'push').map(({ input }) => input) };
}

const push = async () => fireEvent.click(await screen.findByRole('button', { name: 'Push' }));
const failed = (kind: 'unreachable' | 'auth'): BranchRemoteErrorBody => ({
  error: 'x',
  code: 'PUSH_FAILED',
  failure: { kind, detail: 'fatal: from Git' },
});

describe('Push', () => {
  it.each<[string, unknown, RemoteState | undefined, string]>([
    ['the hook', remoteRefusal(HOOK_REFUSAL), undefined, 'The pre-push hook stopped the push.'],
    [
      'the remote',
      remoteRefusal({ error: 'x', code: 'PUSH_REFUSED', refusedBy: 'remote', detail: 'no' }),
      undefined,
      'origin refused the push.',
    ],
    [
      // The fetch of the push failed too: the line under Branch status does not say it again.
      'no connection',
      remoteRefusal(failed('unreachable'), 503),
      remoteOf('to-push', { fetch: { failure: { kind: 'unreachable' } } }),
      'Cannot reach origin.',
    ],
    [
      'no access',
      remoteRefusal(failed('auth'), 503),
      undefined,
      'Git has no access to origin. Sign in and push again.',
    ],
    [
      'a branch that moved',
      remoteRefusal({ error: 'x', code: 'PUSH_STALE' }),
      undefined,
      'The branch has changed. Check it and push again.',
    ],
    [
      'no answer',
      new Error('timeout'),
      undefined,
      'SpecFlow did not answer. Fetch to see whether the push arrived.',
    ],
    [
      'commits that are only on the remote',
      remoteRefusal({ error: 'x', code: 'PUSH_REJECTED' }),
      remoteOf('diverged'),
      'The branch and origin have diverged',
    ],
  ])('says once what stopped it: %s', async (_name, pushFails, after, text) => {
    const { pushes } = renderScreen(remoteOf('to-push'), {
      pushFails,
      ...(after ? { after } : {}),
    });
    await push();

    expect(await screen.findAllByText(text)).toHaveLength(1);
    // Git's own text is there only behind Details.
    expect(
      screen
        .queryAllByRole('button', { name: 'Details' })
        .every((toggle) => toggle.getAttribute('aria-expanded') === 'false'),
    ).toBe(true);
    expect(pushes()).toEqual([{ head: REMOTE_HEAD }]);
  });

  it('asks before it creates the branch on the remote, also when it was deleted there', async () => {
    const { pushes } = renderScreen(remoteOf('to-push'), {
      pushFails: remoteRefusal({ error: 'x', code: 'PUSH_CONFIRMATION_REQUIRED' }),
      after: remoteOf('unpublished'),
    });
    await push();
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('Publish the branch to github.com?')).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Push' }));

    await waitFor(() => expect(screen.getByText('In sync with origin')).toBeTruthy());
    expect(pushes()).toEqual([{ head: REMOTE_HEAD }, { head: REMOTE_HEAD, publish: true }]);
  });
});
