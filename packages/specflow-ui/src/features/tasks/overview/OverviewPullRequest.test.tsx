// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import type { ChangeRequestsApi } from '../../git/read-model';
import { controlCenterProjection } from './controlCenter.stories-support';
import { RoutedSpecificationApp } from './ControlCenterApp.stories-support';
import {
  overviewPullRequestSource,
  type OverviewPullRequestProps,
} from './OverviewPullRequest.stories-support';

beforeEach(stubLayoutApis);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function show(props: OverviewPullRequestProps) {
  const source = overviewPullRequestSource(props);
  const api = source.changeRequests!;
  const list = vi.fn<ChangeRequestsApi['list']>((...args) => api.list(...args));
  render(<RoutedSpecificationApp source={{ ...source, changeRequests: { ...api, list } }} />);

  return { list };
}

const now = () => document.querySelector<HTMLElement>('[data-workflow-now]')!;
const repository = () => document.querySelector<HTMLElement>('[data-git-repository]')!;
const linkIn = (section: HTMLElement) =>
  within(section).queryByRole<HTMLAnchorElement>('link', { name: /#\d+ · / });

describe('the pull request on the Overview', () => {
  it('is only in the Repository block while Tasks are open', async () => {
    show({ phase: 'working', pullRequest: 'running' });

    const link = await screen.findByRole('link', { name: '#82 · CI running' });
    expect(repository().contains(link)).toBe(true);
    expect(link.getAttribute('href')).toMatch(/\/ci\?collection=current&number=82$/);
    expect(linkIn(now())).toBeNull();
  });

  it.each([
    ['running', 'CI running'],
    ['failed', 'CI failed'],
    // An old result is not repeated as if it were current.
    ['unreachable', 'Open'],
  ] as const)('is in Now too once all Tasks are finished: %s', async (pullRequest, state) => {
    show({ phase: 'closing', pullRequest });

    const link = await screen.findByRole('link', { name: `Pull request #82 · ${state}` });
    expect(now().contains(link)).toBe(true);
    expect(linkIn(repository())?.textContent).toBe(`#82 · ${state}`);
  });

  it('has no way to create one while Tasks are open', async () => {
    const { list } = show({ phase: 'working', pullRequest: 'first-available' });

    await waitFor(() => expect(list).toHaveBeenCalled());
    await waitFor(() => expect(repository().querySelectorAll('dt').length).toBeGreaterThan(1));
    expect(within(now()).queryByText('Create pull request')).toBeNull();
  });

  /** The actions of finished work: the blue one has a `*`. */
  const actions = () =>
    [...now().querySelectorAll('[data-slot="workflow-actions"] button')].map(
      (one) => `${one.className.includes('bg-action-primary') ? '*' : ''}${one.textContent}`,
    );

  it.each([
    ['first-available', ['*Create pull request', 'Close specification']],
    ['next-available', ['*Create pull request', 'Close specification']],
    // Changes that are not in main, and something else comes first.
    ['running', ['Close specification']],
    ['passed', ['Close specification']],
    ['draft', ['Close specification']],
    ['update-first', ['Close specification']],
    ['first-after-pull', ['Close specification']],
    ['agent-working', ['Close specification']],
    // Nothing to integrate, or nobody can tell.
    ['merged', ['*Close specification']],
    ['none', ['*Close specification']],
    ['no-host', ['*Close specification']],
    ['never-reached', ['*Close specification']],
  ] as const)('puts first what the finished work needs: %s', async (pullRequest, expected) => {
    show({ phase: 'closing', pullRequest });

    await waitFor(() => expect(actions()).toEqual(expected));
    expect(within(now()).queryByRole('link', { name: 'Create pull request' })).toBeNull();
  });

  describe.each(['none', 'cancelled'] as const)('without finished Tasks: %s', (tasks) => {
    it.each([
      ['first-available', ['*Create pull request', 'Close specification']],
      ['update-first', ['Close specification']],
      ['merged', ['*Close specification']],
    ] as const)('puts the changes before Close too: %s', async (pullRequest, expected) => {
      show({ phase: 'closing', pullRequest, tasks });

      await waitFor(() => expect(actions()).toEqual(expected));
    });

    it('names the open pull request', async () => {
      show({ phase: 'closing', pullRequest: 'running', tasks });

      const link = await screen.findByRole('link', { name: 'Pull request #82 · CI running' });
      expect(now().contains(link)).toBe(true);
      expect(actions()).toEqual(['Close specification']);
    });
  });

  /** The lines about a pull request in Now, by what they say and where they lead. */
  const lines = () =>
    within(now())
      .queryAllByRole<HTMLAnchorElement>('link')
      .filter((one) => /\/(repository|ci)\?/.test(one.getAttribute('href') ?? ''))
      .map((one) => `${one.textContent} > ${/(repository|ci)\?/.exec(one.href)?.[1]}`);

  it.each<[string, OverviewPullRequestProps['pullRequest'], boolean, string]>([
    ['an update', 'update-first', false, 'Update the branch before a new pull request'],
    [
      'a pull',
      'first-after-pull',
      false,
      "Get this branch's new commits before a new pull request",
    ],
    ['the agent', 'agent-working', false, 'New pull request after the agent finishes'],
    ['a Git operation', 'none', true, 'Rebase in progress'],
  ])('says that a new one waits for %s', async (_reason, pullRequest, rebasing, text) => {
    show({ phase: 'closing', pullRequest, rebasing });

    await waitFor(() => expect(lines()).toEqual([`${text} > repository`]));
    expect(actions()).toEqual(['Close specification']);
  });

  it.each<[string, OverviewPullRequestProps['pullRequest'], boolean, string[]]>([
    ['one is open', 'running', false, ['Pull request #82 · CI running > ci']],
    ['one is open during a rebase', 'running', true, ['Pull request #82 · CI running > ci']],
    ['it can be created', 'first-available', false, []],
    ['nothing is left', 'merged', false, []],
    ['the host never answered', 'never-reached', false, []],
    ['the host never answered during a rebase', 'never-reached', true, []],
    ['there is no host', 'no-host', false, []],
    ['there is no host during a rebase', 'no-host', true, []],
  ])('says nothing about waiting when %s', async (_state, pullRequest, rebasing, expected) => {
    show({ phase: 'closing', pullRequest, rebasing });

    await waitFor(() => expect(actions()).not.toEqual([]));
    await waitFor(() => expect(lines()).toEqual(expected));
  });

  it.each<[OverviewPullRequestProps['pullRequest'], string[]]>([
    ['first-available', ['Create pull request > repository']],
    ['running', ['Pull request #82 · CI running > ci']],
    ['update-first', []],
  ])(
    'leaves Now to the next step while the workflow has some: %s',
    async (pullRequest, expected) => {
      const source = overviewPullRequestSource({ phase: 'closing', pullRequest });
      const api = source.changeRequests!;
      const list = vi.fn<ChangeRequestsApi['list']>((...args) => api.list(...args));
      render(
        <RoutedSpecificationApp
          source={{
            ...source,
            projection: () => controlCenterProjection('waiting'),
            changeRequests: { ...api, list },
          }}
        />,
      );

      await waitFor(() => expect(list).toHaveBeenCalled());
      await screen.findByRole('link', { name: /^#8\d · |Create pull request/ });
      await waitFor(() => expect(lines()).toEqual(expected));
    },
  );

  it('says nothing about waiting to someone who may not push', async () => {
    const source = overviewPullRequestSource({
      phase: 'closing',
      pullRequest: 'none',
      rebasing: true,
    });
    const api = source.changeRequests!;
    const list: ChangeRequestsApi['list'] = async (...args) => {
      const answer = await api.list(...args);

      return answer.status === 'available'
        ? { ...answer, can: { push: false, merge: false } }
        : answer;
    };

    render(<RoutedSpecificationApp source={{ ...source, changeRequests: { ...api, list } }} />);

    await waitFor(() => expect(actions()).toEqual(['Close specification']));
    expect(lines()).toEqual([]);
  });

  it('shows the reason and Close together, so that Close does not move', async () => {
    let answer: (() => void) | undefined;
    const source = overviewPullRequestSource({
      phase: 'closing',
      pullRequest: 'none',
      rebasing: true,
    });
    const api = source.changeRequests!;
    const list = vi.fn<ChangeRequestsApi['list']>(async (...args) => {
      await new Promise<void>((resolve) => {
        answer = resolve;
      });

      return api.list(...args);
    });
    render(<RoutedSpecificationApp source={{ ...source, changeRequests: { ...api, list } }} />);

    await waitFor(() => expect(list).toHaveBeenCalled());
    await waitFor(() => expect(repository().textContent).toContain('Rebase in progress'));
    expect(actions()).toEqual([]);
    expect(lines()).toEqual([]);
    act(() => answer?.());
    await waitFor(() => expect(lines()).toEqual(['Rebase in progress > repository']));
    expect(actions()).toEqual(['Close specification']);
  });

  it('does not make Close the main action during an unfinished Git operation', async () => {
    show({ phase: 'closing', pullRequest: 'none', rebasing: true });

    await waitFor(() => expect(actions()).toEqual(['Close specification']));
  });

  it('waits for the checkout before Close is the main action', async () => {
    let answer: (() => void) | undefined;
    const source = overviewPullRequestSource({
      phase: 'closing',
      pullRequest: 'none',
      rebasing: true,
    });
    const git = source.git!;
    const state: typeof git.state = async (...args) => {
      await new Promise<void>((resolve) => {
        answer = resolve;
      });

      return git.state(...args);
    };

    const api = source.changeRequests!;
    const list = vi.fn<ChangeRequestsApi['list']>((...args) => api.list(...args));
    render(
      <RoutedSpecificationApp
        source={{ ...source, git: { ...git, state }, changeRequests: { ...api, list } }}
      />,
    );

    await waitFor(() => expect(list).toHaveBeenCalled());
    await waitFor(() => expect(now().querySelector('[data-close-waits]')).not.toBeNull());
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(actions()).toEqual([]);
    act(() => answer?.());
    await waitFor(() => expect(actions()).toEqual(['Close specification']));
  });

  it('holds the place of the actions until the first answer, and goes straight to the right ones', async () => {
    let answer: (() => void) | undefined;
    const source = overviewPullRequestSource({ phase: 'closing', pullRequest: 'first-available' });
    const api = source.changeRequests!;
    const list = vi.fn<ChangeRequestsApi['list']>(async (...args) => {
      await new Promise<void>((resolve) => {
        answer = resolve;
      });

      return api.list(...args);
    });
    render(<RoutedSpecificationApp source={{ ...source, changeRequests: { ...api, list } }} />);

    await waitFor(() => expect(list).toHaveBeenCalled());
    await waitFor(() => expect(now().querySelector('[data-close-waits]')).not.toBeNull());
    expect(actions()).toEqual([]);
    act(() => answer?.());
    await waitFor(() => expect(actions()).toEqual(['*Create pull request', 'Close specification']));
  });

  it('offers Close when the list cannot be read', async () => {
    const source = overviewPullRequestSource({ phase: 'closing', pullRequest: 'none' });
    const list = () => Promise.reject(new Error('offline'));
    render(
      <RoutedSpecificationApp
        source={{ ...source, changeRequests: { ...source.changeRequests!, list } }}
      />,
    );

    await waitFor(() => expect(actions()).toEqual(['*Close specification']));
  });

  it('opens the dialog of a new one on the Repository page', async () => {
    show({ phase: 'closing', pullRequest: 'first-available' });
    fireEvent.click(await screen.findByRole('button', { name: 'Create pull request' }));

    expect(await screen.findByRole('dialog', { name: /pull request/i })).toBeTruthy();
  });

  it('leaves Now to the next action once it is merged', async () => {
    show({ phase: 'closing', pullRequest: 'merged' });

    await screen.findByRole('link', { name: '#80 · Merged yesterday' });
    expect(linkIn(now())).toBeNull();
    expect(within(now()).getByRole('button', { name: 'Close specification' })).toBeTruthy();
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
