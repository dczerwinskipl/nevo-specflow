// @vitest-environment jsdom
import { createMemoryHistory } from '@tanstack/react-router';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installWorkspaceWidth } from '../../../test-support/workspaceWidth.test-support';
import { openSpecificationStore } from '../../../app/navigation/specification-context/openSpecificationStore';
import { projectState, type ProjectState } from './projectReads.stories-support';
import {
  ProjectRepositoryStory,
  type ProjectRepositoryStoryProps,
} from './ProjectRepository.stories-support';

let isCoarse = false;

beforeEach(() => {
  isCoarse = false;
  installWorkspaceWidth(1400);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: isCoarse && query.includes('coarse'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: () => false,
    onchange: null,
  }));
});
afterEach(() => {
  cleanup();
  openSpecificationStore.set(undefined);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const open = (props: ProjectRepositoryStoryProps) =>
  render(<ProjectRepositoryStory locale="en" {...props} />);
const section = (marker: string) =>
  waitFor(() => {
    const found = document.querySelector<HTMLElement>(
      `[data-repository-section="project-${marker}"]`,
    );
    expect(found).not.toBeNull();

    return found!;
  });
const main = () =>
  waitFor(() => {
    const found = document.querySelector<HTMLElement>('[data-project-main]');
    expect(found).not.toBeNull();

    return found!;
  });
/** A number and its noun never stand on two lines. */
const textOf = (element: HTMLElement) => element.textContent.replaceAll('\u00a0', ' ');
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
/** Answers wait from `hold` until `release`, so what the page shows meanwhile is there to look at. */
const heldAnswers = () => {
  let answer = Promise.withResolvers<void>();
  answer.resolve();

  return {
    latency: () => answer.promise,
    hold: () => {
      answer = Promise.withResolvers<void>();
    },
    release: () => answer.resolve(),
  };
};

const pressFocused = async (name: string) => {
  const button = await screen.findByRole('button', { name });
  button.focus();
  fireEvent.click(button);

  return button;
};

const expectFocusOnBranch = () =>
  expect(document.activeElement?.hasAttribute('data-branch-line')).toBe(true);

describe('the Repository of the project', () => {
  it('shows main, the pull requests, the newest unpushed branches and both links', async () => {
    open({ state: 'usual' });

    await waitFor(async () =>
      expect(textOf(await main())).toContain('In sync with origin/main. CI passed.'),
    );
    expect(textOf(await section('pulls'))).toContain('Pull requests4');
    const branches = await section('branches');
    await waitFor(() => expect(textOf(branches)).toContain('Branches with unpushed commits'));
    expect(within(branches).getAllByRole('listitem')).toHaveLength(5);
    expect(textOf(branches)).toContain('2 unpushed commits · worktree');
    expect(within(branches).getByRole('link', { name: 'All branches (127)' })).toBeTruthy();

    // All of them in place, and back.
    const all = within(branches).getByRole('button', { name: /^Show all \(\d+\)$/ });
    fireEvent.click(all);
    await waitFor(() => expect(all.getAttribute('aria-expanded')).toBe('true'));
    expect(within(branches).getAllByRole('listitem').length).toBeGreaterThan(5);
  });

  it('links every branch to its page, and pull requests of no local branch to the host', async () => {
    const state = projectState('usual');
    const { host } = state;
    const answers = {
      current: {
        ...state,
        host:
          typeof host === 'object' && host.status === 'available'
            ? {
                ...host,
                changeRequests: host.changeRequests.map((pull) =>
                  pull.number === 573 ? { ...pull, localBranch: 'docs/booking-readme' } : pull,
                ),
              }
            : host!,
      },
    };
    open({ state: 'usual', answers });
    const branches = await section('branches');
    const targets = within(branches)
      .getAllByRole('listitem')
      .map((row) => row.querySelector('a')?.getAttribute('href'));

    expect(targets.slice(0, 2)).toEqual([
      '/specs/nevo-6/repository?collection=current',
      '/repository/branches/feature/repository-page',
    ]);
    expect(targets).not.toContain(undefined);
    const pulls = await section('pulls');
    const hrefs = (await within(pulls).findAllByRole('link')).map((link) =>
      link.getAttribute('href'),
    );
    expect(hrefs[0]).toBe('/specs/nevo-6/ci?collection=current&number=604');
    expect(hrefs[1]).toBe('https://github.com/nevo/booking/pull/598');
    expect(hrefs[2]).toBe('/repository/branches/docs/booking-readme');
  });

  it.each<[ProjectRepositoryStoryProps['state'], string, string | RegExp]>([
    ['main-behind', 'main', '5 new commits on originPull'],
    ['ci-failed', 'main', 'CI failed. Checks passed: 17 of 20.'],
    ['ci-running', 'main', 'CI running. Checks passed: 12 of 20.'],
    ['ci-waiting', 'main', 'CI: 19 of 20 checks passed, 1 is waiting.'],
    ['no-remote', 'main', 'This repository has no remote.'],
    ['offline', 'main', /Cannot reach origin\. Data from .+\.Refresh.*CI passed\.$/],
    ['offline', 'pulls', /Cannot reach GitHub\. Data from .+Refresh/],
    ['main-ahead', 'own-commits', 'Unpushed commits in main2'],
    ['main-diverged', 'main', 'You cannot pull while main has unpushed commits.'],
    ['signed-out', 'pulls', 'Sign in to the GitHub CLI to see them.'],
    ['signed-out', 'branches', 'Branches with commits not on origin'],
    ['signed-out', 'branches', '2 commits not on origin · worktree'],
    ['host-never-read', 'pulls', "Couldn't check the pull requests."],
    ['host-unread', 'pulls', "Couldn't check the pull requests."],
    ['host-loading', 'branches', 'Checking what is already in main…'],
    ['merges-unread', 'branches', 'Some of them may already be in main.Refresh'],
    ['signed-out', 'branches', 'Some of them may already be in main.'],
    ['no-host', 'branches', 'Some of them may already be in main.'],
    ['host-unread', 'branches', 'Some of them may already be in main.'],
    ['host-never-read', 'branches', 'Some of them may already be in main.'],
    ['no-host', 'pulls', 'SpecFlow cannot read pull requests from origin.'],
    ['fork', 'pulls', 'This repository is a fork.'],
    ['empty', 'pulls', 'No open pull requests.'],
    ['empty', 'branches', 'There are no other branches.'],
    ['pushed', 'branches', 'No other branch has unpushed commits.'],
    ['uncounted', 'branches', 'The commits of 1 branch could not be counted.'],
    ['uncounted', 'branches', 'Some specifications could not be read'],
    ['detached', 'detached', 'agent-a92d58ec4 commits · worktree'],
  ])('%s says in %s: %s', async (state, place, text) => {
    open({ state });
    await waitFor(async () => {
      const said = textOf(place === 'main' ? await main() : await section(place));
      expect(said).toMatch(typeof text === 'string' ? new RegExp(escape(text)) : text);
    });
  });

  it('never claims more than was read', async () => {
    open({ state: 'host-never-read' });
    await section('pulls');
    expect(screen.queryByText('No open pull requests.')).toBeNull();
    cleanup();

    open({ state: 'no-remote' });
    const branches = await section('branches');
    expect(textOf(branches)).not.toMatch(/unpushed|not on/);
    expect(document.querySelector('[data-repository-section="project-pulls"]')).toBeNull();
    cleanup();

    open({ state: 'ci-waiting' });
    const waits = await screen.findByText(/19 of 20/);
    expect(waits.parentElement!.querySelector('.text-status-success')).toBeNull();
  });

  it('says nothing for all where the list is cut, and counts at least so many', async () => {
    const cut = (name: ProjectState) => {
      const { repository } = name;

      return typeof repository === 'object'
        ? {
            ...name,
            repository: { ...repository, branches: { ...repository.branches, total: 1240 } },
          }
        : name;
    };

    open({ state: 'pushed', answers: { current: cut(projectState('pushed')) } });
    await waitFor(async () =>
      expect(textOf(await section('branches'))).toContain('All branches (1240)'),
    );
    expect(textOf(await section('branches'))).not.toContain('No other branch');
    cleanup();

    open({ state: 'thousand' });
    expect((await section('branches')).querySelector('h2 + span')?.textContent).toMatch(/^\d+\+$/);
  });

  it('keeps the focus on the branch after Fetch and Pull', async () => {
    const { latency, hold, release } = heldAnswers();
    open({ state: 'main-behind', latency });
    await screen.findByRole('button', { name: 'Fetch' });

    hold();
    await pressFocused('Fetch');
    await screen.findByText('Fetching…');
    expectFocusOnBranch();
    release();
    await screen.findByRole('button', { name: 'Fetch' });
    expectFocusOnBranch();

    hold();
    await pressFocused('Pull');
    await screen.findByText('Pulling…');
    release();
    await waitFor(async () => expect(textOf(await main())).toContain('In sync with'));
    expectFocusOnBranch();
  });

  it('leaves the focus on Fetch when the answer comes before the progress shows', async () => {
    const requests: string[] = [];
    open({ state: 'main-behind', requests });
    const button = await pressFocused('Fetch');
    // The page's own fetch, and the one that was pressed.
    await waitFor(() => expect(requests.filter((one) => one === 'fetch')).toHaveLength(2));
    await settle();
    expect(button.isConnected).toBe(true);
    expect(document.activeElement).toBe(button);
  });

  it('pulls main when it is only behind, and says why it could not', async () => {
    const requests: string[] = [];
    open({ state: 'main-behind', requests });
    fireEvent.click(await screen.findByRole('button', { name: 'Pull' }));
    await waitFor(async () => expect(textOf(await main())).toContain('In sync with origin/main.'));
    await waitFor(() =>
      expect(requests.filter((one) => one === 'change-requests')).toHaveLength(2),
    );
    cleanup();

    open({ state: 'main-dirty' });
    fireEvent.click(await screen.findByRole('button', { name: 'Pull' }));
    expect(
      await screen.findByText(
        'Local main has uncommitted changes. Stash them, new files too, and pull again.',
      ),
    ).toBeTruthy();
    cleanup();

    for (const state of ['main-diverged', 'viewer'] as const) {
      open({ state });
      await main();
      expect(screen.queryByRole('button', { name: 'Pull' })).toBeNull();
      cleanup();
    }
  });

  it('answers a user without repository.view, and one whose repository cannot be read', async () => {
    open({ state: 'forbidden', mayView: false });
    expect(await screen.findByText('Access denied')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Repository' })).toBeNull();
    cleanup();

    open({ state: 'failed' });
    expect(await screen.findByRole('button', { name: 'Refresh' })).toBeTruthy();
  });
});

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

describe('the way to it', () => {
  it('stands in the navigation, and the open Specification stays there', async () => {
    open({ state: 'usual', fromSpecification: true });
    const row = await screen.findByRole('link', { name: 'Repository' });

    expect(row.getAttribute('aria-current')).toBe('page');
    expect(await screen.findByRole('link', { name: 'Back to Overview' })).toBeTruthy();
  });

  it('opens all branches without a request, and finds one by its name', async () => {
    const requests: string[] = [];
    const history = createMemoryHistory({ initialEntries: ['/repository'] });
    open({ state: 'usual', requests, history });
    const link = await screen.findByRole('link', { name: 'All branches (127)' });
    await settle();
    expect(requests).toEqual(['repository', 'change-requests', 'fetch']);

    fireEvent.click(link);
    const field = await screen.findByRole('searchbox', { name: 'Find a branch' });
    expect(history.location.pathname).toBe('/repository/branches');
    fireEvent.change(field, { target: { value: 'SLOT' } });
    await waitFor(() =>
      expect(screen.getAllByRole('listitem', { name: '' }).length).toBeGreaterThan(0),
    );
    await waitFor(() =>
      expect(document.querySelectorAll('[data-project-branches] li')).toHaveLength(1),
    );
    fireEvent.change(field, { target: { value: 'no such branch' } });
    expect(await screen.findByText('Nothing matches.')).toBeTruthy();
    await settle();
    expect(requests).toHaveLength(3);
  });

  it('says on the page of all branches what is old and what is not known', async () => {
    const page = () => textOf(document.querySelector<HTMLElement>('[data-project-branches]')!);

    open({ state: 'signed-out', screen: 'branches' });
    await screen.findByText('Some of them may already be in main.');
    // "To see them" would be the pull requests, which are not on this page.
    expect(page()).not.toContain('Sign in');
    cleanup();

    open({ state: 'uncounted', screen: 'branches' });
    await screen.findByText(/Some specifications could not be read/);
    cleanup();

    const { latency, hold } = heldAnswers();
    open({ state: 'git-old', screen: 'branches', latency });
    await screen.findByText(/^Couldn.t refresh|^Could not refresh/);
    expect(page()).toContain('fix/slot-picker-keyboard');
    hold();
    await pressFocused('Refresh');
    await screen.findByText('Refreshing data…');
    expectFocusOnBranch();
  });

  it('says what may be merged only of the branches that are listed', async () => {
    const said = 'Some of them may already be in main.';
    const state = projectState('usual');
    const { repository, host } = state;
    if (typeof repository !== 'object' || typeof host !== 'object' || host.status !== 'available') {
      throw new Error('The state has no branches');
    }

    const branches = host.merges.branches.map((merge) =>
      merge.name === 'fix/slot-picker-keyboard'
        ? { name: merge.name, head: merge.head, state: 'unknown' as const }
        : merge,
    );
    const answers = {
      current: { ...state, host: { ...host, merges: { ...host.merges, branches } } },
    };
    open({ state: 'usual', screen: 'branches', answers });
    await screen.findByText(said);
    const field = screen.getByRole('searchbox', { name: 'Find a branch' });

    fireEvent.change(field, { target: { value: 'nevo-6' } });
    await waitFor(() => expect(screen.queryByText(said)).toBeNull());
    expect(document.querySelectorAll('[data-project-branches] li').length).toBeGreaterThan(0);
    fireEvent.change(field, { target: { value: 'slot-picker' } });
    await screen.findByText(said);
  });

  it('keeps few of a thousand branches mounted, and says that there are more', async () => {
    open({ state: 'thousand', screen: 'branches' });
    await screen.findByText(/Showing 1000 of 1240 branches/);
    const mounted = document.querySelectorAll('[data-project-branches] li[data-windowed-row]');

    expect(mounted.length).toBeGreaterThan(10);
    expect(mounted.length).toBeLessThan(120);
  });

  it('gives a phone two lines, 48 px high', async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    isCoarse = true;
    installWorkspaceWidth(390);
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('coarse'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    open({ state: 'usual' });
    const row = (await screen.findByText('fix/slot-picker-keyboard')).closest('li')!;

    // As long as nothing wraps.
    expect(row.style.height).toBe('48px');
    expect(textOf(row)).toMatch(/1 unpushed commit · (yesterday|today)/);
  });
});

describe('what it reads', () => {
  const later = (at: string) => ({ at });

  it('reads both again after a fetch that moved something, and only Git after one that did not', async () => {
    const answers: { current: ProjectState } = { current: projectState('usual') };
    const moved: string[] = [];
    const bring = (next: ProjectState) => (now: { current: ProjectState }) => {
      now.current = next;
      const { repository } = next;

      return typeof repository === 'object' && repository.remote
        ? { remote: repository.remote, fetch: repository.fetch! }
        : { remote: null };
    };

    const fetched = (name: 'usual' | 'main-behind'): ProjectState => {
      const state = projectState(name);

      return typeof state.repository === 'object'
        ? {
            ...state,
            repository: { ...state.repository, fetch: later('2030-01-01T10:00:00.000Z') },
          }
        : state;
    };

    open({ state: 'usual', answers, requests: moved, onFetch: bring(fetched('main-behind')) });
    await waitFor(() => expect(moved).toHaveLength(5));
    expect([...moved].sort()).toEqual([
      'change-requests',
      'change-requests',
      'fetch',
      'repository',
      'repository',
    ]);
    cleanup();

    const still: string[] = [];
    open({
      state: 'usual',
      answers: { current: projectState('usual') },
      requests: still,
      onFetch: bring(fetched('usual')),
    });
    await waitFor(() => expect(still).toHaveLength(4));
    await settle();
    expect(still.filter((one) => one === 'change-requests')).toHaveLength(1);
  });

  it.each([
    ['has not started, for two minutes', 'pull-new', 3],
    ['of main never comes, not at all', 'ci-none-on-main', 1],
  ] as const)('again when a check %s', async (_, name, reads) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const requests: string[] = [];
    const state = projectState(name);
    const { host } = state;
    const answers = {
      current:
        name === 'ci-none-on-main' && typeof host === 'object' && host.status === 'available'
          ? { ...state, host: { ...host, changeRequests: [] } }
          : state,
    };
    open({ state: name, requests, answers });
    expect(textOf(await main())).not.toContain('CI has not started');
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(requests.filter((one) => one === 'change-requests')).toHaveLength(reads);
    expect(requests.filter((one) => one === 'repository')).toHaveLength(1);
  });

  it.each([
    ['a check runs', 'ci-running', 2],
    ['a check of another service waits', 'ci-waiting', 1],
  ] as const)('once a minute while %s', async (_, name, reads) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const state = projectState(name);
    const requests: string[] = [];
    const { host } = state;
    open({
      state: name,
      requests,
      answers: {
        current:
          typeof host === 'object' && host.status === 'available'
            ? { ...state, host: { ...host, changeRequests: [] } }
            : state,
      },
    });
    await main();
    await vi.advanceTimersByTimeAsync(59_000);
    expect(requests.filter((one) => one === 'change-requests')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(requests.filter((one) => one === 'change-requests')).toHaveLength(reads);
    expect(requests.filter((one) => one === 'repository')).toHaveLength(1);
  });
});
