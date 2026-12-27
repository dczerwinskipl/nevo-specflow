// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { createSpecFlowI18n, LocalizationProvider } from '../../../i18n';
import { createSpecFlowAppServices } from '../../../services';
import {
  fakeChangeRequestsApi,
  newestChangeRequests,
  type ChangeRequestScenario,
} from './changeRequests.stories-support';
import { ListedPullRequest, useNewestPullRequests } from './ListedPullRequest';

beforeEach(stubLayoutApis);
afterEach(cleanup);

const specIds = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];

function List({ enabled }: { readonly enabled: boolean }) {
  const { pullRequests } = useNewestPullRequests(enabled);

  return (
    <ul>
      {pullRequests.map((entry) => (
        <li key={entry.specId}>
          <ListedPullRequest {...entry} />
        </li>
      ))}
    </ul>
  );
}

function show(scenario?: ChangeRequestScenario, enabled = true) {
  const api = fakeChangeRequestsApi(scenario, newestChangeRequests(...specIds));
  const newest = vi.fn<typeof api.newest>((...args) => api.newest(...args));
  const list = vi.fn<typeof api.list>((...args) => api.list(...args));
  render(
    <QueryClientProvider client={createSpecFlowQueryClient()}>
      <TestServicesRouterContext
        services={createSpecFlowAppServices({ changeRequestsApi: { ...api, newest, list } })}
      >
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <List enabled={enabled} />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );

  return { newest, list };
}

describe('pull requests in the list of Specifications', () => {
  it('say their number and state, read once for all', async () => {
    const { newest, list } = show('passed');

    const rows = (await screen.findAllByRole('listitem')).map((row) => row.textContent);
    expect(rows).toEqual([
      '#82CI failed',
      '#84Draft',
      '#83CI running',
      '#81CI passed',
      '#78Merged yesterday',
      '#77Merged into release/1.4',
      '#76Open',
    ]);
    expect(newest).toHaveBeenCalledOnce();
    expect(list).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: '#82, CI/CD' }).getAttribute('href')).toBe(
      '/specs/a/ci?collection=current&number=82',
    );
  });

  it('say nothing without a host', async () => {
    const { newest } = show();

    await waitFor(() => expect(newest).toHaveBeenCalledOnce());
    expect(screen.queryAllByRole('listitem')).toEqual([]);
  });

  it('are not read for the archive', () => {
    expect(show('passed', false).newest).not.toHaveBeenCalled();
  });
});
