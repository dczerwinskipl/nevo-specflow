// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pushedLocations } from '../../../../test-support/app/pushedLocations';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { createSpecFlowAppServices } from '../../../services';
import { checkoutGitKey } from '../read-model';
import { UnlessGitOperation } from './UnlessGitOperation';

afterEach(cleanup);

const clean: Extract<CheckoutGitState, { git: 'on' }> = {
  git: 'on',
  canCommit: true,
  canViewWorktree: true,
  branch: 'feature/sign-in',
  revision: 'r1',
  files: [],
  attempts: [],
  waits: { confirm: 'attempt-commit-failed' },
};

function renderRetry(first: Promise<CheckoutGitState>) {
  const state = vi.fn(() => first);
  const { history } = pushedLocations();
  const client = createSpecFlowQueryClient();
  render(
    <QueryClientProvider client={client}>
      <TestServicesRouterContext
        services={createSpecFlowAppServices({ checkoutGitApi: { state, commit: vi.fn() } })}
        history={history}
      >
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <UnlessGitOperation specId="sso">
            <button type="button">Retry commit</button>
          </UnlessGitOperation>
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );
  const readAgain = (next: CheckoutGitState) => {
    state.mockResolvedValue(next);

    return act(() => client.invalidateQueries({ queryKey: checkoutGitKey('sso') }));
  };

  return { client, state, history, readAgain };
}

const retry = () => screen.queryByRole('button', { name: 'Retry commit' });

describe('UnlessGitOperation', () => {
  it.each([
    ['merge', 'specflow', 'Merge in progress'],
    ['merge', 'git', 'Merge in progress'],
    ['rebase', 'git', 'Rebase in progress'],
    ['cherry-pick', 'git', 'Cherry-pick in progress'],
    ['revert', 'git', 'Revert in progress'],
    ['other', 'git', 'Git operation in progress'],
  ] as const)(
    'names an unfinished %s (%s) in place of the retry, which returns once it ended',
    async (kind, startedBy, text) => {
      const { history, readAgain } = renderRetry(
        Promise.resolve({
          ...clean,
          operation: { kind, startedBy },
          waits: { commit: 'git-operation-in-progress' },
        }),
      );

      expect(await screen.findByText(new RegExp(text))).toBeTruthy();
      expect(retry()).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Open repository' }));
      await waitFor(() => expect(history.location.pathname).toBe('/specs/sso/repository'));

      await readAgain(clean);
      await waitFor(() => expect(retry()).toBeTruthy());
      expect(screen.queryByText(new RegExp(text))).toBeNull();
    },
  );

  it('asks the Engine what waits, not the operation', async () => {
    const { state } = renderRetry(
      Promise.resolve({ ...clean, operation: { kind: 'merge', startedBy: 'specflow' }, waits: {} }),
    );

    await waitFor(() => expect(state).toHaveBeenCalled());
    expect(retry()).toBeTruthy();
  });

  it('reads the workflow again when an operation ended without SpecFlow', async () => {
    const { client, readAgain } = renderRetry(
      Promise.resolve({
        ...clean,
        operation: { kind: 'rebase', startedBy: 'git' },
        waits: { commit: 'git-operation-in-progress' },
      }),
    );
    await screen.findByText(/Rebase in progress/);
    client.setQueryData(['workflow', 'next'], 'stale');

    await readAgain({ ...clean, revision: 'r2' });
    await waitFor(() =>
      expect(client.getQueryState(['workflow', 'next'])?.isInvalidated).toBe(true),
    );
  });

  it('names an operation started in a terminal once the owner comes back, however recent the last read', async () => {
    const { state } = renderRetry(Promise.resolve(clean));
    await waitFor(() => expect(state).toHaveBeenCalledTimes(1));
    state.mockResolvedValue({
      ...clean,
      operation: { kind: 'rebase', startedBy: 'git' },
      waits: { commit: 'git-operation-in-progress' },
    });

    act(() => {
      window.dispatchEvent(new Event('blur'));
      window.dispatchEvent(new Event('focus'));
    });
    expect(await screen.findByText(/Rebase in progress/)).toBeTruthy();
  });

  it('keeps the retry while the Git state is not known', async () => {
    const { state } = renderRetry(new Promise(() => undefined));

    await waitFor(() => expect(state).toHaveBeenCalled());
    expect(retry()).toBeTruthy();
  });
});
