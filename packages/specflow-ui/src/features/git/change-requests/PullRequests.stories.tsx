import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';
import { branchUpdateScenarios } from '../branch-update/BranchUpdate.stories-support';
import { fixedClock } from '../../../app/fixedClock.stories-support';
import { CLOSING_CLOCK, closings } from '../next-action/closing.stories-support';
import { remoteScenarios } from '../remote/remote.stories-support';
import { changeRequestScenarios } from './changeRequests.stories-support';
import { ChangeRequestPage } from './ChangeRequestPage.stories-support';

/** The pull requests on the Repository page and in the list, and the way from each to its checks. */
const meta = {
  title: 'SpecFlow/Git/Pull requests',
  component: ChangeRequestPage,
  parameters: { layout: 'fullscreen' },
  args: { page: 'repository', scenario: 'running', remote: 'to-push', locale: 'pl' },
  argTypes: {
    page: { control: false },
    scenario: { control: 'select', options: Object.keys(changeRequestScenarios) },
    remote: { control: 'select', options: Object.keys(remoteScenarios) },
    update: { control: 'select', options: Object.keys(branchUpdateScenarios) },
    locale: { control: 'inline-radio', options: ['pl', 'en'] },
  },
  // The scenario is chosen when the application starts.
  render: (args) => <ChangeRequestPage key={JSON.stringify(args)} {...args} />,
} satisfies Meta<typeof ChangeRequestPage>;

export default meta;
type Story = StoryObj<typeof meta>;

const visual = {
  tags: ['visual'],
  parameters: { chromatic: { disableSnapshot: false } },
} satisfies Partial<Story>;
const phone = { viewport: { value: 'mobile1', isRotated: false } };

export const Running: Story = visual;
export const FailedOnPhone: Story = { ...visual, args: { scenario: 'failed' }, globals: phone };
export const Passed: Story = { args: { scenario: 'passed' } };
export const Waiting: Story = { args: { scenario: 'waiting' } };
export const NotStarted: Story = { args: { scenario: 'not-started' } };
export const Draft: Story = { args: { scenario: 'draft' } };
export const Closed: Story = { args: { scenario: 'closed' } };
export const MergedIntoAnotherBranch: Story = { args: { scenario: 'other-base' } };
/** The one thing most worth saying: here not the result of CI. */
export const WaitingForReview: Story = {
  ...visual,
  args: { scenario: 'review', remote: 'in-sync' },
  globals: phone,
};
export const Conflict: Story = {
  args: { scenario: 'conflict', remote: 'in-sync', update: 'behind' },
};
/** Merged a moment ago: nothing to push, and `main` is ahead of the branch. */
export const MergedNow: Story = {
  ...visual,
  args: { scenario: 'merged-now', remote: 'deleted-after-merge', update: 'behind-merged' },
  globals: phone,
};
/** New work after the merge: the branch comes first. */
export const NextAfterUpdate: Story = {
  args: { scenario: 'update-first', remote: 'one-to-push', update: 'behind-merged' },
  globals: phone,
};
/** The pull requests stay, and none is created before the rebase ends. */
export const DuringRebase: Story = { args: { scenario: 'passed', rebasing: true } };
/** Somebody pushed to the branch. */
export const NextAfterPull: Story = { args: { scenario: 'first-after-pull', remote: 'to-pull' } };
export const NextAfterAgent: Story = {
  args: { scenario: 'first-after-agent', remote: 'agent-working', locale: 'en' },
};
/** The host gives no result, so nothing is said of it. */
export const ResultNotReadable: Story = { args: { scenario: 'no-checks' } };
export const GitLab: Story = { args: { scenario: 'gitlab' } };
export const LongNames: Story = { args: { scenario: 'long-names' }, globals: phone };

export const SignedOut: Story = { args: { scenario: 'signed-out' } };
export const TokenMissing: Story = { args: { scenario: 'token-missing' } };
export const NoAccess: Story = { args: { scenario: 'no-access' } };
export const Unreachable: Story = { args: { scenario: 'unreachable' } };
export const RateLimit: Story = { args: { scenario: 'limit' } };

/** Nothing to say: the page is as without a Git host. */
export const NoPullRequests: Story = { args: { scenario: 'none' } };

const list = { page: 'specifications', scenario: 'passed' } as const;

export const Specifications: Story = { ...visual, args: list };
export const SpecificationsOnPhone: Story = { ...visual, args: list, globals: phone };
/** Without a host, or before it was read, the list says nothing about pull requests. */
export const SpecificationsWithoutHost: Story = { args: { ...list, scenario: undefined } };

/** The read failed: which pull request it is stays true, the result of CI may not. */
export const SpecificationsAfterFailedRead: Story = {
  args: { ...list, scenario: 'signed-out-later' },
  globals: phone,
};

/** What a Close does by itself stands in the row; what stopped asks for attention. */
export const SpecificationsClosing: Story = {
  ...visual,
  beforeEach: fixedClock(CLOSING_CLOCK),
  args: { ...list, closing: closings['ci-running']() },
};
export const SpecificationsClosingStopped: Story = {
  ...visual,
  beforeEach: fixedClock(CLOSING_CLOCK),
  args: { ...list, closing: closings['ci-failed']() },
  globals: phone,
};

/** In a row that opens the Specification, the number alone leads to the checks. */
export const SpecificationsOpenChecks: Story = {
  tags: ['contract'],
  args: { ...list, locale: 'en' },
  play: async ({ canvas, userEvent }) => {
    const number = await canvas.findByRole('link', { name: '#82, CI/CD' });
    await expect(number).toHaveAttribute(
      'href',
      '/specs/admission/ci?collection=current&number=82',
    );
    await userEvent.click(number);
    await expect(await canvas.findByRole('heading', { name: 'CI passed' })).toBeVisible();
    await expect(await canvas.findByRole('link', { name: 'CI/CD' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  },
};

/** "Open CI/CD" under the pull request leads to its checks. */
export const OpensChecks: Story = {
  tags: ['contract'],
  args: { scenario: 'passed', locale: 'en' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Open CI/CD' }));
    await expect(await canvas.findByRole('heading', { name: 'CI passed' })).toBeVisible();
    await expect(await canvas.findByRole('link', { name: 'CI/CD' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  },
};
