// @vitest-environment jsdom
import { createMemoryHistory } from '@tanstack/react-router';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubLayoutApis } from '../../../../../test-support/app/stubLayoutApis';
import {
  changeRequestAnswers,
  type ChangeRequestAnswer,
} from '../changeRequestAnswers.stories-support';
import { newPullRequest } from '../changeRequests.stories-support';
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
const title = () => inDialog().getByRole<HTMLTextAreaElement>('textbox', { name: 'Title' });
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
  fireEvent.click(inDialog().getByRole('button', { name: /^(Create|Push and create) PR$/ }));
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

  it('puts the focus on the title when the form comes', async () => {
    await openForm('form-push');
    await waitFor(() => expect(document.activeElement).toBe(title()));
  });

  it('says what the push sends and what stays out', async () => {
    await openForm('form-push', { uncommitted: true });
    expect(await inDialog().findByText('The push sends 5 commits')).toBeTruthy();
    expect(inDialog().getByText('feature/nevo-3-single-sign-on → main')).toBeTruthy();
    expect(await inDialog().findByText('Not in the PR: 2 uncommitted files')).toBeTruthy();
    expect(inDialog().getByRole('button', { name: 'Push and create PR' })).toBeTruthy();
  });

  it('asks for a title', async () => {
    await openForm('form-push');
    await inDialog().findByRole('textbox', { name: 'Title' });
    fireEvent.change(title(), { target: { value: '  ' } });
    pressInDialog('Push and create PR');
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
    ['create-no-drafts', /not createdThe push succeeded.*does not support drafts/, 'Create PR'],
    ['create-nothing-new', /already in main/, 'Create PR'],
    ['create-no-base', /GitHub has no branch main/, 'Create PR'],
    // The form was read again and offers to publish the branch.
    [
      'create-no-branch',
      /has no branch feature.*The push sends a new branch, 5 commits/,
      'Push and create PR',
    ],
    ['create-refused', /GitHub refused the request/, 'Create PR'],
    ['create-moved', /The repository has moved\. Update the remote URL/, 'Create PR'],
    ['create-stale', /The branch has changedCheck the form/, 'Push and create PR'],
    ['create-push-first', /A push is needed firstCheck the form/, 'Push and create PR'],
    ['create-unavailable', /cannot be pushed now\. Check its state on this page/, 'Create PR'],
    // The remote could not be read, or the push failed: true for both.
    ['create-fetch-failed', /not createdGit has no access to origin/, 'Create PR'],
    [
      'create-push-failed',
      /The push failedGit has no access to origin\. Sign in and try again/,
      'Push and create PR',
    ],
    [
      'create-push-rejected',
      /The push failedThe branch on origin has new commits/,
      'Push and create PR',
    ],
    ['create-hook', /The push failedThe pre-push hook stopped the push/, 'Push and create PR'],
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

describe('a second request', () => {
  /** The Runtime repeats what the host said for 15 seconds: Check again waits for that long. */
  const later = () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 20_000);
  };

  const button = (name: string) =>
    waitFor(() => {
      const found = inDialog().getByRole<HTMLButtonElement>('button', { name });
      expect(found.disabled).toBe(false);

      return found;
    });
  afterEach(() => vi.useRealTimers());

  it('is not sent twice, however it is submitted', async () => {
    const create = vi.spyOn(changeRequestAnswers['creating-push'], 'create');
    await openForm('creating-push');
    await waitFor(() => expect(title().value).not.toBe(''));
    const field = title();
    const send = inDialog().getByRole('button', { name: 'Push and create PR' });
    // Before the page has shown the first one.
    act(() => {
      send.click();
      send.click();
      field.form!.requestSubmit();
    });
    expect(create).toHaveBeenCalledOnce();

    // And while it runs.
    const running = inDialog().getByRole<HTMLButtonElement>('button', {
      name: 'Pushing and creating PR…',
    });
    expect(running.disabled).toBe(true);
    fireEvent.click(running);
    act(() => document.querySelector('form')!.requestSubmit());
    expect(create).toHaveBeenCalledOnce();
  });

  it('cannot be started by closing the dialog: it stays, without an X', async () => {
    await submit('creating-push');
    await inDialog().findByText('Checking the branch');
    expect(inDialog().queryByRole('button', { name: /close/i })).toBeNull();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('after the push sends the rest without another push', async () => {
    const create = vi.spyOn(changeRequestAnswers['create-refused'], 'create');
    await submit('create-refused');
    expect(await inDialog().findByText(/The push succeeded\./)).toBeTruthy();
    const again = await button('Create PR');
    // The keyboard of a phone would cover what happened.
    expect(document.activeElement).not.toBe(title());
    fireEvent.click(again);
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    const [first, second] = create.mock.calls.map(([input]) => input);
    expect(first).toMatchObject({ push: 'commits', title: TYPED });
    expect(second).toMatchObject({ title: TYPED });
    expect(second).not.toHaveProperty('push');
  });

  it('goes with the commit that the form has after it was read again', async () => {
    const create = vi.spyOn(changeRequestAnswers['create-refused-moved-on'], 'create');
    await submit('create-refused-moved-on');
    fireEvent.click(await button('Create PR'));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    expect(create.mock.calls.map(([{ head, title: sent }]) => [head, sent])).toEqual([
      ['a1'.repeat(20), TYPED],
      ['b2'.repeat(20), TYPED],
    ]);
  });

  it('is not needed when the answer was lost and there is one', async () => {
    const create = vi.spyOn(changeRequestAnswers['create-lost-created'], 'create');
    await submit('create-lost-created');
    await inDialog().findByText('It is not known whether the pull request was created');
    later();
    pressInDialog('Check again');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // The page of the pull requests, on the one that was found.
    expect((await screen.findAllByRole('heading', { name: /^CI/ })).length).toBeGreaterThan(0);
    expect(create).toHaveBeenCalledOnce();
  });

  it('does not take one into another base for the one that was asked for', async () => {
    const { form, ...answer } = newPullRequest();
    vi.spyOn(changeRequestAnswers['create-lost-created'], 'form').mockResolvedValue({
      ...answer,
      form: { ...form!, base: 'release' },
    });
    await submit('create-lost-created');
    await inDialog().findByText('It is not known whether the pull request was created');
    later();
    pressInDialog('Check again');
    expect(await inDialog().findByText('There is no pull request yet')).toBeTruthy();
  });

  it('sends only what is left when the answer was lost and there is none', async () => {
    const create = vi.spyOn(changeRequestAnswers['create-lost-pushed'], 'create');
    await submit('create-lost-pushed');
    await inDialog().findByText('It is not known whether the pull request was created');
    expect(create).toHaveBeenCalledOnce();
    later();
    pressInDialog('Check again');
    expect(await inDialog().findByText('There is no pull request yet')).toBeTruthy();
    expect(title().value).toBe(TYPED);
    fireEvent.click(await button('Create PR'));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    const sent = create.mock.calls.map(([input]: unknown[]) => input);
    expect(sent[0]).toMatchObject({ push: 'commits' });
    expect(sent[1]).not.toHaveProperty('push');
  });
});

describe('the title', () => {
  it('has one line of its own: Enter sends the form, pasted line breaks become spaces', async () => {
    const create = vi.spyOn(changeRequestAnswers.created, 'create');
    await openForm('created');
    await waitFor(() => expect(title().value).not.toBe(''));
    fireEvent.change(title(), { target: { value: 'feat: one\ntwo' } });
    expect(title().value).toBe('feat: one two');
    fireEvent.keyDown(title(), { key: 'Enter' });
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(create.mock.calls[0]![0].title).toBe('feat: one two');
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

  it('names no step that nobody told, and the one that comes late', async () => {
    const stage = vi.spyOn(changeRequestAnswers['creating-push'], 'stage');
    stage.mockReturnValue('unknown');
    await submit('creating-push');
    await step('Step 1 of 3: Checking the branch');
    await waitFor(() => expect(inDialog().queryByRole('img')).toBeNull(), { timeout: 5000 });
    expect(
      within(inDialog().getByRole('group', { name: 'Pull request creation progress' })).getByText(
        'Creating the pull request',
      ),
    ).toBeTruthy();

    stage.mockReturnValue('pushing');
    await step('Step 2 of 3: Pushing to origin');
  }, 15_000);

  it('does not say where it stopped when nobody told it', async () => {
    vi.spyOn(changeRequestAnswers['create-refused-early'], 'stage').mockReturnValue(
      'unknown' as 'checking',
    );
    await submit('create-refused-early');
    expect(await inDialog().findByText('Pull request not created')).toBeTruthy();
    expect(inDialog().queryByRole('img')).toBeNull();
  });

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
    await inDialog().findByRole('button', { name: /^(Create|Push and create) PR$/ });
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
    pressInDialog('Push and create PR');
    const again = await inDialog().findByRole<HTMLButtonElement>('button', {
      name: 'Create PR without draft',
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
