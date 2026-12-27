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
import { CommitUnlessMerging } from './CommitUnlessMerging';

afterEach(cleanup);

const clean: Extract<CheckoutGitState, { git: 'on' }> = {
  git: 'on',
  branch: 'feature/sign-in',
  revision: 'r1',
  files: [],
  incomplete: false,
  attempts: [],
  waits: { confirm: 'attempt-commit' },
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
          <CommitUnlessMerging specId="sso">
            <button type="button">Retry commit</button>
          </CommitUnlessMerging>
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );
  const readAgain = (next: CheckoutGitState) => {
    state.mockResolvedValue(next);

    return act(() => client.invalidateQueries({ queryKey: checkoutGitKey('sso') }));
  };

  return { state, history, readAgain };
}

const retry = () => screen.queryByRole('button', { name: 'Retry commit' });

describe('CommitUnlessMerging', () => {
  it.each(['git', 'specflow'] as const)(
    'says a merge (%s) is in progress in place of the retry, which returns once it ended',
    async (startedBy) => {
      const { history, readAgain } = renderRetry(
        Promise.resolve({ ...clean, operation: { kind: 'merge' as const, startedBy } }),
      );

      expect(await screen.findByText(/Merge in progress/)).toBeTruthy();
      expect(retry()).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Open repository' }));
      await waitFor(() => expect(history.location.pathname).toBe('/specs/sso/repository'));

      await readAgain(clean);
      await waitFor(() => expect(retry()).toBeTruthy());
      expect(screen.queryByText(/Merge in progress/)).toBeNull();
    },
  );

  it('keeps the retry while the Git state is not known', async () => {
    const { state } = renderRetry(new Promise(() => undefined));

    await waitFor(() => expect(state).toHaveBeenCalled());
    expect(retry()).toBeTruthy();
  });
});
