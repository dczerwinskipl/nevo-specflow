import { focusManager } from '@tanstack/react-query';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';
import { remoteScenarios } from '../../remote/remote.stories-support';
import {
  changeRequestAnswers,
  type ChangeRequestAnswer,
} from '../changeRequestAnswers.stories-support';
import {
  changeRequestScenarios,
  type ChangeRequestScenario,
} from '../changeRequests.stories-support';
import { ChangeRequestPage } from '../ChangeRequestPage.stories-support';
import { forgetMerge } from './mergeRun';
import { pushedWhileOpen } from './pushedWhileOpen.stories-support';

/** Marking a draft as ready, and the merge of a pull request with everything it can come to. */
const meta = {
  title: 'SpecFlow/Git/Merge pull request',
  component: ChangeRequestPage,
  parameters: { layout: 'fullscreen' },
  args: { page: 'ci', scenario: 'passed', remote: 'in-sync', locale: 'pl' },
  argTypes: {
    page: { control: false },
    scenario: { control: 'select', options: Object.keys(changeRequestScenarios) },
    answer: { control: 'select', options: Object.keys(changeRequestAnswers) },
    remote: { control: 'select', options: Object.keys(remoteScenarios) },
    locale: { control: 'inline-radio', options: ['pl', 'en'] },
  },
  // The scenario is chosen when the application starts.
  render: (args) => <ChangeRequestPage key={JSON.stringify(args)} {...args} />,
  beforeEach: () => {
    forgetMerge('nevo-6', 82);
  },
} satisfies Meta<typeof ChangeRequestPage>;

export default meta;
type Story = StoryObj<typeof meta>;
type Play = NonNullable<Story['play']>;

const visual = {
  tags: ['visual'],
  parameters: { chromatic: { disableSnapshot: false } },
} satisfies Partial<Story>;
const phone = { viewport: { value: 'mobile1', isRotated: false } };

const OPEN = /^(Zmerguj|Merge|Dodaj do kolejki|Add to queue)$/;
const CONFIRM = /^(Zmerguj|Merge|Dodaj|Add)/;

const openMerge: Play = async ({ canvas, canvasElement, userEvent }) => {
  await userEvent.click(await canvas.findByRole('button', { name: OPEN }));
  await within(canvasElement.ownerDocument.body).findByRole('dialog');
};

const confirmMerge: Play = async (context) => {
  await openMerge(context);
  const dialog = within(context.canvasElement.ownerDocument.body).getByRole('dialog');
  await context.userEvent.click(within(dialog).getByRole('button', { name: CONFIRM }));
};

const asked = (scenario: ChangeRequestScenario, more: Partial<Story['args']> = {}): Story => ({
  args: { scenario, ...more },
  play: openMerge,
});
const answered = (answer: ChangeRequestAnswer): Story => ({ args: { answer }, play: confirmMerge });

export const Ready: Story = { ...visual, ...asked('passed') };
export const ReadyOnPhone: Story = { ...Ready, globals: phone };
export const CommitsStayOut: Story = asked('passed', { remote: 'to-push' });

const openLeftOut: Play = async (context) => {
  await openMerge(context);
  const dialog = within(within(context.canvasElement.ownerDocument.body).getByRole('dialog'));
  const [leftOut] = await dialog.findAllByRole('button', { name: /^(Pokaż|Show)$/ });
  await context.userEvent.click(leftOut!);
  await expect(dialog.getByRole('button', { name: /^(Ukryj|Hide)$/ })).toBeVisible();
};

const openWholeLists: Play = async (context) => {
  await openLeftOut(context);
  const dialog = within(within(context.canvasElement.ownerDocument.body).getByRole('dialog'));
  for (const more of dialog.getAllByRole('button', { name: /^(Pokaż jeszcze|Show) \d+/ })) {
    await context.userEvent.click(more);
  }
};

export const WorkStaysOut: Story = {
  ...visual,
  ...asked('passed', { remote: 'to-push', uncommitted: true }),
};
export const WorkStaysOutOpen: Story = { ...WorkStaysOut, play: openLeftOut };
export const WorkStaysOutOnPhone: Story = { ...WorkStaysOutOpen, globals: phone };
export const LongListsStayOut: Story = {
  ...asked('passed', { remote: 'many-to-push', uncommitted: 34 }),
  play: openLeftOut,
};
export const LongListsStayOutOpen: Story = { ...LongListsStayOut, play: openWholeLists };
export const OnlyRecordsStayOut: Story = asked('passed', { remote: 'records-to-push' });
export const WorkStaysOutWithoutCi: Story = asked('none-required', {
  remote: 'to-push',
  uncommitted: true,
});
export const AgentWorking: Story = { ...visual, ...asked('passed', { agent: true }) };
export const AgentWorkingOnPhone: Story = { ...AgentWorking, globals: phone };
export const WorkStaysOutAgentWorking: Story = {
  ...asked('passed', { remote: 'to-push', uncommitted: true, agent: true }),
  play: openLeftOut,
};
/** Of another commit than the dialog shows, as the read that comes with the focus says. */
const theirs = pushedWhileOpen();
export const PushedWhileOpen: Story = {
  ...asked('passed', { hold: theirs.hold }),
  beforeEach: () => {
    const { now } = Date;

    return () => {
      Date.now = now;
      theirs.push(false);
    };
  },
  play: async (context) => {
    await openMerge(context);
    theirs.push();
    const later = Date.now() + 60_000;
    Date.now = () => later;
    focusManager.onFocus();
    const dialog = within(within(context.canvasElement.ownerDocument.body).getByRole('dialog'));
    await expect(await dialog.findByText(/^Stan PR dotyczy innego commita/)).toBeVisible();
  },
};
export const SeveralMethods: Story = asked('methods');
export const MergeCommit: Story = asked('merge-commit');
export const TitleOnly: Story = asked('passed', { answer: 'text-none' });
const openText: Play = async (context) => {
  await openMerge(context);
  const dialog = within(context.canvasElement.ownerDocument.body).getByRole('dialog');
  await context.userEvent.click(
    await within(dialog).findByRole('button', { name: /^(Pokaż|Show)$/ }),
  );
};

export const CommitText: Story = { ...asked('passed'), play: openText };
export const CommitAuthorsIncomplete: Story = {
  ...visual,
  ...asked('passed', { answer: 'text-authors-incomplete' }),
  globals: phone,
};
export const CommitAuthorsIncompleteOpen: Story = {
  ...asked('passed', { answer: 'text-authors-incomplete' }),
  play: openText,
};
export const TitleOnlyAuthorsIncomplete: Story = asked('passed', {
  answer: 'text-none-authors-incomplete',
});
export const LongCommitText: Story = {
  ...visual,
  ...asked('passed', { answer: 'text-long' }),
  play: openText,
  globals: phone,
};
export const CommitTextLoading: Story = {
  ...visual,
  ...asked('passed', { answer: 'text-loading' }),
  globals: phone,
};
export const CommitTextNotReadable: Story = {
  ...visual,
  ...asked('passed', { answer: 'text-host-silent' }),
  globals: phone,
};
export const CommitTextNotReadableWithMethods: Story = asked('methods', { answer: 'text-unread' });
export const CommitTextOfOtherCommits: Story = asked('passed', { answer: 'text-of-others' });
/** The dialog closes by itself. */
export const PushedAndBlocked: Story = asked('passed', { answer: 'text-pushed-blocked' });
export const LongTitle: Story = { ...asked('ready-long-title'), globals: phone };
export const Queue: Story = asked('ready-queue');
export const AnotherBase: Story = asked('ready-other-base');
export const CiNotFinished: Story = { ...visual, ...asked('none-required'), globals: phone };
export const CiFailed: Story = { ...visual, ...asked('ci-failed-allowed'), globals: phone };
export const CiNotReadable: Story = asked('ci-unreadable');
export const OptionalFailed: Story = asked('optional-failed');
export const OptionalRunning: Story = asked('optional-running');
export const CheckWaiting: Story = asked('check-waiting');

export const Merging: Story = { ...visual, ...answered('merging') };
export const MergingOnPhone: Story = { ...Merging, globals: phone };
export const NewCommits: Story = answered('merge-new-commits');
export const Changed: Story = answered('merge-changed');
export const CiChanged: Story = answered('merge-ci-changed');
export const Blocked: Story = answered('merge-blocked');
export const StillChecking: Story = answered('merge-checking');
export const NotOpen: Story = answered('merge-not-open');
export const Refused: Story = answered('merge-refused');
export const SignedOut: Story = answered('merge-auth');
export const RepositoryMoved: Story = answered('merge-moved');
export const Forbidden: Story = answered('merge-forbidden');
export const NotFound: Story = answered('merge-not-found');
export const NotSent: Story = answered('merge-not-sent');
export const NotConfirmed: Story = answered('merge-not-confirmed');
export const Unknown: Story = answered('merge-unknown');
export const OtherMerge: Story = answered('merge-other');
/** The answer was lost: the pull request is read until it shows how the merge ended. */
export const AnswerLost: Story = answered('merge-lost');
export const Queued: Story = answered('merge-queued');
export const MergedAnotherCommit: Story = answered('merged-other-commit');
/* The answer is known, and the pull request does not show it yet: an older read, or none. */
export const MergedNotReadYet: Story = answered('merged-read-older');
export const MergedAndUnread: Story = answered('merged-unread');
export const MergedAnotherCommitAndUnread: Story = answered('merged-other-commit-unread');
export const QueuedNotReadYet: Story = {
  ...answered('merge-queued-read-older'),
  args: { scenario: 'ready-queue', answer: 'merge-queued-read-older' },
};
/** "Check again" after a refusal brought nothing. */
export const CheckedAgainUnread: Story = {
  args: { answer: 'merge-ci-changed-unread' },
  play: async (context) => {
    await confirmMerge(context);
    const dialog = within(context.canvasElement.ownerDocument.body).getByRole('dialog');
    await context.userEvent.click(
      await within(dialog).findByRole('button', { name: /^(Sprawdź ponownie|Check again)$/ }),
    );
  },
};

/** The dialog closes on the result: the focus is on the section that says it. */
export const Merged: Story = {
  tags: ['contract'],
  args: { answer: 'merged', locale: 'en' },
  play: async (context) => {
    await confirmMerge(context);
    const { canvas, canvasElement } = context;
    await waitFor(() =>
      expect(within(canvasElement.ownerDocument.body).queryByRole('dialog')).toBeNull(),
    );
    await expect(await canvas.findByText(/^Merged today at /)).toBeVisible();
    const heading = canvas.getByRole('heading', { name: 'Merge' });
    await expect(heading).toHaveFocus();
    await expect(heading).toHaveAccessibleDescription(/^Merged today at /);
  },
};

/** Closed during the merge, the page goes on saying that it runs. */
export const ClosedWhileMerging: Story = {
  tags: ['contract'],
  args: { answer: 'merge-lost', locale: 'en' },
  play: async (context) => {
    await confirmMerge(context);
    const { canvas, canvasElement, userEvent } = context;
    const dialog = within(canvasElement.ownerDocument.body).getByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close window' }));
    await expect(await canvas.findByText('Checking whether #82 is merged…')).toBeVisible();
  },
};

/** Closed before the answer: the page says why nothing was merged, in place of "Ready to merge". */
export const RefusedWhileClosed: Story = {
  ...visual,
  tags: ['contract', 'visual'],
  args: { answer: 'merge-moved-late', locale: 'en' },
  globals: phone,
  play: async (context) => {
    await confirmMerge(context);
    const { canvas, canvasElement, userEvent } = context;
    const dialog = within(canvasElement.ownerDocument.body).getByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close window' }));
    await waitFor(() => expect(canvas.getByRole('button', { name: 'Retry' })).toBeVisible(), {
      timeout: 5000,
    });
    await expect(canvas.queryByText(/ready to merge$/)).toBeNull();
  },
};

/* The line on the page with the dialog closed. */
export const WithoutPermission: Story = { args: { scenario: 'no-merge-right' } };
export const DraftWithoutPermission: Story = { args: { scenario: 'draft-no-push-right' } };
const markReady: Play = async ({ canvas, userEvent }) => {
  await userEvent.click(
    await canvas.findByRole('button', { name: /^(Oznacz jako gotowy|Mark as ready)$/ }),
  );
};

const ready = (answer: ChangeRequestAnswer): Story => ({
  args: { scenario: 'draft', answer },
  play: markReady,
});
export const MarkedAsReady: Story = ready('ready');
export const MarkingAsReady: Story = ready('ready-pending');
export const ReadyRefused: Story = ready('ready-refused');
export const ReadyUnknown: Story = ready('ready-unknown');

/** A rebase that stopped holds the checkout, not what the host does. */
export const DuringRebase: Story = {
  ...visual,
  ...asked('passed', { rebasing: true }),
  globals: phone,
};
export const SeveralMethodsDuringRebase: Story = asked('methods', { rebasing: true });
export const MergedDuringRebase: Story = {
  tags: ['contract'],
  args: { scenario: 'passed', rebasing: true, answer: 'merged', locale: 'en' },
  play: async (context) => {
    await confirmMerge(context);
    await expect(await context.canvas.findByText(/^Merged today at /)).toBeVisible();
  },
};
export const DraftDuringRebase: Story = {
  tags: ['contract'],
  args: { scenario: 'draft', rebasing: true, answer: 'ready', locale: 'en' },
  play: async (context) => {
    await markReady(context);
    // The unfinished rebase stands beside it.
    await expect(
      await context.canvas.findByText('The version on GitHub is ready to merge'),
    ).toBeVisible();
    await expect(context.canvas.getByText('Git operation in progress')).toBeVisible();
  },
};

/* What is next once it is merged. */
export const NextIsUpdate: Story = {
  ...visual,
  args: { scenario: 'merged-behind' },
  globals: phone,
};
export const NextAfterNewWork: Story = { args: { scenario: 'update-first' } };
export const NextWithoutTheMerge: Story = { args: { scenario: 'update-first-unfetched' } };
/** Somebody pushed to the branch after the merge: Pull is on the Repository page. */
export const NextIsPull: Story = { args: { scenario: 'pull-first' } };
export const NextPullRequest: Story = { args: { scenario: 'next-available' } };
export const NothingNext: Story = { args: { scenario: 'merged-now' } };
