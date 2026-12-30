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
  listedChangeRequests,
  type ChangeRequestScenario,
} from './changeRequests.stories-support';
import { ListedPullRequest, useListedPullRequests } from './ListedPullRequest';

beforeEach(stubLayoutApis);
afterEach(cleanup);

const LISTED = listedChangeRequests({
  a: 'failed',
  b: 'draft',
  c: 'running',
  d: 'passed',
  e: 'merged',
  f: 'other-base',
  g: 'no-result',
  h: 'closed',
  i: 'review',
});

interface ListProps {
  readonly enabled?: boolean;
  readonly tasksDone?: boolean;
}

function List({ enabled = true, tasksDone = true }: ListProps) {
  const { pullRequests } = useListedPullRequests({ enabled, areTasksDone: () => tasksDone });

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

function show(scenario?: ChangeRequestScenario, props: ListProps = {}) {
  const api = fakeChangeRequestsApi(scenario, LISTED);
  const current = vi.fn<typeof api.current>((...args) => api.current(...args));
  const list = vi.fn<typeof api.list>((...args) => api.list(...args));
  render(
    <QueryClientProvider client={createSpecFlowQueryClient()}>
      <TestServicesRouterContext
        services={createSpecFlowAppServices({ changeRequestsApi: { ...api, current, list } })}
      >
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <List {...props} />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );

  return { current, list };
}

const rows = async () => (await screen.findAllByRole('listitem')).map((row) => row.textContent);

describe('pull requests in the list of Specifications', () => {
  it('say their number and state, read once for all', async () => {
    const { current, list } = show('passed');

    expect(await rows()).toEqual([
      '#82CI failed',
      '#84Draft',
      '#83CI running',
      '#81Ready to merge',
      '#78Merged yesterday',
      '#77Merged into release/1.4-reservations-of-shared-calendars',
      '#76Open',
      '#75Closed yesterday, not merged',
      '#85Waiting for review',
    ]);
    expect(current).toHaveBeenCalledOnce();
    expect(list).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: '#82, CI/CD' }).getAttribute('href')).toBe(
      '/specs/a/ci?collection=current&number=82',
    );
  });

  it('leave out a merged or closed one while Tasks are left', async () => {
    show('passed', { tasksDone: false });

    expect(await rows()).toEqual([
      '#82CI failed',
      '#84Draft',
      '#83CI running',
      '#81Ready to merge',
      '#76Open',
      '#85Waiting for review',
    ]);
  });

  it('say no result of CI after a failed read, which may be old', async () => {
    show('signed-out-later');

    expect((await rows()).slice(0, 5)).toEqual([
      '#82Open',
      '#84Draft',
      '#83Open',
      '#81Open',
      '#78Merged yesterday',
    ]);
  });

  it('say nothing without a host', async () => {
    const { current } = show();

    await waitFor(() => expect(current).toHaveBeenCalledOnce());
    expect(screen.queryAllByRole('listitem')).toEqual([]);
  });

  it('are not read for the archive', () => {
    expect(show('passed', { enabled: false }).current).not.toHaveBeenCalled();
  });
});
