// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import type { ChangeRequestsApi } from '../../git/read-model';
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
    // Changes that are not in main, and something else comes first.
    ['running', ['Close specification']],
    // Nothing to integrate, or nobody can tell.
    ['merged', ['*Close specification']],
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

  // Every reason, and when there is none: `leftToIntegrate.test.ts`.
  it('says what a new one waits for, and leads there', async () => {
    show({ phase: 'closing', pullRequest: 'update-first' });

    await waitFor(() =>
      expect(lines()).toEqual(['Update the branch before a new pull request > repository']),
    );
    expect(actions()).toEqual(['Close specification']);
  });

  it('names the open one also during a Git operation', async () => {
    show({ phase: 'closing', pullRequest: 'running', operation: 'rebase' });

    await waitFor(() => expect(lines()).toEqual(['Pull request #82 · CI running > ci']));
    expect(actions()).toEqual(['Close specification']);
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

  it('shows the reason and Close together, so that Close does not move', async () => {
    let answer: (() => void) | undefined;
    const source = overviewPullRequestSource({
      phase: 'closing',
      pullRequest: 'none',
      operation: 'rebase',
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

  it('waits for the checkout before Close is the main action', async () => {
    let answer: (() => void) | undefined;
    const source = overviewPullRequestSource({
      phase: 'closing',
      pullRequest: 'none',
      operation: 'rebase',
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

  /** A page whose checkout and pull requests can change in a terminal; the user returns to it after. */
  function showChanging(before: OverviewPullRequestProps, head: string) {
    let world = { source: overviewPullRequestSource(before), head };
    const { git, changeRequests, ...source } = world.source;
    const state: NonNullable<ControlCenterSource['git']>['state'] = async (...args) => {
      const { source: shown, head: at } = world;
      const answer = await shown.git!.state(...args);

      return answer.git === 'on' ? { ...answer, head: at } : answer;
    };

    const list = vi.fn<ChangeRequestsApi['list']>((...args) =>
      world.source.changeRequests!.list(...args),
    );
    render(
      <RoutedSpecificationApp
        source={{
          ...source,
          git: { ...git!, state },
          changeRequests: { ...changeRequests!, list },
        }}
      />,
    );

    return {
      list,
      change: (after: OverviewPullRequestProps, next: string) => {
        world = { source: overviewPullRequestSource(after), head: next };
        fireEvent.blur(window);
        fireEvent.focus(window);
      },
    };
  }

  it('offers a new one by itself once the branch was updated in a terminal', async () => {
    const { change } = showChanging({ phase: 'closing', pullRequest: 'update-first' }, 'a1');
    await waitFor(() =>
      expect(lines()).toEqual(['Update the branch before a new pull request > repository']),
    );

    change({ phase: 'closing', pullRequest: 'next-available' }, 'b2');
    await waitFor(() => expect(actions()).toEqual(['*Create pull request', 'Close specification']));
    expect(lines()).toEqual([]);
  });

  it('does not make Close the main action between the end of a rebase and the new list', async () => {
    const { list, change } = showChanging(
      { phase: 'closing', pullRequest: 'none', operation: 'rebase' },
      'a1',
    );
    await waitFor(() => expect(lines()).toEqual(['Rebase in progress > repository']));
    const seen = new Set<string>();
    const observer = new MutationObserver(() => now() && seen.add(actions().join(', ')));
    observer.observe(document.body, { subtree: true, childList: true, attributes: true });
    onTestFinished(() => observer.disconnect());
    let answer: (() => void) | undefined;
    const read = list.getMockImplementation()!;
    list.mockImplementation(async (...args) => {
      await new Promise<void>((resolve) => {
        answer = resolve;
      });

      return read(...args);
    });

    change({ phase: 'closing', pullRequest: 'first-available' }, 'b2');
    await waitFor(() => expect(lines()).toEqual([]));
    expect(actions()).toEqual(['Close specification']);
    act(() => answer?.());
    await waitFor(() => expect(actions()).toEqual(['*Create pull request', 'Close specification']));
    expect([...seen]).toEqual(['Close specification', '*Create pull request, Close specification']);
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
    const list = vi
      .fn<ChangeRequestsApi['list']>(() => new Promise(() => undefined))
      .mockRejectedValueOnce(new Error('offline'));
    render(
      <RoutedSpecificationApp
        source={{ ...source, changeRequests: { ...source.changeRequests!, list } }}
      />,
    );

    await waitFor(() => expect(actions()).toEqual(['*Close specification']));
    // Read again when the user comes back: Close stays.
    fireEvent.blur(window);
    fireEvent.focus(window);
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(actions()).toEqual(['*Close specification']);
  });

  it('keeps Close the main action while the list is read again after a failed read', async () => {
    vi.useFakeTimers();
    const source = overviewPullRequestSource({ phase: 'closing', pullRequest: 'merged' });
    const api = source.changeRequests!;
    const list = vi
      .fn<ChangeRequestsApi['list']>(() => new Promise(() => undefined))
      .mockImplementationOnce((...args) => api.list(...args))
      .mockRejectedValueOnce(new Error('offline'));
    render(<RoutedSpecificationApp source={{ ...source, changeRequests: { ...api, list } }} />);
    const comeBack = async () => {
      await act(() => vi.advanceTimersByTimeAsync(20_000));
      fireEvent.blur(window);
      fireEvent.focus(window);
      await act(() => vi.advanceTimersByTimeAsync(100));
    };

    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(actions()).toEqual(['*Close specification']);
    await comeBack();
    expect(list).toHaveBeenCalledTimes(2);
    await comeBack();
    expect(list).toHaveBeenCalledTimes(3);
    expect(actions()).toEqual(['*Close specification']);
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
