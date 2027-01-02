import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, screen, within } from 'storybook/test';
import { fixedClock } from '../../../app/fixedClock.stories-support';
import { CLOSING_CLOCK } from '../../git/next-action/closing.stories-support';
import { OverviewPullRequest } from './OverviewPullRequest.stories-support';

const meta = {
  title: 'SpecFlow/Screens/Specification Overview/Pull request',
  component: OverviewPullRequest,
  parameters: { layout: 'fullscreen' },
  args: { phase: 'closing', pullRequest: 'running', locale: 'pl' },
  argTypes: { locale: { control: 'inline-radio', options: ['pl', 'en'] } },
  // The times are on the page: a snapshot says the same in every build.
  beforeEach: fixedClock(CLOSING_CLOCK),
  render: (args) => <OverviewPullRequest key={JSON.stringify(args)} {...args} />,
} satisfies Meta<typeof OverviewPullRequest>;

export default meta;
type Story = StoryObj<typeof meta>;

const visual = {
  tags: ['visual'],
  parameters: { chromatic: { disableSnapshot: false } },
} satisfies Partial<Story>;

/** While Tasks are open only the Branch block names it. */
export const Working: Story = { args: { phase: 'working' } };

/** The work is finished: Now has one line and one thing to do. */
export const ClosingRunning: Story = visual;
export const ClosingFailed: Story = { args: { pullRequest: 'failed' } };
export const ClosingPassed: Story = { args: { pullRequest: 'passed' } };
/** CI passed, and this is what the merge waits for. */
export const ClosingReview: Story = { args: { pullRequest: 'review' } };
/** The branch has commits that the pull request does not: the push comes before the merge. */
export const ClosingUnpushed: Story = {
  ...visual,
  args: { pullRequest: 'passed', checkout: 'unpushed' },
};
export const ClosingUncommitted: Story = {
  args: { pullRequest: 'passed', checkout: 'uncommitted' },
};
/** Nothing is open and there is something to propose. */
export const ClosingToCreate: Story = { ...visual, args: { pullRequest: 'first-available' } };
/** Merged already, and new work waits for the next one. */
export const ClosingNextToCreate: Story = { args: { pullRequest: 'next-available' } };
/** `main` has the merge and the branch does not. */
export const ClosingUpdateFirst: Story = { ...visual, args: { pullRequest: 'update-first' } };
export const ClosingPullFirst: Story = { args: { pullRequest: 'first-after-pull' } };
export const ClosingAgentWorking: Story = {
  args: { pullRequest: 'first-after-agent', checkout: 'agent-working' },
};
/** The workflow made no Tasks: its changes come before Close all the same. */
export const ClosingWithoutTasks: Story = {
  args: { pullRequest: 'first-available', tasks: 'none' },
};
export const ClosingDuringRebase: Story = { args: { pullRequest: 'none', operation: 'rebase' } };
/** Update branch stopped on conflicts: it runs already, so the line names the merge. */
export const ClosingDuringUpdate: Story = {
  args: { pullRequest: 'update-first', operation: 'merge' },
};
/** Everything is in `main`: only now Close is the next action. */
export const ClosingMerged: Story = { ...visual, args: { pullRequest: 'merged-now' } };
/** Everything got into `main` another way, and the pull request is still open. */
export const ClosingInMain: Story = {
  ...visual,
  args: { pullRequest: 'running', inMain: true },
};
/** The Branch page names the same action as Now. */
export const BranchInMain: Story = {
  ...visual,
  args: { pullRequest: 'running', inMain: true, page: 'repository' },
};
/** After the merge of the pull request `main` has a commit more, and the branch needs none of it. */
export const BranchMerged: Story = {
  ...visual,
  args: { pullRequest: 'merged-behind', page: 'repository' },
};
/** The branch can only be read while its Specification is being closed. */
export const BranchClosing: Story = {
  ...visual,
  args: { pullRequest: 'merged-behind', closing: 'ci-running', page: 'repository' },
};
/** It waits for somebody: what for, the Overview says. */
export const BranchClosingStopped: Story = {
  ...visual,
  args: { pullRequest: 'merged-behind', closing: 'ci-failed', page: 'repository' },
};
/** Without a pull request CI/CD has the step of Now, and after the merge of all work the Close. */
export const ChecksToCreate: Story = {
  ...visual,
  args: { pullRequest: 'first-available', page: 'ci' },
};
export const ChecksUncommitted: Story = {
  args: { pullRequest: 'first-available', checkout: 'uncommitted', page: 'ci' },
};
export const ChecksInMain: Story = {
  ...visual,
  args: { pullRequest: 'merged-behind', inMain: true, page: 'ci' },
};
export const ChecksClosingStopped: Story = {
  args: { pullRequest: 'merged-behind', closing: 'ci-failed', page: 'ci' },
};
/** The project has no pull requests: the Close merges the branch. */
export const ClosingHere: Story = { args: { pullRequest: 'no-host', checkout: 'closes-here' } };
/** The host cannot be reached: the result it gave before is not repeated as if it were current. */
export const ClosingUnreachable: Story = { args: { pullRequest: 'unreachable' } };
export const ClosingSignedOut: Story = { args: { pullRequest: 'signed-out' } };
/** The place of the line and the button is held until the first answer. */
export const ClosingReading: Story = { args: { pullRequest: 'reading' } };
/** Accepted: SpecFlow opened the pull request with the archive and waits for its CI. */
export const CloseWaiting: Story = {
  ...visual,
  args: { pullRequest: 'merged-now', closing: 'ci-running' },
};
/** No check exists yet: SpecFlow says how long it waits for one. */
export const CloseWaitingForFirstCheck: Story = {
  ...visual,
  args: { pullRequest: 'merged-now', closing: 'first-check' },
};
/** Closed before its workflow ended: nothing of the workflow and of the Tasks can be started. */
export const CloseWaitingUnfinished: Story = {
  ...visual,
  args: { phase: 'not-started', pullRequest: 'merged-now', closing: 'ci-running' },
};
/** It stopped, and what helps is on the Git host. */
export const CloseStopped: Story = {
  ...visual,
  args: { pullRequest: 'merged-now', closing: 'ci-failed' },
};
/** No check of the archive ran, or one waits for a person. */
export const CloseSilentCi: Story = {
  args: { pullRequest: 'merged-now', closing: 'ci-silent' },
};
/** Nothing failed: only the part of a person is missing. */
export const CloseNeedsReview: Story = {
  args: { pullRequest: 'merged-now', closing: 'review' },
};
/** SpecFlow cannot merge at this host. */
export const CloseNeedsMerge: Story = {
  args: { pullRequest: 'merged-now', closing: 'merge-by-hand' },
};
/** What helps is a decision of the person: SpecFlow writes the archive again. */
export const CloseStoppedForGood: Story = {
  args: { pullRequest: 'merged-now', closing: 'files-changed' },
};
/** The person who closed it lost the right: somebody else goes on. */
export const CloseToTakeOver: Story = {
  ...visual,
  args: { pullRequest: 'merged-now', closing: 'not-allowed' },
};
export const CloseCancelling: Story = {
  ...visual,
  args: { pullRequest: 'merged-now', closing: 'cancelling' },
};
/** Closed, with nothing left to do. */
export const Closed: Story = { ...visual, args: { pullRequest: 'merged-now', archived: true } };
/** Closed, and the pull request of the work is still open. */
export const ClosedLeftOpen: Story = {
  ...visual,
  args: { pullRequest: 'running', archived: true, outcome: 'new-commits' },
};
/** The Close closed the pull request that was still open. */
export const ClosedWithOpenRequest: Story = {
  args: { pullRequest: 'running', archived: true, outcome: 'closed' },
};
/** Closed all the same: only the local `main` waits for the person. */
export const ClosedMainBehind: Story = {
  ...visual,
  args: { pullRequest: 'merged-now', archived: true, closing: 'main-behind' },
};

const opensClose: NonNullable<Story['play']> = async ({ canvas, userEvent }) => {
  await userEvent.click(
    await canvas.findByRole('button', { name: /^(Close specification|Zamknij specyfikację)$/ }),
  );
  await expect(await screen.findByRole('dialog')).toBeVisible();
};

const confirmsClose: NonNullable<Story['play']> = async (context) => {
  await opensClose(context);
  const open = within(await screen.findByRole('dialog'));
  await context.userEvent.click(
    await open.findByRole('button', { name: /^(Close specification|Zamknij specyfikację)$/ }),
  );
};

/** The menu offers the Close while Now names another step. */
const opensCloseFromMenu: NonNullable<Story['play']> = async ({ canvas, userEvent }) => {
  await userEvent.click(
    await canvas.findByRole('button', { name: /^(More actions|Więcej akcji)$/ }),
  );
  await userEvent.click(await screen.findByRole('menuitem', { name: /^(Close|Zamknij)/ }));
  await expect(await screen.findByRole('dialog')).toBeVisible();
};

/** While it waits the menu gives it up. */
export const CloseMenu: Story = {
  ...visual,
  tags: ['contract', 'visual'],
  // The menu hides the page behind it, which axe then judges as if it were there.
  parameters: { ...visual.parameters, a11y: { test: 'off' } },
  args: { pullRequest: 'merged-now', closing: 'ci-running' },
  play: async ({ canvas, userEvent }) => {
    await canvas.findByText(/#83 with the archive is|#83 z archiwum czeka/);
    await userEvent.click(
      await canvas.findByRole('button', { name: /^(More actions|Więcej akcji)$/ }),
    );
    await screen.findByRole('menuitem', { name: /^(Cancel closing|Anuluj zamykanie)$/ });
  },
};
/** The branch is merged: the dialog names that pull request and what SpecFlow does. */
export const CloseDialog: Story = {
  ...visual,
  tags: ['contract', 'visual'],
  args: { pullRequest: 'merged-now' },
  play: opensClose,
};
/** The same with a pull request that is still open: the Close closes it. */
export const CloseDialogClosesOpen: Story = {
  ...visual,
  tags: ['contract', 'visual'],
  args: { pullRequest: 'running', inMain: true },
  play: opensClose,
};
/** Confirmed, and SpecFlow has not answered yet. */
export const CloseDialogStarting: Story = {
  ...visual,
  tags: ['contract', 'visual'],
  args: { pullRequest: 'merged-now', close: 'unanswered' },
  play: async (context) => {
    await confirmsClose(context);
    await expect(
      await screen.findByRole('dialog', {
        name: /^(Closing the specification|Zamykanie specyfikacji)$/i,
      }),
    ).toBeVisible();
  },
};
/** Confirmed: the same progress as in Now, and nothing more to do in the dialog. */
export const CloseDialogAccepted: Story = {
  ...visual,
  tags: ['contract', 'visual'],
  args: { pullRequest: 'merged-now', close: 'accepted' },
  play: async (context) => {
    await confirmsClose(context);
    const dialog = within(await screen.findByRole('dialog'));
    await expect(await dialog.findByText(/#83 z archiwum|#83 with the archive/)).toBeVisible();
  },
};
/** The archive arrived while the dialog was open: it says that the Specification is closed. */
export const CloseDialogClosed: Story = {
  ...visual,
  tags: ['contract', 'visual'],
  args: { pullRequest: 'merged-now', close: 'done' },
  play: async (context) => {
    await confirmsClose(context);
    await expect(
      await screen.findByRole('dialog', {
        name: /^(The Specification is closed|Specyfikacja jest zamknięta)$/i,
      }),
    ).toBeVisible();
  },
};
/** And nobody knows whether the pull request of the work is closed. */
export const CloseDialogLeftOpen: Story = {
  ...visual,
  tags: ['contract', 'visual'],
  args: { pullRequest: 'running', inMain: true, close: 'done', outcome: 'not-closed' },
  play: CloseDialogClosed.play!,
};
/** The pull request is open: nothing to confirm, one thing to do. */
export const CloseDialogRequestOpen: Story = {
  ...visual,
  tags: ['contract', 'visual'],
  args: { pullRequest: 'passed', close: 'request-open' },
  play: opensCloseFromMenu,
};
/** Something of the branch is not in `main`. */
export const CloseDialogRefused: Story = {
  ...visual,
  tags: ['contract', 'visual'],
  args: { pullRequest: 'update-first', close: 'missing' },
  play: opensCloseFromMenu,
};
export const NoPullRequest: Story = { args: { pullRequest: 'none' } };
/** Somebody merges on a host that SpecFlow cannot ask. */
export const NoHost: Story = { args: { pullRequest: 'no-host' } };
export const LongBranch: Story = { args: { longBranch: true, pullRequest: 'waiting' } };
