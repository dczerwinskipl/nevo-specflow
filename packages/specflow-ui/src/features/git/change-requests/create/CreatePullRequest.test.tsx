// @vitest-environment jsdom
import { createMemoryHistory } from '@tanstack/react-router';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubLayoutApis } from '../../../../../test-support/app/stubLayoutApis';
import {
  changeRequestAnswers,
  type ChangeRequestAnswer,
} from '../changeRequestAnswers.stories-support';
import {
  ChangeRequestPage,
  type ChangeRequestPageProps,
} from '../ChangeRequestPage.stories-support';

beforeEach(stubLayoutApis);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const inDialog = () => within(screen.getByRole('dialog'));
const pressInDialog = (name: string) => fireEvent.click(inDialog().getByRole('button', { name }));
const title = () => inDialog().getByRole<HTMLInputElement>('textbox', { name: 'Title' });
const TYPED = 'feat: my own title';
/** While the texts cannot be changed the title is text. */
const isReadOnly = () =>
  expect(screen.getByRole('dialog').querySelector('[data-create-fields="read-only"]')).toBeTruthy();
const failedStep = () =>
  screen.getByRole('dialog').querySelector('[data-progress-segment="danger"]');

/** The Repository page with the form of a new pull request. */
async function openForm(answer: ChangeRequestAnswer, props: Partial<ChangeRequestPageProps> = {}) {
  render(
    <ChangeRequestPage page="repository" scenario="first-available" answer={answer} {...props} />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Create pull request' }));
  await screen.findByRole('dialog');
}

async function submit(answer: ChangeRequestAnswer) {
  await openForm(answer);
  await waitFor(() => expect(title().value).toBe('feat: calendar and reservations'));
  fireEvent.change(title(), { target: { value: TYPED } });
  fireEvent.click(inDialog().getByRole('button', { name: /^(Create|Push and create)$/ }));
}

describe('the form of a new pull request', () => {
  it('starts with the texts of the Runtime and sends what the user made of them', async () => {
    const create = vi.spyOn(changeRequestAnswers.created, 'create');
    await submit('created');

    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(create.mock.calls[0]).toEqual([
      {
        operationId: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
        branch: 'feature/nevo-3-single-sign-on',
        head: 'a1'.repeat(20),
        base: 'main',
        title: TYPED,
        description: expect.stringContaining('- Reservation form') as string,
        draft: false,
      },
    ]);
  });

  it('says what the push sends and what stays out', async () => {
    await openForm('form-push', { uncommitted: true });
    expect(await inDialog().findByText('The push sends 5 commits')).toBeTruthy();
    expect(
      await inDialog().findByText('2 uncommitted files will not be in the pull request'),
    ).toBeTruthy();
    expect(inDialog().getByRole('button', { name: 'Push and create' })).toBeTruthy();
  });

  it('asks for a title', async () => {
    await openForm('form-push');
    await inDialog().findByRole('textbox', { name: 'Title' });
    fireEvent.change(title(), { target: { value: '  ' } });
    pressInDialog('Push and create');
    expect(inDialog().getByRole('alert').textContent).toBe('Enter a title.');
  });

  it('can be read again when the Runtime did not answer', async () => {
    await openForm('form-unread');
    expect(await inDialog().findByRole('button', { name: 'Check again' })).toBeTruthy();
    expect(inDialog().queryByRole('textbox')).toBeNull();
  });

  it('opens from another page once: its address does not ask again', async () => {
    const history = createMemoryHistory({
      initialEntries: ['/specs/nevo-6/ci'],
    });
    render(<ChangeRequestPage page="ci" scenario="next-available" history={history} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Create pull request' }));

    await screen.findByRole('dialog', { name: 'Create pull request' });
    expect(history.location.pathname).toBe('/specs/nevo-6/repository');
    await waitFor(() => expect(history.location.state.specflowCreateChangeRequest).toBeUndefined());
  });
});

describe('what came of creating one', () => {
  it('stands in the list, with the focus', async () => {
    await submit('created');
    const row = await screen.findByRole('link', { name: /^#82/ });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(row));
  });

  it('opens the one that exists', async () => {
    await submit('create-exists');
    expect(await inDialog().findByText('The pull request already exists')).toBeTruthy();
    expect(inDialog().getByText('The push succeeded.')).toBeTruthy();
    pressInDialog('Open #82');
    expect(await screen.findByRole('heading', { name: 'CI running' })).toBeTruthy();
  });

  it.each<[ChangeRequestAnswer, RegExp, string]>([
    ['create-no-drafts', /not createdThe push succeeded.*does not support drafts/, 'Create'],
    ['create-nothing-new', /already in main/, 'Retry'],
    ['create-no-base', /GitHub has no branch main/, 'Retry'],
    // The form was read again and offers to publish the branch.
    ['create-no-branch', /has no branch feature.*The push sends a new branch, 5 commits/, 'Retry'],
    ['create-refused', /GitHub refused the request/, 'Retry'],
    ['create-moved', /The repository has moved\. Update the remote URL/, 'Retry'],
    ['create-stale', /The branch has changedCheck the form/, 'Push and create'],
    ['create-push-first', /A push is needed firstCheck the form/, 'Push and create'],
    ['create-unavailable', /cannot be pushed now\. Check its state on this page/, 'Retry'],
    // The remote could not be read, or the push failed: true for both.
    ['create-fetch-failed', /not createdGit has no access to origin/, 'Retry'],
    [
      'create-push-failed',
      /The push failedGit has no access to origin\. Sign in and try again/,
      'Retry',
    ],
    ['create-push-rejected', /The push failedThe branch on origin has new commits/, 'Retry'],
    ['create-hook', /The push failedThe pre-push hook stopped the push/, 'Retry'],
  ])('%s keeps what was typed', async (answer, text, next) => {
    await submit(answer);
    await waitFor(() => expect(screen.getByRole('dialog').textContent).toMatch(text));
    expect(title().value).toBe(TYPED);
    expect(inDialog().getByRole('button', { name: next })).toBeTruthy();
  });

  it.each<[ChangeRequestAnswer, RegExp]>([
    ['create-stale-without-form', /^The branch cannot be pushed now\. Check its state/],
    [
      'create-pull-first',
      /^The branch on origin has new commits\. Check the branch status on this page/,
    ],
  ])('%s does not name a form that is gone', async (answer, text) => {
    await submit(answer);
    expect(await inDialog().findByText('Cannot create a pull request')).toBeTruthy();
    // What was typed is still there to read.
    isReadOnly();
    expect(inDialog().getByText(TYPED)).toBeTruthy();
    expect(inDialog().getByText(text)).toBeTruthy();
    expect(inDialog().queryByText(/Check the form/)).toBeNull();
  });

  it.each<[ChangeRequestAnswer, string]>([
    ['create-unknown', 'It is not known whether the pull request was created'],
    ['create-lost', 'It is not known whether the pull request was created'],
    ['create-busy', 'The pull request is already being created'],
  ])('%s is read again, not sent again', async (answer, text) => {
    await submit(answer);
    expect(await inDialog().findByText(text)).toBeTruthy();
    isReadOnly();
    expect(inDialog().getByText(TYPED)).toBeTruthy();
    expect(inDialog().getByRole('button', { name: 'Check again' })).toBeTruthy();
    expect(inDialog().queryByRole('button', { name: /create|retry/i })).toBeNull();
    pressInDialog('Check again');
    expect(await inDialog().findByText(/^Checking whether/)).toBeTruthy();
  });

  it('keeps what was typed in a closed dialog', async () => {
    await openForm('form-push');
    await inDialog().findByRole('textbox', { name: 'Title' });
    fireEvent.change(title(), { target: { value: TYPED } });
    pressInDialog('Cancel');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(await screen.findByRole('button', { name: 'Create pull request' }));
    await screen.findByRole('dialog');
    await waitFor(() => expect(title().value).toBe(TYPED));
  });
});

describe('the progress of creating one', () => {
  const step = (name: string) =>
    waitFor(() => expect(inDialog().getByRole('img', { name })).toBeTruthy(), { timeout: 4000 });

  it('names the step, never goes back, and keeps it through reads that say nothing', async () => {
    const stage = vi.spyOn(changeRequestAnswers['creating-push'], 'stage');
    stage.mockReturnValue('unknown');
    await submit('creating-push');
    await step('Step 1 of 3: Checking the branch');
    isReadOnly();
    expect(inDialog().getByText(TYPED)).toBeTruthy();
    expect(inDialog().getByRole('region', { name: 'Description' }).textContent).toContain(
      'Reservation form',
    );
    expect(inDialog().getByRole<HTMLButtonElement>('button', { name: 'Cancel' }).disabled).toBe(
      true,
    );

    stage.mockReturnValue('creating');
    await step('Step 3 of 3: Creating the pull request');
    for (const later of ['pushing', 'unknown'] as const) {
      const reads = stage.mock.calls.length;
      stage.mockReturnValue(later);
      await waitFor(() => expect(stage.mock.calls.length).toBeGreaterThan(reads), {
        timeout: 3000,
      });
      await step('Step 3 of 3: Creating the pull request');
    }

    stage.mockImplementation(() => {
      throw new Error('Too many requests');
    });
    const reads = stage.mock.calls.length;
    await waitFor(() => expect(stage.mock.calls.length).toBeGreaterThan(reads), { timeout: 3000 });
    await step('Step 3 of 3: Creating the pull request');
  }, 20_000);

  it('has no bar and reads no stage for a branch without a push', async () => {
    await submit('creating');
    expect(await inDialog().findByText('Creating the pull request')).toBeTruthy();
    expect(inDialog().queryByRole('img')).toBeNull();
  });

  it.each<[ChangeRequestAnswer, string]>([
    ['create-no-base', 'none'],
    ['create-refused-early', 'Step 1 of 3: Checking the branch'],
    ['create-push-rejected', 'Step 2 of 3: Pushing to origin'],
    ['create-no-drafts', 'Step 3 of 3: Creating the pull request'],
  ])('%s says where it stopped', async (answer, name) => {
    await submit(answer);
    await inDialog().findByRole('button', { name: /^(Retry|Create)$/ });
    if (name === 'none') {
      expect(failedStep()).toBeNull();
    } else {
      expect(inDialog().getByRole('img', { name })).toBeTruthy();
      expect(failedStep()).toBeTruthy();
    }
  });

  it('creates it without a draft where the host has none, and keeps the choice', async () => {
    const create = vi.spyOn(changeRequestAnswers['create-no-drafts'], 'create');
    await openForm('create-no-drafts');
    const draft = await inDialog().findByRole('checkbox', { name: 'Create as draft' });
    fireEvent.click(draft);
    pressInDialog('Push and create');
    const again = await inDialog().findByRole<HTMLButtonElement>('button', {
      name: 'Create without draft',
    });
    await waitFor(() => expect(again.disabled).toBe(false));
    fireEvent.click(again);
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    const sent = create.mock.calls.map((call) => call[0]);
    expect(sent.map((one) => one.draft)).toEqual([true, false]);
    expect(sent[0]!.operationId).not.toBe(sent[1]!.operationId);
    expect(
      (await inDialog().findByRole('checkbox', { name: 'Create as draft' })).getAttribute(
        'aria-checked',
      ),
    ).toBe('true');
  });
});

describe('the description', () => {
  it('is rendered on request, and what was typed stays', async () => {
    await openForm('form-push');
    await inDialog().findByRole('textbox', { name: 'Description' });
    fireEvent.click(inDialog().getByRole('button', { name: 'Show preview' }));
    const preview = inDialog().getByRole('region', { name: 'Description' });
    expect(within(preview).getByRole('heading', { name: 'Summary' })).toBeTruthy();
    expect(inDialog().queryByRole('textbox', { name: 'Description' })).toBeNull();
    pressInDialog('Edit the description');
    expect(inDialog().getByRole('textbox', { name: 'Description' }).textContent).toContain(
      '## Summary',
    );
  });

  it('says that there is none', async () => {
    await openForm('form-empty');
    await inDialog().findByRole('textbox', { name: 'Description' });
    pressInDialog('Show preview');
    expect(inDialog().getByText('No description')).toBeTruthy();
  });
});

describe('a branch that has to be pulled first', () => {
  it('is said by the state of the branch, which has the action', async () => {
    render(<ChangeRequestPage page="repository" scenario="first-after-pull" remote="to-pull" />);
    expect(
      await screen.findByText("Get this branch's new commits before a new pull request."),
    ).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Pull' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Create pull request' })).toBeNull();
  });
});
