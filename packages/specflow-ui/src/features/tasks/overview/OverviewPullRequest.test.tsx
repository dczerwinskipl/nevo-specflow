// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { SpecificationClosing } from '@nevo/specflow-contracts/specs';
import { ApiError } from '../../../api';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { changeRequestAnswers } from '../../git/change-requests/changeRequestAnswers.stories-support';
import { fakeChangeRequestsApi } from '../../git/change-requests/changeRequests.stories-support';
import { forgetMerge, startMerge } from '../../git/change-requests/merge/mergeRun';
import {
  CLOSING_CLOCK,
  closings,
  refusedAs,
  type ClosingScenario,
} from '../../git/next-action/closing.stories-support';
import type { ChangeRequestsApi } from '../../git/read-model';
import { HOOK_REFUSAL, remoteRefusal } from '../../git/remote/remote.stories-support';
import { createReadHold } from '../../git/readHold.stories-support';
import { CLOSING_REFRESH_MS } from '../../specs/read-model';
import { SPEC } from '../execution/projections.stories-support';
import { TASK, taskProjection, taskResponse } from '../pages/ProjectTaskAuthoring.stories-support';
import { controlCenterProjection } from './controlCenter.stories-support';
import {
  RoutedSpecificationApp,
  type ControlCenterSource,
} from './ControlCenterApp.stories-support';
import {
  overviewPullRequestSource,
  type OverviewPullRequestProps,
} from './OverviewPullRequest.stories-support';

beforeEach(stubLayoutApis);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

type List = ChangeRequestsApi['list'];

function show(
  props: OverviewPullRequestProps,
  change: Partial<ControlCenterSource> = {},
  path?: string,
) {
  const source = { ...overviewPullRequestSource(props), ...change };
  const api = source.changeRequests!;
  const list = vi.fn<List>((...args) => api.list(...args));
  render(
    <RoutedSpecificationApp
      source={{ ...source, changeRequests: { ...api, list } }}
      {...(path ? { path } : {})}
    />,
  );

  return { list };
}

/** `read` answers only when the test says so. */
function held<Input extends readonly unknown[], Answer>(
  read: (...input: Input) => Promise<Answer>,
) {
  let release: (() => void) | undefined;

  return {
    read: async (...input: Input) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });

      return read(...input);
    },
    answer: () => act(() => release?.()),
  };
}

const now = () => document.querySelector<HTMLElement>('[data-workflow-now]')!;
const repository = () => document.querySelector<HTMLElement>('[data-git-repository]')!;
const linkIn = (section: HTMLElement) =>
  within(section).queryByRole<HTMLAnchorElement>('link', { name: /#\d+ · / });
/** What Now says to do: `line > page | button`, the blue button with a `*`. */
const next = () => {
  const line = now().querySelector<HTMLElement>('[data-next-line]');
  const href =
    line?.closest('a')?.getAttribute('href') ?? line?.querySelector('a')?.getAttribute('href');
  const page = href ? ` > ${/(repository|ci)\?/.exec(href)?.[1] ?? 'host'}` : '';
  const buttons = [...now().querySelectorAll('[data-slot="workflow-actions"] button')].map(
    (one) => `${one.className.includes('bg-action-primary') ? '*' : ''}${one.textContent}`,
  );

  return [line ? `${line.textContent}${page}`.replaceAll('\u00a0', ' ') : '', ...buttons];
};

const CREATE = ['7 commits are not in main > repository', '*Create pull request'];
const REBASE = ['Rebase in progress > repository', '*Open branch'];

describe('the pull request on the Overview', () => {
  it('is only in the Branch block while Tasks are open', async () => {
    show({ phase: 'working', pullRequest: 'running' });

    const link = await screen.findByRole('link', { name: '#82 · CI running' });
    expect(repository().contains(link)).toBe(true);
    expect(link.getAttribute('href')).toMatch(/\/ci\?collection=current&number=82$/);
    expect(linkIn(now())).toBeNull();
  });

  // Every rule and its order: `nextAction.test.ts`.
  it.each<[string, Omit<OverviewPullRequestProps, 'phase'>, string[]]>([
    ['CI runs', { pullRequest: 'running' }, ['Pull request #82 · CI running > ci', '*Open CI/CD']],
    [
      'ready to merge',
      { pullRequest: 'passed' },
      ['Pull request #82 · Ready to merge > ci', '*Merge'],
    ],
    [
      'a draft',
      { pullRequest: 'draft' },
      ['Pull request #82 · Draft, CI passed > ci', '*Mark as ready'],
    ],
    [
      'commits that were not pushed',
      { pullRequest: 'passed', checkout: 'unpushed' },
      ['Pull request #82 leaves out 20 commits > repository', '*Push'],
    ],
    // An old result is not repeated as if it were current.
    [
      'the host does not answer',
      { pullRequest: 'unreachable' },
      ['GitHub does not answer > ci', '*Check again'],
    ],
    ['nothing proposed yet', { pullRequest: 'first-available' }, CREATE],
    [
      'main has the merge, the branch does not',
      { pullRequest: 'update-first' },
      ['7 commits are not in main > repository', '*Update branch'],
    ],
    [
      'merged',
      { pullRequest: 'merged' },
      ['Pull request #80 · Merged yesterday > ci', '*Close specification'],
    ],
    [
      'everything is in main another way',
      { pullRequest: 'running', inMain: true },
      ['All of the work is already in main > ci', '*Close specification'],
    ],
    [
      'uncommitted files',
      { pullRequest: 'passed', checkout: 'uncommitted' },
      ['2 uncommitted files > repository', '*Commit'],
    ],
    [
      'an agent works',
      { pullRequest: 'passed', checkout: 'agent-working' },
      ['An agent is working > repository'],
    ],
    ['a Git operation', { pullRequest: 'running', operation: 'rebase' }, REBASE],
    [
      'a Close that merges here',
      { pullRequest: 'none', checkout: 'closes-here' },
      ['', '*Close specification'],
    ],
    [
      'an accepted Close',
      { pullRequest: 'merged', closing: 'ci-running' },
      ['PR #83 with the archive is waiting for CI > host'],
    ],
    [
      'an accepted Close that stopped',
      { pullRequest: 'merged', closing: 'ci-failed' },
      ['PR #83 with the archive: CI failed', '*Open PR #83'],
    ],
  ])('has one next action in Now: %s', async (_, props, expected) => {
    show({ phase: 'closing', ...props });

    await waitFor(() => expect(next()).toEqual(expected));
  });

  it.each(['none', 'cancelled'] as const)('has the same one without Tasks: %s', async (tasks) => {
    show({ phase: 'closing', pullRequest: 'first-available', tasks });

    await waitFor(() => expect(next()).toEqual(CREATE));
  });

  it.each(['first-available', 'running'] as const)(
    'has none while the workflow has a next step: %s',
    async (pullRequest) => {
      const { list } = show(
        { phase: 'closing', pullRequest },
        { projection: () => controlCenterProjection('waiting') },
      );

      await waitFor(() => expect(list).toHaveBeenCalled());
      await screen.findByRole('link', { name: /^#8\d · |Create pull request/ });
      expect(now().querySelector('[data-next-line], [data-next-waits]')).toBeNull();
    },
  );

  it('holds the place of the line and the button until the first answers', async () => {
    const source = overviewPullRequestSource({ phase: 'closing', pullRequest: 'first-available' });
    const { read, answer } = held((...args: Parameters<List>) =>
      source.changeRequests!.list(...args),
    );
    show(
      { phase: 'closing', pullRequest: 'first-available' },
      { changeRequests: { ...source.changeRequests!, list: read } },
    );

    await waitFor(() => expect(now().querySelector('[data-next-waits]')).not.toBeNull());
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(next().slice(1)).toEqual([]);
    answer();
    await waitFor(() => expect(next()).toEqual(CREATE));
  });

  it('names a Git operation before the host answers', async () => {
    show({ phase: 'closing', pullRequest: 'reading', operation: 'rebase' });

    await waitFor(() => expect(next()).toEqual(REBASE));
  });

  it('does not offer Close when the pull requests cannot be read', async () => {
    const source = overviewPullRequestSource({ phase: 'closing', pullRequest: 'first-available' });
    const list = vi
      .fn<List>((...args) => source.changeRequests!.list(...args))
      .mockRejectedValueOnce(new Error('offline'));
    show(
      { phase: 'closing', pullRequest: 'first-available' },
      { changeRequests: { ...source.changeRequests!, list } },
    );

    await waitFor(() =>
      expect(next()).toEqual(["Couldn't read the state of the branch", '*Check again']),
    );
    fireEvent.click(within(now()).getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(next()).toEqual(CREATE));
  });

  it('never shows Close between the end of a rebase and the new list', async () => {
    let world = overviewPullRequestSource({
      phase: 'closing',
      pullRequest: 'none',
      operation: 'rebase',
    });
    const { git, changeRequests } = world;
    const host: { wait?: Promise<void> } = {};
    show(
      { phase: 'closing', pullRequest: 'none', operation: 'rebase' },
      {
        git: { ...git!, state: (...args) => world.git!.state(...args) },
        changeRequests: {
          ...changeRequests!,
          list: async (...args) => {
            await host.wait;

            return world.changeRequests!.list(...args);
          },
        },
      },
    );
    await waitFor(() => expect(next()).toEqual(REBASE));
    const seen = new Set<string>();
    const observer = new MutationObserver(() => now() && seen.add(next().slice(1).join()));
    observer.observe(document.body, { subtree: true, childList: true, attributes: true });
    onTestFinished(() => observer.disconnect());
    let answer: (() => void) | undefined;
    host.wait = new Promise((resolve) => {
      answer = resolve;
    });

    world = overviewPullRequestSource({ phase: 'closing', pullRequest: 'first-available' });
    fireEvent.blur(window);
    fireEvent.focus(window);
    await waitFor(() => expect(next()).not.toEqual(REBASE));
    act(() => answer?.());
    await waitFor(() => expect(next()).toEqual(CREATE));
    expect([...seen].filter((one) => one.includes('Close'))).toEqual([]);
  });

  it('keeps the action while the list is read again after a failed read', async () => {
    vi.useFakeTimers();
    const source = overviewPullRequestSource({ phase: 'closing', pullRequest: 'merged' });
    const list = vi
      .fn<List>(() => new Promise(() => undefined))
      .mockImplementationOnce((...args) => source.changeRequests!.list(...args))
      .mockRejectedValueOnce(new Error('offline'));
    show(
      { phase: 'closing', pullRequest: 'merged' },
      { changeRequests: { ...source.changeRequests!, list } },
    );
    const comeBack = async () => {
      await act(() => vi.advanceTimersByTimeAsync(20_000));
      fireEvent.blur(window);
      fireEvent.focus(window);
      await act(() => vi.advanceTimersByTimeAsync(100));
    };

    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(next()[1]).toBe('*Close specification');
    await comeBack();
    expect(list).toHaveBeenCalledTimes(2);
    await comeBack();
    expect(list).toHaveBeenCalledTimes(3);
    expect(next()[1]).toBe('*Close specification');
  });

  it('opens the dialog of a new one on the Branch page', async () => {
    show({ phase: 'closing', pullRequest: 'first-available' });
    fireEvent.click(await screen.findByRole('button', { name: 'Create pull request' }));

    expect(await screen.findByRole('dialog', { name: /pull request/i })).toBeTruthy();
  });

  it('opens the dialog of the merge on the CI/CD page, once', async () => {
    show({ phase: 'closing', pullRequest: 'passed' });
    fireEvent.click(await screen.findByRole('button', { name: 'Merge' }));

    const dialog = await screen.findByRole('dialog', { name: /merge/i });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each([
    ['update-first', '7 commits are not in mainUpdate branch'],
    // Close is on the Overview: this only leads there.
    ['merged-now', 'Next step: Close specification'],
  ] as const)('is the same after a merge on the CI/CD page: %s', async (pullRequest, expected) => {
    if (pullRequest === 'merged-now') {
      vi.setSystemTime(new Date(Date.parse(CLOSING_CLOCK) + 3 * 24 * 60 * 60_000));
    }

    const source = overviewPullRequestSource({ phase: 'closing', pullRequest });
    const comparison = vi.spyOn(source.branchUpdate!, 'comparison');
    render(
      <RoutedSpecificationApp source={source} path="/specs/sso/ci?collection=current&number=82" />,
    );

    const line = () => document.querySelector('[data-next-after-merge]');
    await waitFor(() => expect(comparison).toHaveBeenCalled());
    await screen.findByRole('heading', { name: 'Merge', description: /^Merged / });
    await waitFor(() => expect(line()?.textContent?.replaceAll('\u00a0', ' ')).toBe(expected));
  });

  it('looks again after a merge that nobody confirmed, and does not send it again', async () => {
    const host = fakeChangeRequestsApi('passed', [], changeRequestAnswers['merge-not-confirmed']);
    const merge = vi.fn<ChangeRequestsApi['merge']>((...args) => host.merge(...args));
    const api = { ...host, merge };
    onTestFinished(() => act(() => forgetMerge(SPEC, 82)));
    await startMerge({
      api,
      queryClient: new QueryClient(),
      ref: SPEC,
      number: 82,
      request: { headCommit: 'a1'.repeat(20), base: 'main', via: 'merge', method: 'rebase' },
    });
    const { list } = show({ phase: 'closing', pullRequest: 'passed' }, { changeRequests: api });

    const said = ['Pull request #82 · GitHub did not confirm the merge > ci', '*Check again'];
    await waitFor(() => expect(next()).toEqual(said));
    const before = list.mock.calls.length;
    fireEvent.click(within(now()).getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(list.mock.calls.length).toBeGreaterThan(before));
    expect(merge).toHaveBeenCalledOnce();
  });

  it('pushes from Now', async () => {
    show({ phase: 'closing', pullRequest: 'passed', checkout: 'unpushed' });
    fireEvent.click(await screen.findByRole('button', { name: 'Push' }));

    await waitFor(() =>
      expect(next()).toEqual(['Pull request #82 · Ready to merge > ci', '*Merge']),
    );
  });

  it('ends a draft from Now once, also while the pull request is read again', async () => {
    const pulls = fakeChangeRequestsApi('draft', undefined, changeRequestAnswers.ready);
    const markReady = vi.fn<ChangeRequestsApi['markReady']>((...args) => pulls.markReady(...args));
    const hold = createReadHold();
    show(
      { phase: 'closing', pullRequest: 'draft' },
      { changeRequests: hold.over('pulls', { ...pulls, markReady }) },
    );
    const mark = () => within(now()).queryByRole('button', { name: 'Mark as ready' });
    await waitFor(() => expect(mark()).toHaveProperty('disabled', false));
    fireEvent.click(mark()!);
    await waitFor(() => expect(markReady).toHaveResolved());
    for (let turn = 0; turn < 3; turn += 1) {
      await act(() => new Promise((next) => setTimeout(next)));
      expect(mark()).toHaveProperty('disabled', true);
      fireEvent.click(mark()!);
    }

    await act(() => Promise.resolve(hold.release()));
    await waitFor(() => expect(mark()).toBeNull());
    expect(markReady).toHaveBeenCalledTimes(1);
  });

  // That it is read only once: `useChangeRequests.test.tsx`.
  it.each([
    ['Now', undefined],
    ['Branch', 'repository'],
    ['CI/CD', 'ci'],
  ] as const)(
    'learns of a closing from the list that comes after a refused draft: %s',
    async (_, page) => {
      const props = { phase: 'closing', pullRequest: 'draft', ...(page ? { page } : {}) } as const;
      const before = overviewPullRequestSource(props);
      const after = overviewPullRequestSource({ ...props, closing: 'ci-running' });
      const pulls = before.changeRequests!;
      let isClosing = false;
      const workspace = () => (isClosing ? after : before).workspace();
      show(
        props,
        {
          workspace,
          changeRequests: {
            ...pulls,
            list: async (...args) => {
              const read = await pulls.list(...args);

              return isClosing && read.status === 'available'
                ? { ...read, can: { push: false, merge: false, withheld: 'closing' } }
                : read;
            },
            markReady: () => {
              isClosing = true;

              return Promise.reject(new Error('Refused'));
            },
          },
        },
        page && `/specs/${SPEC}/${page}`,
      );
      const mark = await screen.findByRole('button', { name: 'Mark as ready' });
      await waitFor(() => expect(mark).toHaveProperty('disabled', false));
      fireEvent.click(mark);

      expect((await screen.findAllByText(/PR #83 with the archive/)).length).toBeGreaterThan(0);
    },
  );

  it('says why a push was refused, also while the list is slow', async () => {
    const props = {
      phase: 'closing',
      pullRequest: 'passed',
      checkout: 'unpushed',
    } as const;
    const source = overviewPullRequestSource(props);
    const push = vi.fn(() => Promise.reject(remoteRefusal(HOOK_REFUSAL)));
    const list = vi
      .fn<List>(() => new Promise(() => undefined))
      .mockImplementationOnce((...args) => source.changeRequests!.list(...args));
    show(props, {
      branchRemote: { ...source.branchRemote!, push },
      changeRequests: { ...source.changeRequests!, list },
    });
    const line = 'Pull request #82 leaves out 20 commits > repository';
    fireEvent.click(await screen.findByRole('button', { name: 'Push' }));

    await waitFor(() => expect(now().textContent).toContain('hook'));
    expect(next()[0]).toBe(line);
    // Nothing starts from what was read before.
    expect(within(now()).getByRole<HTMLButtonElement>('button', { name: 'Push' }).disabled).toBe(
      true,
    );
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('does not offer Close for a commit that nobody compared', async () => {
    const props = { phase: 'closing', pullRequest: 'merged' } as const;
    const source = overviewPullRequestSource(props);
    const state = await source.git!.state('sso', new AbortController().signal);
    show(props, {
      git: { ...source.git!, state: () => Promise.resolve({ ...state, head: 'e'.repeat(40) }) },
    });

    await waitFor(() => expect(next()[0]).toBe("Couldn't read the state of the branch"));
    expect(next()).not.toContain('*Close specification');
  });

  it('does not say in the Branch block that all is in order before a push', async () => {
    show({ phase: 'closing', pullRequest: 'passed', checkout: 'unpushed' });

    await waitFor(() => expect(repository().textContent).toMatch(/20\s+unpushed commits/));
    expect(repository().textContent).not.toContain('Everything is committed');
    // Ready is what the host says of the commits it has.
    expect(linkIn(repository())?.textContent).toBe('#82 · CI passed');
  });

  it.each(['closing', 'working'] as const)(
    'calls it ready in the Branch block only when it has everything of here: %s',
    async (phase) => {
      const ready = '#82 · Ready to merge';
      const there = '#82 · The version on GitHub is ready to merge';
      const link = () => linkIn(repository())?.textContent;
      const props = { phase, pullRequest: 'passed' } as const;
      show(props);
      await waitFor(() => expect(link()).toBe(ready));
      cleanup();

      show({ ...props, checkout: 'uncommitted' });
      await waitFor(() => expect(link()).toBe(there));
      cleanup();

      // Somebody else pushed a commit that is not here yet.
      const { branchRemote } = overviewPullRequestSource(props);
      const state = async (...args: Parameters<NonNullable<typeof branchRemote>['state']>) => {
        const read = await branchRemote!.state(...args);

        return read.remote && read.branch
          ? {
              ...read,
              branch: {
                ...read.branch,
                head: 'e'.repeat(40),
                state: 'to-pull' as const,
                incoming: { total: 1, commits: [] },
              },
            }
          : read;
      };

      show(props, { branchRemote: { ...branchRemote!, state } });
      await waitFor(() => expect(link()).toBe(there));
    },
  );

  it('leaves the main Commit to Now', async () => {
    show({ phase: 'closing', pullRequest: 'passed', checkout: 'uncommitted' });

    await waitFor(() => expect(next()[1]).toBe('*Commit'));
    const button = within(repository()).getByRole('button', { name: /^Commit/ });
    expect(button.className).not.toContain('bg-action-primary');
  });

  it.each(['none', 'no-host'] as const)('takes no place without one: %s', async (pullRequest) => {
    const { list } = show({ phase: 'closing', pullRequest });

    await waitFor(() => expect(repository()).toBeTruthy());
    await waitFor(() => expect(list).toHaveBeenCalledOnce());
    await waitFor(() => expect(repository().querySelectorAll('dt')).toHaveLength(2));
    expect(linkIn(now())).toBeNull();
  });

  it('is read once for both places, also while checks run', async () => {
    vi.useFakeTimers();
    const { list } = show({ phase: 'closing', pullRequest: 'running' });

    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(linkIn(now())).toBeTruthy();
    expect(list).toHaveBeenCalledOnce();
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(list).toHaveBeenCalledTimes(5);
  });
});

describe('the same next action on the Branch page', () => {
  const showBranch = (
    props: Omit<OverviewPullRequestProps, 'phase'>,
    phase: 'closing' | 'working',
  ) => show({ phase, ...props }, {}, `/specs/${SPEC}/repository`);
  const pulls = () => document.querySelector<HTMLElement>('[data-repository-section="pulls"]')!;

  it('is the Close where everything is in main, whatever the open pull request waits for', async () => {
    showBranch({ pullRequest: 'running', inMain: true }, 'closing');

    const step = await screen.findByRole('button', { name: 'Next step: Close specification' });
    expect(within(pulls()).getByText('All of the work is already in main')).toBeTruthy();
    expect(pulls().querySelector('[data-section-action]')).toBeNull();
    // The state of the branch does not say it again.
    expect(screen.queryByText(/changes are in main|no changes/i)).toBeNull();
    fireEvent.click(step);
    await waitFor(() => expect(next()[1]).toBe('*Close specification'));
  });

  it('is the Close after the merge, and not an update of the branch', async () => {
    const merged = { pullRequest: 'merged-behind' } as const;
    showBranch(merged, 'working');
    expect(await screen.findByRole('button', { name: 'Update branch' })).toBeTruthy();
    cleanup();

    showBranch(merged, 'closing');
    const step = await screen.findByRole('button', { name: 'Next step: Close specification' });
    expect(step.closest('[data-repository-section="state"]')!.textContent).toMatch(/in main/);
    expect(screen.queryByRole('button', { name: 'Update branch' })).toBeNull();
    expect(screen.queryByText(/new commit/)).toBeNull();
    fireEvent.click(step);
    await waitFor(() => expect(next()[1]).toBe('*Close specification'));
  });

  it('is only to look at the Close while it goes on', async () => {
    showBranch({ pullRequest: 'merged-behind', closing: 'ci-running' }, 'closing');

    const overview = await screen.findByRole('button', { name: 'Open Overview' });
    expect(overview.closest('[data-page-cause]')!.textContent).toBe(
      'Closing the specification PR #83 with the archive is waiting for CI. Open Overview',
    );
    expect(screen.queryByRole('button', { name: /^(Update branch|Next step)/ })).toBeNull();
    // What the pull request brought can still be read.
    expect(await screen.findByRole('button', { name: /^#82/ })).toBeTruthy();
    fireEvent.click(overview);
    await waitFor(() => expect(next()[0]).toContain('waiting for CI'));
  });

  it.each(['repository', 'ci'])(
    'offers no merge of the open pull request while the Close goes on: %s',
    async (view) => {
      const name = /^Merge/;
      const props = { phase: 'closing', pullRequest: 'passed', inMain: true } as const;
      show(props, {}, `/specs/${SPEC}/${view}`);
      expect(await screen.findByRole('button', { name })).toBeTruthy();
      cleanup();

      show({ ...props, closing: 'ci-running' }, {}, `/specs/${SPEC}/${view}`);
      await screen.findByText('CI passed');
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(screen.queryByRole('button', { name })).toBeNull();
    },
  );

  it.each(['passed', 'draft'] as const)(
    'says on the CI/CD page why nothing can be merged: %s',
    async (pullRequest) => {
      const props = { phase: 'closing', pullRequest, inMain: true, closing: 'ci-failed' } as const;
      show(props, {}, `/specs/${SPEC}/ci`);

      // The words and the colour of Now.
      const line = await screen.findByText('PR #83 with the archive: CI failed');
      expect(line.closest('[data-closing-line="failed"]')!.textContent).toMatch(
        /^Closing the specification/,
      );
      expect(await screen.findByRole('button', { name: 'Open Overview' })).toBeTruthy();
      expect(screen.queryByText(/permission/)).toBeNull();
      expect(screen.queryByRole('button', { name: /^(Merge|Mark)/ })).toBeNull();
    },
  );

  it('says that the Close stopped, and leads to what it waits for', async () => {
    showBranch({ pullRequest: 'merged-behind', closing: 'ci-failed' }, 'closing');

    const overview = await screen.findByRole('button', { name: 'Open Overview' });
    const cause = overview.closest('[data-page-cause]')!;
    expect(cause.textContent).toBe(
      'Closing the specification PR #83 with the archive: CI failed. Open Overview',
    );
    expect(cause.getAttribute('data-page-cause')).toBe('closing-failed');
    fireEvent.click(overview);
    await waitFor(() => expect(next()[0]).toContain('CI failed'));
  });

  it('says that the open pull request brings nothing where its changes would be', async () => {
    const props = { phase: 'closing', pullRequest: 'running', inMain: true } as const;
    show(props, {}, `/specs/${SPEC}/repository?show=pull&item=82`);

    const text = await screen.findByText('See the changes of this PR on its page.');
    expect(text.parentElement!.textContent).toContain('All of the work is already in main');
    expect(screen.getByRole('link', { name: 'Open PR' })).toBeTruthy();
  });

  it('leaves its own state to a pull request into another branch', async () => {
    showBranch({ pullRequest: 'conflict-other-base', inMain: true }, 'closing');

    await waitFor(() => expect(pulls().textContent).toContain('conflict with release/1.4'));
    expect(pulls().textContent).not.toContain('already in main');
    // So the state of the branch says it.
    expect(screen.getByText(/^(All changes are in main|The branch changes no files)/)).toBeTruthy();
  });

  it('names no Close while the work goes on', async () => {
    showBranch({ pullRequest: 'running', inMain: true }, 'working');

    await screen.findByText('All of the work is already in main');
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(screen.queryByRole('button', { name: /^Next step/ })).toBeNull();
  });
});

describe('a Close through a pull request, on the Overview', () => {
  const said = (element: HTMLElement) => element.textContent?.replaceAll('\u00a0', ' ');
  const openDialog = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Close specification' }));

    return screen.findByRole('dialog');
  };

  const ALONE = 'You can dismiss this dialog. The closing goes on in the background.';

  it.each([
    ['ci-silent', 'has no CI results', 'triangle-alert'],
    ['merge-by-hand', 'PR #83', 'triangle-alert'],
    ['ci-failed', 'CI failed', 'circle-alert'],
  ] as const)(
    'does not say in the dialog that it goes on alone once it stopped: %s',
    async (closing, why, icon) => {
      const props = { phase: 'closing', pullRequest: 'merged-now' } as const;
      const { closes } = overviewPullRequestSource(props);
      const stopped = closings[closing]();
      const close = () =>
        Promise.resolve({
          operationId: stopped.operationId,
          specId: SPEC,
          kind: 'specification-close' as const,
          status: 'in-progress' as const,
          closing: stopped,
        });
      show(props, { closes: { ...closes, close } });
      const dialog = await openDialog();
      fireEvent.click(await within(dialog).findByRole('button', { name: 'Close specification' }));

      await waitFor(() => expect(said(dialog)).toContain(why));
      expect(said(dialog)).not.toContain(ALONE);
      // In red only where something went wrong.
      expect(dialog.querySelector(`[data-closing-line] .lucide-${icon}`)).toBeTruthy();
    },
  );

  it('announces in the dialog how far it got, in one live region', async () => {
    const props = { phase: 'closing', pullRequest: 'merged-now' } as const;
    let answer: (result: never) => void = () => undefined;
    const close = () => new Promise<never>((resolve) => (answer = resolve));
    show(props, { closes: { ...overviewPullRequestSource(props).closes, close } });
    const dialog = await openDialog();
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Close specification' }));
    await waitFor(() => expect(said(dialog)).toContain('PR with the archive'));
    const region = dialog.querySelector<HTMLElement>('[aria-live="polite"]')!;

    const closing = closings['ci-running']();
    const { operationId } = closing;
    act(() => answer({ operationId, specId: SPEC, status: 'in-progress', closing } as never));
    await waitFor(() => expect(said(region)).toContain('is waiting for CI'));
    expect(said(region)).toContain(ALONE);
    expect(region.isConnected).toBe(true);
  });

  it('is confirmed for what is merged, then followed in the dialog and in Now', async () => {
    const props = { phase: 'closing', pullRequest: 'merged-now', close: 'accepted' } as const;
    const source = overviewPullRequestSource(props);
    const close = vi.fn(source.closes!.close);
    show(props, { workspace: source.workspace, closes: { ...source.closes, close } });
    const dialog = await openDialog();

    await waitFor(() => expect(said(dialog)).toContain('PR #82 is merged'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close specification' }));
    await waitFor(() =>
      expect(said(dialog)).toContain('PR #83 with the archive is waiting for CI'),
    );
    expect(said(dialog)).toContain(ALONE);
    // Now follows behind the dialog.
    await waitFor(() =>
      expect(next()).toEqual(['PR #83 with the archive is waiting for CI > host']),
    );
    expect(within(dialog).getByRole('button', { name: 'Dismiss' })).toBeTruthy();
    expect(close).toHaveBeenCalledOnce();
  });

  it('shows the parts of the Close from the confirmation on, and what refused it', async () => {
    const props = { phase: 'closing', pullRequest: 'merged-now' } as const;
    let refuse: (reason: unknown) => void = () => undefined;
    const close = () => new Promise<never>((_resolve, reject) => (refuse = reject));
    show(props, { closes: { ...overviewPullRequestSource(props).closes, close } });
    const dialog = await openDialog();
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Close specification' }));

    expect(await screen.findByRole('dialog', { name: 'Closing the specification' })).toBe(dialog);
    expect(within(dialog).getByRole('img', { name: /^Step 1 of 5/ })).toBeTruthy();
    expect(said(dialog)).toContain('PR with the archive');
    expect(said(dialog)).not.toContain('PR #82 is merged');
    expect(said(dialog)).not.toContain(ALONE);
    const dismiss = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Dismiss' });
    expect(dismiss.disabled).toBe(true);
    // A refusal would have nowhere to be said.
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBe(dialog);

    act(() => refuse(refusedAs({ reason: 'host-silent', branch: 'main' })));
    expect(await screen.findByRole('dialog', { name: 'Close specification' })).toBe(dialog);
    expect(within(dialog).queryByRole('img', { name: /^Step/ })).toBeNull();
  });

  it('closes the open pull request of work that is in main, and says so before', async () => {
    show({ phase: 'closing', pullRequest: 'running', inMain: true });
    const dialog = await openDialog();

    await waitFor(() => expect(said(dialog)).toContain('PR #82 will be closed'));
    expect(said(dialog)).toContain('All of the work is already in main');
    expect(within(dialog).getByRole('link', { name: 'Open PR, #82' }).getAttribute('href')).toMatch(
      /\/pull\/82$/,
    );
  });

  it.each([
    ['new-commits', 'PR #82 stays open: it has new commits', 'Open, it has new commits'],
    ['not-closed', 'PR #82 is not confirmed as closed', 'Not confirmed as closed'],
  ] as const)('says how it left the pull request: %s', async (outcome, text, inDetails) => {
    const props = { phase: 'closing', pullRequest: 'running', inMain: true, outcome } as const;
    show({ ...props, close: 'done' });
    const dialog = await openDialog();
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Close specification' }));
    await waitFor(() => expect(said(dialog)).toContain(text));
    cleanup();

    show({ ...props, archived: true });
    expect(await screen.findByText(inDetails)).toBeTruthy();
    cleanup();

    // It ended on the host since.
    const { list } = show({ ...props, pullRequest: 'merged-now', archived: true });
    await waitFor(() => expect(list).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText(inDetails)).toBeNull());
  });

  it('says in Details that it closed the pull request, until somebody opens it again', async () => {
    const props = {
      phase: 'closing',
      pullRequest: 'running',
      archived: true,
      outcome: 'closed',
    } as const;
    show(props);
    const link = await screen.findByRole('link', { name: '#82, Work PR' });
    expect(link.getAttribute('href')).toMatch(/\/pull\/82$/);
    expect(link.closest('[data-work-request]')?.textContent).toMatch(/Closed$/);
    cleanup();

    const { list } = show(props, { changeRequests: fakeChangeRequestsApi('running') });
    await waitFor(() => expect(list).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole('link', { name: '#82, Work PR' })).toBeNull());
  });

  it('says in the dialog that it is closed once the archive arrived, and what is still done', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const props = { phase: 'closing', pullRequest: 'merged-now', close: 'done' } as const;
    const source = overviewPullRequestSource(props);
    let read = source.workspace;
    show(props, { ...source, workspace: () => read() });
    const dialog = await openDialog();
    const icon = (selector: string) => dialog.querySelector(`[aria-live] ${selector}`);
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Close specification' }));

    expect(await screen.findByRole('dialog', { name: 'The Specification is closed' })).toBeTruthy();
    expect(said(dialog)).toContain('The archive is in main');
    expect(said(dialog)).not.toContain('Closing the specification');
    expect(said(dialog)).toContain('Removing the worktree');
    expect(icon('.animate-spin')).toBeTruthy();
    expect(icon('.text-status-success')).toBeNull();

    read = async () => {
      const { closing: _closing, ...closed } = await source.workspace();

      return { ...closed, closedAt: closings.worktree().closedAt! };
    };

    await act(() => vi.advanceTimersByTimeAsync(CLOSING_REFRESH_MS));
    await waitFor(() => expect(said(dialog)).not.toContain('Removing the worktree'));
    expect(said(dialog)).toContain('The archive is in main');
    expect(icon('.animate-spin')).toBeNull();
    expect(icon('.text-status-success')).toBeTruthy();
  });

  it.each<[string, Partial<SpecificationClosing>, string]>([
    [
      'the local main is behind',
      closings['main-behind'](),
      'The local copy of main has 2 unpushed',
    ],
    [
      'the looks end in an error',
      { failedAt: '2026-12-30T21:14:00.000Z' },
      'An error stopped the closing',
    ],
  ])('is no success in the dialog while %s', async (_name, change, text) => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const props = { phase: 'closing', pullRequest: 'merged-now', close: 'done' } as const;
    const source = overviewPullRequestSource(props);
    let read = source.workspace;
    show(props, { ...source, workspace: () => read() });
    const dialog = await openDialog();
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Close specification' }));
    await waitFor(() => expect(said(dialog)).toContain('Removing the worktree'));

    read = async () => ({
      ...(await source.workspace()),
      closing: { ...closings.worktree(), ...change },
    });
    await act(() => vi.advanceTimersByTimeAsync(CLOSING_REFRESH_MS));
    await waitFor(() => expect(said(dialog)).toContain(text));
    expect(said(dialog)).toContain('The archive is in main');
    expect(dialog.querySelector('[aria-live] .text-status-attention')).toBeTruthy();
    expect(dialog.querySelector('[aria-live] .text-status-success')).toBeNull();
  });

  it('ends in the dialog as on the page when a program holds the worktree', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const props = { phase: 'closing', pullRequest: 'merged-now', close: 'done' } as const;
    const source = overviewPullRequestSource(props);
    let read = source.workspace;
    let operation = {};
    show(props, {
      ...source,
      workspace: () => read(),
      closes: { ...source.closes, pendingClose: () => Promise.resolve({ operation } as never) },
    });
    const dialog = await openDialog();
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Close specification' }));
    await waitFor(() => expect(said(dialog)).toContain('The archive is in main'));
    await waitFor(() => expect(next()[0]).toBe('Removing the worktree'));
    expect(now().querySelector('.animate-spin')).toBeTruthy();

    const closing = closings['worktree-in-use']();
    operation = {
      operationId: closing.operationId,
      specId: SPEC,
      kind: 'specification-close',
      status: 'cleanup-pending',
      cleanup: { reason: 'files-in-use', worktree: 'nevo-1' },
      closing,
    };
    read = overviewPullRequestSource({ ...props, closing: 'worktree-in-use' }).workspace;
    await act(() => vi.advanceTimersByTimeAsync(CLOSING_REFRESH_MS));

    const held = 'Another program is using the worktree';
    await waitFor(() => expect(next()).toEqual([held]));
    expect(now().querySelector('.animate-spin')).toBeNull();
    expect(await within(dialog).findByRole('button', { name: 'Try removing again' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Keep the worktree' })).toBeTruthy();
    expect(said(dialog)).toContain(held);

    // Closed, the page of the archive says it at once.
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(await screen.findByRole('heading', { name: held })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try removing again' })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('names in a refused dialog what Now would do', async () => {
    show({ phase: 'closing', pullRequest: 'update-first', close: 'missing' });
    await waitFor(() => expect(next()[1]).toBe('*Update branch'));
    fireEvent.keyDown(await screen.findByRole('button', { name: 'More actions' }), {
      key: 'Enter',
    });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Close specification' }));
    const dialog = await screen.findByRole('dialog');

    expect(await within(dialog).findByRole('button', { name: 'Update branch' })).toBeTruthy();
    expect(said(dialog)).toContain('7 commits are not in main');
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Show' }));
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(7);
    expect(within(dialog).queryByRole('button', { name: 'Close specification' })).toBeNull();
  });

  it('is cancelled from the menu while it waits', async () => {
    const props = { phase: 'closing', pullRequest: 'merged-now', closing: 'ci-running' } as const;
    const cancelClose = vi.fn(() => new Promise<never>(() => undefined));
    show(props, { closes: { ...overviewPullRequestSource(props).closes, cancelClose } });
    await waitFor(() => expect(next()[0]).toContain('waiting for CI'));

    fireEvent.keyDown(await screen.findByRole('button', { name: 'More actions' }), {
      key: 'Enter',
    });
    const items = await screen.findAllByRole('menuitem');
    const names = items.map((one) => one.textContent);
    expect(names).toContain('Cancel closing');
    expect(names).not.toContain('Close specification');
    fireEvent.click(items[names.indexOf('Cancel closing')]!);
    await waitFor(() => expect(cancelClose).toHaveBeenCalledOnce());
  });

  describe('before the workflow ended', () => {
    const props = { phase: 'not-started', pullRequest: 'merged-now' } as const;
    const changes = () =>
      screen
        .queryAllByRole('button', {
          name: /^(Run with|Start|Execute|New task|New session|Automat)/i,
        })
        .map((one) => one.textContent || one.getAttribute('aria-label'));

    it.each<[ClosingScenario, string[]]>([
      ['ci-running', ['PR #83 with the archive is waiting for CI > host']],
      ['ci-silent', ['PR #83 with the archive has no CI results', '*Open PR #83']],
      ['ci-failed', ['PR #83 with the archive: CI failed', '*Open PR #83']],
      ['cancelling', ['The closing is being cancelled']],
    ])('is alone in Now, and nothing else can be started: %s', async (closing, said) => {
      show({ ...props, closing });

      await waitFor(() => expect(next()).toEqual(said));
      expect(await screen.findByRole('heading', { name: 'Tasks' })).toBeTruthy();
      expect(
        within(now())
          .getAllByRole('button')
          .map((one) => one.textContent),
      ).toEqual(['Workflow', ...said.slice(1).map((one) => one.slice(1))]);
      expect(now().textContent).not.toContain('Gather requirements');
      expect(changes()).toEqual([]);
    });

    it('gives the step back once it is cancelled', async () => {
      let shown = overviewPullRequestSource({ ...props, closing: 'ci-running' });
      const cancelClose = vi.fn(() => {
        shown = overviewPullRequestSource(props);

        return Promise.resolve({} as never);
      });
      show(
        { ...props, closing: 'ci-running' },
        { workspace: () => shown.workspace(), closes: { ...shown.closes, cancelClose } },
      );
      await waitFor(() => expect(next()[0]).toContain('waiting for CI'));

      fireEvent.keyDown(screen.getByRole('button', { name: 'More actions' }), { key: 'Enter' });
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Cancel closing' }));
      await waitFor(() => expect(next()).toEqual(['', '*Run with agent…', '*']));
      expect(document.querySelector('[data-now-closing]')).toBeNull();
      expect(changes()).toContain('New task');
    });

    it('gives the actions of a Task back once it is cancelled, without a reload', async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      let shown = overviewPullRequestSource({ ...props, closing: 'cancelling' });
      show(
        props,
        {
          workspace: () => shown.workspace(),
          task: () => taskResponse('not-started'),
          taskActions: () => taskProjection('not-started'),
        },
        `/specs/${SPEC}/tasks/${TASK}`,
      );
      expect(await screen.findByText('Closing the specification')).toBeTruthy();
      expect(changes()).toEqual([]);

      shown = overviewPullRequestSource(props);
      await act(() => vi.advanceTimersByTimeAsync(CLOSING_REFRESH_MS));
      await waitFor(() => expect(changes()).not.toEqual([]));
      expect(screen.queryByText('Closing the specification')).toBeNull();
    });

    it('only leads from the CI/CD page to the closing', async () => {
      const page = (closing?: ClosingScenario) =>
        show(
          { ...props, pullRequest: 'merged-behind', ...(closing ? { closing } : {}) },
          {},
          `/specs/${SPEC}/ci?collection=current&number=82`,
        );
      page();
      expect(await screen.findByRole('button', { name: 'Update branch' })).toBeTruthy();
      cleanup();

      page('ci-running');
      const line = await screen.findByText('PR #83 with the archive is waiting for CI');
      expect(
        within(line.closest<HTMLElement>('[data-next-after-merge]')!)
          .getAllByRole('button')
          .map((one) => one.textContent),
      ).toEqual(['Open Overview']);
    });

    it('offers no change on the Tasks page', async () => {
      const page = (closing?: ClosingScenario) =>
        show(
          { phase: 'working', pullRequest: 'merged-now', ...(closing ? { closing } : {}) },
          {},
          `/specs/${SPEC}/tasks`,
        );
      page();
      expect(await screen.findByRole('button', { name: 'New task' })).toBeTruthy();
      cleanup();

      page('ci-running');
      await screen.findAllByText('T-05');
      await waitFor(() => expect(changes()).toEqual([]));
    });
  });

  it('shows when it was closed and the pull request with the archive', async () => {
    show({ phase: 'closing', pullRequest: 'merged-now', archived: true });

    const link = await screen.findByRole('link', { name: /#83/ });
    const work = await screen.findByRole('link', { name: '#82' });
    expect(work.getAttribute('href')).toContain('/ci?collection=archive&number=82');
    expect(link.getAttribute('href')).toBe('https://github.com/nevo/nevo-crm/pull/83');
    expect(screen.getByText('Archive PR')).toBeTruthy();
    expect(screen.getByText(/^Merged PRs?$/)).toBeTruthy();
    expect(document.querySelector('[data-page-kind]')?.textContent).toMatch(/· Closed$/);
    expect(screen.queryByRole('button', { name: 'Close specification' })).toBeNull();
  });

  const archived = { phase: 'closing', pullRequest: 'merged-now', archived: true } as const;
  const pages = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Open navigation' }));
    const navigation = await screen.findByRole('navigation', { name: 'Product navigation' });
    await within(navigation).findByRole('link', { name: 'CI/CD' });

    return within(navigation)
      .getAllByRole('link')
      .map(({ textContent }) => textContent);
  };

  it('has no branch once its worktree is gone, whatever Git says of the main folder', async () => {
    show(archived);

    await screen.findByRole('link', { name: '#82' });
    expect(repository()).toBeNull();
    expect(await pages()).not.toContain('Branch');
    cleanup();

    // What is left to do is in the main folder: the worktree is still there.
    show({ ...archived, closing: 'main-behind' });
    await waitFor(() => expect(repository()).toBeTruthy());
    expect(screen.queryByText(/^Merged PRs?$/)).toBeNull();
    expect(await pages()).toContain('Branch');
  });

  it('says that the Git state of an open one cannot be read, there and on the Branch page', async () => {
    const props = { phase: 'working', pullRequest: 'running' } as const;
    const { git } = overviewPullRequestSource(props);
    const state = () =>
      Promise.reject(
        new ApiError({
          kind: 'unavailable',
          operation: 'documents.checkoutGit',
          outcome: 'not-applied',
          retryable: false,
          code: 'GIT_POLICY_INVALID',
        }),
      );
    show(props, { git: { ...git!, state } });

    await waitFor(() => expect(repository()).toBeTruthy());
    expect(within(repository()).getByRole('button', { name: 'Retry' })).toBeTruthy();
    cleanup();

    show(props, { git: { ...git!, state } }, `/specs/${SPEC}/repository?collection=current`);
    expect(await screen.findByRole('heading', { name: 'Branch' })).toBeTruthy();
  });

  it('opens the Overview for the address of its Branch page', async () => {
    show(archived, {}, `/specs/${SPEC}/repository?collection=archive`);

    expect(await screen.findByText('Archive PR')).toBeTruthy();
    expect(document.querySelector('[data-page-kind]')?.textContent).toMatch(/· Closed$/);
  });

  it.each(['none', 'unreachable', 'no-host'] as const)(
    'has no row for the work when no pull request is known: %s',
    async (pullRequest) => {
      const { list } = show({ phase: 'closing', pullRequest, archived: true });

      expect(await screen.findByRole('link', { name: /#83/ })).toBeTruthy();
      await waitFor(() => expect(list).toHaveBeenCalled());
      expect(screen.queryByText(/^Merged PRs?$/)).toBeNull();
    },
  );

  it('stays where a person went when it ends', async () => {
    const props = { phase: 'closing', pullRequest: 'merged-now', closing: 'worktree' } as const;
    show({ ...props, archived: true }, {}, `/specs/${SPEC}/ci?collection=current&number=82`);

    expect(await screen.findByRole('heading', { name: 'CI/CD' })).toBeTruthy();
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(document.querySelector('[data-workflow-now]')).toBeNull();
    expect(screen.getByRole('heading', { name: 'CI/CD' })).toBeTruthy();
  });

  it('moves to the archive once it is closed, also while the local branch waits', async () => {
    const props = { phase: 'closing', pullRequest: 'merged-now', archived: true } as const;
    show({ ...props, closing: 'main-behind' });

    expect(await screen.findByRole('button', { name: 'Check again' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Open Repository' })).toBeTruthy();
    expect(document.querySelector('[data-page-kind]')?.textContent).toMatch(/· Closed$/);
    await waitFor(() =>
      expect(document.querySelector('a[href^="/specs/"][href*="collection=archive"]')).toBeTruthy(),
    );
  });
});
