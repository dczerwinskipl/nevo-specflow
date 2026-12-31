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
    uncommitted: { control: 'number' },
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
  await userEvent.click(await canvas.findByRole('button', { name: /^(Utwórz|Create) PR$/ }));
  await within(canvasElement.ownerDocument.body).findByRole('dialog');
};

const submit: Play = async (context) => {
  await openForm(context);
  const dialog = within(context.canvasElement.ownerDocument.body).getByRole('dialog');
  await context.userEvent.click(
    await within(dialog).findByRole('button', {
      name: /^(Utwórz|Create|Push i utwórz|Push and create) (PR|MR)$/,
    }),
  );
};

const form = (answer?: ChangeRequestAnswer, more: Partial<Story['args']> = {}): Story => ({
  args: { ...(answer ? { answer } : {}), ...more },
  play: openForm,
});
const answered = (answer: ChangeRequestAnswer): Story => ({ args: { answer }, play: submit });

const inDialog = ({ canvasElement }: { readonly canvasElement: HTMLElement }) =>
  within(within(canvasElement.ownerDocument.body).getByRole('dialog'));

const submitDraft: Play = async (context) => {
  await openForm(context);
  await context.userEvent.click(
    await inDialog(context).findByRole('checkbox', { name: /^(Utwórz jako|Create as) draft$/ }),
  );
  await context.userEvent.click(
    inDialog(context).getByRole('button', { name: /^(Push i utwórz|Push and create) PR$/ }),
  );
};

const preview: Play = async (context) => {
  await openForm(context);
  await context.userEvent.click(
    await inDialog(context).findByRole('button', { name: /^(Pokaż podgląd|Show preview)$/ }),
  );
};

export const Entry: Story = {};
export const EntryAfterMerge: Story = { args: { scenario: 'next-available' } };
export const EntryInGitLab: Story = { args: { scenario: 'gitlab-available' } };

export const NewBranch: Story = { ...visual, ...form('form-new-branch') };
export const NewBranchOnPhone: Story = { ...NewBranch, globals: phone };
export const Commits: Story = form('form-push');
export const EverythingPushed: Story = form(undefined, { remote: 'in-sync' });
export const UncommittedFiles: Story = form('form-push', { uncommitted: true });
export const ManyFiles: Story = form('form-push', { uncommitted: 34 });

const openFiles: Play = async (context) => {
  await openForm(context);
  const dialog = inDialog(context);
  const row = (
    await dialog.findByText(/niezacommitowanych plików|uncommitted files/)
  ).closest<HTMLElement>('[data-dialog-row]');
  await context.userEvent.click(within(row!).getByRole('button', { name: /^(Pokaż|Show)$/ }));
  await context.userEvent.click(
    within(row!).getByRole('button', { name: /^(Pokaż jeszcze|Show) \d+/ }),
  );
};

export const ManyFilesOpen: Story = { ...visual, ...ManyFiles, play: openFiles };
export const ManyFilesOpenOnPhone: Story = { ...ManyFilesOpen, globals: phone };
/** The dialog closes, and the files open with their changes. */
export const AllFiles: Story = {
  ...ManyFiles,
  play: async (context) => {
    await openFiles(context);
    await context.userEvent.click(
      inDialog(context).getByRole('button', { name: /^(Pokaż wszystkie na|Show all on)/ }),
    );
    const { ownerDocument } = context.canvasElement;
    await waitFor(() => expect(ownerDocument.querySelector('[data-changes-viewer]')).toBeVisible());
    await waitFor(() => expect(ownerDocument.querySelector('[data-create-dialog]')).toBeNull());
    await expect(ownerDocument.body).not.toHaveFocus();
  },
};
export const AllFilesOnPhone: Story = { ...AllFiles, globals: phone };
export const Loading: Story = form('form-loading');
export const FormNotRead: Story = form('form-unread');
export const GitLab: Story = form(undefined, { scenario: 'gitlab-available' });

/** Without a push there is one step: a line, no bar. */
export const Creating: Story = answered('creating');
export const CreatingChecks: Story = answered('creating-check');
export const CreatingPushes: Story = { ...visual, ...answered('creating-push') };
export const CreatingPushesInLight: Story = { ...CreatingPushes, globals: { theme: 'light' } };
export const CreatingAsksTheHost: Story = answered('creating-create');
/** For three seconds it is the first step; then only what the request is for, without a bar. */
export const CreatingWithoutAStep: Story = {
  args: { answer: 'creating-unknown' },
  play: async (context) => {
    await submit(context);
    const dialog = inDialog(context);
    await waitFor(() => expect(dialog.queryByRole('img')).toBeNull(), { timeout: 6000 });
    await expect(dialog.getByText('Tworzenie pull requestu')).toBeVisible();
  },
};
export const CreatingDraft: Story = { args: { answer: 'creating-push' }, play: submitDraft };
export const CreatingLong: Story = answered('creating-long');
export const CreatingWithoutDescription: Story = answered('creating-empty');
export const Exists: Story = answered('create-exists');
/** After the push: the bar stops at the last step, and the button says the way on. */
export const DraftsNotSupported: Story = {
  ...visual,
  args: { answer: 'create-no-drafts' },
  play: submitDraft,
  globals: phone,
};
/** The bar stops at the check: nothing was pushed. */
export const RefusedBeforePush: Story = answered('create-refused-early');
export const NothingNew: Story = answered('create-nothing-new');
export const NoBaseBranch: Story = answered('create-no-base');
/** The host has no such branch, so the form, read again, publishes it. */
export const NoBranch: Story = answered('create-no-branch');
export const OtherOpen: Story = answered('create-other-open');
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
/** The push is done, so the bar stops at the last step. */
export const RemoteNotReachedAfterPush: Story = answered('create-fetch-after-push-failed');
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
    await waitFor(() =>
      expect(canvas.getByRole('button', { name: /^Pull request #82/ })).toHaveFocus(),
    );
  },
};

/** The warning about the files stays in the preview. */
export const Preview: Story = {
  args: { answer: 'form-push', uncommitted: true },
  play: preview,
};
/** 250 characters: the title shows whole, the description gives the height. */
export const LongTitle: Story = form('form-long-title', { uncommitted: true });
export const LongTitleOnPhone: Story = { ...visual, ...LongTitle, globals: phone };
export const CreatingLongTitle: Story = answered('form-long-title');
export const LongDescription: Story = form('form-long');
export const LongPreview: Story = { args: { answer: 'form-long' }, play: preview };
export const WithoutDescription: Story = form('form-empty');
export const PreviewWithoutDescription: Story = { args: { answer: 'form-empty' }, play: preview };

/** The description is Markdown: the preview keeps what was written, its caret and Undo. */
export const WriteAndPreview: Story = {
  tags: ['contract'],
  args: { answer: 'form-push', locale: 'en' },
  play: async (context) => {
    await openForm(context);
    const { userEvent } = context;
    const dialog = inDialog(context);
    const text = await dialog.findByRole('textbox', { name: 'Description' });
    await userEvent.click(text);
    await userEvent.keyboard('{Control>}{End}{/Control}## More');
    await userEvent.click(dialog.getByRole('button', { name: 'Show preview' }));
    await expect(await dialog.findByRole('heading', { name: 'More' })).toBeVisible();
    await expect(text).not.toBeVisible();
    await userEvent.click(dialog.getByRole('button', { name: 'Edit the description' }));
    await expect(text).toBeVisible();
    await expect(text).toHaveTextContent('## More');
  },
};

/** The dialog and its texts stay where they were when the request starts and when it fails. */
export const KeepsItsSize: Story = {
  tags: ['contract'],
  args: { answer: 'create-no-drafts', locale: 'en' },
  play: async (context) => {
    await openForm(context);
    const { userEvent } = context;
    const dialog = inDialog(context);
    const places = () =>
      [
        within(context.canvasElement.ownerDocument.body).getByRole('dialog'),
        dialog.getByText('Title', { exact: true }),
        dialog.getByText('Description', { selector: 'span' }),
      ].map((element) => {
        const { top, height } = element.getBoundingClientRect();

        return [Math.round(top), Math.round(height)];
      });
    const send = await dialog.findByRole('button', { name: 'Push and create PR' });
    // The dialog has ended its entry.
    await Promise.all(
      context.canvasElement.ownerDocument.getAnimations().map((one) => one.finished.catch(() => 0)),
    );
    const before = places();
    await userEvent.click(send);
    await dialog.findByText('Pull request not created');
    await expect(places()).toEqual(before);
  },
};
