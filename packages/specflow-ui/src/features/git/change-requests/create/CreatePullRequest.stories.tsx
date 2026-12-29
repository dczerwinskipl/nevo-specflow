import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';
import { remoteScenarios } from '../../remote/remote.stories-support';
import {
  changeRequestAnswers,
  type ChangeRequestAnswer,
} from '../changeRequestAnswers.stories-support';
import { changeRequestScenarios } from '../changeRequests.stories-support';
import { ChangeRequestPage } from '../ChangeRequestPage.stories-support';

/** Creating a pull request on the Repository page, with everything it can come to. */
const meta = {
  title: 'SpecFlow/Git/Create pull request',
  component: ChangeRequestPage,
  parameters: { layout: 'fullscreen' },
  args: { page: 'repository', scenario: 'first-available', remote: 'to-push', locale: 'pl' },
  argTypes: {
    page: { control: false },
    scenario: { control: 'select', options: Object.keys(changeRequestScenarios) },
    answer: { control: 'select', options: Object.keys(changeRequestAnswers) },
    remote: { control: 'select', options: Object.keys(remoteScenarios) },
    uncommitted: { control: 'boolean' },
    locale: { control: 'inline-radio', options: ['pl', 'en'] },
  },
  // The scenario is chosen when the application starts.
  render: (args) => <ChangeRequestPage key={JSON.stringify(args)} {...args} />,
} satisfies Meta<typeof ChangeRequestPage>;

export default meta;
type Story = StoryObj<typeof meta>;
type Play = NonNullable<Story['play']>;

const visual = {
  tags: ['visual'],
  parameters: { chromatic: { disableSnapshot: false } },
} satisfies Partial<Story>;
const phone = { viewport: { value: 'mobile1', isRotated: false } };

const openForm: Play = async ({ canvas, canvasElement, userEvent }) => {
  await userEvent.click(
    await canvas.findByRole('button', {
      name: /^(Utwórz (pull|merge) request|Create (pull|merge) request)$/,
    }),
  );
  await within(canvasElement.ownerDocument.body).findByRole('dialog');
};

const submit: Play = async (context) => {
  await openForm(context);
  const dialog = within(context.canvasElement.ownerDocument.body).getByRole('dialog');
  await context.userEvent.click(
    await within(dialog).findByRole('button', {
      name: /^(Utwórz|Create|Push i utwórz|Push and create)$/,
    }),
  );
};

const form = (answer?: ChangeRequestAnswer, more: Partial<Story['args']> = {}): Story => ({
  args: { ...(answer ? { answer } : {}), ...more },
  play: openForm,
});
const answered = (answer: ChangeRequestAnswer): Story => ({ args: { answer }, play: submit });

export const Entry: Story = {};
export const EntryAfterMerge: Story = { args: { scenario: 'next-available' } };
export const EntryInGitLab: Story = { args: { scenario: 'gitlab-available' } };

export const NewBranch: Story = { ...visual, ...form('form-new-branch') };
export const NewBranchOnPhone: Story = { ...NewBranch, globals: phone };
export const Commits: Story = form('form-push');
export const EverythingPushed: Story = form(undefined, { remote: 'in-sync' });
export const UncommittedFiles: Story = form('form-push', { uncommitted: true });
export const Loading: Story = form('form-loading');
export const FormNotRead: Story = form('form-unread');
export const GitLab: Story = form(undefined, { scenario: 'gitlab-available' });

export const Creating: Story = answered('creating');
export const Exists: Story = answered('create-exists');
export const DraftsNotSupported: Story = {
  ...visual,
  ...answered('create-no-drafts'),
  globals: phone,
};
export const NothingNew: Story = answered('create-nothing-new');
export const NoBaseBranch: Story = answered('create-no-base');
/** The host has no such branch, so the form, read again, publishes it. */
export const NoBranch: Story = answered('create-no-branch');
export const Refused: Story = answered('create-refused');
export const RepositoryMoved: Story = answered('create-moved');
export const Unknown: Story = answered('create-unknown');
export const AnswerLost: Story = answered('create-lost');
export const AlreadyCreating: Story = answered('create-busy');
export const BranchChanged: Story = answered('create-stale');
export const Unavailable: Story = answered('create-unavailable');
/** Somebody pushed meanwhile: with the reason of the Runtime, and without one. */
export const PullFirst: Story = { ...answered('create-pull-first'), globals: phone };
/** The commits of both sides come together before a new one; the page says how. */
export const PullFirstDiverged: Story = {
  args: { scenario: 'first-after-pull', remote: 'diverged' },
};
export const BranchChangedWithoutForm: Story = answered('create-stale-without-form');
export const PushNeeded: Story = answered('create-push-first');
export const RemoteNotReached: Story = answered('create-push-failed');
export const PushRejected: Story = answered('create-push-rejected');
export const HookRefused: Story = answered('create-hook');

/** The dialog closes on the new one in the list. */
export const Created: Story = {
  tags: ['contract'],
  args: { answer: 'created', locale: 'en' },
  play: async (context) => {
    await submit(context);
    const { canvas, canvasElement } = context;
    await waitFor(() =>
      expect(within(canvasElement.ownerDocument.body).queryByRole('dialog')).toBeNull(),
    );
    await waitFor(() => expect(canvas.getByRole('link', { name: /^#82/ })).toHaveFocus());
  },
};

/** Its description opens in place. */
export const EditDescription: Story = {
  tags: ['contract'],
  args: { answer: 'form-push', locale: 'en' },
  play: async (context) => {
    await openForm(context);
    const dialog = within(context.canvasElement.ownerDocument.body).getByRole('dialog');
    await context.userEvent.click(await within(dialog).findByRole('button', { name: 'Edit' }));
    await expect(await within(dialog).findByRole('textbox', { name: 'Description' })).toBeVisible();
  },
};
