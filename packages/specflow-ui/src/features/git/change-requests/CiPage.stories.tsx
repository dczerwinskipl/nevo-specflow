import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';
import { branchUpdateScenarios } from '../branch-update/BranchUpdate.stories-support';
import { remoteScenarios } from '../remote/remote.stories-support';
import { changeRequestScenarios } from './changeRequests.stories-support';
import { ChangeRequestPage } from './ChangeRequestPage.stories-support';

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

/** The error opens under its check; a check without one has its log. */
export const Failed: Story = {
  ...visual,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole('button', { name: /specflow-ui/ }));
    await expect(await canvas.findByText(/AssertionError/)).toBeVisible();
  },
};

export const FailedOnPhone: Story = { ...Failed, globals: phone };

export const FailedInEnglish: Story = { args: { locale: 'en' } };

/** Everything that passed is one line, until opened. */
export const Passed: Story = {
  tags: ['contract'],
  args: { scenario: 'passed', locale: 'en' },
  play: async ({ canvas, userEvent }) => {
    const folded = await canvas.findByRole('button', { name: /passed, 2 skipped, 1 waiting/ });
    await expect(canvas.queryByText('codeql')).toBeNull();
    await userEvent.click(folded);
    await expect(await canvas.findByText('codeql')).toBeVisible();
  },
};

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
export const UnpushedCode: Story = { args: { scenario: 'passed', remote: 'to-push' } };

/*
 * Whether it can be merged, in the band with the result of CI. `Passed` is ready; `NoneRequired`,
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
export const WithoutChecks: Story = { args: { scenario: 'without-ci' }, globals: phone };

/** Leads to the Repository page with the update's dialog open; its address does not open it again. */
export const UpdateBranch: Story = {
  tags: ['contract'],
  args: { scenario: 'conflict', update: 'behind', locale: 'en' },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Update branch' }));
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
    await expect(await canvas.findByRole('heading', { name: 'Merged yesterday' })).toBeVisible();
  },
};
