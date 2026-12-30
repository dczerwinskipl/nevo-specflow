import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { RepositoryPageFixture } from '../branch-update/BranchUpdate.stories-support';
import { HOOK_REFUSAL, remoteScenarios } from './remote.stories-support';

/*
 * The Git remote on the Repository screen (ADR 0044): the whole page, since the remote adds the time
 * of the last fetch, the unpushed commits and the new ones there. Default switches every state through Controls.
 */
const meta = {
  title: 'SpecFlow/Git/Remote',
  component: RepositoryPageFixture,
  parameters: { layout: 'fullscreen' },
  args: { scenario: 'behind', remote: 'to-push', locale: 'en' },
  argTypes: {
    remote: { control: 'select', options: Object.keys(remoteScenarios) },
    locale: { control: 'inline-radio', options: ['en', 'pl'] },
  },
  globals: { viewport: { value: 'desktop1440', isRotated: false } },
} satisfies Meta<typeof RepositoryPageFixture>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const InSync: Story = {
  tags: ['visual'],
  args: { remote: 'in-sync', scenario: 'up-to-date' },
};

export const ToPull: Story = { tags: ['visual'], args: { remote: 'to-pull' } };

export const Diverged: Story = { tags: ['visual'], args: { remote: 'diverged' } };

export const DivergedPhonePolish: Story = {
  tags: ['visual'],
  args: { remote: 'diverged', locale: 'pl' },
  globals: { viewport: { value: 'mobile1', isRotated: false } },
};

export const AgentWorking: Story = { tags: ['visual'], args: { remote: 'agent-working' } };

export const Pushing: Story = { tags: ['visual'], args: { remote: 'pushing' } };

export const Offline: Story = { tags: ['visual'], args: { remote: 'offline' } };

/** What Git printed is there on request, under the line that says what happened. */
export const OfflineDetails: Story = {
  tags: ['contract'],
  args: { remote: 'offline' },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    const details = await screen.findByRole('button', { name: 'Details' });
    await userEvent.click(details);
    await waitFor(() => expect(details).toHaveAttribute('aria-expanded', 'true'));
    await waitFor(() => expect(screen.getByText(/Could not resolve host/)).toBeVisible());
  },
};

export const NoAccess: Story = { tags: ['visual'], args: { remote: 'no-access' } };

export const LocalMainBehind: Story = { tags: ['visual'], args: { remote: 'local-main-behind' } };

export const LocalMainAhead: Story = { tags: ['visual'], args: { remote: 'local-main-ahead' } };

/** Sees the state, may not change it. */
export const Viewer: Story = {
  tags: ['visual'],
  args: { remote: 'viewer', scenario: 'read-only' },
};

/** The first push says how many commits it sends; which ones is behind Show commits. */
export const FirstPush: Story = {
  tags: ['contract'],
  args: { remote: 'first-push' },
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Push' }));
    const dialog = within(await within(document.body).findByRole('dialog'));
    await expect(dialog.getByRole('heading', { name: 'Publish branch' })).toBeVisible();
    await expect(await within(document.body).findByRole('dialog')).toHaveAccessibleDescription(
      expect.stringContaining('origin · github.com'),
    );
    await expect(dialog.getByText('5 commits to push')).toBeVisible();
    await userEvent.click(dialog.getByRole('button', { name: 'Show commits' }));
    await expect(dialog.getByText('feat(identity): enterprise SAML sign-in')).toBeVisible();
  },
};

/** Git's own text stays behind Details. */
export const HookRefused: Story = {
  tags: ['contract'],
  args: { remote: 'to-push', pushFails: HOOK_REFUSAL },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    await userEvent.click(await screen.findByRole('button', { name: 'Push' }));
    await expect(await screen.findByText('The pre-push hook stopped the push.')).toBeVisible();
    await expect(screen.getByRole('button', { name: 'Details' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  },
};

/** The branch update's own confirmation, with the remote's branch as its source. */
export const PullAndMerge: Story = {
  tags: ['contract'],
  args: { remote: 'diverged' },
  play: async ({ canvasElement }) => {
    const open = await within(canvasElement).findByRole('button', { name: 'Pull and merge' });
    await waitFor(() => expect(open).toBeEnabled());
    await userEvent.click(open);
    const dialog = within(await within(document.body).findByRole('dialog'));
    await expect(
      dialog.getByText('2 commits from origin · 1 file changed on both sides'),
    ).toBeVisible();
  },
};

/** The remote still has the commits that a rebase replaced here. */
export const PullAndMergeReplacedHere: Story = {
  tags: ['contract'],
  args: { remote: 'diverged', scenario: 'upstream-replaced', locale: 'pl' },
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  play: async ({ canvasElement }) => {
    const open = await within(canvasElement).findByRole('button', { name: 'Pull i merge' });
    await waitFor(() => expect(open).toBeEnabled());
    await userEvent.click(open);
    const dialog = within(await within(document.body).findByRole('dialog'));
    await waitFor(() =>
      expect(
        dialog.getByText('Mogą wrócić zmiany, które wcześniej usunięto z tego brancha.'),
      ).toBeVisible(),
    );
    await expect(dialog.getByRole('button', { name: 'Pull i merge' })).toBeEnabled();
  },
};

/** The dialog's own fetch failed: it says so and how old the state it shows is. */
export const PullAndMergeOffline: Story = {
  tags: ['contract'],
  args: { remote: 'diverged-offline' },
  play: async ({ canvasElement }) => {
    const open = await within(canvasElement).findByRole('button', { name: 'Pull and merge' });
    await waitFor(() => expect(open).toBeEnabled());
    await userEvent.click(open);
    const dialog = within(await within(document.body).findByRole('dialog'));
    await expect(await dialog.findByText(/^Cannot reach origin\. Data from \S/u)).toBeVisible();
  },
};
