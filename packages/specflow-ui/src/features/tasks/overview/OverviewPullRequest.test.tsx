// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import type { ChangeRequestsApi } from '../../git/read-model';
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

  it.each([
    ['closing', 'first-available', true],
    ['closing', 'next-available', true],
    ['closing', 'update-first', false],
    ['working', 'first-available', false],
  ] as const)('has the way to create one in Now: %s, %s', async (phase, pullRequest, offered) => {
    const { list } = show({ phase, pullRequest });

    await waitFor(() => expect(list).toHaveBeenCalled());
    await waitFor(() => expect(repository().querySelectorAll('dt').length).toBeGreaterThan(1));
    const link = () => within(now()).queryByRole('link', { name: 'Create pull request' });
    await waitFor(() => expect(link() !== null).toBe(offered));
    if (offered) {
      expect(link()?.getAttribute('href')).toMatch(/\/repository\?collection=current$/);
    }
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
