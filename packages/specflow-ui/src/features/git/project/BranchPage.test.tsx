// @vitest-environment jsdom
import { createMemoryHistory } from '@tanstack/react-router';
import { focusManager } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@nevo/ui';
import { ApiError, type ApiErrorKind } from '../../../api';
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
import { says } from './movingBranch.stories-support';
import { forgetMerge } from '../change-requests/merge/mergeRun';
import { refKey } from '../read-model';
import { remoteRefusal } from '../remote/remote.stories-support';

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

/** What the page can start, in its order; in brackets what waits for something. */
const COMMANDS: Record<Exclude<NamedBranchStateName, 'unknown'>, string> = {
  pull: 'Merge… Push',
  'pull-elsewhere': 'Merge…',
  'not-checked-out': 'Merge… Push',
  'project-folder': 'Merge…',
  managed: '',
  'closed-files': 'Merge…',
  'folder-missing': 'Merge… (Push)',
  rebase: 'Merge… (Push)',
  merged: '',
  'merged-newer': 'Push',
  'merge-unknown': '(Create PR)',
  'never-pushed': 'Push Create PR',
  'deleted-on-remote': 'Push Create PR',
  'only-specs': 'Update branch',
  'no-remote': '(Push) (Create PR)',
  'signed-out': 'Push',
  main: '',
  'main-in-sync': '',
  'main-to-pull': 'Pull',
  'main-protected': 'Pull',
  'main-no-right': '(Pull)',
  'main-diverged': '',
  'main-with-specification': '',
  'old-merged': 'Update branch',
  'merge-commit': '',
  'specification-elsewhere': 'Merge…',
  'specification-in-commits': 'Merge…',
  'specifications-unknown': '',
  protected: 'Merge…',
  'protected-remote-older': '',
  'protected-in-sync': 'Merge…',
  'name-refused': '',
  'to-pull': 'Merge… Pull',
  'to-pull-elsewhere': 'Merge…',
  diverged: 'Merge… (Push) (Pull)',
  'diverged-no-pull': '(Push) (Pull) (Create PR)',
  'no-pull': 'Create PR',
  'no-pull-closed-files': 'Create PR',
  'no-pull-unpushed': 'Push Create PR',
  'update-first': 'Push Update branch (Create PR)',
  'to-update': 'Merge… Update branch',
  'update-conflict': '',
  'update-unsure': 'Merge… Update branch',
  'update-taken-back': 'Merge… Update branch',
  'update-settings': 'Merge…',
  ready: 'Merge…',
  'in-main': 'Close PR…',
  'in-main-local': 'Close PR… Push Update branch',
  'in-main-no-right': '',
  'ready-all-in-main': 'Merge… Update branch',
  draft: 'Mark as ready',
  'draft-review': 'Mark as ready',
  'ci-failed': '',
  'agent-works': 'Merge… (Push) (Update branch)',
  'read-only': '',
  'merge-only': 'Merge…',
  huge: 'Push Update branch Create PR',
};
/** Why nothing can start names whose the branch is, or who works on it. */
const REASONS =
  /An agent or another operation is using this branch's folder\.|This branch belongs to a specification\.|Can't check whether the branch belongs to a specification\./;

describe('the page of a branch by its name', () => {
  it.each(namedBranchStateNames.filter((name) => name !== 'unknown'))(
    '%s: what it can start, and nothing of a Specification',
    async (branch) => {
      open({ branch });
      const shown = await saying(/Repository details/);
      fireEvent.click(within(shown).getByRole('button', { name: 'Repository details' }));
      const commands = () =>
        within(shown)
          .queryAllByRole<HTMLButtonElement>('button')
          .filter(({ textContent }) =>
            /^(push|pull|update|commit|merge|create|mark|close)\b(?! request)/i.test(textContent),
          )
          .map(({ textContent, disabled }) => (disabled ? `(${textContent})` : textContent))
          .join(' ');
      await waitFor(() => expect(commands()).toBe(COMMANDS[branch]));

      // The link to its Specification is all there is.
      const text = textOf(shown)
        .replace(REASONS, '')
        // Of the pull request on the host.
        .replace('Close PR…', '')
        .replace('Przypomnienia o wizytach (archived)', '')
        .replace('Specification "Kalendarz rezerwacji"', '');
      expect(text).not.toMatch(
        /\b(close|closed|closing|sessions?|tasks?|specifications?|agents?)\b/i,
      );
    },
  );

  it.each<[NamedBranchStateName, string | RegExp]>([
    ['pull', 'The PR leaves out 2 commits and 3 files.'],
    ['pull', '5 new commits in main'],
    ['closed-files', "2 uncommitted filesCan't show which files these are."],
    ['folder-missing', 'The folder of the worktree "repo-page" was deleted from the disk'],
    [
      'folder-missing',
      'You can push after you bring the worktree folder back or remove the worktree in Git.',
    ],
    ['rebase', 'Rebase in progress. You can push after you finish it in Git.'],
    ['protected', 'The project settings protect this branch. Push, pull and update it in Git.'],
    [
      'specification-elsewhere',
      'This branch belongs to a specification. Push, pull and update it in Git.',
    ],
    [
      'agent-works',
      "An agent or another operation is using this branch's folder. Push and update branch will be available when it is free.",
    ],
    ['main-no-right', "You don't have the right to pull. The project owner grants it."],
    ['protected', '2 unpushed commits'],
    [
      'name-refused',
      'SpecFlow does not support this branch name. Push, pull and update the branch in Git.',
    ],
    ['main-diverged', 'You cannot pull while main has unpushed commits.'],
    ['merge-only', 'You can only merge the PR.'],
    ['to-pull-elsewhere', 'SpecFlow does not manage this worktree. Pull and update it in Git.'],
    ['diverged', 'The branch and origin have different commits. Merge them in Git.'],
    ['update-first', 'Update the branch first.'],
    ['update-conflict', 'Conflict in 2 files. Resolve it in Git.'],
    ['update-settings', 'Git settings can change the result of this merge. Merge in Git.'],
    ['in-main', 'All of the work of this PR is already in main'],
    ['in-main-no-right', 'All of the work of this PR is already in main'],
    ['read-only', 'You can only view this page.'],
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

describe('what the page says without its own next step', () => {
  it('does not say why nothing can start where there is nothing to start', async () => {
    open({ branch: 'protected-in-sync' });
    expect(textOf(await saying(/PR ready to merge/))).not.toMatch(/protect/);
    cleanup();

    open({ branch: 'main' });
    expect(textOf(await saying(/2 unpushed commits/))).not.toMatch(/Use Git|protect/);
  });

  it('says once why a diverged branch sends nothing', async () => {
    open({ branch: 'diverged-no-pull' });
    const text = textOf(await saying(/Merge them in Git\./));
    expect(text.match(/different commits/g)).toHaveLength(1);
    expect(text).toContain('No pull request yet.');
  });

  it.each(['main', 'main-diverged'] as const)(
    '%s leads to where its own commits can be moved',
    async (branch) => {
      open({ branch });
      const link = within(await saying(/unpushed commit/)).getByRole('link', {
        name: 'Move to a new branch',
      });
      expect(link.getAttribute('href')).toBe('/repository');
    },
  );

  it('leads there only from the integration branch', async () => {
    open({ branch: 'not-checked-out' });
    const shown = await saying(/1 unpushed commit/);
    expect(within(shown).queryByRole('link', { name: 'Move to a new branch' })).toBeNull();
  });

  it('says that the remote is older also where SpecFlow does not push', async () => {
    open({ branch: 'protected-remote-older' });
    await saying(/The branch on origin is behind\./);
  });

  it('says of an open pull request that it brings nothing more', async () => {
    open({ branch: 'ready-all-in-main' });
    const shown = await saying(/All of the work is already in main/);
    // Once, and not as the state of the branch too.
    expect(textOf(shown)).not.toMatch(/All changes are in main|ready to merge/);
  });
});

describe('what the page changes', () => {
  // A merge that was asked for is remembered over a reload.
  afterEach(() => forgetMerge({ branch: NAME }, 80));

  /** Once it can be pressed: a read that takes a moment holds it. */
  const press = async (name: string) => {
    await waitFor(() =>
      expect(screen.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(false),
    );
    fireEvent.click(screen.getByRole('button', { name }));
  };

  const inDialog = async () => within(await screen.findByRole('dialog'));

  it('pushes, and leads to it from the pull request', async () => {
    const requests: string[] = [];
    open({ branch: 'not-checked-out', requests });
    const next = await screen.findByRole('button', { name: 'Next step: Push' });
    const push = screen.getByRole('button', { name: 'Push' });
    fireEvent.click(next);
    expect(document.activeElement).toBe(push);
    expect(requests).not.toContain('push');

    fireEvent.click(push);
    await waitFor(async () => expect(textOf(await page())).not.toMatch(/unpushed commit/));
    await saying(/CI running/);
    expect(requests.filter((one) => one === 'push')).toHaveLength(1);
  });

  it('asks before the first push', async () => {
    const requests: string[] = [];
    open({ branch: 'never-pushed', requests });
    await press('Push');
    const dialog = await inDialog();
    expect(requests).not.toContain('push');
    fireEvent.click(dialog.getByRole('button', { name: 'Publish branch' }));
    await waitFor(async () => expect(textOf(await page())).not.toMatch(/7 unpushed commits/));
    expect(requests).toContain('push');
  });

  it('pulls a branch, and the integration branch with the pull of the project', async () => {
    const requests: string[] = [];
    open({ branch: 'to-pull', requests });
    await press('Pull');
    await waitFor(async () => expect(textOf(await page())).not.toMatch(/new commits on origin/));
    expect(requests).toContain('pull');
    cleanup();

    requests.length = 0;
    open({ branch: 'main-to-pull', requests });
    await press('Pull');
    await waitFor(async () => expect(textOf(await page())).not.toMatch(/new commits on origin/));
    expect(requests).toContain('pull-integration');
    expect(requests).not.toContain('pull');
  });

  it('creates a pull request and shows it', async () => {
    const requests: string[] = [];
    open({ branch: 'no-pull', requests });
    await press('Create PR');
    const dialog = await inDialog();
    fireEvent.click(await dialog.findByRole('button', { name: /^Create PR/ }));
    await saying(/Pull request #80/);
    expect(requests.filter((one) => one === 'create')).toHaveLength(1);
  });

  it('says how many files a new pull request leaves out also when it cannot name them', async () => {
    open({ branch: 'no-pull-closed-files' });
    await press('Create PR');
    const dialog = await inDialog();
    expect(await dialog.findByText('The PR leaves out 3 uncommitted files')).toBeTruthy();
    expect(dialog.queryByRole('button', { name: 'Show' })).toBeNull();
  });

  it('ends a draft, and then offers the merge', async () => {
    open({ branch: 'draft' });
    await press('Mark as ready');
    expect(await screen.findByRole('button', { name: 'Merge…' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mark as ready' })).toBeNull();
  });

  const mergeInDialog = async () => {
    await press('Merge…');
    const dialog = await inDialog();
    const merge = await dialog.findByRole<HTMLButtonElement>('button', { name: 'Merge' });
    await waitFor(() => expect(merge.disabled).toBe(false));

    return merge;
  };

  it('merges, and promises to delete nothing', async () => {
    const requests: string[] = [];
    open({ branch: 'ready', requests });
    const merge = await mergeInDialog();
    expect(textOf(screen.getByRole('dialog'))).not.toMatch(/delet|remov|clos/i);
    fireEvent.click(merge);
    const shown = await saying(/All changes are in main/);
    expect(textOf(shown)).toMatch(/Merged/);
    expect(textOf(shown)).not.toMatch(/delet|remov|clos/i);
    expect(within(shown).queryByRole('button', { name: /Merge|Create PR/ })).toBeNull();
    expect(requests).toContain('merge');
  });

  const blockedBy = (kind: 'worktree-missing' | 'worktree-unmanaged' | 'specification-branch') =>
    remoteRefusal({
      error: '-',
      code: 'BRANCH_BLOCKED',
      blockers: [{ kind, summary: '-', reason: '-', remedy: '-', branch: NAME }],
    });

  it('says why the Runtime created no pull request', async () => {
    open({ branch: 'no-pull', refusals: { create: blockedBy('specification-branch') } });
    await press('Create PR');
    const dialog = await inDialog();
    fireEvent.click(await dialog.findByRole('button', { name: /^Create PR/ }));
    await waitFor(() =>
      expect(textOf(screen.getByRole('dialog'))).toMatch(/belongs to a specification/),
    );
  });

  it('says why the Runtime refused a merge', async () => {
    open({ branch: 'ready', refusals: { merge: blockedBy('specification-branch') } });
    fireEvent.click(await mergeInDialog());
    expect(await screen.findByText(/belongs to a specification/)).toBeTruthy();
  });

  it.each([
    ['pull', 'to-pull', 'Pull', 'worktree-unmanaged', /does not manage this worktree/],
    ['ready', 'draft', 'Mark as ready', 'specification-branch', /belongs to a specification/],
  ] as const)('says why the Runtime refused: %s', async (command, branch, name, kind, text) => {
    open({ branch, refusals: { [command]: blockedBy(kind) } });
    await press(name);
    await saying(text);
  });
});

const failing = (kind: ApiErrorKind, status?: number) =>
  new ApiError({
    kind,
    operation: 'git.write',
    outcome: status === undefined ? 'unknown' : 'not-applied',
    retryable: false,
    ...(status === undefined ? {} : { status }),
  });
const refusedWith = (code: string, more: object = {}) =>
  remoteRefusal({ error: '-', code, ...more });
const pressed = async (name: string) => {
  await waitFor(() =>
    expect(screen.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(false),
  );
  fireEvent.click(screen.getByRole('button', { name }));
};

const inOpenDialog = async (role: 'dialog' | 'alertdialog') =>
  within(await screen.findByRole(role));
const isGone = (role: 'dialog' | 'alertdialog') =>
  waitFor(() => expect(screen.queryByRole(role)).toBeNull());

describe('the update of a branch by its name', () => {
  const confirm = async (name = 'Update branch') => {
    const dialog = await inOpenDialog('dialog');
    const button = await dialog.findByRole<HTMLButtonElement>('button', { name });
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);
  };

  const update = async (props: Partial<ProjectRepositoryStoryProps>) => {
    open({ branch: 'to-update', ...props });
    await pressed('Update branch');
    await confirm();
  };

  it('fetches, asks as for a Specification, and leaves a commit to push', async () => {
    const requests: string[] = [];
    open({ branch: 'to-update', requests });
    await pressed('Update branch');
    const dialog = await inOpenDialog('dialog');
    expect(dialog.getByText('Update branch?')).toBeTruthy();
    await dialog.findByText(/3\s+new commits in main, no conflicts\./);
    expect(textOf(screen.getByRole('dialog'))).not.toMatch(/session|agent|specification/i);
    expect(requests.filter((one) => one === 'fetch')).toHaveLength(2);
    expect(requests).not.toContain('update');

    await confirm();
    await isGone('dialog');
    const shown = await saying(/The branch is up to date with main\./);
    expect(textOf(shown)).toContain('1 unpushed commit');
    expect(textOf(shown)).not.toMatch(/new commits? in main/);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Push' }).disabled).toBe(false);
    expect(requests.filter((one) => one === 'update')).toHaveLength(1);
  });

  it('is not offered where Git found a conflict: the row says so and has the files', async () => {
    open({ branch: 'update-conflict' });
    const shown = await saying(/Conflict in 2 files\. Resolve it in Git\./);
    expect(screen.queryByRole('button', { name: 'Update branch' })).toBeNull();
    expect(within(shown).getByRole('button', { name: /src\/app\/routes\.tsx/ })).toBeTruthy();
  });

  it('promises no merge to resolve where nobody knows whether there is a conflict', async () => {
    open({ branch: 'update-unsure' });
    await pressed('Update branch');
    const dialog = await inOpenDialog('dialog');
    fireEvent.click(dialog.getByRole('button', { name: 'Details' }));
    await dialog.findByText('If there is a conflict, the branch does not change.');
    expect(textOf(screen.getByRole('dialog'))).not.toMatch(/you resolve|abort/);
  });

  it('asks what to do with work that main took back, and sends the choice', async () => {
    const requests: string[] = [];
    open({ branch: 'update-taken-back', requests });
    await pressed('Update branch');
    await confirm();
    const dialog = await inOpenDialog('dialog');
    await dialog.findByText('Choose what to do with these changes.');
    expect(requests).not.toContain('update');
    fireEvent.click(dialog.getByRole('radio', { name: /Keep them on the branch/ }));
    await confirm();
    await saying(/1 unpushed commit/);
  });

  it('is not offered where settings of Git would change it, and names them', async () => {
    open({ branch: 'update-settings' });
    const shown = await saying(/Git settings can change/);
    expect(within(shown).queryByRole('button', { name: 'Update branch' })).toBeNull();
    expect(textOf(shown)).toContain('merge.verifysignatures');
    const names = within(shown).getByRole('button', { name: 'Show settings' });
    expect(names.getAttribute('aria-expanded')).toBe('false');
  });

  it.each<[string, Parameters<typeof says>[0], RegExp]>([
    ['busy', { updated: false, reason: 'busy' }, /The branch is in use\./],
    [
      'unfinished-operation',
      { updated: false, reason: 'unfinished-operation' },
      /A Git operation is in progress in the branch's folder\./,
    ],
    ['dirty', { updated: false, reason: 'dirty' }, /There are uncommitted changes\./],
    [
      'changed-meanwhile',
      { updated: false, reason: 'changed-meanwhile' },
      /The branch has changed\. Check it and update again\./,
    ],
    [
      'conflicts',
      { updated: false, reason: 'conflicts', paths: ['src/a.ts'], total: 1 },
      /Conflict in 1 file\. The branch did not change\. Resolve the conflict in Git\./,
    ],
    [
      'ignored-file-in-the-way',
      { updated: false, reason: 'ignored-file-in-the-way', paths: ['.env'], count: 1 },
      /The update would overwrite \.env\. Move or rename it\./,
    ],
  ])('says why it changed nothing: %s', async (_reason, answer, text) => {
    await update({ refusals: { update: says(answer) } });
    const shown = await saying(text);
    await isGone('dialog');
    expect(textOf(shown)).toContain('3 new commits in main');
  });

  it.each<[string, unknown, RegExp]>([
    [
      'blocked',
      refusedWith('BRANCH_UPDATE_BLOCKED', {
        blockers: [{ kind: 'git-too-old', summary: '-', reason: '-', remedy: '-' }],
      }),
      /The update needs Git 2\.41 or newer\./,
    ],
    [
      'merge-failed',
      refusedWith('BRANCH_UPDATE_BLOCKED', { reason: 'merge-failed' }),
      /The merge failed\. The branch did not change\./,
    ],
    ['forbidden', failing('forbidden', 403), /You don't have the right to update the branch\./],
    ['no answer', failing('network'), /SpecFlow did not answer\./],
    ['the demo', failing('unavailable', 503), /unavailable|not available|try again/i],
  ])('says why it was refused: %s', async (_why, error, text) => {
    await update({ refusals: { update: error } });
    await saying(text);
  });

  it('asks to refresh a preview that is not of now, and then updates', async () => {
    await update({ refusals: { update: refusedWith('BRANCH_UPDATE_STALE') } });
    const dialog = await inOpenDialog('dialog');
    fireEvent.click(await dialog.findByRole('button', { name: 'Refresh' }));
    await confirm();
    await saying(/1 unpushed commit/);
  });
});

describe('closing a pull request whose work is in main', () => {
  const close = async (props: Partial<ProjectRepositoryStoryProps> = {}) => {
    open({ branch: 'in-main', ...props });
    await pressed('Close PR…');
    const dialog = await inOpenDialog('alertdialog');

    return {
      dialog: screen.getByRole('alertdialog'),
      send: () => fireEvent.click(dialog.getByRole('button', { name: 'Close PR' })),
    };
  };

  it('says what stays, closes it, and shows it as closed', async () => {
    const requests: string[] = [];
    const { dialog, send } = await close({ requests });
    expect(textOf(dialog)).toContain(
      'The PR is closed on GitHub without a merge. The branch stays.',
    );
    expect(textOf(dialog)).not.toMatch(/only on this computer/);
    expect(requests).not.toContain('close');
    send();
    const shown = await saying(/Closed .*without a merge|Closed .*not merged/i);
    await isGone('alertdialog');
    expect(within(shown).queryByRole('button', { name: /Close PR|Merge/ })).toBeNull();
    expect(requests.filter((one) => one === 'close')).toHaveLength(1);
  });

  it('names the commits that are only here', async () => {
    const { dialog } = await close({ branch: 'in-main-local' });
    expect(textOf(dialog)).toContain(
      '2 commits are only on this computer. The PR does not include them.',
    );
  });

  it('offers neither a merge beside it nor the action without the right', async () => {
    open({ branch: 'in-main' });
    await pressed('Close PR…');
    expect(screen.queryByRole('button', { name: 'Merge…', hidden: true })).toBeNull();
    cleanup();

    open({ branch: 'in-main-no-right' });
    const shown = await saying(/All of the work of this PR is already in main/);
    expect(within(shown).queryByRole('button', { name: /Close PR|Merge/ })).toBeNull();
  });

  it.each<[string, unknown, RegExp]>([
    [
      'no confirmation',
      says({ result: 'unknown' }),
      /GitHub did not confirm that the PR is closed/,
    ],
    ['new commits', says({ result: 'not-closed', reason: 'new-commits' }), /has new commits/],
    ['another base', says({ result: 'not-closed', reason: 'other-base' }), /another target branch/],
    ['no changes', says({ result: 'not-closed', reason: 'empty' }), /The PR has no changes/],
    [
      'missing work',
      says({ result: 'not-closed', reason: 'work-missing' }),
      /main does not have all of the work/,
    ],
    [
      'no proof',
      says({ result: 'not-closed', reason: 'not-confirmed' }),
      /Can't confirm that main/,
    ],
    ['no fetch', says({ result: 'not-closed', reason: 'not-fetched' }), /The fetch failed/],
    ['a refusal', says({ result: 'not-closed', reason: 'refused' }), /GitHub did not close the PR/],
    [
      'a failure of the host',
      says({ result: 'not-closed', reason: 'host-failure', failure: { kind: 'forbidden' } }),
      /GitHub account may not do this/,
    ],
    ['busy', refusedWith('CHANGE_REQUEST_BUSY'), /Another SpecFlow operation is running/],
    [
      'a Specification',
      refusedWith('BRANCH_BLOCKED', {
        blockers: [{ kind: 'specification-branch', summary: '-', reason: '-', remedy: '-' }],
      }),
      /belongs to a specification/,
    ],
    ['not there', refusedWith('CHANGE_REQUEST_NOT_FOUND'), /This branch has no #80/],
    ['forbidden', failing('forbidden', 403), /You don't have the right to close the PR/],
    ['no answer', failing('network'), /SpecFlow does not answer/],
  ])('says why it is still open: %s', async (_why, answer, text) => {
    const { send } = await close({ refusals: { close: answer } });
    send();
    await saying(text);
    await isGone('alertdialog');
    // It can be asked for again.
    await pressed('Close PR…');
  });

  it('keeps the reason on a return to the window that finds the same pull request', async () => {
    const requests: string[] = [];
    const answer = says({ result: 'not-closed', reason: 'work-missing' });
    const { send } = await close({ requests, refusals: { close: answer } });
    send();
    await saying(/main does not have all of the work/);

    const reads = () => requests.filter((one) => one === 'pulls').length;
    const before = reads();
    const { now } = Date;
    vi.spyOn(Date, 'now').mockImplementation(() => now() + 60_000);
    act(() => focusManager.onFocus());
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
    await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
    expect(textOf(await page())).toMatch(/main does not have all of the work/);
  });

  it('drops the reason after a Fetch', async () => {
    const answer = says({ result: 'not-closed', reason: 'work-missing' });
    const { send } = await close({ refusals: { close: answer } });
    send();
    await saying(/main does not have all of the work/);
    fireEvent.click(screen.getByRole('button', { name: 'Fetch' }));
    await waitFor(async () => expect(textOf(await page())).not.toMatch(/does not have all/));
    await pressed('Close PR…');
  });

  it.each(['blocked', 'not-permitted'] as const)(
    'offers no merge again after one that was refused: %s',
    async (reason) => {
      const now = Date.now();
      const run = {
        request: { method: 'merge', headCommit: 'a'.repeat(40) },
        startedAt: now,
        until: now,
        refusal: { reason },
      };
      localStorage.setItem(
        'nevo-specflow.merge-runs',
        JSON.stringify({ [`${refKey({ branch: NAME })}/80`]: run }),
      );
      open({ branch: 'in-main' });
      await pressed('Close PR…');
      expect(textOf(await page())).not.toMatch(/Merge…|Check again|Retry/);
      localStorage.removeItem('nevo-specflow.merge-runs');
    },
  );

  it('says how it ended when the answer was lost', async () => {
    const { send } = await close({
      refusals: { close: says({ result: 'unknown' }, { happened: true }) },
    });
    send();
    const shown = await saying(/without a merge|not merged/i);
    expect(textOf(shown)).not.toMatch(/did not confirm/);
  });
});

describe('the fetch of the page', () => {
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)));
  const count = (requests: readonly string[], what: string) =>
    requests.filter((one) => one === what).length;

  it.each(['pull', 'main-to-pull'] as const)(
    'is one, for the branch and the project: %s',
    async (branch) => {
      const requests: string[] = [];
      open({ branch, requests });
      await saying(/Repository details/);
      await waitFor(() => expect(requests).toContain('fetch'));
      await settle();
      expect(count(requests, 'fetch')).toBe(1);
      expect(count(requests, 'repository')).toBe(1);
    },
  );

  it('brings what it found to the project too, and each branch that is opened makes its own', async () => {
    const requests: string[] = [];
    const history = goTo('/repository/branches');
    open({
      branch: 'pull',
      history,
      requests,
      onFetch: ({ current: { repository } }) =>
        typeof repository === 'object' && repository.remote
          ? { remote: repository.remote, fetch: { at: '2030-01-01T10:00:00.000Z' } }
          : { remote: null },
    });
    fireEvent.click(await screen.findByRole('link', { name: new RegExp(NAME) }));
    await page();
    await waitFor(() => expect(count(requests, 'fetch')).toBe(2));
    await settle();
    // First, and after each of the two fetches: this Runtime repeats the old time.
    expect(count(requests, 'repository')).toBe(3);

    act(() => history.back());
    await screen.findByRole('searchbox', { name: 'Find a branch' });
    await settle();
    expect(count(requests, 'fetch')).toBe(2);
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

describe('the integration branch while a Specification is worked on in its folder', () => {
  it('does not name that Specification as its own', async () => {
    open({ branch: 'main-with-specification' });
    const shown = await saying(/1 uncommitted file/);
    expect(within(shown).queryByRole('link', { name: /Kalendarz rezerwacji/ })).toBeNull();
    expect(textOf(shown)).not.toMatch(/specification/i);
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
