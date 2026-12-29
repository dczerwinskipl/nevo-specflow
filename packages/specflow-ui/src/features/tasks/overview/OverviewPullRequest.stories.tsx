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

/** While Tasks are open only the Repository block names it. */
export const Working: Story = { args: { phase: 'working' } };

/** All Tasks are finished: Now names it too, on one neutral line. */
export const ClosingRunning: Story = visual;
export const ClosingFailed: Story = { args: { pullRequest: 'failed' } };
export const ClosingPassed: Story = { args: { pullRequest: 'passed' } };
/** CI passed, and this is what the merge waits for. */
export const ClosingReview: Story = { args: { pullRequest: 'review' } };
/** Nothing is open and there is something to propose: creating it is the main action, before Close. */
export const ClosingToCreate: Story = { ...visual, args: { pullRequest: 'first-available' } };
/** Merged already, and new work waits for the next one. */
export const ClosingNextToCreate: Story = { args: { pullRequest: 'next-available' } };
/** Something comes before a new one: a line says what, and Close is not the main action. */
export const ClosingUpdateFirst: Story = { ...visual, args: { pullRequest: 'update-first' } };
export const ClosingPullFirst: Story = { args: { pullRequest: 'first-after-pull' } };
export const ClosingAgentWorking: Story = { args: { pullRequest: 'agent-working' } };
/** The workflow made no Tasks: its changes come before Close all the same. */
export const ClosingWithoutTasks: Story = {
  args: { pullRequest: 'first-available', tasks: 'none' },
};
/** Whether something is left is not known until the rebase ends: Close is not the main action. */
export const ClosingDuringRebase: Story = { args: { pullRequest: 'none', operation: 'rebase' } };
/** Update branch stopped on conflicts: it runs already, so the line names the merge. */
export const ClosingDuringUpdate: Story = {
  args: { pullRequest: 'update-first', operation: 'merge' },
};
/** Nothing is left to integrate: Close is the main action. */
export const ClosingMerged: Story = { args: { pullRequest: 'merged' } };
/** The host cannot be reached: the result it gave before is not repeated as if it were current. */
export const ClosingUnreachable: Story = { args: { pullRequest: 'unreachable' } };
/** The place of the actions is held until the first answer. */
export const ClosingReading: Story = { args: { pullRequest: 'reading' } };
export const NoPullRequest: Story = { args: { pullRequest: 'none' } };
export const NoHost: Story = { args: { pullRequest: 'no-host' } };
export const LongBranch: Story = { args: { longBranch: true, pullRequest: 'waiting' } };
