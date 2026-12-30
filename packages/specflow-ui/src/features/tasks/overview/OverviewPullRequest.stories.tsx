import type { Meta, StoryObj } from '@storybook/react-vite';
import { OverviewPullRequest } from './OverviewPullRequest.stories-support';

const meta = {
  title: 'SpecFlow/Screens/Specification Overview/Pull request',
  component: OverviewPullRequest,
  parameters: { layout: 'fullscreen' },
  args: { phase: 'closing', pullRequest: 'running', locale: 'pl' },
  argTypes: { locale: { control: 'inline-radio', options: ['pl', 'en'] } },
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
/** The project has no pull requests: the Close merges the branch. */
export const ClosingHere: Story = { args: { pullRequest: 'no-host', checkout: 'closes-here' } };
/** The host cannot be reached: the result it gave before is not repeated as if it were current. */
export const ClosingUnreachable: Story = { args: { pullRequest: 'unreachable' } };
export const ClosingSignedOut: Story = { args: { pullRequest: 'signed-out' } };
/** The place of the line and the button is held until the first answer. */
export const ClosingReading: Story = { args: { pullRequest: 'reading' } };
/** Accepted, and the Runtime finishes it. */
export const ClosingAccepted: Story = {
  args: {
    pullRequest: 'merged-now',
    standing: { kind: 'ci-running', at: '2026-12-30T08:00:00.000Z' },
  },
};
export const NoPullRequest: Story = { args: { pullRequest: 'none' } };
/** Somebody merges on a host that SpecFlow cannot ask. */
export const NoHost: Story = { args: { pullRequest: 'no-host' } };
export const LongBranch: Story = { args: { longBranch: true, pullRequest: 'waiting' } };
