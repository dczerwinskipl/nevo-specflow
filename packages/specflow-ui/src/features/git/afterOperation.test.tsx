// @vitest-environment jsdom
import { createMemoryHistory } from '@tanstack/react-router';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { stubLayoutApis } from '../../../test-support/app/stubLayoutApis';
import {
  ChangeRequestPage,
  type ChangeRequestPageProps,
} from './change-requests/ChangeRequestPage.stories-support';
import { createReadHold } from './readHold.stories-support';

beforeEach(stubLayoutApis);
afterEach(cleanup);

/** The Repository page, whose reads after an operation wait for the test. */
function open(props: Partial<ChangeRequestPageProps> = {}) {
  const hold = createReadHold();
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
    arrive: () => act(() => Promise.resolve(hold.release())),
    fails: () => act(() => Promise.resolve(hold.fail())),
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
    expect([...page.asked()].sort()).toEqual(['list', 'state', 'state', 'status']);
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
    await pressInDialog('Create');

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
    await pressInDialog('Create');

    const dialog = within(screen.getByRole('dialog'));
    expect(await dialog.findByText(/GitHub refused the request/)).toBeTruthy();
    const retry = () => dialog.getByRole<HTMLButtonElement>('button', { name: 'Retry' });
    expect(retry().disabled).toBe(true);

    await page.arrive();
    await waitFor(() => expect(retry().disabled).toBe(false));
    expect(dialog.getByText(/GitHub refused the request/)).toBeTruthy();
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

  it('keeps a draft from being marked as ready twice', async () => {
    const page = open({ page: 'ci', scenario: 'draft', answer: 'ready' });
    await press('Mark as ready');
    await waitFor(() => expect(button('Mark as ready')!.getAttribute('aria-busy')).toBe('false'));
    expect(button('Mark as ready')!.disabled).toBe(true);

    await page.arrive();
    await waitFor(() => expect(button('Mark as ready')).toBeNull());
  });
});
