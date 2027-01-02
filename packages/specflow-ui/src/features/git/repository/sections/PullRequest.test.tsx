// @vitest-environment jsdom
import { createMemoryHistory } from '@tanstack/react-router';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubLayoutApis } from '../../../../../test-support/app/stubLayoutApis';
import {
  ChangeRequestPage,
  type ChangeRequestPageProps,
} from '../../change-requests/ChangeRequestPage.stories-support';
import { changeRequestAnswers } from '../../change-requests/changeRequestAnswers.stories-support';
import { knownLeftOut } from './NextStep';
import { CiStateIcon } from '../../change-requests/stateIcons';
import { forgetMerge } from '../../change-requests/merge/mergeRun';

beforeEach(() => {
  stubLayoutApis();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  forgetMerge('nevo-6', 82);
  vi.restoreAllMocks();
});

const show = (props: Partial<ChangeRequestPageProps> = {}) =>
  render(<ChangeRequestPage page="repository" {...props} />);

const section = () => document.querySelector('[data-repository-section="pulls"]');
const rows = async () => {
  await waitFor(() => expect(section()?.querySelector('[data-pull-request]')).toBeTruthy());

  return [...section()!.querySelectorAll('[data-pull-request]')].map((row) => row.textContent);
};

/** How CI stands, with the numbers beside it. */
const ci = () => section()!.querySelector('[data-pull-ci]')?.textContent.replaceAll('\u00a0', ' ');
/** What stands under it: at most two lines. */
const said = () =>
  [
    ...(section()!
      .querySelector('[data-pull-summary]')
      ?.querySelectorAll('[data-status-text] > div') ?? []),
  ].map((line) => line.textContent.replaceAll('\u00a0', ' '));

it('leaves out what the last read says, and nothing is said of it until there is one', () => {
  const leftOut = (isRemoteKnown: boolean, ...waiting: 'push'[]) =>
    knownLeftOut(
      { model: { isRemoteKnown, remoteBranch: undefined }, waiting: new Set(waiting) },
      { state: 'open' },
    );

  expect(leftOut(true)?.total).toBe(0);
  expect(leftOut(true, 'push')).toBeUndefined();
  expect(leftOut(false)).toBeUndefined();
});

describe('the pull request of the Branch page', () => {
  it('leads with the open one, and to its checks', async () => {
    const history = createMemoryHistory({ initialEntries: ['/specs/nevo-6/repository'] });
    show({ scenario: 'running', history });

    await rows();
    expect(screen.getByRole('heading', { name: 'Pull request #82' })).toBeTruthy();
    // The title is the target, to what it changes; the focus of a new one comes to it alone.
    expect(
      screen.getByRole('button', {
        name: 'Pull request #82, feat(booking): reservation form with an availability check',
      }),
    ).toBeTruthy();
    expect(ci()).toMatch(/^CI running · \d of \d (required )?checks/);

    fireEvent.click(screen.getByRole('button', { name: 'Open CI/CD' }));
    await waitFor(() => expect(history.location.pathname).toBe('/specs/nevo-6/ci'));
    expect(history.location.search).toContain('number=82');
  });

  it.each([
    ['draft', 'Draft'],
    ['review', 'Waiting for review'],
    ['conflict', "Can't merge: conflict with main"],
    ['behind', 'Branch behind main'],
    ['queued', 'In the merge queue'],
  ] as const)('says what the host says of the open one: %s', async (scenario, text) => {
    show({ scenario });
    await rows();
    expect(ci()).toMatch(/^CI passed/);
    expect(said()).toEqual([text]);
  });

  it.each([
    ['closed', /Closed today at .*, not merged$/],
    ['other-base', /Merged into release\/1\.4$/],
  ] as const)('says how an earlier one ended: %s', async (scenario, text) => {
    show({ scenario });
    fireEvent.click(await screen.findByRole('button', { name: /^Earlier PR/ }));
    expect(
      [...document.querySelectorAll('[data-repository-section="earlier"] [data-pull-request]')].map(
        (row) => row.textContent,
      ),
    ).toEqual(expect.arrayContaining([expect.stringMatching(text)]));
  });

  it('shows the last one under its own heading once it was merged, without its checks', async () => {
    show({ scenario: 'merged-behind' });
    await rows();

    expect(screen.getByRole('heading', { name: 'Pull request' })).toBeTruthy();
    expect(said()).toEqual([expect.stringMatching(/^Merged /)]);
    expect(screen.queryByRole('button', { name: 'Open CI/CD' })).toBeNull();
  });

  it('keeps the earlier ones closed under the history', async () => {
    show({ scenario: 'running' });
    const earlier = await screen.findByRole('button', { name: 'Earlier PRs (2)' });
    expect(earlier.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: /^#80/ })).toBeNull();

    fireEvent.click(earlier);
    const group = document.querySelector('[data-repository-section="earlier"]')!;
    expect(
      [...group.querySelectorAll('[data-pull-request]')].map((row) => row.textContent),
    ).toEqual([
      '#80 feat(booking): calendar with a day and a week viewMerged yesterday',
      expect.stringMatching(/^#79 .*Merged January 22$/),
    ]);
  });

  it('says what the open one does not have, before what the host says', async () => {
    show({ scenario: 'passed', remote: 'to-push', uncommitted: true });
    await rows();

    expect(said()).toEqual([
      expect.stringMatching(/^The PR leaves out 5 commits.* and 2 files\.$/),
      'The version on GitHub is ready to merge',
    ]);
  });

  it('has the same tick beside passed CI as the CI/CD page', async () => {
    show({ scenario: 'passed' });
    await rows();
    const { container } = render(<CiStateIcon state="passed" />);

    expect(section()!.querySelector('[data-pull-ci="passed"] svg')?.outerHTML).toBe(
      container.querySelector('svg')!.outerHTML,
    );
  });

  const action = () => section()!.querySelector('[data-section-action]')?.textContent;

  it.each([
    ['passed', 'Merge', false],
    ['ready-queue', 'Add to queue', false],
    ['running', 'Open CI/CD', false],
    ['ci-failed-allowed', 'Open CI/CD', true],
    ['review', 'Open PR', false],
    ['queued', undefined, false],
    ['no-merge-right', undefined, false],
  ] as const)('has one button for the next step: %s', async (scenario, name, mergesAnyway) => {
    show({ scenario });
    await rows();
    await waitFor(() => expect(action()).toBe(name));
    // Where the button leads elsewhere, a merge that the host allows is still one press away.
    expect(screen.queryAllByRole('button', { name: 'Merge' })).toHaveLength(
      name === 'Merge' || mergesAnyway ? 1 : 0,
    );
    expect(screen.queryAllByRole('button', { name: 'Open CI/CD' })).toHaveLength(1);
  });

  it('leads to the host with a link that names the pull request', async () => {
    show({ scenario: 'review' });
    const link = await screen.findByRole('link', { name: 'Open PR #82 on GitHub' });
    expect(link.getAttribute('href')).toMatch(/\/pull\/82$/);
  });

  it('leads to the button of the next step in the state of the branch', async () => {
    show({ scenario: 'passed', remote: 'to-push', uncommitted: true });
    const next = await screen.findByRole('button', { name: 'Next step: Commit' });
    expect(action()).toBeUndefined();

    fireEvent.click(next);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Commit' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('merges from here, and says how it ended', async () => {
    const merge = vi.spyOn(changeRequestAnswers.merged, 'merge');
    show({ scenario: 'passed', answer: 'merged' });
    fireEvent.click(await screen.findByRole('button', { name: 'Merge' }));
    const dialog = within(await screen.findByRole('dialog'));
    await waitFor(() => expect(document.querySelector('[data-description-loading]')).toBeNull());
    fireEvent.click(dialog.getByRole('button', { name: 'Merge' }));

    await waitFor(() => expect(merge).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(said()).toEqual([expect.stringMatching(/^Merged /)]));
    expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull();
  });

  it('follows a merge whose answer did not come', async () => {
    show({ scenario: 'passed', answer: 'merging' });
    fireEvent.click(await screen.findByRole('button', { name: 'Merge' }));
    const dialog = within(await screen.findByRole('dialog'));
    await waitFor(() => expect(document.querySelector('[data-description-loading]')).toBeNull());
    fireEvent.click(dialog.getByRole('button', { name: 'Merge' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Close window' }));

    await waitFor(() => expect(section()!.querySelector('[data-merge-state]')).toBeTruthy());
    expect(action()).toBeUndefined();
  });

  it.each([
    ['update-first', 'behind', 'Update the branch first.'],
    ['first-after-agent', 'up-to-date', /^The agent is working/],
  ] as const)('says what a new one waits for: %s', async (scenario, update, text) => {
    show({ scenario, update });
    expect(await screen.findByText(text)).toBeTruthy();
    const create = screen.getByRole<HTMLButtonElement>('button', { name: 'Create PR' });
    expect(create.disabled).toBe(true);
    const reason = document.getElementById(create.getAttribute('aria-describedby') ?? '');
    expect(reason?.textContent).toMatch(text);
  });

  it('offers nothing where everything of the branch was merged', async () => {
    show({ scenario: 'merged-behind', update: 'behind' });
    await rows();
    expect(screen.queryByRole('button', { name: 'Create PR' })).toBeNull();
  });

  it('uses the word of the provider', async () => {
    show({ scenario: 'gitlab' });
    expect(await screen.findByRole('heading', { name: 'Merge request !82' })).toBeTruthy();
  });

  it('keeps the rows when the host cannot be reached', async () => {
    show({ scenario: 'unreachable' });
    expect(await screen.findByText(/^Cannot reach GitHub\. Data from/)).toBeTruthy();
    expect(await rows()).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Earlier PRs (2)' })).toBeTruthy();
  });

  it('names what to set when the token is missing', async () => {
    show({ scenario: 'token-missing' });
    expect(await screen.findByText('Set a valid GitHub token to see them.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Variable' })).toBeTruthy();
  });

  it('has no section where there is none and none can be created', async () => {
    show({ scenario: 'none' });
    await screen.findByText('Repository details');
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(section()).toBeNull();
  });
});
