// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubLayoutApis } from '../../../../../test-support/app/stubLayoutApis';
import {
  changeRequestAnswers,
  type ChangeRequestAnswer,
} from '../changeRequestAnswers.stories-support';
import type { ChangeRequestScenario } from '../changeRequests.stories-support';
import { ChangeRequestPage } from '../ChangeRequestPage.stories-support';
import { forgetMerge } from './mergeRun';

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

/** The page with the merge of its pull request open. */
async function openMerge(
  scenario: ChangeRequestScenario,
  answer?: ChangeRequestAnswer,
  remote: 'in-sync' | 'to-push' = 'in-sync',
  { rebasing = false } = {},
) {
  const view = render(
    <ChangeRequestPage
      page="ci"
      scenario={scenario}
      remote={remote}
      rebasing={rebasing}
      {...(answer ? { answer } : {})}
    />,
  );
  await press(/^(Merge|Add to queue)$/);
  await screen.findByRole('dialog');

  return view;
}

describe('the confirmation of a merge', () => {
  it.each<[ChangeRequestScenario, string, string]>([
    ['passed', 'Into main as one commit:', 'Merge'],
    ['merge-commit', 'Into main as 5 commits and a merge commit:', 'Merge'],
    ['squash-untitled', 'Into main as one commit. GitHub gives it a title.', 'Merge'],
    ['ready-queue', 'Into main through the queue:', 'Add to queue'],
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
    expect(inDialog().getByText('3 commits with code will not go into main')).toBeTruthy();
    expect(inDialog().queryByText(/A local rebase is in progress/)).toBeNull();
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

describe('what came of a merge', () => {
  it('closes the dialog and leads the focus to the result', async () => {
    await openMerge('passed', 'merged');
    pressInDialog('Merge');

    const result = await screen.findByRole('heading', { name: 'Merged today' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(result));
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
    expect(screen.queryByText('Ready to merge')).toBeNull();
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
  ])('%s takes the place of "Ready to merge" on the page', async (answer, text, next) => {
    await refuseBehind(answer);
    const line = document.querySelector('[data-merge-state="refused"]');
    expect(line?.textContent).toContain(text);
    expect(screen.queryByText('Ready to merge')).toBeNull();
    expect(
      [...(line?.querySelectorAll('button') ?? [])].map(({ textContent }) => textContent),
    ).toEqual([next]);
    if (next === 'Check again') {
      await press(next);
      expect(await screen.findByRole('dialog')).toBeTruthy();
      expect(inDialog().getByText('Ready to merge')).toBeTruthy();
    }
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
    expect(await screen.findByText('Ready to merge')).toBeTruthy();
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
