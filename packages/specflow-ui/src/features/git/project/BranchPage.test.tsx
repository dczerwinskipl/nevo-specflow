// @vitest-environment jsdom
import { createMemoryHistory } from '@tanstack/react-router';
import { focusManager } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@nevo/ui';
import { NearIntersectionObserver } from '../../../../test-support/app/NearIntersectionObserver';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { installWorkspaceWidth } from '../../../test-support/workspaceWidth.test-support';
import {
  namedBranchState,
  namedBranchStateNames,
  type FolderNow,
  type NamedBranchStateName,
} from './namedBranch.stories-support';
import {
  ProjectRepositoryStory,
  type ProjectRepositoryStoryProps,
} from './ProjectRepository.stories-support';
import { branchOf, hostOf, repositoryOf } from './projectReads.stories-support';

const layOut = (width: number) => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  stubLayoutApis();
  installWorkspaceWidth(width);
  vi.stubGlobal('IntersectionObserver', NearIntersectionObserver);
  document.elementsFromPoint = () => [];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    font: '',
    measureText: (text: string) => ({ width: text.length * 8 }),
  } as unknown as RenderingContext);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: width < 600 && query.includes('coarse'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: () => false,
    onchange: null,
  }));
};

beforeEach(() => layOut(1400));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const open = (props: Partial<ProjectRepositoryStoryProps>) =>
  render(<ProjectRepositoryStory locale="en" state="usual" {...props} />, {
    wrapper: ThemeProvider,
  });
/** Not the list that it can be opened from. */
const page = () =>
  waitFor(() => {
    const found = document.querySelector<HTMLElement>(
      '[data-repository-page]:not([data-project-branches])',
    );
    expect(found).not.toBeNull();
    expect(found!.querySelector('[data-branch-line]')).not.toBeNull();

    return found!;
  });
/** The whole page, once it says this. */
const saying = async (text: string | RegExp) => {
  await waitFor(async () => expect(textOf(await page())).toMatch(text));

  return page();
};

const textOf = (element: HTMLElement) => element.textContent.replaceAll('\u00a0', ' ');
const goTo = (address: string) => createMemoryHistory({ initialEntries: [address] });
const NAME = 'feature/repository-page';

describe('the page of a branch by its name', () => {
  it.each(namedBranchStateNames.filter((name) => name !== 'unknown'))(
    '%s: nothing of a Specification, and no command',
    async (branch) => {
      open({ branch });
      const shown = await saying(/Repository details/);
      fireEvent.click(within(shown).getByRole('button', { name: 'Repository details' }));
      // The link to its Specification is all there is.
      const text = textOf(shown)
        .replace('Przypomnienia o wizytach (archived)', '')
        .replace('Specification "Kalendarz rezerwacji"', '');

      expect(text).not.toMatch(
        /\b(close|closed|closing|sessions?|tasks?|specifications?|agents?)\b/i,
      );
      expect(
        within(shown)
          .queryAllByRole('button')
          .map((button) => button.textContent)
          .filter((label) => /^(push|pull|update|commit|merge|create)\b(?! request)/i.test(label)),
      ).toEqual([]);
    },
  );

  it.each<[NamedBranchStateName, string | RegExp]>([
    ['pull', 'The PR leaves out 2 commits and 3 files.'],
    ['pull', '5 new commits in main'],
    ['closed-files', "2 uncommitted filesCan't show which files these are."],
    ['folder-missing', 'The folder of the worktree "repo-page" was deleted from the disk'],
    ['rebase', 'Rebase in progress. Finish it in Git.'],
    ['deleted-on-remote', 'Deleted on origin'],
    ['merged-newer', '2 unpushed commits'],
    ['main', '2 unpushed commits'],
    ['signed-out', 'Sign in to the GitHub CLI to see them.'],
  ])('%s says: %s', async (branch, text) => {
    open({ branch });
    await saying(typeof text === 'string' ? new RegExp(escape(text)) : text);
  });

  it('says where the branch is checked out', async () => {
    for (const [branch, text] of [
      ['project-folder', 'Main project folder'],
      ['managed', 'Worktree made by SpecFlow'],
      ['pull', 'Worktree made outside SpecFlow'],
      ['folder-missing', 'Worktree whose folder was deleted'],
      ['not-checked-out', 'None'],
    ] as const) {
      open({ branch });
      const shown = await page();
      fireEvent.click(within(shown).getByRole('button', { name: 'Repository details' }));
      await waitFor(() => expect(textOf(shown)).toContain(text));
      cleanup();
    }
  });

  it('never says of one branch that all of it is in main and that it has changes', async () => {
    open({ branch: 'merged' });
    expect(textOf(await saying(/All changes are in main/))).not.toContain('Deleted on origin');
    cleanup();

    // The files under `specs/` are ordinary ones here.
    open({ branch: 'only-specs' });
    expect(textOf(await saying(/Merged/))).not.toMatch(/All changes are in main/);
    await screen.findByText('Changes against main');
  });

  it('compares the integration branch with nothing', async () => {
    const requests: string[] = [];
    open({ branch: 'main', requests });
    const text = textOf(await saying(/2 unpushed commits/));

    expect(text).not.toMatch(/To main|up to date|History/);
    expect(requests).not.toContain('comparison');
  });

  it('reads what uncommitted files hold only with the right to', async () => {
    const requests: string[] = [];
    open({ branch: 'closed-files', requests });
    await saying(/Can't show which files these are/);
    expect(requests).toContain('checkout');
    expect(requests).not.toContain('files');
    cleanup();

    open({ branch: 'closed-files', search: 'show=uncommitted' });
    expect(await screen.findByText("Can't show the uncommitted files")).toBeTruthy();
    expect(screen.queryByText(/project owner/)).toBeNull();
    cleanup();

    open({ branch: 'pull', requests });
    fireEvent.click(await screen.findByRole('button', { name: '3 uncommitted files' }));
    expect(await screen.findByText('week.ts', { exact: false })).toBeTruthy();
    expect(requests).toContain('files');
  });

  it('leads to an archived Specification, and opens the page of an active one', async () => {
    open({ branch: 'managed' });
    const link = await screen.findByRole('link', { name: 'Przypomnienia o wizytach (archived)' });
    expect(link.getAttribute('href')).toBe('/specs/nevo-4?collection=archive');
    cleanup();

    const history = goTo('/repository/branches/feature/nevo-6-kalendarz-rezerwacji');
    open({ history });
    await waitFor(() => expect(history.location.pathname).toBe('/specs/nevo-6/repository'));
    expect(history.length).toBe(1);
  });

  it('finds a branch whose name an address has to encode', async () => {
    const name = 'fix/50%-off#1ż';
    const repository = repositoryOf([branchOf(name, { ahead: 1 })]);
    const history = goTo('/repository/branches');
    open({ history, answers: { current: { repository, host: hostOf(repository) } } });
    const link = await screen.findByRole('link', { name: new RegExp(escape(name)) });
    fireEvent.click(link);
    expect(textOf(await page())).toContain(name);
    expect(history.location.href).toBe(link.getAttribute('href'));
    const { href } = history.location;
    cleanup();

    // The same from the address alone.
    open({ history: goTo(href), answers: { current: { repository, host: hostOf(repository) } } });
    expect(textOf(await page())).toContain(name);
  });

  it('answers a name that no branch has, with the way to the list', async () => {
    open({ branch: 'unknown' });
    expect(await screen.findByText('There is no branch feature/no-such-branch')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See all branches' }).getAttribute('href')).toBe(
      '/repository/branches',
    );
  });
});

describe('what happens in the folder while the page is open', () => {
  const focus = () => act(() => focusManager.onFocus());
  const clean = { ...namedBranchState('merged-newer').checkout, uncommittedFiles: 0 } as const;

  it('never says that a commit made there is pushed', async () => {
    const folder: FolderNow = { checkout: clean };
    const requests: string[] = [];
    open({ branch: 'pull', folder, requests });
    await saying(/2 unpushed commits/);
    cleanup();

    open({ branch: 'managed', folder, requests });
    await saying(/Everything is committed and pushed/);
    const before = requests.filter((one) => one === 'remote').length;
    folder.checkout = { ...clean, head: 'f'.repeat(40) } as typeof clean;
    focus();
    await waitFor(async () =>
      expect(textOf(await page())).not.toMatch(/Everything is committed and pushed/),
    );
    expect(requests.filter((one) => one === 'remote').length).toBeGreaterThan(before);
  });

  it('keeps the page while the first changed files are read', async () => {
    let answer = () => undefined as void;
    const files = new Promise<void>((resolve) => (answer = resolve));
    const folder: FolderNow = { checkout: clean, files };
    open({ branch: 'pull', folder });
    await saying(/2 unpushed commits/);
    const shown = await page();

    folder.checkout = undefined;
    focus();
    await saying(/3 uncommitted files/);
    expect(await page()).toBe(shown);
    expect(textOf(shown)).not.toContain("Can't show which files these are");
    expect(within(shown).queryByRole('button', { name: '3 uncommitted files' })).toBeNull();

    answer();
    expect(await within(shown).findByRole('button', { name: '3 uncommitted files' })).toBeTruthy();
  });
});

describe('a branch without changes', () => {
  it.each<[NamedBranchStateName, string]>([
    ['main-in-sync', 'main has no unpushed commits.'],
    ['old-merged', "This branch has no commits that main doesn't have."],
  ])('%s says why, and promises none', async (branch, text) => {
    open({ branch });
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.getByText('No changes to show')).toBeTruthy();
    expect(screen.queryByText(/No changes yet|appear here/)).toBeNull();
  });

  it('does not offer new commits of main to one that a merge commit finished', async () => {
    open({ branch: 'merge-commit' });
    expect(textOf(await saying(/Merged/))).not.toMatch(/new commits in main/);
    cleanup();

    open({ branch: 'old-merged' });
    await saying(/12 new commits in main/);
  });
});

describe('a branch of an active Specification that has no worktree', () => {
  it('opens by its name, with the link to the Specification', async () => {
    const history = goTo('/repository/branches');
    open({ history, branch: 'specification-elsewhere' });
    fireEvent.click(await screen.findByRole('link', { name: new RegExp(NAME) }));
    const shown = await page();
    expect(history.location.pathname).toBe(`/repository/branches/${NAME}`);

    const link = within(shown).getByRole('link', {
      name: 'Specification "Kalendarz rezerwacji"',
    });
    expect(link.getAttribute('href')).toBe('/specs/nevo-6?collection=current');
  });
});

describe('the way back from it', () => {
  it('returns to the list with what was searched for, and a new visit begins anew', async () => {
    layOut(390);
    const history = goTo('/repository');
    open({ history });
    fireEvent.click(await screen.findByRole('link', { name: 'All branches (127)' }));
    const search = () =>
      screen.findByRole<HTMLInputElement>('searchbox', { name: 'Find a branch' });
    fireEvent.change(await search(), { target: { value: 'repository-page' } });
    fireEvent.click(await screen.findByRole('link', { name: new RegExp(NAME) }));
    await page();
    expect(history.location.pathname).toBe(`/repository/branches/${NAME}`);

    fireEvent.click(await screen.findByRole('button', { name: 'Back to Branches' }));
    expect((await search()).value).toBe('repository-page');
    expect(history.length).toBe(3);

    fireEvent.click(await screen.findByRole('button', { name: 'Back to Repository' }));
    fireEvent.click(await screen.findByRole('link', { name: 'All branches (127)' }));
    expect((await search()).value).toBe('');
  });

  it('returns to the search also after a Specification and after a reload', async () => {
    const history = goTo('/repository/branches');
    open({ history });
    const search = () =>
      screen.findByRole<HTMLInputElement>('searchbox', { name: 'Find a branch' });
    fireEvent.change(await search(), { target: { value: 'nevo-6' } });
    await waitFor(() => expect(history.location.search).toBe('?q=nevo-6'));
    fireEvent.click(await screen.findByRole('link', { name: /nevo-6-kalendarz/ }));
    await waitFor(() => expect(history.location.pathname).toBe('/specs/nevo-6/repository'));
    history.back();
    expect((await search()).value).toBe('nevo-6');

    fireEvent.change(await search(), { target: { value: 'repository-page' } });
    fireEvent.click(await screen.findByRole('link', { name: new RegExp(NAME) }));
    await page();
    cleanup();

    // A reload: the same history, and nothing else.
    open({ history });
    await page();
    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Application location' })).getByRole('link', {
        name: 'Branches',
      }),
    );
    expect((await search()).value).toBe('repository-page');
    expect(history.length).toBe(2);
  });

  it('goes to the Repository from an address, and names the list only when it came from there', async () => {
    const history = goTo(`/repository/branches/${NAME}`);
    open({ history });
    await page();
    const way = screen.getByRole('navigation', { name: 'Application location' });
    expect(within(way).queryByText('Branches')).toBeNull();
    fireEvent.click(within(way).getByRole('link', { name: 'Repository' }));
    await waitFor(() => expect(history.location.pathname).toBe('/repository'));

    fireEvent.click(await screen.findByRole('link', { name: 'All branches (127)' }));
    await screen.findByRole('searchbox');
    fireEvent.click(await screen.findByRole('link', { name: new RegExp(NAME) }));
    await page();
    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Application location' })).getByRole('link', {
        name: 'Branches',
      }),
    );
    await screen.findByRole('searchbox');
    expect(history.location.pathname).toBe('/repository/branches');
    expect(history.length).toBe(4);
  });
});

describe('the keys of the list of branches', () => {
  it('End keeps the focus on the last branch while rows get their heights', async () => {
    // Rows that wrap: each one is measured, and the list is another array after it.
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(64);
    open({ screen: 'branches' });
    const first = await screen.findByRole('link', { name: /feature\/repository-page/ });
    first.focus();
    fireEvent.keyDown(first, { key: 'End' });
    const last = () =>
      document.querySelector('[data-project-branches] [data-windowed-row="126"] a');
    await waitFor(() => expect(last()).not.toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(last()));
  });
});

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
