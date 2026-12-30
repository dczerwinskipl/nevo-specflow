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
    await expect(await canvas.findByText('Pushed 5 commits.')).toBeVisible();
  },
};

const unread = createReadHold();

/** Only the remote was not read again: one line at the top says so, and nothing pushes twice. */
export const RemoteUnread: Story = {
  args: { hold: unread },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Push' }));
    await expect(await canvas.findByText('Pushed 5 commits.')).toBeVisible();
    unread.fail('remote.state');
    await expect(
      await canvas.findByText(/^Couldn't refresh the data, this is from /u),
    ).toBeVisible();
    await expect(canvas.queryByRole('button', { name: 'Push' })).toBeNull();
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
    await expect(canvas.getByText('Merged main.')).toBeVisible();
    await expect(canvas.queryByRole('button', { name: 'Update branch' })).toBeNull();
  },
};
