// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { createSpecFlowI18n, LocalizationProvider } from '../../../i18n';
import { createSpecFlowAppServices } from '../../../services';
import {
  changeRequest,
  fakeChangeRequestsApi,
  github,
  type ChangeRequestScenario,
} from './changeRequests.stories-support';
import { PullRequestsSection } from './PullRequestsSection';
import { hasPullRequestNews, usePullRequests } from './usePullRequests';

const onCreate = vi.fn();

beforeEach(stubLayoutApis);
afterEach(cleanup);

function Section() {
  const pullRequests = usePullRequests('nevo-6');

  return pullRequests ? (
    <PullRequestsSection
      specId="nevo-6"
      collection="current"
      pullRequests={pullRequests}
      onCreate={onCreate}
    />
  ) : null;
}

function show(scenario?: ChangeRequestScenario) {
  const api = fakeChangeRequestsApi(scenario);
  const list = vi.fn<typeof api.list>((...args) => api.list(...args));
  render(
    <QueryClientProvider client={createSpecFlowQueryClient()}>
      <TestServicesRouterContext
        services={createSpecFlowAppServices({ changeRequestsApi: { ...api, list } })}
      >
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <Section />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );

  return list;
}

const rows = async () => (await screen.findAllByRole('link')).map((row) => row.textContent);

describe('pull requests of the Repository page', () => {
  it('leads each to its checks', async () => {
    show('running');

    expect(await rows()).toEqual([
      '#82 feat(booking): reservation form with an availability checkCI running',
      '#80 feat(booking): calendar with a day and a week viewMerged yesterday',
      expect.stringMatching(/^#79 .*Merged Jan 22$/),
    ]);
    expect(screen.getAllByRole('link')[1]?.getAttribute('href')).toBe(
      '/specs/nevo-6/ci?collection=current&number=80',
    );
  });

  it.each([
    ['draft', /Draft, CI passed$/],
    ['no-checks', /availability check$/],
    ['passed', /Ready to merge$/],
    ['review', /Waiting for review$/],
    ['conflict', /Conflict with main$/],
    ['behind', /Branch behind main$/],
    ['queued', /In the merge queue$/],
    ['closed', /Closed today$/],
    ['other-base', /Merged into release\/1\.4$/],
  ] as const)('%s', async (scenario, text) => {
    show(scenario);
    expect(await rows()).toEqual(expect.arrayContaining([expect.stringMatching(text)]));
  });

  it.each([
    ['update-first', 'New pull request after the branch is updated.'],
    ['first-after-agent', 'New pull request after the agent finishes.'],
  ] as const)('says what a new one waits for: %s', async (scenario, text) => {
    show(scenario);
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('has the action where one can be created', async () => {
    show('next-available');
    fireEvent.click(await screen.findByRole('button', { name: 'Create pull request' }));
    expect(onCreate).toHaveBeenCalledOnce();
  });

  it('uses the words of the provider', async () => {
    show('gitlab');
    expect(await screen.findByRole('heading', { name: 'Merge requests' })).toBeTruthy();
    expect((await rows())[0]).toMatch(/^!82 /);
  });

  it('keeps the rows when the host cannot be reached', async () => {
    show('unreachable');
    expect(await screen.findByText(/^Cannot reach GitHub\. Data from/)).toBeTruthy();
    expect(await rows()).toHaveLength(3);
  });

  it('names what to set when the token is missing', async () => {
    show('token-missing');
    expect(await screen.findByText('Set a valid GitHub token to see them.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Variable' })).toBeTruthy();
  });

  it.each([undefined, 'none'] as const)('says nothing for %s', async (scenario) => {
    const list = show(scenario);
    await waitFor(() => expect(list).toHaveBeenCalled());
    await list.mock.results[0]?.value;
    expect(screen.queryByRole('heading')).toBeNull();
  });
});

describe('whether there is something to say', () => {
  const answer = (overrides: Partial<Parameters<typeof hasPullRequestNews>[0] & object>) =>
    hasPullRequestNews({
      status: 'available',
      provider: github,
      changeRequests: [],
      ...overrides,
    } as Parameters<typeof hasPullRequestNews>[0]);

  it('is silent about a lost connection when there were none', () => {
    const readAt = '2026-12-27T10:00:00.000Z';

    expect(answer({ readAt, failure: { kind: 'unreachable' } })).toBe(false);
    expect(answer({ failure: { kind: 'unreachable' } })).toBe(true);
    expect(answer({ readAt, failure: { kind: 'auth' } })).toBe(true);
    expect(
      answer({
        readAt,
        failure: { kind: 'unreachable' },
        changeRequests: [changeRequest(1, 'One')],
      }),
    ).toBe(true);
  });
});
