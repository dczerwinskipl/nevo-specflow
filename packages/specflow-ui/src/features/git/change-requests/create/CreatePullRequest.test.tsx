// @vitest-environment jsdom
import { EditorView } from '@codemirror/view';
import { createMemoryHistory } from '@tanstack/react-router';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubLayoutApis } from '../../../../../test-support/app/stubLayoutApis';
import {
  changeRequestAnswers,
  type ChangeRequestAnswer,
} from '../changeRequestAnswers.stories-support';
import type { CreateChangeRequestResult, NewChangeRequest } from '@nevo/specflow-contracts/specs';
import { createReadHold } from '../../readHold.stories-support';
import {
  fakeChangeRequestsApi,
  newPullRequest,
  type ChangeRequestScenario,
} from '../changeRequests.stories-support';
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
/** Not what a screen reader is told of it. */
const SEEN = { ignore: '.sr-only' };
const NOT_KNOWN = 'It is not known whether the pull request was created';
const TYPED = 'feat: my own title';
/** While the texts cannot be changed the title is text. */
const isReadOnly = () =>
  expect(screen.getByRole('dialog').querySelector('[data-create-fields="read-only"]')).toBeTruthy();
const editor = () =>
  EditorView.findFromDOM(inDialog().getByRole('textbox', { name: 'Description', hidden: true }))!;
/** Types or pastes at the caret, over what is selected. */
const write = (text: string) =>
  act(() => {
    const view = editor();
    view.dispatch(view.state.replaceSelection(text), { userEvent: 'input.paste' });
  });
/** An answer that comes when the test says. */
function later<T>() {
  let give!: (answer: T) => void;
  const answer = new Promise<T>((resolve) => {
    give = resolve;
  });

  return {
    answer,
    give: (value: T) =>
      act(() => {
        give(value);

        return Promise.resolve();
      }),
  };
}

const pageButton = (name: string) => screen.findByRole<HTMLButtonElement>('button', { name });
const reopen = async () => {
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(async () => expect((await pageButton('Create PR')).disabled).toBe(false));
  fireEvent.click(await pageButton('Create PR'));
  await screen.findByRole('dialog');
};

const failedStep = () =>
  screen.getByRole('dialog').querySelector('[data-progress-segment="danger"]');

/** The Repository page with the form of a new pull request. */
async function openForm(answer: ChangeRequestAnswer, props: Partial<ChangeRequestPageProps> = {}) {
  render(
    <ChangeRequestPage page="repository" scenario="first-available" answer={answer} {...props} />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Create PR' }));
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

  it.each([
    ['form-new-branch-empty', 'The push sends a new branch'],
    ['form-push-empty', 'The push updates the branch'],
  ] as const)('counts no commits where the push brings none: %s', async (answer, said) => {
    await openForm(answer);
    expect(await inDialog().findByText(said)).toBeTruthy();
    expect(screen.getByRole('dialog').textContent).not.toMatch(/0 commits/);
  });

  it('says what the push sends and what stays out', async () => {
    await openForm('form-push', { uncommitted: true });
    expect(await inDialog().findByText('The push sends 5 commits')).toBeTruthy();
    expect(inDialog().getByText('feature/nevo-3-single-sign-on → main')).toBeTruthy();
    expect(await inDialog().findByText('The PR leaves out 2 uncommitted files')).toBeTruthy();
    expect(inDialog().getByRole('button', { name: 'Push and create PR' })).toBeTruthy();
  });

  it('lists the first of many files that stay out, then twenty, then leads to all of them', async () => {
    await openForm('form-push', { uncommitted: 34 });
    const line = await inDialog().findByText('The PR leaves out 34 uncommitted files');
    const row = within(line.closest<HTMLElement>('[data-dialog-row]')!);
    fireEvent.click(row.getByRole('button', { name: 'Show' }));
    expect(row.getByRole('button', { name: 'Hide' })).toBeTruthy();
    const files = () => document.querySelectorAll('[role="dialog"] [data-full-path]');
    expect(files()).toHaveLength(5);
    // As the row of a file on the Branch page has it.
    const [first] = files();
    expect(first!.textContent).toBe(first!.getAttribute('title'));
    fireEvent.click(row.getByRole('button', { name: 'Show 15 more' }));
    expect(files()).toHaveLength(20);
    expect(row.getByText('and 14 more')).toBeTruthy();
    // The page needs a layout to open the list: the story `AllFiles` goes on.
    fireEvent.click(row.getByRole('button', { name: 'Show all on the Branch page' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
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

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Create PR'));
  });
});

describe('what came of creating one', () => {
  it('leads the page, with the focus', async () => {
    await submit('created');
    const row = await screen.findByRole('button', { name: /^Pull request #82/ });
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
    ['create-fetch-failed', /not createdGit has no access to origin/, 'Create PR'],
    [
      'create-push-failed',
      /The push failedGit has no access to origin\. Sign in and try again/,
      'Push and create PR',
    ],
    [
      'create-push-timeout',
      /Pull request not createdorigin did not answer in time/,
      'Push and create PR',
    ],
    [
      'create-fetch-before-push-failed',
      /Pull request not createdGit has no access to origin/,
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
    expect(await inDialog().findByText(text, SEEN)).toBeTruthy();
    isReadOnly();
    expect(inDialog().getByText(TYPED)).toBeTruthy();
    expect(inDialog().getByRole('button', { name: 'Check again' })).toBeTruthy();
    expect(inDialog().queryByRole('button', { name: /create|retry/i })).toBeNull();
    pressInDialog('Check again');
    expect(await inDialog().findByText(/^Checking whether/, SEEN)).toBeTruthy();
  });

  it('says that the Specification is being closed, and does not wait for another request', async () => {
    await submit('create-closing');
    expect(await inDialog().findByText('The specification is being closed.')).toBeTruthy();
    expect(inDialog().queryByText(/already being created/)).toBeNull();
    expect(inDialog().queryByRole('button', { name: 'Check again' })).toBeNull();
  });

  it('keeps what was typed in a closed dialog', async () => {
    await openForm('form-push');
    await inDialog().findByRole('textbox', { name: 'Title' });
    fireEvent.change(title(), { target: { value: TYPED } });
    pressInDialog('Cancel');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(await screen.findByRole('button', { name: 'Create PR' }));
    await screen.findByRole('dialog');
    await waitFor(() => expect(title().value).toBe(TYPED));
  });
});

describe('a second request', () => {
  /** The Runtime repeats what the host said for 15 seconds: Check again waits for that long. */
  const waitOver = () => {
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
    expect(await inDialog().findByText(/The push succeeded\./, SEEN)).toBeTruthy();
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
    await inDialog().findByText(NOT_KNOWN, SEEN);
    waitOver();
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
    await inDialog().findByText(NOT_KNOWN, SEEN);
    waitOver();
    pressInDialog('Check again');
    expect(await inDialog().findByText('There is no pull request yet', SEEN)).toBeTruthy();
  });

  it('sends only what is left when the answer was lost and there is none', async () => {
    const create = vi.spyOn(changeRequestAnswers['create-lost-pushed'], 'create');
    await submit('create-lost-pushed');
    await inDialog().findByText(NOT_KNOWN, SEEN);
    expect(create).toHaveBeenCalledOnce();
    waitOver();
    pressInDialog('Check again');
    expect(await inDialog().findByText('There is no pull request yet', SEEN)).toBeTruthy();
    expect(title().value).toBe(TYPED);
    fireEvent.click(await button('Create PR'));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    const sent = create.mock.calls.map(([input]: unknown[]) => input);
    expect(sent[0]).toMatchObject({ push: 'commits' });
    expect(sent[1]).not.toHaveProperty('push');
  });
});

/** Every path of the dialog that can end after the dialog was closed. */
describe('a late answer', () => {
  afterEach(() => vi.useRealTimers());
  const listed = (scenario: ChangeRequestScenario) =>
    fakeChangeRequestsApi(scenario).list('nevo-6');
  /** The page, whose list of pull requests the test gives. */
  async function openWithList(answer: ChangeRequestAnswer) {
    const history = createMemoryHistory({ initialEntries: ['/specs/nevo-6/repository'] });
    const list = vi.fn(() => listed('first-available'));
    const hold = createReadHold();
    render(
      <ChangeRequestPage
        page="repository"
        scenario="first-available"
        answer={answer}
        history={history}
        hold={{
          ...hold,
          over: (of, api) => (of === 'pulls' ? { ...api, list } : api),
        }}
      />,
    );
    fireEvent.click(await pageButton('Create PR'));
    await waitFor(() => expect(title().value).not.toBe(''));
    fireEvent.change(title(), { target: { value: TYPED } });

    return { history, list };
  }

  it('of Check again, still waiting for the host, does not touch the next opening', async () => {
    const { history, list } = await openWithList('create-lost');
    pressInDialog('Create PR');
    await inDialog().findByText(NOT_KNOWN, SEEN);
    // 300 ms of the wait are left.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 14_700);
    pressInDialog('Check again');
    await inDialog().findByText(/^Checking whether/, SEEN);
    pressInDialog('Close window');
    await reopen();
    await waitFor(() => expect(title().value).toBe(TYPED));
    // By now there is one, and the old check would find it.
    list.mockImplementation(() => listed('created-now'));
    const reads = list.mock.calls.length;
    await act(() => new Promise((resolve) => setTimeout(resolve, 600)));

    expect(list.mock.calls.length).toBe(reads);
    expect(history.location.pathname).toBe('/specs/nevo-6/repository');
    expect(title().value).toBe(TYPED);
    expect(inDialog().getByRole<HTMLButtonElement>('button', { name: 'Create PR' }).disabled).toBe(
      false,
    );
    expect(inDialog().queryByText(/There is no pull request yet|^Checking/)).toBeNull();
  });

  it('of the reads of Check again does not open a page after the dialog was closed', async () => {
    const { history, list } = await openWithList('create-lost');
    pressInDialog('Create PR');
    await inDialog().findByText(NOT_KNOWN, SEEN);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 20_000);
    const read = later<Awaited<ReturnType<typeof listed>>>();
    list.mockImplementation(() => read.answer);
    pressInDialog('Check again');
    await inDialog().findByText(/^Checking whether/, SEEN);
    pressInDialog('Close window');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await read.give(await listed('created-now'));

    // The page has it; nobody asked to go anywhere.
    expect(await screen.findByRole('button', { name: /^Pull request #82/ })).toBeTruthy();
    expect(history.location.pathname).toBe('/specs/nevo-6/repository');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('of the form is of the opening that asked for it', async () => {
    const forms = [later<NewChangeRequest>(), later<NewChangeRequest>()];
    const read = vi.spyOn(changeRequestAnswers['form-push'], 'form');
    forms.forEach(({ answer }) => read.mockReturnValueOnce(answer as never));
    const named = (name: string) => {
      const { form, ...answer } = newPullRequest();

      return { ...answer, form: { ...form!, title: name } };
    };

    await openForm('form-push');
    pressInDialog('Close window');
    await reopen();
    expect(read).toHaveBeenCalledTimes(2);

    await forms[0]!.give(named('feat: of the first opening'));
    expect(inDialog().queryByRole('textbox', { name: 'Title' })).toBeNull();
    await forms[1]!.give(named('feat: of the second opening'));
    await waitFor(() => expect(title().value).toBe('feat: of the second opening'));
  });

  it('of a request whose page was left does not touch the dialog of the page that came back', async () => {
    const request = later<CreateChangeRequestResult>();
    vi.spyOn(changeRequestAnswers['creating-push'], 'create').mockReturnValueOnce(request.answer);
    const history = createMemoryHistory({ initialEntries: ['/specs/nevo-6/repository'] });
    await openForm('creating-push', { history });
    await waitFor(() => expect(title().value).not.toBe(''));
    pressInDialog('Push and create PR');
    await inDialog().findByRole('button', { name: 'Pushing and creating PR…' });
    act(() => history.push('/specs/nevo-6/ci'));
    await screen.findAllByRole('heading', { name: /^CI/ });
    act(() => history.push('/specs/nevo-6/repository'));
    await reopen();
    await waitFor(() => expect(title().value).not.toBe(''));
    fireEvent.change(title(), { target: { value: TYPED } });
    await request.give({ result: 'not-created', pushed: false, reason: 'refused' });

    expect(title().value).toBe(TYPED);
    expect(inDialog().queryByText('Pull request not created')).toBeNull();
    expect(inDialog().queryByRole('img')).toBeNull();
    expect(inDialog().queryByRole('button', { name: /…$/ })).toBeNull();
  });

  it('that one was created, after its page was left, does not stop the read of the new form', async () => {
    const answers = changeRequestAnswers['creating-push'];
    const request = later<CreateChangeRequestResult>();
    vi.spyOn(answers, 'create').mockReturnValueOnce(request.answer);
    const history = createMemoryHistory({ initialEntries: ['/specs/nevo-6/repository'] });
    await openForm('creating-push', { history });
    await waitFor(() => expect(title().value).not.toBe(''));
    pressInDialog('Push and create PR');
    await inDialog().findByRole('button', { name: 'Pushing and creating PR…' });
    act(() => history.push('/specs/nevo-6/ci'));
    await screen.findAllByRole('heading', { name: /^CI/ });

    const read = later<NewChangeRequest>();
    vi.spyOn(answers, 'form').mockReturnValue(read.answer);
    act(() => history.push('/specs/nevo-6/repository'));
    await reopen();
    expect(inDialog().queryByRole('textbox', { name: 'Title' })).toBeNull();
    await request.give({
      result: 'created',
      pushed: true,
      changeRequest: {
        number: 82,
        reference: '#82',
        title: 'feat: calendar',
        url: 'https://github.com/nevo/app/pull/82',
      },
    });
    // The page has the new one; its dialog still waits for its own form.
    await waitFor(() =>
      expect(document.querySelector('[data-pull-request="82"]')?.textContent).toContain('#82'),
    );
    const { form, ...answer } = newPullRequest();
    await read.give({ ...answer, form: { ...form!, title: 'feat: of the new form' } });
    expect(await inDialog().findByText('feat: of the new form')).toBeTruthy();
  });
});

describe('what a screen reader is told', () => {
  /** Each text of the live regions, in order. */
  function listen() {
    const heard: string[] = [];
    const read = () => {
      for (const region of document.querySelectorAll('[role="status"].sr-only')) {
        const text = region.textContent;
        if (text && heard.at(-1) !== text) {
          heard.push(text);
        }
      }
    };

    new MutationObserver(read).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    return heard;
  }

  it('is the start, each new step and what came of it, once each', async () => {
    const answers = changeRequestAnswers['creating-push'];
    const request = later<CreateChangeRequestResult>();
    vi.spyOn(answers, 'create').mockReturnValueOnce(request.answer);
    const stage = vi.spyOn(answers, 'stage').mockReturnValue('checking');
    const heard = listen();
    await submit('creating-push');
    await waitFor(() => expect(stage).toHaveBeenCalled());
    // One place says it, and it was there before the text.
    expect(screen.getByRole('dialog').querySelectorAll('[role="status"]')).toHaveLength(1);
    for (const [next, name] of [
      ['pushing', 'Pushing to origin'],
      ['creating', 'Creating the pull request'],
    ] as const) {
      stage.mockReturnValue(next);
      await waitFor(() => expect(heard.at(-1)).toBe(name), { timeout: 3000 });
    }

    await request.give({ result: 'not-created', pushed: true, reason: 'refused' });
    await waitFor(() => expect(heard).toHaveLength(4));
    expect(heard).toEqual([
      'Pushing and creating PR…',
      'Pushing to origin',
      'Creating the pull request',
      'Pull request not created. The push succeeded. GitHub refused the request.',
    ]);
    expect(screen.getByRole('dialog').querySelectorAll('[role="status"]')).toHaveLength(1);
  }, 15_000);

  it('is that the new one was created, when its dialog is gone', async () => {
    const heard = listen();
    await submit('created');
    await waitFor(() => expect(heard.at(-1)).toBe('Pull request created'));
    expect(screen.queryByRole('dialog')).toBeNull();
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

  it('is read no more once the request ended, and not in a hidden tab', async () => {
    const answers = changeRequestAnswers['creating-push'];
    const request = later<CreateChangeRequestResult>();
    vi.spyOn(answers, 'create').mockReturnValueOnce(request.answer);
    const stage = vi.spyOn(answers, 'stage');
    const pause = () => act(() => new Promise((resolve) => setTimeout(resolve, 1200)));
    await submit('creating-push');
    await waitFor(() => expect(stage).toHaveBeenCalled());

    const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    // One read can be on already.
    await pause();
    let reads = stage.mock.calls.length;
    await pause();
    expect(stage.mock.calls.length).toBe(reads);

    visible.mockReturnValue('visible');
    await waitFor(() => expect(stage.mock.calls.length).toBeGreaterThan(reads), { timeout: 3000 });
    await request.give({ result: 'not-created', pushed: true, reason: 'refused' });
    reads = stage.mock.calls.length;
    await pause();
    expect(stage.mock.calls.length).toBe(reads);
  }, 15_000);

  it('stays at the last step when only what came after the push failed', async () => {
    const answers = changeRequestAnswers['create-fetch-after-push-failed'];
    const create = vi.spyOn(answers, 'create');
    await submit('create-fetch-after-push-failed');
    await waitFor(() =>
      expect(screen.getByRole('dialog').textContent).toMatch(
        /Pull request not createdThe push succeeded\. Cannot reach origin\./,
      ),
    );
    expect(inDialog().queryByText('The push failed')).toBeNull();
    await step('Step 3 of 3: Creating the pull request');
    expect(failedStep()).toBeTruthy();
    const again = await inDialog().findByRole<HTMLButtonElement>('button', { name: 'Create PR' });
    await waitFor(() => expect(again.disabled).toBe(false));
    fireEvent.click(again);
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    expect((create.mock.calls as unknown[][])[1]![0]).not.toHaveProperty('push');
  });

  it('says that the push succeeded also when there is no form any more', async () => {
    await submit('create-pull-first-after-push');
    await inDialog().findByText('Cannot create a pull request');
    expect(inDialog().getByText(/^The push succeeded\. The branch on origin has new/)).toBeTruthy();
    await step('Step 3 of 3: Creating the pull request');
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
    ['create-push-failed', 'Step 2 of 3: Pushing to origin'],
    ['create-push-timeout', 'Step 2 of 3: Pushing to origin'],
    ['create-fetch-before-push-failed', 'Step 1 of 3: Checking the branch'],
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

it('sends no draft again to a host without drafts, whatever came of the next request', async () => {
  const create = vi.spyOn(changeRequestAnswers['create-no-drafts'], 'create');
  await openForm('create-no-drafts');
  fireEvent.click(await inDialog().findByRole('checkbox', { name: 'Create as draft' }));
  pressInDialog('Push and create PR');
  const again = async () => {
    const found = await inDialog().findByRole<HTMLButtonElement>('button', {
      name: 'Create PR without draft',
    });
    await waitFor(() => expect(found.disabled).toBe(false));
    fireEvent.click(found);
  };

  create.mockResolvedValueOnce({ result: 'not-created', pushed: false, reason: 'refused' });
  await again();
  await inDialog().findByText(/GitHub refused the request/, SEEN);
  await again();
  await waitFor(() => expect(create).toHaveBeenCalledTimes(3));
  expect(
    (create.mock.calls as unknown as [{ draft: boolean }][]).map(([one]) => one.draft),
  ).toEqual([true, false, false]);
});

it('does not take an open one into another base for the one that was asked for', async () => {
  await submit('create-other-open');
  expect(await inDialog().findByText('This branch already has an open pull request')).toBeTruthy();
  expect(inDialog().getByText('#82 goes into main.')).toBeTruthy();
  expect(inDialog().queryByText('The pull request already exists')).toBeNull();
  expect(inDialog().getByRole('button', { name: 'Open #82' })).toBeTruthy();
});

describe('the description', () => {
  it('stays as it was changed through a refusal, another try and a new opening', async () => {
    const create = vi.spyOn(changeRequestAnswers['create-refused'], 'create');
    await openForm('create-refused');
    await inDialog().findByRole('textbox', { name: 'Description' });
    write('My own first line. ');
    const mine = editor().state.doc.toString();
    expect(mine).toMatch(/^My own first line\. ## Summary/);

    for (const [count, name] of [
      [1, 'Push and create PR'],
      [2, 'Create PR'],
    ] as const) {
      await waitFor(() =>
        expect(inDialog().getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(false),
      );
      pressInDialog(name);
      await waitFor(() => expect(create).toHaveBeenCalledTimes(count));
      await inDialog().findByText(/GitHub refused the request/, SEEN);
      expect(editor().state.doc.toString()).toBe(mine);
    }

    expect(
      (create.mock.calls as unknown as [{ description: string }][]).map(([one]) => one.description),
    ).toEqual([mine, mine]);
    await inDialog().findByRole('button', { name: 'Cancel' });
    pressInDialog('Cancel');
    await reopen();
    await inDialog().findByRole('textbox', { name: 'Description' });
    expect(editor().state.doc.toString()).toBe(mine);
  });

  it('takes what fits of a paste over the limit, with the caret after it', async () => {
    await openForm('form-empty');
    await inDialog().findByRole('textbox', { name: 'Description' });
    write('b'.repeat(65_530));
    act(() => editor().dispatch({ selection: { anchor: 2 } }));
    write('12345678');
    const { doc, selection } = editor().state;
    expect(doc.length).toBe(65_536);
    expect(doc.sliceString(0, 10)).toBe('bb123456bb');
    expect(selection.main.head).toBe(8);

    // Full: nothing more goes in, but a text can be replaced.
    write('9');
    expect(editor().state.doc.length).toBe(65_536);
    act(() => editor().dispatch({ selection: { anchor: 2, head: 8 } }));
    write('abcdefgh');
    expect(editor().state.doc.sliceString(0, 10)).toBe('bbabcdefbb');
  });

  it('keeps the warning about the files that stay out in the preview', async () => {
    await openForm('form-push', { uncommitted: true });
    await inDialog().findByRole('textbox', { name: 'Description' });
    pressInDialog('Show preview');
    expect(inDialog().getByText('The PR leaves out 2 uncommitted files')).toBeTruthy();
  });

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
  it('is said under the heading of the pull requests, next to what brings the commits', async () => {
    render(<ChangeRequestPage page="repository" scenario="first-after-pull" remote="to-pull" />);

    expect(await screen.findByText(/^Pull first: origin has 2 new commits\.$/)).toBeTruthy();
    expect((await pageButton('Pull')).disabled).toBe(false);
    expect((await pageButton('Create PR')).disabled).toBe(true);
  });
});
