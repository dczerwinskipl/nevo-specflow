// @vitest-environment jsdom
import { createMemoryHistory } from '@tanstack/react-router';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubLayoutApis } from '../../../test-support/app/stubLayoutApis';
import {
  ChangeRequestPage,
  type ChangeRequestPageProps,
} from './change-requests/ChangeRequestPage.stories-support';
import type { BranchRemoteApi } from './read-model';
import { createReadHold, type ReadHold, type ReadName } from './readHold.stories-support';

beforeEach(stubLayoutApis);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** The Repository page, whose reads after an operation wait for the test. */
function open(props: Partial<ChangeRequestPageProps> = {}, hold = createReadHold()) {
  render(
    <ChangeRequestPage
      page="repository"
      scenario="first-available"
      remote="to-push"
      update="behind"
      hold={hold}
      {...props}
    />,
  );

  return {
    ...hold,
    arrive: (...names: readonly ReadName[]) => act(() => Promise.resolve(hold.release(...names))),
    fails: (...names: readonly ReadName[]) => act(() => Promise.resolve(hold.fail(...names))),
  };
}

const button = (name: string) => screen.queryByRole<HTMLButtonElement>('button', { name });
const press = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
const pressInDialog = async (name: string) =>
  fireEvent.click(await within(await screen.findByRole('dialog')).findByRole('button', { name }));
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
const section = (name: string) =>
  document.querySelector<HTMLElement>(`[data-repository-section="${name}"]`)!;

async function update() {
  await press('Update branch');
  const dialog = within(await screen.findByRole('dialog'));
  // The dialog opens with a fetch, and the preview is read after it.
  await waitFor(() => expect(dialog.queryByText('Fetching from origin…')).toBeNull());
}

/** Not what a screen reader is told of it. */
const SEEN = { ignore: '.sr-only' };
const UNREAD = "Couldn't read the branch status.";
const PART_UNREAD = "Couldn't refresh all repository data.";

/** The Runtime does not answer the fetch the user asks for. */
const failingFetch = (hold: ReadHold): ReadHold => ({
  ...hold,
  over: (of, api) =>
    hold.over(of, {
      ...api,
      ...(of === 'remote'
        ? {
            fetch: (input: { ifOlderThanSeconds?: number }) =>
              input.ifOlderThanSeconds !== undefined
                ? (api as unknown as BranchRemoteApi).fetch(input)
                : Promise.reject(new Error('The Runtime did not answer.')),
          }
        : {}),
    }),
});

/** Up to the answer of an update: its dialog is confirmed and gone, the branch is not read yet. */
async function updated(page: ReturnType<typeof open>) {
  await update();
  await page.arrive();
  const confirm = () =>
    within(screen.getByRole('dialog')).getByRole<HTMLButtonElement>('button', {
      name: 'Update branch',
    });
  await waitFor(() => expect(confirm().disabled).toBe(false));
  fireEvent.click(confirm());
  await closed();
}

describe('the page after its own operation, before the reads that follow it', () => {
  it('ends an update with its answer and offers nothing from the preview before it', async () => {
    const page = open();
    await updated(page);

    expect(screen.getByText('Updated with main.')).toBeTruthy();
    expect(within(section('branch-status')).getByText('Checking…')).toBeTruthy();
    expect(button('Update branch')).toBeNull();
    expect(screen.queryByText('behind')).toBeNull();
    expect(button('Push')!.disabled).toBe(true);
    expect(button('Create pull request')!.disabled).toBe(true);

    await page.arrive();
    expect(await screen.findByText('behind')).toBeTruthy();
    expect(screen.getByText('Updated with main.')).toBeTruthy();
    expect(screen.queryByText('Checking…')).toBeNull();
    expect(button('Push')!.disabled).toBe(false);
    expect(button('Create pull request')!.disabled).toBe(false);
    // One read of each, the branch among them.
    expect([...page.asked()].sort()).toEqual([
      'branch.status',
      'checkout.state',
      'pulls.list',
      'remote.state',
    ]);
  });

  it('holds the dialog of an update until the branch was read after its fetch', async () => {
    const page = open();
    await update();
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Checking…')).toBeTruthy();
    expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Update branch' }).disabled).toBe(
      true,
    );

    await page.arrive();
    await waitFor(() =>
      expect(
        dialog.getByRole<HTMLButtonElement>('button', { name: 'Update branch' }).disabled,
      ).toBe(false),
    );
  });

  it('ends a push with its answer', async () => {
    const page = open();
    await press('Push');

    expect(await within(section('remote')).findByText('Checking…')).toBeTruthy();
    expect(button('Push')).toBeNull();
    expect(button('Update branch')!.disabled).toBe(true);
    expect(button('Create pull request')!.disabled).toBe(true);

    await page.arrive();
    expect(await screen.findByText('In sync with origin')).toBeTruthy();
    expect(button('Update branch')!.disabled).toBe(false);
  });

  it('shows a created pull request at once', async () => {
    const page = open({ answer: 'created' });
    await press('Create pull request');
    await pressInDialog('Create PR');

    const row = await screen.findByRole('link', { name: /^#82/ });
    await closed();
    await waitFor(() => expect(document.activeElement).toBe(row));
    expect(button('Create pull request')).toBeNull();

    await page.arrive();
    expect(screen.getByRole('link', { name: /^#82/ })).toBeTruthy();
  });

  it('says why nothing was created before the form is read again, and waits to retry', async () => {
    const page = open({ answer: 'create-refused' });
    await press('Create pull request');
    await pressInDialog('Push and create PR');

    const dialog = within(screen.getByRole('dialog'));
    expect(await dialog.findByText(/GitHub refused the request/, SEEN)).toBeTruthy();
    const retry = () => dialog.getByRole<HTMLButtonElement>('button', { name: 'Create PR' });
    expect(retry().disabled).toBe(true);

    await page.arrive();
    await waitFor(() => expect(retry().disabled).toBe(false));
    expect(dialog.getByText(/GitHub refused the request/, SEEN)).toBeTruthy();
  });

  it('keeps the outcome of an update when the read after it fails', async () => {
    const page = open();
    await updated(page);
    await page.fails();

    expect(await screen.findByText("Couldn't read the branch status.")).toBeTruthy();
    expect(screen.getByText('Updated with main.')).toBeTruthy();
    expect(button('Update branch')).toBeNull();
    expect(button('Push')!.disabled).toBe(true);

    await press('Check again');
    await waitFor(() => expect(button('Push')!.disabled).toBe(false));
    expect(screen.queryByText("Couldn't read the branch status.")).toBeNull();
    expect(screen.getByText('behind')).toBeTruthy();
  });

  it('still waits when the page was left before the reads came', async () => {
    const history = createMemoryHistory({ initialEntries: ['/specs/nevo-6/repository'] });
    const page = open({ history });
    await press('Push');
    await within(section('remote')).findByText('Checking…');
    act(() => history.push('/specs/nevo-6/ci'));
    await waitFor(() => expect(document.querySelector('[data-repository-panel]')).toBeNull());
    act(() => history.back());

    await waitFor(() => expect(button('Update branch')).toBeTruthy());
    expect(button('Update branch')!.disabled).toBe(true);
    expect(button('Push')).toBeNull();

    await page.arrive();
    expect(await screen.findByText('In sync with origin')).toBeTruthy();
    await waitFor(() => expect(button('Update branch')!.disabled).toBe(false));
  });

  it.each<[ReadName, string, string]>([
    ['branch.status', 'Update branch', UNREAD],
    ['remote.state', 'Push', PART_UNREAD],
    ['pulls.list', 'Create pull request', PART_UNREAD],
  ])('says once that %s failed, and reads again on request', async (name, held, says) => {
    const page = open();
    await press('Push');
    await within(section('remote')).findByText('Checking…');
    await page.fails(name);

    expect(await screen.findByText(says)).toBeTruthy();
    // In place of the branch when it is the branch itself.
    expect(button(held)?.disabled ?? held === 'Update branch').toBe(true);

    await press('Check again');
    await waitFor(() => expect(screen.queryByText(says)).toBeNull());
    await waitFor(() => expect(button('Update branch')!.disabled).toBe(false));
    expect(button('Create pull request')!.disabled).toBe(false);
    expect(await screen.findByText('In sync with origin')).toBeTruthy();
  });

  it.each<[string, (hold: ReadHold) => ReadHold]>([
    ['a fetch', (hold) => hold],
    ['a fetch that failed', failingFetch],
  ])('holds nothing after %s', async (_what, holdOf) => {
    const page = open({}, holdOf(createReadHold()));
    await press('Fetch');

    expect(await within(section('branch-status')).findByText('Checking…')).toBeTruthy();
    for (const name of ['Update branch', 'Push', 'Create pull request']) {
      expect(button(name)!.disabled).toBe(false);
    }

    await page.arrive();
    await waitFor(() => expect(screen.queryByText('Checking…')).toBeNull());
  });

  it('keeps how an update ended through a fetch and a push before the reads', async () => {
    const page = open();
    await updated(page);
    await press('Fetch');
    await waitFor(() =>
      expect(within(section('branch-status')).getAllByText('Checking…')).toHaveLength(2),
    );
    expect(screen.getByText('Updated with main.')).toBeTruthy();
    expect(screen.queryByText('behind')).toBeNull();

    await page.arrive('remote.state');
    await waitFor(() => expect(button('Push')!.disabled).toBe(false));
    await press('Push');
    await within(section('remote')).findByText('Checking…');
    expect(screen.getByText('Updated with main.')).toBeTruthy();
    expect(screen.queryByText('behind')).toBeNull();

    await page.arrive();
    expect(await screen.findByText('behind')).toBeTruthy();
    expect(screen.getByText('Updated with main.')).toBeTruthy();
  });

  it.each<[string, Partial<ChangeRequestPageProps>, string]>([
    ['Update branch', {}, 'Update branch'],
    ['Pull and merge', { remote: 'diverged' }, 'Pull and merge'],
  ])('says in the dialog of %s that the branch was not read', async (_what, props, action) => {
    const page = open(props);
    await waitFor(() => expect(button(action)!.disabled).toBe(false));
    await press(action);
    const dialog = within(await screen.findByRole('dialog'));
    await dialog.findByText('Checking…');
    await page.fails('branch.status');

    expect(await dialog.findByText(UNREAD)).toBeTruthy();
    expect(dialog.queryByText('The branch changed since this preview.')).toBeNull();
    const confirm = () => dialog.getByRole<HTMLButtonElement>('button', { name: action });
    expect(confirm().disabled).toBe(true);

    fireEvent.click(dialog.getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(confirm().disabled).toBe(false));
    expect(dialog.queryByText(UNREAD)).toBeNull();
  });

  it('checks for a lost pull request without waiting for the branch', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const page = open({ answer: 'create-lost' });
    await press('Create pull request');
    await pressInDialog('Create PR');
    const dialog = within(screen.getByRole('dialog'));
    await dialog.findByText('It is not known whether the pull request was created', SEEN);
    await page.arrive();
    page.hold();
    // The Runtime repeats an older answer of the host for so long.
    vi.setSystemTime(Date.now() + 20_000);
    fireEvent.click(await dialog.findByRole('button', { name: 'Check again' }));
    await dialog.findByText(/^Checking whether/, SEEN);

    await page.arrive('pulls.list', 'pulls.form');
    expect(await dialog.findByRole('button', { name: 'Create PR' })).toBeTruthy();
    expect(button('Update branch')).toBeNull();
  });

  it('keeps a draft from being marked as ready twice', async () => {
    const page = open({ page: 'ci', scenario: 'draft', answer: 'ready' });
    await press('Mark as ready');
    await waitFor(() => expect(button('Mark as ready')!.getAttribute('aria-busy')).toBe('false'));
    expect(button('Mark as ready')!.disabled).toBe(true);

    await page.arrive();
    await waitFor(() => expect(button('Mark as ready')).toBeNull());
  });
});
