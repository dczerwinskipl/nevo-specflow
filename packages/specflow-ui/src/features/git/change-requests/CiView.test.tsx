// @vitest-environment jsdom
import { focusManager, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { createSpecFlowI18n, LocalizationProvider } from '../../../i18n';
import { createSpecFlowAppServices } from '../../../services';
import type { ChangeRequestsApi } from '../read-model';
import {
  fakeBranchRemoteApi,
  remoteBranchOf,
  remoteScenarios,
} from '../remote/remote.stories-support';
import {
  fakeChangeRequestsApi,
  type ChangeRequestScenario,
} from './changeRequests.stories-support';
import { CiView } from './CiView';
import { useCiPage } from './useCiPage';

const onOpenRepository = vi.fn();
const onUpdateBranch = vi.fn();
const onCreate = vi.fn();

beforeEach(() => {
  stubLayoutApis();
  HTMLElement.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  focusManager.setFocused(undefined);
  onOpenRepository.mockClear();
  onUpdateBranch.mockClear();
  onCreate.mockClear();
});

/** The page without the application around it: the address is the state here. */
function Page({ unpushedCode }: { readonly unpushedCode: number }) {
  const [number, setNumber] = useState<number>();
  const { content, facts, read, refresh, refreshing } = useCiPage('nevo-6', number);

  return (
    <CiView
      specId="nevo-6"
      content={content}
      facts={facts}
      read={read}
      branch={remoteBranchOf('to-push', {
        outgoing: { code: 0, records: 0, commits: [] },
        missing: { code: unpushedCode, records: 0 },
      })}
      onSelect={setNumber}
      onRefresh={refresh}
      refreshing={refreshing}
      onOpenRepository={onOpenRepository}
      onOpenList={onOpenRepository}
      onUpdateBranch={onUpdateBranch}
      onCreate={onCreate}
    />
  );
}

function show(
  api: ChangeRequestsApi,
  unpushedCode = 0,
  branchRemoteApi = fakeBranchRemoteApi(remoteScenarios['in-sync']()),
) {
  const services = createSpecFlowAppServices({
    changeRequestsApi: api,
    branchRemoteApi,
    workspaceApi: { list: () => Promise.resolve({ projectFolderId: 'project', workspaces: [] }) },
  });
  render(
    <QueryClientProvider client={createSpecFlowQueryClient()}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <Page unpushedCode={unpushedCode} />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );
}

/** The page once its content is there. */
async function open(
  { scenario, unpushed = 0 }: { scenario: ChangeRequestScenario; unpushed?: number },
  text: RegExp | string,
) {
  show(fakeChangeRequestsApi(scenario), unpushed);
  await screen.findByText(text);
}

const rows = () =>
  [...document.querySelectorAll('[data-check-list] > li[data-check-state]')].map(
    (row) => row.textContent,
  );

const mergeLine = () => document.querySelector('[data-merge-state] [role="status"]');

describe('CI/CD page', () => {
  it('opens the error of a failed check and links its log', async () => {
    await open({ scenario: 'failed' }, 'CI failed');

    expect(await screen.findByText('5 of 7 required checks · 10 min')).toBeTruthy();
    expect(rows()).toHaveLength(2);
    expect(screen.queryByText(/AssertionError/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /specflow-ui/ }));
    expect(screen.getByText(/AssertionError/)).toBeTruthy();
    expect(
      screen.getByText('PullRequestList.test.tsx:84 · shows a merged pull request'),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: /verify tests/ }).getAttribute('href')).toContain(
      '/job/verify%20tests',
    );
  });

  it('shows what runs and what has not started, and folds what passed', async () => {
    await open({ scenario: 'running' }, 'CI running');

    expect(
      await screen.findByRole('button', { name: '8 passed, 2 skipped, 1 waiting' }),
    ).toBeTruthy();
    expect(rows()).toEqual([
      'quality5 min',
      'test (@nevo/specflow-ui)2 min',
      'test (tool/storybook 3/3)1 min',
      'verify testsnot started',
    ]);
  });

  it('shows no result where the host gives none', async () => {
    await open({ scenario: 'no-checks' }, 'Open');

    expect(screen.queryByText(/^CI (passed|failed|running|has)/)).toBeNull();
    expect(screen.queryByText(/checks/)).toBeNull();
  });

  it('changes to another pull request', async () => {
    await open({ scenario: 'passed' }, 'CI passed');

    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Pull request' }), { key: 'ArrowDown' });
    fireEvent.keyDown(await screen.findByRole('option', { name: /#80/ }), { key: 'Enter' });
    expect(await screen.findByText('Merged yesterday')).toBeTruthy();
    // The icon alone says it to the eye.
    expect(screen.getByRole('combobox', { name: 'Pull request' }).textContent).toMatch(
      /#80 .*, Merged yesterday/,
    );
  });

  it('says how many commits with code CI has not seen', async () => {
    await open({ scenario: 'review', unpushed: 3 }, '3 commits with code are waiting for a push.');
    fireEvent.click(screen.getByRole('button', { name: 'Branch' }));
    expect(onOpenRepository).toHaveBeenCalledOnce();
  });

  it('says it under a merge that is ready, not as a second line', async () => {
    await open({ scenario: 'passed', unpushed: 3 }, 'Ready to merge');
    expect(mergeLine()?.textContent).toMatch(/^Ready to merge3 commits with code/);
    expect(screen.getAllByText(/waiting for a push/)).toHaveLength(1);
  });

  it('does not count commits for one that is merged', async () => {
    await open({ scenario: 'merged', unpushed: 3 }, 'Merged yesterday');
    expect(screen.queryByText(/waiting for a push/)).toBeNull();
  });

  it.each<[ChangeRequestScenario, string | undefined]>([
    ['merged-now', undefined],
    ['merged-behind', 'The branch is 1 commit behind mainUpdate branch'],
    ['merged-list-older', 'The branch is 1 commit behind mainUpdate branch'],
    ['update-first', 'The branch is 1 commit behind mainUpdate branch'],
    ['pull-first', 'The branch on origin has new commitsOpen branch'],
    ['next-available', 'The branch has new changesCreate pull request'],
  ])('says what is next after a merge: %s', async (scenario, text) => {
    await open({ scenario }, /^Merged today at /);
    await waitFor(() =>
      expect(document.querySelector('[data-next-after-merge]')?.textContent).toBe(text),
    );
  });

  it('fetches for the merge once when the last fetch does not have it', async () => {
    const before = fakeChangeRequestsApi('update-first-unfetched');
    const after = fakeChangeRequestsApi('update-first');
    const remote = fakeBranchRemoteApi(remoteScenarios['in-sync']());
    const answer = Promise.withResolvers<undefined>();
    let isFetched = false;
    const fetch = vi.fn<typeof remote.fetch>(async (input) => {
      // The one of a page that opens, no earlier than a minute after the last, finds nothing new.
      if (input.ifOlderThanSeconds !== undefined) {
        return remote.fetch(input);
      }

      await answer.promise;
      isFetched = true;

      return remote.fetch(input);
    });
    show({ ...before, list: (...args) => (isFetched ? after : before).list(...args) }, 0, {
      ...remote,
      fetch,
    });

    expect(await screen.findByText('Fetching from origin…')).toBeTruthy();
    answer.resolve(undefined);
    expect(await screen.findByText('The branch is 1 commit behind main')).toBeTruthy();
    expect(
      fetch.mock.calls.filter(([{ ifOlderThanSeconds }]) => ifOlderThanSeconds === undefined),
    ).toHaveLength(1);
  });

  it('offers the update also when a fetch did not find the merge', async () => {
    await open({ scenario: 'update-first-unfetched' }, /does not have the changes from main yet/);
    fireEvent.click(screen.getByRole('button', { name: 'Update branch' }));
    expect(onUpdateBranch).toHaveBeenCalledOnce();
  });

  it('remembers for the project that the hint was dismissed', async () => {
    await open({ scenario: 'hint' }, /Only files in specs\/ changed/);

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/Only files in specs/)).toBeNull();
    expect(localStorage.getItem('nevo-specflow.ci-skip-hint.dismissed')).toBe('["project"]');
    cleanup();
    await open({ scenario: 'hint' }, /required checks/);
    expect(screen.queryByText(/Only files in specs/)).toBeNull();
  });

  it('keeps the last known state when the host cannot be reached', async () => {
    await open({ scenario: 'unreachable' }, /^Cannot reach GitHub\. Data from/);

    expect(screen.getByText('CI running')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeTruthy();
    // How long it runs is not known any more.
    expect(screen.queryByText(/running for/)).toBeNull();
  });

  it('says nothing about the checks until they are read', async () => {
    const api = fakeChangeRequestsApi('failed');
    const answer = Promise.withResolvers<undefined>();
    show({ ...api, details: (...args) => answer.promise.then(() => api.details(...args)) });
    await screen.findByText('CI failed');

    expect(document.querySelector('[data-loading-shape]')).toBeTruthy();
    expect(document.querySelector('[data-progress-representation]')).toBeNull();
    expect(rows()).toEqual([]);
    answer.resolve(undefined);
    expect(await screen.findByRole('button', { name: /specflow-ui/ })).toBeTruthy();
    expect(document.querySelector('[data-loading-shape]')).toBeNull();
  });

  it('marks what it shows as old when the Runtime stops answering', async () => {
    vi.useFakeTimers();
    const api = fakeChangeRequestsApi('running');
    const details = vi
      .fn<ChangeRequestsApi['details']>((...args) => api.details(...args))
      .mockImplementationOnce((...args) => api.details(...args))
      .mockRejectedValue(new Error('gone'));
    show({ ...api, details });

    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(screen.getByText(/running for/)).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(screen.getByText(/^The data could not be read\. Data from \d/)).toBeTruthy();
    expect(screen.queryByText(/running for/)).toBeNull();
    expect(rows()).toHaveLength(4);
  });

  it('reads again before it offers a merge that ended in another tab', async () => {
    const [before, after] = [fakeChangeRequestsApi('passed'), fakeChangeRequestsApi('merged-now')];
    const answer = Promise.withResolvers<undefined>();
    const details = vi
      .fn<ChangeRequestsApi['details']>()
      .mockImplementationOnce((...args) => before.details(...args))
      .mockImplementation((...args) => answer.promise.then(() => after.details(...args)));
    show({ ...before, details });
    expect(await screen.findByRole('button', { name: 'Merge' })).toBeTruthy();

    const elsewhere = (run: object) =>
      act(() => {
        const key = 'nevo-specflow.merge-runs';
        const request = { headCommit: 'a1'.repeat(20), base: 'main', via: 'merge' };
        const startedAt = Date.now();
        localStorage.setItem(
          key,
          JSON.stringify({
            'nevo-6/82': { request, startedAt, until: startedAt + 150_000, ...run },
          }),
        );
        window.dispatchEvent(new StorageEvent('storage', { key }));
      });
    elsewhere({});
    expect(screen.getByText('Checking whether #82 is merged…')).toBeTruthy();
    expect(details).toHaveBeenCalledOnce();
    elsewhere({ ended: Date.now() + 1 });
    await waitFor(() => expect(details).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Checking whether #82 is merged…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull();
    answer.resolve(undefined);
    expect(await screen.findByText(/^Merged today at /)).toBeTruthy();
    expect(screen.queryByText(/^Checking/)).toBeNull();
  });

  it('tells a user without access so, with nothing to try again', async () => {
    await open({ scenario: 'denied' }, 'You do not have permission to view this resource.');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('does not alarm about an optional check that was cancelled', async () => {
    await open({ scenario: 'optional-cancelled' }, 'CI passed');

    expect(await screen.findByText('cancelled, optional')).toBeTruthy();
    expect(document.querySelector('[data-check-list] .text-status-danger')).toBeNull();
  });

  it.each<[ChangeRequestScenario, string, string?]>([
    ['passed', 'Ready to merge', 'Merge'],
    ['without-ci', 'Ready to merge', 'Merge'],
    ['none-required', 'GitHub allows the mergeCI is not required.', 'Merge'],
    ['same-names', 'GitHub allows the mergeCI is not required.', 'Merge'],
    ['optional-failed', 'GitHub allows the mergeSome optional checks failed.', 'Merge'],
    ['optional-running', 'GitHub allows the mergeOptional checks are still running.', 'Merge'],
    ['check-waiting', 'GitHub allows the mergeNot every check has finished.', 'Merge'],
    ['draft', 'Draft', 'Mark as ready'],
    ['ready-queue', 'Ready to merge', 'Add to queue'],
    ['no-merge-right', 'You do not have permission to merge in SpecFlow'],
    ['draft-no-push-right', 'DraftYou do not have permission to mark it as ready.'],
    ['review', 'Waiting for review1 of 2 approvals'],
    ['review-of-owners', 'Waiting for review'],
    ['changes-requested', 'Changes requested'],
    ['conversations', '2 unresolved conversations'],
    ['conflict', 'Conflict with main'],
    ['behind', 'The branch is behind mainGitHub requires an up-to-date branch.'],
    ['blocked', 'GitHub blocks the merge'],
    ['checking', 'GitHub is checking whether it can be merged…'],
    ['queued', 'In the merge queuePosition 2'],
    ['auto', 'Auto-merge is onGitHub merges once CI passes.'],
    ['auto-review', 'Auto-merge is on'],
    ['not-permitted', 'The account demo-dev cannot merge'],
    ['stacked', 'Part of a stackMerge it on GitHub.'],
  ])('says about the merge of %s: %s', async (scenario, line, action) => {
    await open({ scenario }, /^#82/);

    await waitFor(() => expect(mergeLine()?.textContent).toBe(line));
    expect(screen.queryByRole('button', { name: /^(merge|add to queue|mark)/i })?.textContent).toBe(
      action,
    );
  });

  it('has a line for each of several reasons, with its own action', async () => {
    await open({ scenario: 'several' }, 'Cannot be merged yet');

    expect(
      within(screen.getByRole('list', { name: 'Cannot be merged yet' }))
        .getAllByRole('listitem')
        .map((reason) => reason.textContent),
    ).toEqual([
      'Conflict with mainUpdate branch',
      'Waiting for review, 1 of 2 approvals',
      expect.stringMatching(/^2 unresolved conversationsView conversations/),
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Update branch' }));
    expect(onUpdateBranch).toHaveBeenCalledOnce();
  });

  it('offers one update for a conflict and a branch that is behind', async () => {
    await open({ scenario: 'all-reasons' }, 'Cannot be merged yet');
    expect(screen.getAllByRole('button', { name: 'Update branch' })).toHaveLength(1);
  });

  it('does not offer an update that merges another branch than its base', async () => {
    await open({ scenario: 'conflict-other-base' }, 'Conflict with release/1.4');
    expect(screen.queryByRole('button', { name: 'Update branch' })).toBeNull();
  });

  it.each<ChangeRequestScenario>(['running', 'failed', 'waiting', 'signed-out-later', 'merged'])(
    'says nothing about the merge of %s',
    async (scenario) => {
      await open({ scenario }, /^#8/);
      await screen.findByRole('heading', { level: 2 });
      expect(document.querySelector('[data-merge-state]')).toBeNull();
    },
  );

  it('gives the sign-in command only when asked for it', async () => {
    await open({ scenario: 'signed-out' }, 'Sign in to the GitHub CLI to see them.');

    const toggle = screen.getByRole('button', { name: 'Command' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('gh auth login --hostname github.com')).toBeTruthy();
  });

  it('uses the words of the provider', async () => {
    await open({ scenario: 'gitlab' }, 'CI running');

    expect(screen.getByRole('combobox', { name: 'Merge request' }).textContent).toContain('!82');
    expect(screen.getByRole('link', { name: /Open in GitLab/ })).toBeTruthy();
  });

  it('says that there is none', async () => {
    await open({ scenario: 'none' }, 'No pull requests.');
    cleanup();
    await open({ scenario: 'gitlab-none' }, 'No merge requests.');
  });

  it.each([
    ['running', 5],
    ['passed', 1],
  ] as const)('reads %s checks %i times in a minute on a visible page', async (scenario, times) => {
    vi.useFakeTimers();
    const api = fakeChangeRequestsApi(scenario);
    const details = vi.fn<ChangeRequestsApi['details']>((...args) => api.details(...args));
    show({ ...api, details });

    await act(() => vi.advanceTimersByTimeAsync(60_500));
    expect(details).toHaveBeenCalledTimes(times);

    act(() => focusManager.setFocused(false));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(details).toHaveBeenCalledTimes(times);
  });
});
