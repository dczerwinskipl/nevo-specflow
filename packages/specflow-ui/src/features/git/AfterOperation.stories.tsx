import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, screen, waitFor, within } from 'storybook/test';
import { ChangeRequestPage } from './change-requests/ChangeRequestPage.stories-support';
import { createReadHold } from './readHold.stories-support';

/** The Repository page after its own operation: the branch and the pull requests are not read yet. */
const meta = {
  title: 'SpecFlow/Git/After an operation',
  component: ChangeRequestPage,
  parameters: { layout: 'fullscreen', chromatic: { disableSnapshot: false } },
  tags: ['visual'],
  args: {
    page: 'repository',
    scenario: 'first-available',
    remote: 'to-push',
    update: 'behind',
    answer: 'created',
    locale: 'en',
  },
  argTypes: {
    hold: { control: false },
    locale: { control: 'inline-radio', options: ['pl', 'en'] },
  },
} satisfies Meta<typeof ChangeRequestPage>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Pushed: Story = {
  args: { hold: createReadHold() },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Push' }));
    await expect(await canvas.findByText('Checking…')).toBeVisible();
  },
};

const unread = createReadHold();

/** Only the remote was not read again: Push waits, and one line says why. */
export const RemoteUnread: Story = {
  args: { hold: unread },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Push' }));
    await expect(await canvas.findByText('Checking…')).toBeVisible();
    unread.fail('remote.state');
    await expect(await canvas.findByText("Couldn't refresh all repository data.")).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Push' })).toBeDisabled();
  },
};

const held = createReadHold();

export const Updated: Story = {
  args: { hold: held },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Update branch' }));
    const dialog = within(await screen.findByRole('dialog'));
    // The dialog opens with a fetch, and the branch is read after it.
    await waitFor(() => expect(dialog.queryByText('Fetching from origin…')).toBeNull());
    held.release();
    const confirm = dialog.getByRole('button', { name: 'Update branch' });
    await waitFor(() => expect(confirm).toBeEnabled());
    await userEvent.click(confirm);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await expect(canvas.getByText('Updated with main.')).toBeVisible();
    await expect(canvas.getByText('Checking…')).toBeVisible();
  },
};
