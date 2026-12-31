// @vitest-environment jsdom
import { createMemoryHistory } from '@tanstack/react-router';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@nevo/ui';
import { NearIntersectionObserver } from '../../../../test-support/app/NearIntersectionObserver';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { installWorkspaceWidth } from '../../../test-support/workspaceWidth.test-support';
import { namedBranchStateNames, type NamedBranchStateName } from './namedBranch.stories-support';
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
      // The link to an archived one is all there is.
      const text = textOf(shown).replace('Przypomnienia o wizytach (archived)', '');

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
