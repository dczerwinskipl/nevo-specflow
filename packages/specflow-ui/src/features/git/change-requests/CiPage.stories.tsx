import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';
import { branchUpdateScenarios } from '../branch-update/BranchUpdate.stories-support';
import { remoteScenarios } from '../remote/remote.stories-support';
import { closings } from '../next-action/closing.stories-support';
import { changeRequestScenarios } from './changeRequests.stories-support';
import { ChangeRequestPage } from './ChangeRequestPage.stories-support';
import { pushedWhileOpen } from './merge/pushedWhileOpen.stories-support';

const meta = {
  title: 'SpecFlow/Screens/CI CD',
  component: ChangeRequestPage,
  parameters: { layout: 'fullscreen' },
  args: { page: 'ci', scenario: 'failed', remote: 'in-sync', locale: 'pl' },
  argTypes: {
    scenario: { control: 'select', options: Object.keys(changeRequestScenarios) },
    remote: { control: 'select', options: Object.keys(remoteScenarios) },
    update: { control: 'select', options: Object.keys(branchUpdateScenarios) },
    locale: { control: 'inline-radio', options: ['pl', 'en'] },
  },
  // The scenario is chosen when the application starts.
  render: (args) => <ChangeRequestPage key={JSON.stringify(args)} {...args} />,
  beforeEach: () => {
    localStorage.removeItem('nevo-specflow.ci-skip-hint.dismissed');
  },
} satisfies Meta<typeof ChangeRequestPage>;

export default meta;
type Story = StoryObj<typeof meta>;

const visual = {
  tags: ['visual'],
  parameters: { chromatic: { disableSnapshot: false } },
} satisfies Partial<Story>;
const phone = { viewport: { value: 'mobile1', isRotated: false } };

export const Running: Story = { ...visual, args: { scenario: 'running' } };

/** The error stands under its check; the rest of it opens beside the page. */
export const Failed: Story = { ...visual, args: { scenario: 'failed' } };
export const FailedOnPhone: Story = { ...Failed, globals: phone };
export const FailedInEnglish: Story = { args: { locale: 'en' } };

/** The same row, X or Escape closes the details, and the focus goes back to the row. */
export const CheckDetails: Story = {
  tags: ['visual', 'contract'],
  parameters: visual.parameters,
  play: async ({ canvas, canvasElement, userEvent }) => {
    const row = await canvas.findByRole('button', { name: /^test \(@nevo\/specflow-ui\)/ });
    await userEvent.click(row);
    const details = () => canvasElement.querySelector('[data-check-details]');
    await waitFor(() => expect(details()).toBeVisible());
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(details()).toBeNull());
    await expect(row).toHaveFocus();
    await userEvent.click(row);
    await waitFor(() => expect(details()).toBeVisible());
  },
};
export const CheckDetailsOnPhone: Story = {
  args: { check: 'CI/test (@nevo/specflow-ui)' },
  globals: phone,
};
export const CheckGoneAfterPush: Story = { args: { check: 'CI/no longer here' } };

/** 60 checks: 25 are required, 6 failed and 9 run. */
export const ManyChecks: Story = { ...visual, args: { scenario: 'many-checks' } };
export const ManyChecksOnPhone: Story = { ...ManyChecks, globals: phone };

/** Somebody else pushed since: nothing the host says is about the newest commit. */
const theirs = pushedWhileOpen();
export const PushedByOthers: Story = {
  args: { scenario: 'passed', remote: 'in-sync', hold: theirs.hold },
  beforeEach: () => {
    theirs.push();
  },
};
export const Passed: Story = { ...visual, args: { scenario: 'passed' } };
export const OptionalFailed: Story = { args: { scenario: 'optional-failed' } };
export const OptionalRunning: Story = { args: { scenario: 'optional-running' } };
export const CheckWaiting: Story = { args: { scenario: 'check-waiting' } };
export const OptionalCancelled: Story = { args: { scenario: 'optional-cancelled' } };
/** Until the checks are read, nothing is said about any of them. */
export const LoadingChecks: Story = { args: { scenario: 'loading-checks' } };
export const Waiting: Story = { args: { scenario: 'waiting' } };
export const NotStarted: Story = { args: { scenario: 'not-started' } };
export const NoneRequired: Story = { args: { scenario: 'none-required' } };
export const SameNames: Story = { args: { scenario: 'same-names' } };
export const ChecksNotReadable: Story = { args: { scenario: 'no-checks' } };
export const Draft: Story = { args: { scenario: 'draft' } };
export const Merged: Story = { args: { scenario: 'merged' } };
export const MergedIntoAnotherBranch: Story = { args: { scenario: 'other-base', number: 81 } };
export const Closed: Story = { args: { scenario: 'closed', number: 81 } };
/** What a merge would leave outside, while an agent can add to it. */
export const LeavesOut: Story = {
  ...visual,
  args: { scenario: 'passed', remote: 'many-to-push', uncommitted: 240, agent: true },
};
export const LeavesOutOnPhone: Story = { ...LeavesOut, globals: phone };
export const LeavesOutOnlyRecords: Story = {
  args: { scenario: 'passed', remote: 'records-to-push' },
};
/** GitHub does not have the last push yet. */
export const AfterPush: Story = { args: { scenario: 'before-push' } };
/** The Close stopped: nothing is merged, and the line leads to it. */
export const StoppedClosing: Story = {
  args: { scenario: 'passed', closing: closings['ci-failed']() },
};

/*
 * Whether it can be merged, beside the result of CI. `Passed` is ready; `NoneRequired`,
 * `SameNames`, `OptionalFailed`, `OptionalRunning` and `CheckWaiting` may be merged although some
 * checks failed or are not finished.
 */
export const Review: Story = { args: { scenario: 'review' } };
export const ChangesRequested: Story = { args: { scenario: 'changes-requested' } };
export const Conversations: Story = { args: { scenario: 'conversations' } };
export const Conflict: Story = { ...visual, args: { scenario: 'conflict' }, globals: phone };
export const BehindBase: Story = { args: { scenario: 'behind' } };
export const BlockedByHost: Story = { args: { scenario: 'blocked' } };
export const SeveralReasons: Story = { ...visual, args: { scenario: 'several' } };
export const SeveralReasonsOnPhone: Story = { ...SeveralReasons, globals: phone };
export const EveryReasonInEnglish: Story = {
  args: { scenario: 'all-reasons', locale: 'en' },
  globals: phone,
};
export const CheckingMerge: Story = { args: { scenario: 'checking' } };
export const MergeQueue: Story = { args: { scenario: 'queued' } };
export const AutoMerge: Story = { args: { scenario: 'auto' } };
export const NotPermitted: Story = { args: { scenario: 'not-permitted' } };
export const Stacked: Story = { args: { scenario: 'stacked' } };
/** The right in SpecFlow, not the one on GitHub. */
export const WithoutRight: Story = { args: { scenario: 'no-merge-right' } };
/** The merge that solves the conflict is open here. */
export const ConflictBeingSolved: Story = { args: { scenario: 'conflict', update: 'conflicts' } };
export const WithoutChecks: Story = { args: { scenario: 'without-ci' }, globals: phone };

/** Leads to the Repository page with the update's dialog open; its address does not open it again. */
export const UpdateBranch: Story = {
  tags: ['contract'],
  args: { scenario: 'conflict', update: 'behind', locale: 'en' },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const update = await canvas.findByRole('button', { name: 'Update branch' });
    await waitFor(() => expect(update).toBeEnabled());
    await userEvent.click(update);
    const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByText('Update branch?')).toBeVisible());
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(within(canvasElement.ownerDocument.body).queryByRole('dialog')).toBeNull(),
    );
    // Left there, the reader is at the row of what an update would bring.
    const action = canvas.getByRole('button', { name: 'Update branch' });
    await waitFor(() => expect(action).toHaveFocus());
    const row = within(action.closest<HTMLElement>('[data-repository-section]')!);
    await expect(row.getByRole('button', { name: /new commits? in\smain$/ })).toBeVisible();
  },
};

/** Dismissed once, the hint is gone for the project. */
export const SkipHint: Story = { args: { scenario: 'hint' } };
export const SkipHintWithoutRequiredChecks: Story = { args: { scenario: 'hint-optional' } };

/** The last state that was read, with its time. */
export const Unreachable: Story = { args: { scenario: 'unreachable' } };
export const RateLimit: Story = { args: { scenario: 'limit' } };
export const RateLimitWithoutTime: Story = { args: { scenario: 'limit-without-time' } };
export const NoAccessLater: Story = { args: { scenario: 'no-access-later' } };
export const RuntimeFailed: Story = { args: { scenario: 'runtime-failed' } };
export const SignedOut: Story = { args: { scenario: 'signed-out' } };
export const SignedOutLater: Story = { args: { scenario: 'signed-out-later' } };
export const WithoutAccess: Story = { args: { scenario: 'denied' }, globals: phone };
export const NeverReached: Story = { args: { scenario: 'never-reached' } };
export const NoPullRequests: Story = { args: { scenario: 'none' } };
export const NoMergeRequests: Story = { args: { scenario: 'gitlab-none' } };
export const GitLab: Story = { args: { scenario: 'gitlab' } };
export const LongNamesOnPhone: Story = {
  ...visual,
  args: { scenario: 'long-names' },
  globals: phone,
};

/** Another pull request of the branch, chosen in the select. */
export const ChooseAnother: Story = {
  tags: ['contract'],
  args: { scenario: 'passed', locale: 'en' },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(await canvas.findByRole('combobox', { name: 'Pull request' }));
    const list = canvasElement.ownerDocument.body;
    await waitFor(() => expect(list.querySelectorAll('[role="option"]')).toHaveLength(3));
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await expect(await canvas.findByText('Merged yesterday')).toBeVisible();
  },
};
