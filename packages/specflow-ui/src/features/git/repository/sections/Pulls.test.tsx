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

const fact = (name: 'state' | 'left-out') =>
  section()!.querySelector(`[data-pull-fact="${name}"]`)?.textContent.replaceAll('\u00a0', ' ');

describe('pull requests of the Repository page', () => {
  it('lists the open one first, and leads to its checks', async () => {
    const history = createMemoryHistory({ initialEntries: ['/specs/nevo-6/repository'] });
    show({ scenario: 'running', history });

    expect(await rows()).toEqual([
      '#82 feat(booking): reservation form with an availability check',
      '#80 feat(booking): calendar with a day and a week viewMerged yesterday',
      expect.stringMatching(/^#79 .*Merged January 22$/),
    ]);
    expect(screen.getByRole('heading', { name: 'Pull requests' })).toBeTruthy();
    expect(fact('state')).toBe('CI running');

    fireEvent.click(screen.getAllByRole('button', { name: 'CI/CD' })[0]!);
    await waitFor(() => expect(history.location.pathname).toBe('/specs/nevo-6/ci'));
    expect(history.location.search).toContain('number=82');
  });

  it.each([
    ['draft', 'Draft, CI passed'],
    ['review', 'Waiting for review'],
    ['conflict', "Can't merge: conflict with main"],
    ['behind', 'Branch behind main'],
    ['queued', 'In the merge queue'],
    ['no-checks', undefined],
  ] as const)('says what the host says of the open one: %s', async (scenario, text) => {
    show({ scenario });
    await rows();
    expect(fact('state')).toBe(text);
  });

  it.each([
    ['closed', /Closed today at .*, not merged$/],
    ['other-base', /Merged into release\/1\.4$/],
  ] as const)('says how an earlier one ended: %s', async (scenario, text) => {
    show({ scenario });
    expect(await rows()).toEqual(expect.arrayContaining([expect.stringMatching(text)]));
  });

  it('says what the open one does not have, before what the host says', async () => {
    show({ scenario: 'passed', remote: 'to-push', uncommitted: true });
    await rows();

    expect(fact('left-out')).toMatch(/^The PR leaves out: 5 unpushed commits.* and 2 uncommitted/);
    const facts = [...section()!.querySelectorAll('[data-pull-fact]')];
    expect(facts.map((one) => one.getAttribute('data-pull-fact'))).toEqual(['left-out', 'state']);
    expect(fact('state')).toBe('The version on GitHub is ready to merge');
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
    expect((await rows())[0]).toMatch(/^!82 /);
    expect(screen.getByRole('heading', { name: 'Merge requests' })).toBeTruthy();
  });

  it('keeps the rows when the host cannot be reached', async () => {
    show({ scenario: 'unreachable' });
    expect(await screen.findByText(/^Cannot reach GitHub\. Data from/)).toBeTruthy();
    expect(await rows()).toHaveLength(3);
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
