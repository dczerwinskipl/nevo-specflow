// @vitest-environment jsdom
import type { CommitsMoveRequest } from '@nevo/specflow-contracts/specs';
import { createMemoryHistory } from '@tanstack/react-router';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubLayoutApis } from '../../../../../test-support/app/stubLayoutApis';
import { installWorkspaceWidth } from '../../../../test-support/workspaceWidth.test-support';
import {
  ProjectRepositoryStory,
  type ProjectRepositoryStoryProps,
} from '../ProjectRepository.stories-support';
import { heldAnswers } from '../heldAnswers.test-support';
import { projectState } from '../projectReads.stories-support';
import { moveStateNames, type MoveStateName } from './moves.stories-support';

beforeEach(() => {
  stubLayoutApis();
  installWorkspaceWidth(1400);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const textOf = (element: Element | null) => (element?.textContent ?? '').replaceAll('\u00a0', ' ');
const open = (props: Partial<ProjectRepositoryStoryProps> = {}) =>
  render(<ProjectRepositoryStory state="main-ahead" locale="en" {...props} />);
const start = async () => {
  const button = await screen.findByRole('button', { name: 'Move…' });
  button.focus();
  fireEvent.click(button);

  return screen.findByRole('dialog', { name: 'Move to a new branch' });
};

const press = (dialog: HTMLElement, name: string) =>
  fireEvent.click(within(dialog).getByRole('button', { name }));
const nameOf = (dialog: HTMLElement) =>
  within(dialog).findByRole<HTMLInputElement>('textbox', { name: 'Branch name' });

describe('moving the unpushed commits of main', () => {
  it('moves them under the proposed name, and leads to the new branch', async () => {
    const moved: CommitsMoveRequest[] = [];
    const requests: string[] = [];
    const history = createMemoryHistory({ initialEntries: ['/repository'] });
    open({ moved, requests, history });
    const dialog = await start();

    expect((await nameOf(dialog)).value).toBe('fix/booking-example-readme');
    expect(textOf(dialog)).toContain('The local main goes back to origin/main');
    expect(textOf(dialog)).not.toContain('closed specification');
    press(dialog, 'Show 2 commits');
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(2);
    press(dialog, 'Move 2 commits');

    await within(dialog).findByText('The commits are on fix/booking-example-readme');
    expect(moved).toEqual([
      {
        branch: 'main',
        head: 'a1'.repeat(20),
        target: 'b2'.repeat(20),
        name: 'fix/booking-example-readme',
      },
    ]);
    // The section it began in is gone, and the dialog is not.
    await waitFor(() =>
      expect(document.querySelector('[data-repository-section="project-own-commits"]')).toBeNull(),
    );
    expect(requests.filter((one) => one === 'commits-move')).toHaveLength(1);
    press(dialog, 'Open branch');
    await waitFor(() =>
      expect(history.location.pathname).toBe('/repository/branches/fix/booking-example-readme'),
    );
  });

  it('is offered only to who may move the integration branch', async () => {
    open({ state: 'main-ahead-viewer' });
    await screen.findByText('Unpushed commits in main');

    expect(screen.queryByRole('button', { name: 'Move…' })).toBeNull();
    screen.getByText('You do not have permission to move these commits.');
  });

  it('says that closed Specifications are active again, before and after', async () => {
    const said =
      '2 closed specifications will be active again until you merge the new branch and pull main. Do not edit or close them.';
    open({ move: 'active-again' });
    const dialog = await start();
    await nameOf(dialog);
    expect(textOf(dialog)).toContain(said);
    press(dialog, 'Move 2 commits');
    await within(dialog).findByText('The commits are on fix/booking-example-readme');

    expect(textOf(dialog)).toContain(said);
  });

  it('asks for a name where there is none', async () => {
    const moved: CommitsMoveRequest[] = [];
    open({ move: 'no-name', moved });
    const dialog = await start();
    const field = await nameOf(dialog);
    expect(field.value).toBe('');
    press(dialog, 'Move 2 commits');

    await within(dialog).findByText('Enter a branch name.');
    expect(document.activeElement).toBe(field);
    expect(moved).toEqual([]);
    fireEvent.change(field, { target: { value: ' docs/readme ' } });
    expect(within(dialog).queryByRole('alert')).toBeNull();
    press(dialog, 'Move 2 commits');
    await within(dialog).findByText('The commits are on docs/readme');
    expect(moved.map(({ name }) => name)).toEqual(['docs/readme']);
  });

  it.each<[MoveStateName, string]>([
    ['name-refused', 'This name is not allowed. Use unaccented letters, digits and . _ - /'],
    ['name-taken', 'This name conflicts with another local branch. Enter a different one.'],
    ['name-taken-on-remote', 'This name conflicts with a branch on origin. Enter a different one.'],
  ])('says at the field what is wrong with the name: %s', async (name, said) => {
    const move = { name };
    open({ move });
    const dialog = await start();
    const field = await nameOf(dialog);
    press(dialog, 'Move 2 commits');
    expect((await within(dialog).findByRole('alert')).textContent).toBe(said);

    move.name = 'usual';
    fireEvent.change(field, { target: { value: 'docs/readme' } });
    expect(within(dialog).queryByRole('alert')).toBeNull();
    press(dialog, 'Move 2 commits');
    await within(dialog).findByText('The commits are on docs/readme');
  });

  it('finishes a move that was interrupted, under its name', async () => {
    const moved: CommitsMoveRequest[] = [];
    open({ move: 'interrupted', moved });
    const dialog = await start();
    await within(dialog).findByText('The move has not finished yet');
    expect(within(dialog).queryByRole('textbox')).toBeNull();
    // How many Specifications are active again is not known here.
    expect(textOf(dialog)).not.toMatch(/specification/i);
    press(dialog, 'Finish');

    await within(dialog).findByText('The commits are on fix/booking-example-readme');
    expect(textOf(dialog)).not.toMatch(/specification/i);
    expect(moved.map(({ name }) => name)).toEqual(['fix/booking-example-readme']);
  });

  it.each<[MoveStateName, string]>([
    ['interrupted-other-branch', 'The integration branch in the settings is no longer main'],
    ['interrupted-dirty', '2 files in the folder with the main branch are not committed'],
    ['interrupted-dirty', 'Move them somewhere else, restore their Git versions in this folder'],
    ['interrupted-dirty-one', 'Move it somewhere else, restore its Git version in this folder'],
    ['git-lock', 'Git lock file: .git/index.lock'],
    ['git-lock', 'Delete it only when no Git command is running in the repository'],
    ['interrupted-git-lock', 'Git lock file: .git/worktrees/main/index.lock'],
    ['not-on-remote', 'origin has no main branch'],
    ['no-local-branch', 'There is no local main branch'],
    ['busy', 'The main branch is in use'],
    ['unfinished-operation', 'has an unfinished Git operation'],
    ['checkout-missing', 'Run git worktree prune and check again.'],
    ['checkout-locked', 'and the worktree is locked'],
    ['checkout-several', 'main is checked out in more than one worktree'],
    ['dirty', '53 files in the folder with the main branch are not committed'],
    ['dirty', 'Stash them, new files too, and check again.'],
  ])('says what is in the way, and looks again: %s', async (name, said) => {
    const move = { name };
    const requests: string[] = [];
    open({ move, requests });
    const dialog = await start();
    await waitFor(() => expect(textOf(dialog)).toContain(said));
    expect(within(dialog).queryByRole('textbox')).toBeNull();
    expect(textOf(dialog)).not.toMatch(/git\.project|\{\{/);

    move.name = 'usual';
    press(dialog, 'Check again');
    await nameOf(dialog);
    expect(requests.filter((one) => one === 'commits-move')).toHaveLength(2);
  });

  it.each<[MoveStateName, string]>([
    ['changed-meanwhile', 'main or origin/main has just changed'],
    ['ignored-file', '1 ignored file is in the place of a file from origin/main'],
    ['interrupted-name-taken', 'The name fix/booking-example-readme is taken'],
  ])('says what the request found, and looks again: %s', async (name, said) => {
    const move = { name };
    open({ move });
    const dialog = await start();
    await waitFor(() => expect(textOf(dialog)).toMatch(/back (to|at) origin\/main/));
    press(dialog, name === 'interrupted-name-taken' ? 'Finish' : 'Move 2 commits');
    await waitFor(() => expect(textOf(dialog)).toContain(said));

    move.name = 'usual';
    press(dialog, 'Check again');
    await nameOf(dialog);
  });

  it.each<[MoveStateName, string]>([
    ['no-configuration-there', 'origin/main has no SpecFlow configuration'],
    ['active-specifications', 'The commits have files of 1 active specification'],
    ['archived-specifications', '3 closed specifications are only in these commits'],
  ])('leaves only the commands, which another look would take away: %s', async (move, said) => {
    open({ move });
    const dialog = await start();
    await waitFor(() => expect(textOf(dialog)).toContain(said));

    expect(within(dialog).queryByRole('button', { name: 'Check again' })).toBeNull();
    within(dialog).getByRole('button', { name: 'Show commands' });
    within(dialog).getByRole('button', { name: 'Close window' });
  });

  it('copies all the steps with what each one is for', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    open({ move: 'archived-specifications' });
    const dialog = await start();
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Show commands' }));
    expect(textOf(dialog)).toContain('after step 2 this window cannot show them again');
    press(dialog, 'Copy all steps');
    await within(dialog).findByText('Copied');

    expect(writeText).toHaveBeenCalledExactlyOnceWith(
      [
        '1. In the folder with the main branch, create a new branch.',
        '   git switch -c fix/booking-example-readme',
        '',
        '2. Set main back.',
        '   git branch -f main origin/main',
        '',
        '3. Push the new branch, then create and merge its PR on GitHub.',
        '   git push -u origin fix/booking-example-readme',
        '',
        '4. Pull on the Repository page.',
        '',
        '5. Switch back to main only after the pull. Before that, SpecFlow cannot find the files it needs here.',
        '   git switch main',
        '',
        'Until then, do not add commits in this folder. If you do, push and merge them too.',
      ].join('\n'),
    );
  });

  it('gives the commands in the order that keeps the files the folder needs', async () => {
    open({ move: 'archived-specifications' });
    const dialog = await start();
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Show commands' }));
    const steps = [...dialog.querySelectorAll('[data-move-by-hand] > li')];

    expect(steps.map((step) => step.querySelector('.font-mono')?.textContent)).toEqual([
      'git switch -c fix/booking-example-readme',
      'git branch -f main origin/main',
      'git push -u origin fix/booking-example-readme',
      undefined,
      'git switch main',
    ]);
    expect(textOf(steps[3]!)).toBe('Pull on the Repository page.');
    expect(textOf(dialog)).toContain('Until then, do not add commits in this folder.');
    cleanup();

    open({ move: 'by-hand-without-name' });
    const other = await start();
    fireEvent.click(await within(other).findByRole('button', { name: 'Show commands' }));
    within(other).getByText('git switch -c new-branch');
  });

  it('names no pull request where SpecFlow does not know the host', async () => {
    const state = projectState('main-ahead');
    const answers = {
      current: {
        ...state,
        host: { status: 'unavailable' as const, reason: 'unknown-host' as const },
      },
    };
    open({ move: 'active-specifications', answers });
    const dialog = await start();
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Show commands' }));
    within(dialog).getByText('Push the new branch and merge it into main.');
  });

  it('has nothing to offer once there is nothing to move, and reads the page again', async () => {
    const requests: string[] = [];
    open({ move: 'nothing-to-move', requests });
    const dialog = await start();
    await within(dialog).findByText('There is nothing left to move');

    expect(within(dialog).queryByRole('button', { name: 'Check again' })).toBeNull();
    await waitFor(() =>
      expect(requests.lastIndexOf('repository')).toBeGreaterThan(requests.indexOf('commits-move')),
    );
  });

  it('sends the same request again when nobody knows what came of it', async () => {
    const move: { name: MoveStateName } = { name: 'unknown' };
    const moved: CommitsMoveRequest[] = [];
    open({ move, moved });
    const dialog = await start();
    fireEvent.change(await nameOf(dialog), { target: { value: 'docs/readme' } });
    press(dialog, 'Move 2 commits');
    await within(dialog).findByText('It is not known whether the commits were moved');

    move.name = 'usual';
    press(dialog, 'Retry');
    await within(dialog).findByText('The commits are on docs/readme');
    expect(moved).toHaveLength(2);
    expect(moved[1]).toEqual(moved[0]);
  });

  it.each<[MoveStateName, string]>([
    ['interrupted-dirty', 'Move them somewhere else, restore their Git versions'],
    ['unread', 'Could not check what can be moved'],
  ])('looks again when a retry finds something in the way: %s', async (found, said) => {
    const move: { name: MoveStateName } = { name: 'unknown' };
    open({ move });
    const dialog = await start();
    await nameOf(dialog);
    press(dialog, 'Move 2 commits');
    await within(dialog).findByText('It is not known whether the commits were moved');

    move.name = found;
    press(dialog, 'Retry');
    await waitFor(() => expect(textOf(dialog)).toContain(said));
    expect(textOf(dialog)).not.toContain('Stash');

    move.name = 'usual';
    press(dialog, 'Check again');
    await nameOf(dialog);
  });

  it('says that nothing moved when the Runtime refused, and that it could not look', async () => {
    open({ move: 'failed' });
    const dialog = await start();
    await nameOf(dialog);
    press(dialog, 'Move 2 commits');
    await within(dialog).findByText('Could not move the commits');
    cleanup();

    open({ move: 'unread' });
    await within(await start()).findByText('Could not check what can be moved');
  });

  it('goes on without its window, and says on the page and in it what came of it', async () => {
    const { latency, hold, release } = heldAnswers();
    open({ move: 'changed-meanwhile', latency });
    const dialog = await start();
    await nameOf(dialog);
    hold();
    press(dialog, 'Move 2 commits');
    await within(dialog).findByRole('button', { name: 'Moving…' });
    press(dialog, 'Close window');
    const section = document.querySelector<HTMLElement>(
      '[data-repository-section="project-own-commits"]',
    )!;
    await within(section).findByText('Moving…');
    release();
    await within(section).findByText('The move did not finish.');

    within(await start()).getByText('main or origin/main has just changed');
  });

  it('does not say on the page that nothing moved when nobody knows', async () => {
    const { latency, hold, release } = heldAnswers();
    open({ move: 'unknown', latency });
    const dialog = await start();
    await nameOf(dialog);
    hold();
    press(dialog, 'Move 2 commits');
    await within(dialog).findByRole('button', { name: 'Moving…' });
    press(dialog, 'Close window');
    release();

    await screen.findByText('It is not known whether the commits were moved.');
    expect(screen.queryByText('The move did not finish.')).toBeNull();
  });

  it('gives the focus back to the button, or to the page once the section is gone', async () => {
    open();
    let dialog = await start();
    await nameOf(dialog);
    press(dialog, 'Cancel');
    await waitFor(() =>
      expect(document.activeElement?.hasAttribute('data-move-commits')).toBe(true),
    );

    dialog = await start();
    await nameOf(dialog);
    press(dialog, 'Move 2 commits');
    await within(dialog).findByText('The commits are on fix/booking-example-readme');
    await waitFor(() => expect(document.querySelector('[data-move-commits]')).toBeNull());
    press(dialog, 'Close window');
    await waitFor(() =>
      expect(document.activeElement?.hasAttribute('data-branch-line')).toBe(true),
    );
  });

  it('has a text for every state in Polish', async () => {
    for (const move of moveStateNames.filter((name) => name !== 'loading')) {
      open({ move, locale: 'pl' });
      fireEvent.click(await screen.findByRole('button', { name: 'Przenieś…' }));
      const dialog = await screen.findByRole('dialog', { name: 'Przenieś na nowy branch' });
      await waitFor(() => expect(dialog.querySelector('[data-move-dialog="reading"]')).toBeNull());
      expect(textOf(dialog)).not.toMatch(/git\.project|\{\{/);
      cleanup();
    }
  });
});
