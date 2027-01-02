// @vitest-environment jsdom
import { focusManager } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SquashMessage } from '@nevo/specflow-contracts/specs';
import { stubLayoutApis } from '../../../../../test-support/app/stubLayoutApis';
import {
  changeRequestAnswers,
  type ChangeRequestAnswer,
} from '../changeRequestAnswers.stories-support';
import {
  PUSHED,
  fakeChangeRequestsApi,
  squashMessage,
  type ChangeRequestScenario,
  type ChangeRequestWrites,
} from '../changeRequests.stories-support';
import type { ChangeRequestsApi } from '../../read-model';
import { remoteScenarios, type RemoteScenario } from '../../remote/remote.stories-support';
import { createReadHold } from '../../readHold.stories-support';
import {
  ChangeRequestPage,
  type ChangeRequestPageProps,
} from '../ChangeRequestPage.stories-support';
import { forgetMerge } from './mergeRun';
import { pushedAtHostFirst, pushedWhileOpen } from './pushedWhileOpen.stories-support';

beforeEach(() => {
  stubLayoutApis();
  HTMLElement.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  forgetMerge('nevo-6', 82);
  vi.restoreAllMocks();
});

const button = (name: string | RegExp) => screen.findByRole('button', { name });
const press = async (name: string | RegExp) => fireEvent.click(await button(name));
const inDialog = () => within(screen.getByRole('dialog'));
const pressInDialog = (name: string) => fireEvent.click(inDialog().getByRole('button', { name }));

const showText = async () => {
  await waitFor(() => expect(document.querySelector('[data-description-loading]')).toBeNull());
  pressInDialog('Show');
};

/** The page with the merge of its pull request open. */
async function openMerge(
  scenario: ChangeRequestScenario,
  answer?: ChangeRequestAnswer,
  remote: RemoteScenario = 'in-sync',
  { rebasing = false, uncommitted = 0, ...more }: Partial<ChangeRequestPageProps> = {},
) {
  const view = render(
    <ChangeRequestPage
      page="ci"
      scenario={scenario}
      remote={remote}
      rebasing={rebasing}
      uncommitted={uncommitted}
      {...more}
      {...(answer ? { answer } : {})}
    />,
  );
  await press(/^(Merge|Add to queue)$/);
  await screen.findByRole('dialog');
  if (!answer?.startsWith('text-')) {
    await waitFor(() => expect(document.querySelector('[data-description-loading]')).toBeNull());
  }

  return view;
}

describe('the confirmation of a merge', () => {
  it.each<[ChangeRequestScenario, string, string]>([
    ['passed', 'Into main as one commit:', 'Merge'],
    ['merge-commit', 'Into main as 5 commits and a merge commit:', 'Merge'],
    ['ready-queue', 'Into main through the queue.', 'Add to queue'],
    ['ready-other-base', 'Into release/1.4 as one commit:', 'Merge'],
    ['none-required', 'CI has not finished', 'Merge without waiting'],
    ['ci-failed-allowed', 'CI failed', 'Merge anyway'],
    ['ci-unreadable', 'The CI result cannot be read', 'Merge without a CI result'],
  ])('%s', async (scenario, text, confirm) => {
    await openMerge(scenario);
    expect(inDialog().getByText(text)).toBeTruthy();
    expect(inDialog().getByRole('button', { name: confirm })).toBeTruthy();
  });

  it('sends what it showed, with the CI the user accepted', async () => {
    const merge = vi.spyOn(changeRequestAnswers.merged, 'merge');
    await openMerge('ci-failed-allowed', 'merged');
    pressInDialog('Merge anyway');

    await waitFor(() => expect(merge).toHaveBeenCalledOnce());
    expect(merge.mock.calls[0]).toEqual([
      expect.objectContaining({ base: 'main', method: 'squash', withoutCi: 'failed' }),
    ]);
  });

  it('lets the user choose a method where the host allows several', async () => {
    await openMerge('methods');
    pressInDialog('Change');
    fireEvent.click(inDialog().getByRole('radio', { name: 'Rebase' }));
    expect(inDialog().getByText('Method: rebase')).toBeTruthy();
    expect(inDialog().getByText(/^Into main as \d+ commits:$/)).toBeTruthy();
  });

  it('says what stays out', async () => {
    await openMerge('passed', undefined, 'to-push');
    expect(await inDialog().findByText('The PR leaves out 5 commits.')).toBeTruthy();
    // Not of the pull request, which has less than the branch.
    expect(inDialog().getByText('The version on GitHub is ready to merge')).toBeTruthy();
    expect(inDialog().queryByText(/A local rebase is in progress/)).toBeNull();
  });

  const listed = (list: string) =>
    [...inDialog().getByText(list).parentElement!.querySelectorAll('li')].map(
      (line) => line.textContent,
    );

  it('lists what stays out: five rows, up to twenty, then the way to all of them', async () => {
    const history = createMemoryHistory({ initialEntries: ['/specs/nevo-6/ci'] });
    await openMerge('passed', undefined, 'many-to-push', { uncommitted: 34, history });
    expect(await inDialog().findByText('The PR leaves out 24 commits and 34 files.')).toBeTruthy();
    fireEvent.click(inDialog().getAllByRole('button', { name: 'Show' })[0]!);
    expect(inDialog().getByRole('button', { name: 'Hide' })).toBeTruthy();
    expect(listed('Unpushed commits')).toHaveLength(5);
    expect(listed('Uncommitted files')).toHaveLength(5);
    expect(inDialog().queryByText('and 14 more')).toBeNull();

    for (const more of inDialog().getAllByRole('button', { name: 'Show 15 more' })) {
      fireEvent.click(more);
    }

    expect(listed('Uncommitted files')).toHaveLength(20);
    expect(inDialog().getByText('and 4 more')).toBeTruthy();
    expect(inDialog().getByText('and 14 more')).toBeTruthy();
    fireEvent.click(
      inDialog().getAllByRole('button', { name: 'Show all on the Branch page' }).at(-1)!,
    );
    await waitFor(() => expect(history.location.pathname).toBe('/specs/nevo-6/repository'));
    expect(history.location.search).toContain('list=uncommitted');
  });

  it('says that nobody knows what stays out when the branch could not be read', async () => {
    const hold = {
      ...createReadHold(),
      over: <T extends object>(of: string, api: T): T =>
        of === 'remote' ? { ...api, state: () => Promise.reject(new Error('No answer')) } : api,
    };
    await openMerge('passed', undefined, 'to-push', { hold });
    expect(
      await inDialog().findByText("Can't tell whether all changes will go into main"),
    ).toBeTruthy();
    expect(inDialog().queryByText('PR ready to merge')).toBeNull();
    expect(inDialog().getByRole<HTMLButtonElement>('button', { name: 'Merge' }).disabled).toBe(
      false,
    );
  });

  it('says that it is checked, and not that nobody knows, while the branch is read', async () => {
    const hold = {
      ...createReadHold(),
      over: <T extends object>(of: string, api: T): T =>
        of === 'remote' ? { ...api, state: () => new Promise(() => undefined) } : api,
    };
    // The button of the page waits for the answer; Merge of another page opens it at once.
    const history = createMemoryHistory({ initialEntries: ['/'] });
    history.push('/specs/nevo-6/ci', { specflowMergeChangeRequest: true });
    render(<ChangeRequestPage page="ci" scenario="passed" hold={hold} history={history} />);
    await screen.findByRole('dialog');
    expect(inDialog().getByText('Checking whether all changes will go into main…')).toBeTruthy();
    expect(inDialog().queryByText(/^Can't tell/)).toBeNull();
    expect(inDialog().queryByText('PR ready to merge')).toBeNull();
  });

  const AGENT = 'The agent is working and may add more changes.';

  it('says that an agent works, with and without changes outside, and lets merge', async () => {
    const { unmount } = await openMerge('passed', undefined, 'in-sync', { agent: true });
    expect(await inDialog().findByText('PR ready to merge')).toBeTruthy();
    expect(inDialog().getByText(AGENT).closest('li')?.querySelector('svg')).toBeNull();
    expect(inDialog().getByRole<HTMLButtonElement>('button', { name: 'Merge' }).disabled).toBe(
      false,
    );
    unmount();

    await openMerge('passed', undefined, 'to-push', { agent: true });
    const outside = await inDialog().findByText('The PR leaves out 5 commits.');
    expect(outside.closest('li')?.textContent).toContain(AGENT);
  });

  it('is not green any more after somebody else pushed', async () => {
    const { hold, push } = pushedWhileOpen();
    await openMerge('passed', undefined, 'in-sync', { hold });
    expect(await inDialog().findByText('PR ready to merge')).toBeTruthy();

    push();
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 60_000);
    act(() => focusManager.onFocus());
    expect(
      await inDialog().findByText('The PR status is for another commit than the one on origin.'),
    ).toBeTruthy();
    expect(inDialog().queryByText('PR ready to merge')).toBeNull();
    expect(inDialog().getByRole('button', { name: 'Merge' }).className).not.toContain(
      'bg-action-primary',
    );
  });

  it('says so on the page too after somebody else pushed, and offers no merge', async () => {
    const { hold, push } = pushedWhileOpen();
    push();
    render(<ChangeRequestPage page="ci" scenario="passed" hold={hold} locale="en" />);
    const said = 'The PR status is for another commit than the one on origin.';
    await screen.findByText(said);
    const rows = [...document.querySelectorAll('[data-merge-row]')].map((row) => row.textContent);
    // The way on, when the fetch of the page did not bring that commit.
    expect(rows).toEqual([`${said}Branch`]);
    expect(screen.queryByText('PR ready to merge')).toBeNull();
    expect(screen.queryByText('CI passed')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull();
  });

  it('fetches once and can be merged again after a push that the host says first', async () => {
    const { hold, push, fetches } = pushedAtHostFirst();
    render(<ChangeRequestPage page="ci" scenario="passed" hold={hold} locale="en" />);
    await button('Merge');
    await waitFor(() => expect(fetches).toHaveLength(1));

    // Less than the minute after which the page fetches on focus by itself.
    push();
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 30_000);
    act(() => focusManager.onFocus());
    await waitFor(() => expect(fetches).toHaveLength(2));
    await waitFor(() => expect(screen.queryByText(/another commit/)).toBeNull());
    expect(await button('Merge')).toBeTruthy();
    expect(fetches).toHaveLength(2);
  });

  it('says on the page too that an agent works while everything is in', async () => {
    render(<ChangeRequestPage page="ci" scenario="passed" remote="in-sync" agent locale="en" />);
    const ready = await screen.findByText('PR ready to merge');
    expect(ready.closest('[data-merge-row]')?.textContent).toContain(AGENT);
  });

  it('counts commits that it cannot list, with the way to them', async () => {
    const hold = {
      ...createReadHold(),
      over: <T extends object>(of: string, api: T): T =>
        of === 'remote'
          ? {
              ...api,
              state: () => {
                const state = remoteScenarios['in-sync']();

                return Promise.resolve({
                  ...state,
                  branch: { ...state.branch!, missing: { code: 3, records: 0 } },
                });
              },
            }
          : api,
    };
    await openMerge('passed', undefined, 'in-sync', { hold, uncommitted: true });
    expect(await inDialog().findByText('The PR leaves out 3 commits and 2 files.')).toBeTruthy();
    fireEvent.click(inDialog().getAllByRole('button', { name: 'Show' })[0]!);
    expect(inDialog().getByText('Unpushed commits: 3').parentElement?.textContent).toContain(
      'Show all on the Branch page',
    );
    expect(listed('Uncommitted files')).toHaveLength(2);
  });

  it('says what it takes while the commits are rebased here', async () => {
    await openMerge('passed', undefined, 'in-sync', { rebasing: true });
    const line = await inDialog().findByText(
      'A local rebase is in progress. The merge takes the commits on GitHub, not the local changes.',
    );
    expect(line.closest('[data-dialog-row]')?.querySelector('svg, button')).toBeNull();
    expect(inDialog().getByRole<HTMLButtonElement>('button', { name: 'Merge' }).disabled).toBe(
      false,
    );
  });
});

describe('the text of a squash commit', () => {
  const shownText = () => ({
    commitTitle: document.querySelector('[data-commit-title]')?.textContent,
    commitBody: document.querySelector('[data-commit-body]')?.textContent,
  });
  const confirm = () => inDialog().getByRole<HTMLButtonElement>('button', { name: 'Merge' });
  const choose = (name: string) => fireEvent.click(inDialog().getByRole('radio', { name }));
  /** One read of the text: held until it is answered. */
  const holdText = () => {
    const read = Promise.withResolvers<SquashMessage>();
    const squashMessages = vi
      .spyOn(changeRequestAnswers['text-loading'], 'squashMessage')
      .mockReturnValue(read.promise as Promise<never>);

    return { ...read, squashMessages };
  };

  it('is sent as it is shown, with its line breaks and as plain text', async () => {
    const merge = vi.spyOn(changeRequestAnswers['text-long'], 'merge');
    await openMerge('passed', 'text-long');
    expect(shownText().commitBody).toBeUndefined();
    await showText();
    expect(inDialog().getByRole('button', { name: 'Hide' })).toBeTruthy();
    const text = shownText();
    expect(text.commitBody).toMatch(/^## Summary\n\nThe form [^]*\n<b>Not bold<\/b> and \*\*not/);
    expect(document.querySelector('[data-commit-body]')?.children).toHaveLength(0);
    fireEvent.click(confirm());

    await waitFor(() => expect(merge).toHaveBeenCalledOnce());
    expect(merge.mock.calls[0]).toEqual([expect.objectContaining({ method: 'squash', ...text })]);
  });

  it('is the same, and not read again, after another method was looked at', async () => {
    const { resolve, squashMessages } = holdText();
    await openMerge('methods', 'text-loading');
    resolve(squashMessage(undefined, { commitBody: 'Closes #41' }));
    await waitFor(() => expect(confirm().disabled).toBe(false));
    pressInDialog('Change');
    choose('Rebase');
    expect(inDialog().queryByText('Commit description')).toBeNull();
    expect(confirm().disabled).toBe(false);
    choose('Squash');
    fireEvent.blur(window);
    fireEvent.focus(window);
    await showText();
    expect(shownText().commitBody).toBe('Closes #41');
    expect(squashMessages).toHaveBeenCalledOnce();

    // Another opening asks about the pull request as it is then.
    pressInDialog('Cancel');
    await press('Merge');
    await waitFor(() => expect(squashMessages).toHaveBeenCalledTimes(2));
  });

  it('is of the commits that are merged: somebody pushed between two openings', async () => {
    const mine = { commitBody: 'Co-authored-by: Anna Nowak <anna.nowak@example.com>' };
    const theirs = { commitBody: 'Co-authored-by: Jan Kowalski <jan@example.com>' };
    const pushed = squashMessage(undefined, { ...theirs, headCommit: PUSHED });
    const merge = vi.spyOn(changeRequestAnswers['text-long'], 'merge');
    const reads = vi
      .spyOn(changeRequestAnswers['text-long'], 'squashMessage')
      .mockResolvedValueOnce(squashMessage(undefined, mine));
    await openMerge('passed', 'text-long');
    await showText();
    expect(shownText()).toMatchObject(mine);
    pressInDialog('Cancel');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // The page still knows the old commit: the dialog reads the pull request, then the text of it.
    const last = Promise.withResolvers<typeof pushed>();
    reads.mockResolvedValueOnce(pushed).mockReturnValueOnce(last.promise);
    await press('Merge');
    expect(document.querySelector('[data-description-loading]')).toBeTruthy();
    expect(await inDialog().findByText('Into main as one commit:')).toBeTruthy();
    await waitFor(() => expect(reads).toHaveBeenCalledTimes(3));
    expect(document.querySelector('[data-description-loading]')).toBeTruthy();
    expect(confirm().disabled).toBe(true);
    last.resolve(pushed);
    await showText();
    expect(shownText()).toMatchObject(theirs);
    fireEvent.click(confirm());

    await waitFor(() => expect(merge).toHaveBeenCalledOnce());
    expect(merge.mock.calls[0]).toEqual([
      expect.objectContaining({ ...theirs, headCommit: PUSHED }),
    ]);
  });

  it('is not sent with other commits than its own', async () => {
    await openMerge('passed', 'text-of-others');
    expect(await inDialog().findByText('Pull request has new commits')).toBeTruthy();
    expect(inDialog().getByRole('button', { name: 'Check again' })).toBeTruthy();
    expect(inDialog().queryByRole('button', { name: 'Merge' })).toBeNull();
  });

  it('closes the dialog after a push that needs a review, and leads the focus to the page', async () => {
    render(<ChangeRequestPage page="ci" scenario="passed" answer="text-pushed-blocked" />);
    await press('Merge');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText("Can't merge yet: waiting for review")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull();
    const result = screen.getByRole('heading', { name: 'Merge' });
    await waitFor(() => expect(document.activeElement).toBe(result));
  });

  it.each(['another method', 'a closed dialog', 'a merge'])(
    'does not change the dialog after a push that was read too late: %s',
    async (then) => {
      const held = Promise.withResolvers<void>();
      const reads = vi
        .spyOn(changeRequestAnswers['text-pushed'], 'readPushed')
        .mockReturnValue(held.promise);
      const texts = vi.spyOn(changeRequestAnswers['text-pushed'], 'squashMessage');
      await openMerge('methods', 'text-pushed');
      await waitFor(() => expect(reads).toHaveBeenCalled());
      if (then === 'a closed dialog') {
        pressInDialog('Cancel');
      } else {
        pressInDialog('Change');
        choose('Rebase');
        if (then === 'a merge') {
          fireEvent.click(confirm());
        }
      }

      held.resolve();
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(texts).toHaveBeenCalledOnce();
      if (then === 'another method') {
        expect(inDialog().getByText('Into main as 5 commits:')).toBeTruthy();
        expect(confirm().disabled).toBe(false);
      } else {
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      }
    },
  );

  it('has no row when the commit has only a title', async () => {
    const merge = vi.spyOn(changeRequestAnswers['text-none'], 'merge');
    await openMerge('passed', 'text-none');
    await waitFor(() => expect(confirm().disabled).toBe(false));
    expect(inDialog().queryByText('Commit description')).toBeNull();
    fireEvent.click(confirm());

    await waitFor(() => expect(merge).toHaveBeenCalledOnce());
    expect(merge.mock.calls[0]).toEqual([expect.objectContaining({ commitBody: '' })]);
  });

  it('is waited for in its place, without a blue button', async () => {
    const { resolve } = holdText();
    await openMerge('passed', 'text-loading');
    const { commitTitle } = shownText();
    expect(document.querySelector('[data-description-loading]')?.textContent).toBe(
      'Commit descriptionLoading…',
    );
    expect(confirm().disabled).toBe(true);
    expect(confirm().className).not.toContain('bg-action-primary');

    resolve(squashMessage());
    await waitFor(() => expect(confirm().disabled).toBe(false));
    expect(confirm().className).toContain('bg-action-primary');
    expect(shownText().commitTitle).toBe(commitTitle);
  });

  const note = () => document.querySelector('[data-authors-incomplete]')?.textContent;
  const said = () => inDialog().getByRole('status').textContent;
  const INCOMPLETE = 'The list of co-authors may be incomplete.';

  it('says that co-authors can be missing, with the description closed and open', async () => {
    const { resolve } = holdText();
    await openMerge('methods', 'text-loading');
    expect(note()).toBeUndefined();
    resolve(squashMessage(undefined, { authorsIncomplete: true }));
    await waitFor(() => expect(confirm().disabled).toBe(false));
    expect(note()).toBe(INCOMPLETE);
    // Without opening anything, also for who hears it.
    expect(said()).toBe(`PR ready to mergeInto main as one commit: ${INCOMPLETE}`);
    await showText();
    expect(note()).toBe(INCOMPLETE);
    expect(shownText().commitBody).not.toContain(INCOMPLETE);

    pressInDialog('Change');
    choose('Rebase');
    expect(note()).toBeUndefined();
    expect(said()).not.toContain(INCOMPLETE);
  });

  it('says so too when the commit has only a title', async () => {
    await openMerge('passed', 'text-none-authors-incomplete');
    await waitFor(() => expect(note()).toBe(INCOMPLETE));
    expect(said()).toContain(INCOMPLETE);
    expect(inDialog().queryByText('Commit description')).toBeNull();
  });

  it('says nothing of co-authors when all were read', async () => {
    await openMerge('passed');
    await waitFor(() => expect(confirm().disabled).toBe(false));
    expect(note()).toBeUndefined();
    expect(said()).toBe('PR ready to mergeInto main as one commit:');
  });

  it('keeps the focus in the dialog, and a second click away from Merge, on "Check again"', async () => {
    const read = vi.spyOn(changeRequestAnswers['text-host-silent'], 'squashMessage');
    await openMerge('passed', 'text-host-silent');
    const status = inDialog().getByRole('status');
    await waitFor(() =>
      expect(status.textContent).toContain('The commit description could not be read'),
    );
    const again = inDialog().getByRole('button', { name: 'Check again' });
    again.focus();
    read.mockResolvedValue(squashMessage() as never);
    fireEvent.click(again);
    expect(document.activeElement).toBe(screen.getByRole('dialog'));

    // The text is there at once; the button in the same place still waits.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(read).toHaveBeenCalledTimes(2);
    expect(confirm()).not.toBe(again);
    expect(confirm().disabled).toBe(true);
    await waitFor(() => expect(confirm().disabled).toBe(false));
    // One live region, so that each status is announced.
    expect(inDialog().getByRole('status')).toBe(status);
    expect(document.activeElement).toBe(screen.getByRole('dialog'));
  });

  it('leaves no wait for a second click behind once the page is gone', async () => {
    const { unmount } = await openMerge('passed', 'text-host-silent');
    const again = await inDialog().findByRole('button', { name: 'Check again' });
    const started = vi.spyOn(window, 'setTimeout');
    const cleared = vi.spyOn(window, 'clearTimeout');
    fireEvent.click(again);
    const wait = started.mock.calls.findIndex(([, after]) => after === 600);
    unmount();

    expect(wait).toBeGreaterThan(-1);
    expect(cleared).toHaveBeenCalledWith(started.mock.results[wait]!.value);
  });

  it.each<[ChangeRequestAnswer, string]>([
    ['text-forbidden', 'You do not have permission to view this resource.'],
    ['text-not-found', 'This branch has no #82.'],
    ['text-pushed-host-silent', 'GitHub does not answer.'],
    ['text-pushed-unread', 'SpecFlow does not answer.'],
  ])('says why it cannot be read: %s', async (answer, reason) => {
    await openMerge('passed', answer);
    expect(await inDialog().findByText(reason)).toBeTruthy();
    expect(inDialog().getByText('The commit description could not be read')).toBeTruthy();
    expect(inDialog().getByRole('button', { name: 'Check again' })).toBeTruthy();
  });

  it.each<[ChangeRequestAnswer, string]>([
    ['text-unread', 'SpecFlow does not answer.'],
    ['text-host-silent', 'GitHub does not answer.'],
  ])('stops only a squash when it cannot be read: %s', async (answer, reason) => {
    const read = vi.spyOn(
      changeRequestAnswers[answer] as Required<ChangeRequestWrites>,
      'squashMessage',
    );
    await openMerge('methods', answer);
    expect(await inDialog().findByText('The commit description could not be read')).toBeTruthy();
    expect(inDialog().getByText(reason)).toBeTruthy();
    expect(inDialog().queryByRole('button', { name: 'Merge' })).toBeNull();
    pressInDialog('Change');
    choose('Rebase');
    expect(confirm().disabled).toBe(false);
    choose('Squash');
    const again = await inDialog().findByRole('button', { name: 'Check again' });

    read.mockResolvedValue(squashMessage());
    fireEvent.click(again);
    await waitFor(() => expect(confirm().disabled).toBe(false));
    await showText();
    expect(shownText().commitBody).toContain('Closes #41');
  });
});

describe('what came of a merge', () => {
  it('closes the dialog and leads the focus to the result', async () => {
    await openMerge('passed', 'merged');
    pressInDialog('Merge');

    expect(await screen.findByText(/^Merged today at /)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { name: 'Merge', description: /^Merged today at [^.]+$/ }),
      ),
    );
  });

  it('is said with the heading by the title of the run alone', async () => {
    await openMerge('passed', 'merged-other-commit-unread');
    pressInDialog('Merge');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const heading = screen.getByRole('heading', { name: 'Merge', description: '#82 is merged' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('names another commit than the confirmed one', async () => {
    await openMerge('passed', 'merged-other-commit');
    pressInDialog('Merge');
    expect(await screen.findByText('Another commit was merged: 1a2b3c4.')).toBeTruthy();
  });

  it.each<[string, ChangeRequestAnswer, ChangeRequestScenario, string, string]>([
    ['a failed read', 'merged-unread', 'passed', 'Merge', '#82 is merged'],
    ['an older read', 'merged-read-older', 'passed', 'Merge', '#82 is merged'],
    [
      'another commit and a failed read',
      'merged-other-commit-unread',
      'passed',
      'Merge',
      '#82 is mergedAnother commit was merged: 1a2b3c4.',
    ],
    [
      'a queue and an older read',
      'merge-queued-read-older',
      'ready-queue',
      'Add to queue',
      'In the merge queue',
    ],
  ])('is known after %s', async (_read, answer, scenario, confirm, text) => {
    await openMerge(scenario, answer);
    pressInDialog(confirm);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const line = document.querySelector('[data-merge-state]');
    expect(line?.textContent).toBe(text);
    // Also when the pull request, read again, still says that it is open.
    fireEvent.focus(window);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(document.querySelector('[data-merge-state]')?.textContent).toBe(text);
    expect(screen.queryByRole('button', { name: /^(Merge|Add to queue)$/ })).toBeNull();
    expect(screen.queryByText('PR ready to merge')).toBeNull();
  });

  it('is known for longer than the browser keeps other answers', async () => {
    const answered = Date.now();
    const view = await openMerge('passed', 'merged-read-older');
    pressInDialog('Merge');
    await screen.findByText('#82 is merged');
    view.unmount();

    vi.spyOn(Date, 'now').mockReturnValue(answered + 60 * 60_000);
    render(<ChangeRequestPage page="ci" scenario="passed" />);
    expect(await screen.findByText('#82 is merged')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull();
  });

  it('is asked for again only with the right to merge', async () => {
    const view = await openMerge('passed', 'merge-not-confirmed');
    pressInDialog('Merge');
    fireEvent.click(await button('Close window'));
    expect(await button('Retry')).toBeTruthy();
    view.unmount();

    render(<ChangeRequestPage page="ci" scenario="no-merge-right" />);
    expect(await screen.findByText('GitHub did not confirm the merge')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('says why the pull request could not be read again', async () => {
    await openMerge('passed', 'merge-ci-changed-unread');
    pressInDialog('Merge');
    await press('Check again');
    expect(await screen.findByText('GitHub does not answer.')).toBeTruthy();
    expect(inDialog().getByText('Nothing was merged.')).toBeTruthy();
  });

  it.each<[ChangeRequestAnswer, RegExp, string | undefined]>([
    ['merge-new-commits', /has new commitsNothing was merged/, 'Check again'],
    ['merge-ci-changed', /CI result has changed/, 'Check again'],
    ['merge-blocked', /Not merged1 more approval is needed\./, undefined],
    ['merge-checking', /GitHub is still checking/, 'Check again'],
    ['merge-refused', /GitHub refused the mergeSee the reason on GitHub/, undefined],
    ['merge-auth', /Sign in to the GitHub CLI/, 'Retry'],
    ['merge-moved', /The repository has moved. Update the remote URL/, 'Retry'],
    ['merge-forbidden', /do not have permission to merge in SpecFlow/, undefined],
    ['merge-not-confirmed', /did not confirm the merge#82 is still open/, 'Retry'],
    ['merge-unknown', /not known whether it was mergedGitHub does not answer/, 'Check again'],
    ['merge-other', /#82 is already being mergedMethod: rebase/, undefined],
    ['merge-lost', /Checking whether #82 is merged/, undefined],
  ])('%s', async (answer, text, next) => {
    await openMerge('passed', answer);
    pressInDialog('Merge');

    await waitFor(() => expect(screen.getByRole('dialog').textContent).toMatch(text));
    const actions = inDialog()
      .getAllByRole('button')
      .map((one) => one.textContent)
      .filter((name) => /again|Retry|Merge/.test(name));
    expect(actions).toEqual(next ? [next] : []);
  });

  it('goes on after the dialog is closed, and after a reload', async () => {
    const answer = Promise.withResolvers<never>();
    vi.spyOn(changeRequestAnswers.merging, 'merge').mockReturnValue(answer.promise);
    const { unmount } = await openMerge('passed', 'merging');
    pressInDialog('Merge');
    // In the place of the state that was ready; the button gave the focus to the dialog.
    await waitFor(() =>
      expect(inDialog().getByRole('status').textContent).toBe('Merging…Into main as one commit:'),
    );
    expect(inDialog().queryByText('PR ready to merge')).toBeNull();
    expect(inDialog().queryByRole('button', { name: /Merg/ })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('dialog'));
    fireEvent.click(await button('Close window'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.querySelector('[data-merge-state="sending"]')?.textContent).toMatch(/Merging/);
    expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull();

    unmount();
    render(<ChangeRequestPage page="ci" scenario="passed" />);
    await waitFor(() =>
      expect(document.querySelector('[data-merge-state="sending"]')).toBeTruthy(),
    );
    answer.reject(new Error('cut'));
    await waitFor(() =>
      expect(document.querySelector('[data-merge-state="checking"]')).toBeTruthy(),
    );
  });

  /** The band after the dialog was closed before the answer. */
  async function refuseBehind(answer: ChangeRequestAnswer) {
    const { merge } = changeRequestAnswers[answer] as { merge: () => Promise<never> };
    const wait = Promise.withResolvers<undefined>();
    vi.spyOn(changeRequestAnswers[answer] as { merge: typeof merge }, 'merge').mockImplementation(
      () => wait.promise.then(merge),
    );
    await openMerge('passed', answer);
    pressInDialog('Merge');
    fireEvent.click(await button('Close window'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    wait.resolve(undefined);
    await waitFor(() =>
      expect(document.querySelector('[data-merge-state="refused"]')).toBeTruthy(),
    );
  }

  it.each<[ChangeRequestAnswer, string, string]>([
    ['merge-moved', 'Not mergedThe repository has moved. Update the remote URL.', 'Retry'],
    ['merge-changed', 'Pull request has changedNothing was merged.', 'Check again'],
    ['merge-refused', 'GitHub refused the mergeSee the reason on GitHub', 'Check again'],
  ])('%s takes the place of the readiness on the page', async (answer, text, next) => {
    await refuseBehind(answer);
    const line = document.querySelector('[data-merge-state="refused"]');
    // Once, and not again under the line with the commits.
    expect(line?.textContent.replaceAll('\u00a0', ' ')).toBe(
      `${text}${next}The PR has 5 commitsView changes`,
    );
    expect(screen.queryByText('PR ready to merge')).toBeNull();
    expect(
      [...(line?.querySelectorAll('button') ?? [])].map(({ textContent }) => textContent),
    ).toEqual([next, 'View changes']);
    if (next === 'Check again') {
      await press(next);
      expect(await screen.findByRole('dialog')).toBeTruthy();
      expect(inDialog().getByText('PR ready to merge')).toBeTruthy();
    }
  });

  it('says a refusal on the page after its dialog, until the pull request changes', async () => {
    let now: ChangeRequestScenario = 'passed';
    render(
      <ChangeRequestPage
        page="ci"
        scenario="passed"
        answer="merge-moved"
        hold={{
          ...createReadHold(),
          over: (of, api) =>
            of === 'pulls'
              ? {
                  ...api,
                  details: (...args: Parameters<ChangeRequestsApi['details']>) =>
                    fakeChangeRequestsApi(now).details(...args),
                }
              : api,
        }}
      />,
    );
    await press('Merge');
    await waitFor(() => expect(document.querySelector('[data-description-loading]')).toBeNull());
    pressInDialog('Merge');
    fireEvent.click(await button('Close window'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const refused = () => document.querySelector('[data-merge-state="refused"]');
    expect(refused()?.textContent).toContain('The repository has moved.');
    // What opened the dialog is gone: the focus goes to what names the place.
    await waitFor(() => expect(document.activeElement?.tagName).toBe('H2'));

    const refusedAt = Date.now();
    const comeBack = async (minutes: number) => {
      vi.spyOn(Date, 'now').mockReturnValue(refusedAt + minutes * 60_000);
      act(() => focusManager.onFocus());
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    };

    await comeBack(1);
    expect(refused()).toBeTruthy();

    now = 'ci-failed-allowed';
    await comeBack(2);
    expect(refused()).toBeNull();
    expect(await button('Merge')).toBeTruthy();
  });

  it('gives the focus back to the button after Escape', async () => {
    await openMerge('passed');
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const merge = await button('Merge');
    await waitFor(() => expect(document.activeElement).toBe(merge));
  });

  it('decides again about the pull request as it is now', async () => {
    await openMerge('passed', 'merge-ci-changed');
    pressInDialog('Merge');
    await press('Check again');
    expect(await screen.findByText('CI has not finished')).toBeTruthy();
    expect(inDialog().getByRole('button', { name: 'Merge without waiting' })).toBeTruthy();
  });
});

describe('a draft', () => {
  it('is ready after the answer', async () => {
    render(<ChangeRequestPage page="ci" scenario="draft" answer="ready" />);
    await press('Mark as ready');
    expect(await screen.findByText('PR ready to merge')).toBeTruthy();
  });

  it.each<[ChangeRequestAnswer, string]>([
    ['ready-refused', 'GitHub did not mark it as ready.'],
    ['ready-unknown', 'GitHub does not answer.'],
  ])('%s', async (answer, text) => {
    render(<ChangeRequestPage page="ci" scenario="draft" answer={answer} />);
    await press('Mark as ready');
    expect(await screen.findByText(text)).toBeTruthy();
    expect(await button('Mark as ready')).toBeTruthy();
  });
});
