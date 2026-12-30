// @vitest-environment jsdom
import { createMemoryHistory } from '@tanstack/react-router';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { stubLayoutApis } from '../../../../../test-support/app/stubLayoutApis';
import {
  ChangeRequestPage,
  type ChangeRequestPageProps,
} from '../../change-requests/ChangeRequestPage.stories-support';

beforeEach(stubLayoutApis);
afterEach(cleanup);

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
    ...(section()!.querySelector('[data-pull-summary]')?.querySelectorAll('.grid > span') ?? []),
  ].map((line) => line.textContent.replaceAll('\u00a0', ' '));

describe('the pull request of the Branch page', () => {
  it('leads with the open one, and to its checks', async () => {
    const history = createMemoryHistory({ initialEntries: ['/specs/nevo-6/repository'] });
    show({ scenario: 'running', history });

    await rows();
    expect(screen.getByRole('heading', { name: 'Pull request #82' })).toBeTruthy();
    // The title is the target, to what it changes.
    expect(
      screen.getByRole('button', {
        name: 'feat(booking): reservation form with an availability check',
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
      'The version on GitHub is ready to merge.',
    ]);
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
