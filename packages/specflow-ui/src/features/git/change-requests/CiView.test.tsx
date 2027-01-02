// @vitest-environment jsdom
import { focusManager, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { createSpecificationWorkspaceFixture } from '../../../../test-support/specs/workspace/fixtures';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { createSpecFlowI18n, LocalizationProvider } from '../../../i18n';
import { createSpecFlowAppServices } from '../../../services';
import { specificationKeys, type SpecificationWorkspaceData } from '../../specs/read-model';
import { fakeTaskAuthoringApi } from '../../tasks/authoring/authoring.test-support';
import {
  branchUpdateScenarios,
  fakeBranchUpdateApi,
} from '../branch-update/BranchUpdate.stories-support';
import { gitOf } from '../repository/reads.stories-support';
import type { ChangeRequestsApi } from '../read-model';
import {
  REMOTE_HEAD,
  fakeBranchRemoteApi,
  remoteScenarios,
  type RemoteScenario,
} from '../remote/remote.stories-support';
import {
  fakeChangeRequestsApi,
  type ChangeRequestScenario,
} from './changeRequests.stories-support';
import { CiView } from './CiView';
import { useCiPage } from './useCiPage';

const onOpenBranch = vi.fn();
const onOpenChanges = vi.fn();
const onOpenList = vi.fn();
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
  onOpenBranch.mockClear();
  onOpenChanges.mockClear();
  onOpenList.mockClear();
  onUpdateBranch.mockClear();
  onCreate.mockClear();
});

/** The page without the application around it: the address is the state here. */
function Page() {
  const [number, setNumber] = useState<number>();
  const [selected, setSelected] = useState<string>();
  const { content, facts, read, refresh, refreshing } = useCiPage('nevo-6', number);

  return (
    <CiView
      specId="nevo-6"
      content={content}
      facts={facts}
      read={read}
      onSelect={setNumber}
      onRefresh={refresh}
      refreshing={refreshing}
      links={{ onOpenBranch, onOpenChanges, onUpdateBranch, onOpenList }}
      checkChoice={{ selected, onPress: setSelected }}
      onCreate={onCreate}
    />
  );
}

/** What is read of the Specification itself; without it those reads fail. */
interface Known {
  readonly workspace?: Partial<SpecificationWorkspaceData>;
  readonly actions?: () => Promise<WorkflowActionProjection>;
}

function show(
  api: ChangeRequestsApi,
  branchRemoteApi = fakeBranchRemoteApi(remoteScenarios['in-sync']()),
  { workspace, actions }: Known = {},
) {
  const queryClient = createSpecFlowQueryClient();
  if (workspace) {
    queryClient.setQueryData(specificationKeys.detail('nevo-6'), {
      ...createSpecificationWorkspaceFixture('working', 'nevo-6'),
      ...workspace,
    });
  }

  const services = createSpecFlowAppServices({
    ...(actions
      ? { taskAuthoringApi: fakeTaskAuthoringApi({ specificationActions: actions }) }
      : {}),
    changeRequestsApi: api,
    branchRemoteApi,
    branchUpdateApi: fakeBranchUpdateApi(branchUpdateScenarios.behind()),
    checkoutGitApi: {
      state: () => Promise.resolve(gitOf({ head: REMOTE_HEAD })),
      commit: () => Promise.reject(new Error('Nothing is committed here')),
    },
    workspaceApi: { list: () => Promise.resolve({ projectFolderId: 'project', workspaces: [] }) },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <Page />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );
}

/** The page once its content is there. */
async function open(
  { scenario, remote }: { scenario: ChangeRequestScenario; remote?: RemoteScenario },
  text: RegExp | string,
) {
  show(fakeChangeRequestsApi(scenario), remote && fakeBranchRemoteApi(remoteScenarios[remote]()));
  await screen.findByText(text);
}

const textsOf = (selector: string) =>
  [...document.querySelectorAll(selector)].map((one) => one.textContent.replaceAll('\u00a0', ' '));
const checks = () => textsOf('[data-check-list] > li');
/** What the Merge section says, in its order. */
const mergeRows = () => textsOf('[data-merge-row]');
const mergeButton = () => screen.queryByRole('button', { name: /^(merge|add to queue)$/i });
const CONTENTS = 'The PR has 5 commitsView changes';

describe('CI/CD page', () => {
  it('says of a failed check what broke, and how many passed', async () => {
    await open({ scenario: 'failed' }, 'CI failed');

    expect(await screen.findByText('5 of 7 required checks · 10 min')).toBeTruthy();
    expect(screen.getByText('a1a1a1a').parentElement?.textContent).toBe(
      'For the newest commit in the PR: a1a1a1a',
    );
    expect(checks()[0]).toContain(
      "AssertionError: expected 'Open' to be 'Merged'PullRequestList.test.tsx:84 · shows a merged pull request",
    );
  });

  it('has the required checks first, each group from what broke', async () => {
    await open({ scenario: 'running' }, 'CI running');
    await screen.findByRole('heading', { name: 'Required checks' });

    expect(textsOf('[data-check-list="required"] > li').slice(0, 4)).toEqual([
      'quality, runningCIrunning for 5 min',
      'test (@nevo/specflow-ui), runningCIrunning for 2 min',
      'verify testsnot started',
      'build, passedCI1 min',
    ]);
    expect(textsOf('[data-check-list="other"] > li')[0]).toMatch(/^test \(tool\/storybook 3\/3\)/);
  });

  it('folds many checks', async () => {
    await open({ scenario: 'many-checks' }, 'CI failed');
    await screen.findByRole('heading', { name: 'Required checks' });
    expect(checks()).toHaveLength(10);

    fireEvent.click(screen.getByRole('button', { name: 'Show 20 more' }));
    expect(textsOf('[data-check-list="required"] > li')).toHaveLength(25);
    expect(screen.getByRole('button', { name: 'Show less' })).toBeTruthy();
  });

  it('shows no result where the host gives none', async () => {
    await open({ scenario: 'no-checks' }, 'Merge');

    expect(document.querySelector('[data-ci-result]')).toBeNull();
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

  it('says before a merge what stays outside', async () => {
    await open({ scenario: 'passed', remote: 'to-push' }, /^The PR leaves out/);

    expect(mergeRows()).toEqual([
      'The PR leaves out 5 commits.Branch',
      'The version on GitHub is ready to merge',
      CONTENTS,
    ]);
    expect(mergeButton()).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Branch' }));
    expect(onOpenBranch).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'View changes' }));
    expect(onOpenChanges).toHaveBeenCalledExactlyOnceWith(82);
  });

  it('says it last where nothing can be merged yet', async () => {
    await open({ scenario: 'review', remote: 'to-push' }, /^The PR leaves out/);
    expect(mergeRows()).toEqual([
      "Can't merge yet: waiting for review1 of 2 approvals",
      CONTENTS,
      'The PR leaves out 5 commits.Branch',
    ]);
    expect(mergeButton()).toBeNull();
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

  it('offers nothing of the branch when the Specification is closed', async () => {
    show(fakeChangeRequestsApi('merged-behind'), undefined, {
      workspace: { hasCheckout: false, closedAt: '2026-12-31T17:27:00.000Z' },
    });
    await screen.findByText(/^Merged today at /);
    await waitFor(() => expect(mergeRows()).toHaveLength(2));

    // The branch and the changes that are left are those of the main folder.
    expect(document.querySelector('[data-next-after-merge]')).toBeNull();
    expect(screen.queryByText(gitOf().branch)).toBeNull();
    expect(screen.queryByRole('button', { name: 'View changes' })).toBeNull();
  });

  it('waits with what is next until it is known whether the work is finished', async () => {
    const answer = Promise.withResolvers<WorkflowActionProjection>();
    show(fakeChangeRequestsApi('merged-behind'), undefined, {
      workspace: { hasCheckout: true },
      actions: () => answer.promise,
    });
    await screen.findByRole('button', { name: 'View changes' });
    expect(document.querySelector('[data-next-after-merge]')).toBeNull();

    answer.resolve({ position: { kind: 'active' } } as WorkflowActionProjection);
    expect(await screen.findByRole('button', { name: 'Update branch' })).toBeTruthy();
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
    show(
      { ...before, list: (...args) => (isFetched ? after : before).list(...args) },
      {
        ...remote,
        fetch,
      },
    );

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
    await open({ scenario: 'hint' }, /of 7 required checks/);
    expect(screen.queryByText(/Only files in specs/)).toBeNull();
  });

  it('keeps the last known state when the host cannot be reached', async () => {
    await open({ scenario: 'unreachable' }, /^Cannot reach GitHub\. Data from/);

    expect(screen.getByText('CI running')).toBeTruthy();
    expect(mergeRows()[0]).toBe('It is not known whether the PR can be merged now');
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeTruthy();
    // How long it runs is not known any more.
    expect(screen.queryByText(/running for/)).toBeNull();
  });

  it('says nothing about the checks until they are read', async () => {
    const api = fakeChangeRequestsApi('failed');
    const answer = Promise.withResolvers<undefined>();
    show({ ...api, details: (...args) => answer.promise.then(() => api.details(...args)) });
    await screen.findByText('CI failed');

    expect(document.querySelector('[data-checks-loading]')).toBeTruthy();
    expect(document.querySelector('[data-progress-representation]')).toBeNull();
    expect(checks()).toEqual([]);
    answer.resolve(undefined);
    expect(await screen.findByRole('button', { name: /specflow-ui/ })).toBeTruthy();
    expect(document.querySelector('[data-checks-loading]')).toBeNull();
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
    expect(screen.getAllByText(/running for/)).not.toHaveLength(0);
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(screen.getByText(/^The data could not be read\. Data from \d/)).toBeTruthy();
    expect(screen.queryByText(/running for/)).toBeNull();
    expect(checks()).not.toHaveLength(0);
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

  it('names the commits on origin that were not pulled, with the way to them', async () => {
    await open({ scenario: 'passed', remote: 'to-pull' }, /new commits on origin/);

    expect(mergeRows()).toEqual([
      '2 new commits on originBranch',
      'The version on GitHub is ready to merge',
      CONTENTS,
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Branch' }));
    expect(onOpenBranch).toHaveBeenCalledOnce();
  });

  it('does not alarm about an optional check that was cancelled', async () => {
    await open({ scenario: 'optional-cancelled' }, 'CI passed');

    expect(await screen.findByText('cancelled')).toBeTruthy();
    expect(document.querySelector('[data-check-list] .text-status-danger')).toBeNull();
  });

  it.each<[ChangeRequestScenario, string]>([
    ['passed', 'PR ready to merge'],
    ['without-ci', 'PR ready to merge'],
    ['ready-queue', 'PR ready to merge'],
    ['none-required', 'GitHub allows the mergeCI is not required.'],
    ['optional-failed', 'GitHub allows the mergeSome optional checks failed.'],
    ['optional-running', 'GitHub allows the mergeOptional checks are still running.'],
    ['check-waiting', 'GitHub allows the mergeNot every check has finished.'],
  ])('starts the merge of %s: %s', async (scenario, line) => {
    await open({ scenario }, /^#82/);

    await waitFor(() => expect(mergeRows()).toEqual([line, CONTENTS]));
    expect(mergeButton()?.textContent).toBe(scenario === 'ready-queue' ? 'Add to queue' : 'Merge');
  });

  it.each<[ChangeRequestScenario, string]>([
    ['running', "Can't merge yet: required CI is running"],
    ['failed', "Can't merge: required CI failed"],
    ['draft', "Can't merge yet: this is a draftMark as ready"],
    [
      'no-merge-right',
      "Can't merge: you don't have permission in SpecFlow. The project owner grants it.",
    ],
    [
      'draft-no-push-right',
      "Can't merge yet: this is a draftYou do not have permission to mark it as ready.",
    ],
    ['review-of-owners', "Can't merge yet: waiting for review"],
    ['changes-requested', "Can't merge: the review requests changesView review"],
    ['conversations', "Can't merge: unresolved conversationsView conversations"],
    ['conflict', "Can't merge: conflict with mainUpdate branch"],
    ['conflict-other-base', "Can't merge: conflict with release/1.4"],
    ['behind', "Can't merge: the branch is behind mainUpdate branch"],
    ['blocked', "Can't merge: GitHub blocks itView"],
    ['checking', 'GitHub is checking whether it can be merged…'],
    ['queued', 'In the merge queuePosition 2'],
    ['auto', 'Auto-merge is onGitHub merges once CI passes.'],
    ['not-permitted', "Can't merge: the account demo-dev has no permission on GitHub"],
    ['stacked', 'Part of a stackMerge it on GitHub.View stack'],
  ])('has no Merge for %s: %s', async (scenario, line) => {
    await open({ scenario }, /^#82/);

    await waitFor(() =>
      expect(mergeRows().map((row) => row.replace(/\(opens.*?\)$/, ''))).toEqual([line, CONTENTS]),
    );
    expect(mergeButton()).toBeNull();
  });

  it.each<ChangeRequestScenario>(['no-merge-right', 'draft-no-push-right'])(
    'does not name a missing right when the Specification is being closed (%s)',
    async (scenario) => {
      const api = fakeChangeRequestsApi(scenario);
      show({
        ...api,
        list: async (...args) => {
          const list = await api.list(...args);

          return list.status === 'available'
            ? { ...list, can: { push: false, merge: false, withheld: 'closing' } }
            : list;
        },
      });
      await screen.findByText(/The specification is being closed/);

      expect(document.body.textContent).not.toMatch(/permission/);
      expect(mergeButton()).toBeNull();
    },
  );

  it('starts with the conflict of several reasons, and offers one update', async () => {
    await open({ scenario: 'all-reasons' }, /^Can't merge/);
    // How the update stands is read for the conflict.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Update branch' })).toHaveProperty(
        'disabled',
        false,
      ),
    );

    expect(mergeRows()).toEqual([
      "Can't merge: conflict with mainUpdate branch",
      'DraftMark as ready',
      'Changes requestedView review',
      'The branch is behind main',
      'Waiting for review1 of 2 approvals',
      '2 unresolved conversationsView conversations',
      CONTENTS,
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Update branch' }));
    expect(onUpdateBranch).toHaveBeenCalledOnce();
  });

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

  it('says that there is none, in the words of the host', async () => {
    await open({ scenario: 'none' }, 'No pull requests');
    cleanup();
    await open({ scenario: 'gitlab-none' }, 'No merge requests');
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
