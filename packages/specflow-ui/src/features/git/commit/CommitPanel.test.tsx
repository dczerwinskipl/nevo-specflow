// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { createSpecFlowAppServices } from '../../../services';
import { createReadHold } from '../readHold.stories-support';
import type { CheckoutGitApi } from '../read-model';
import { CheckoutRepository } from '../repository/CheckoutRepository';

beforeEach(stubLayoutApis);
afterEach(cleanup);

const stateOf = (paths: readonly string[]): CheckoutGitState => ({
  git: 'on',
  canCommit: true,
  canViewWorktree: true,
  branch: 'feature/sso',
  revision: String(paths.length),
  files: paths.map((path) => ({ path, status: 'M', kind: 'outside' })),
  attempts: [],
  waits: {},
});

/** The Repository block with its Commit panel open; the reads after the commit wait. */
async function openPanel(commit: CheckoutGitApi['commit'], after: CheckoutGitState) {
  const hold = createReadHold();
  const sent = vi.fn(commit);
  const services = createSpecFlowAppServices({
    checkoutGitApi: hold.over<CheckoutGitApi>('checkout', {
      state: () => Promise.resolve(sent.mock.calls.length > 0 ? after : stateOf(['src/a.ts'])),
      commit: sent,
    }),
  });
  render(
    <QueryClientProvider client={createSpecFlowQueryClient()}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <CheckoutRepository specId="spec-1" title="Sign-in" />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Commit' }));
  const panel = within(await screen.findByRole('dialog'));
  fireEvent.click(panel.getByRole('button', { name: /^Commit 1/ }));

  return { panel, arrive: () => act(() => Promise.resolve(hold.release())) };
}

it('closes with the commit, and Commit waits until the files are read', async () => {
  const { arrive } = await openPanel(
    () => Promise.resolve({ committed: true, commit: 'a1' } as never),
    stateOf([]),
  );

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByText('1 uncommitted file')).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Commit' }).disabled).toBe(true);

  await arrive();
  await waitFor(() => expect(screen.queryByText('1 uncommitted file')).toBeNull());
});

it('says at once why nothing was committed, and waits to try again', async () => {
  const { panel, arrive } = await openPanel(
    () => Promise.reject(new Error('The hook refused it.')),
    stateOf(['src/a.ts']),
  );

  expect(await panel.findByRole('alert')).toBeTruthy();
  const retry = () => panel.getByRole<HTMLButtonElement>('button', { name: 'Try again' });
  expect(retry().disabled).toBe(true);

  await arrive();
  await waitFor(() => expect(retry().disabled).toBe(false));
});
