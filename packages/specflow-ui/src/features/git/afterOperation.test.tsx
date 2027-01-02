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
  document.querySelector<HTMLElement>(`[data-repository-section="${name}"]`);
const MERGED = /^Merged main\./u;
const PUSHED = /^Pushed \d+ commits?\./u;

async function update() {
  await press('Update branch');
  const dialog = within(await screen.findByRole('dialog'));
  // The dialog opens with a fetch, and the preview is read after it.
  await waitFor(() => expect(dialog.queryByText('Fetching from origin…')).toBeNull());
}

/** Not what a screen reader is told of it. */
const SEEN = { ignore: '.sr-only' };
const UNREAD = "Couldn't read the branch status.";
/** Once at the top of the page, with the time of what it shows. */
const OLD = /^Couldn't refresh the data, this is from /u;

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

    expect(screen.getByText(MERGED)).toBeTruthy();
    expect(section('incoming')).toBeNull();
    expect(button('Update branch')).toBeNull();
    expect(button('Push')!.disabled).toBe(true);
    expect(button('Create PR')!.disabled).toBe(true);

    await page.arrive();
    await waitFor(() => expect(button('Push')!.disabled).toBe(false));
    expect(screen.getByText(MERGED)).toBeTruthy();
    expect(button('Create PR')!.disabled).toBe(false);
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

    expect(await screen.findByText(PUSHED)).toBeTruthy();
    expect(button('Push')).toBeNull();
    expect(button('Update branch')!.disabled).toBe(true);
    expect(button('Create PR')!.disabled).toBe(true);

    await page.arrive();
    await waitFor(() => expect(button('Update branch')!.disabled).toBe(false));
    expect(section('unpushed')).toBeNull();
  });

  it('shows a created pull request at once', async () => {
    const page = open({ answer: 'created' });
    await press('Create PR');
    await pressInDialog('Create PR');

    const row = await screen.findByRole('button', { name: /^Pull request #82/ });
    await closed();
    await waitFor(() => expect(document.activeElement).toBe(row));
    expect(button('Create PR')).toBeNull();

    await page.arrive();
    expect(screen.getByRole('button', { name: /^Pull request #82/ })).toBeTruthy();
  });

  it.each<[string, ChangeRequestPageProps['answer']]>([
    ['created it', 'created-with-push'],
    ['created nothing', 'create-refused'],
    ['failed after its push', 'create-fetch-after-push-failed'],
  ])('knows the push of a creation that %s', async (_what, answer) => {
    const page = open({ answer });
    await updated(page);
    await page.arrive();
    await waitFor(() => expect(button('Create PR')!.disabled).toBe(false));
    expect(screen.getByText(MERGED)).toBeTruthy();
    expect(section('unpushed')).toBeTruthy();

    await press('Create PR');
    await page.arrive();
    await pressInDialog('Push and create PR');
    await waitFor(() => expect(section('unpushed')).toBeNull());
    expect(screen.queryByText(MERGED)).toBeNull();
    expect(screen.queryByText(/The PR leaves out/u)).toBeNull();
    await page.arrive();
  });

  it('keeps the commits as not pushed when a creation stopped before its push', async () => {
    const page = open({ answer: 'create-hook' });
    await press('Create PR');
    await pressInDialog('Push and create PR');
    await within(screen.getByRole('dialog')).findAllByText(/hook/, SEEN);

    expect(section('unpushed')).toBeTruthy();
    await page.arrive();
  });

  it('says why nothing was created before the form is read again, and waits to retry', async () => {
    const page = open({ answer: 'create-refused' });
    await press('Create PR');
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

    expect(await screen.findByText(OLD)).toBeTruthy();
    expect(screen.getByText(MERGED)).toBeTruthy();
    expect(button('Update branch')).toBeNull();
    expect(button('Push')!.disabled).toBe(true);

    await press('Refresh');
    await waitFor(() => expect(button('Push')!.disabled).toBe(false));
    expect(screen.queryByText(OLD)).toBeNull();
    expect(screen.getByText(MERGED)).toBeTruthy();
  });

  it('still waits when the page was left before the reads came', async () => {
    const history = createMemoryHistory({ initialEntries: ['/specs/nevo-6/repository'] });
    const page = open({ history });
    await press('Push');
    await screen.findByText(PUSHED);
    act(() => history.push('/specs/nevo-6/ci'));
    await waitFor(() => expect(document.querySelector('[data-repository-page]')).toBeNull());
    act(() => history.back());

    await waitFor(() => expect(button('Update branch')).toBeTruthy());
    expect(button('Update branch')!.disabled).toBe(true);
    expect(button('Push')).toBeNull();

    await page.arrive();
    await waitFor(() => expect(button('Update branch')!.disabled).toBe(false));
  });

  it.each<[ReadName, string]>([
    ['branch.status', 'Update branch'],
    ['remote.state', 'Push'],
    ['pulls.list', 'Create PR'],
  ])('says once that %s failed, and reads again on request', async (name, held) => {
    const page = open();
    await press('Push');
    await screen.findByText(PUSHED);
    await page.fails(name);

    expect(await screen.findAllByText(OLD)).toHaveLength(1);
    // The pushed commits are not listed as if they still waited, and nothing pushes them again.
    expect(button(held)?.disabled ?? held === 'Push').toBe(true);

    await press('Refresh');
    await waitFor(() => expect(screen.queryByText(OLD)).toBeNull());
    await waitFor(() => expect(button('Update branch')!.disabled).toBe(false));
    expect(button('Create PR')!.disabled).toBe(false);
    expect(section('unpushed')).toBeNull();
  });

  it.each<[string, (hold: ReadHold) => ReadHold]>([
    ['a fetch', (hold) => hold],
    ['a fetch that failed', failingFetch],
  ])('holds nothing after %s', async (_what, holdOf) => {
    const page = open({}, holdOf(createReadHold()));
    await press('Fetch');

    await waitFor(() => expect(button('Fetch') ?? button('Refresh')).toBeTruthy());
    for (const name of ['Update branch', 'Push', 'Create PR']) {
      expect(button(name)!.disabled).toBe(false);
    }

    await page.arrive();
  });

  it('keeps how an update ended through a fetch, and gives way to a push after it', async () => {
    const page = open();
    await updated(page);
    await press('Fetch');
    await waitFor(() => expect(button('Fetch')).toBeTruthy());
    expect(screen.getByText(MERGED)).toBeTruthy();
    expect(section('incoming')).toBeNull();

    await page.arrive('remote.state');
    await waitFor(() => expect(button('Push')!.disabled).toBe(false));
    await press('Push');
    expect(await screen.findByText(PUSHED)).toBeTruthy();
    expect(section('unpushed')).toBeNull();
    expect(screen.queryByText(MERGED)).toBeNull();
    expect(section('incoming')).toBeNull();

    await page.arrive();
    await waitFor(() => expect(button('Create PR')!.disabled).toBe(false));
    expect(screen.queryByText(MERGED)).toBeNull();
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
    await press('Create PR');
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

  // In Now: `OverviewPullRequest.test.tsx`.
  it.each(['ci', 'repository'] as const)(
    'keeps a draft from being marked as ready twice on the page %s',
    async (at) => {
      const page = open({
        page: at,
        scenario: 'draft',
        answer: 'ready',
        remote: 'in-sync',
        update: 'up-to-date',
      });
      await waitFor(() => expect(button('Mark as ready')!.disabled).toBe(false));
      await press('Mark as ready');
      // Answered, and only the pull requests are read after it: the reads of the opened page are gone.
      await waitFor(() => {
        expect(page.asked()).toContain('pulls.list');
        expect(page.asked()).not.toContain('checkout.state');
      });
      for (let turn = 0; turn < 3; turn += 1) {
        await act(() => new Promise((next) => setTimeout(next)));
        expect(button('Mark as ready')!.disabled).toBe(true);
      }

      await page.arrive();
      await waitFor(() => expect(button('Mark as ready')).toBeNull());
    },
  );
});
