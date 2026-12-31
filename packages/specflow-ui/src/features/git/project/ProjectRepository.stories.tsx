import type { Meta, StoryObj } from '@storybook/react-vite';
import { moveStateNames } from './move/moves.stories-support';
import { projectStateNames } from './projectReads.stories-support';
import { namedBranchStateNames } from './namedBranch.stories-support';
import { ProjectRepositoryStory } from './ProjectRepository.stories-support';

/** The Repository of the whole project, the list of all its branches, and the page of one of them. */
const meta = {
  title: 'SpecFlow/Git/Project repository',
  component: ProjectRepositoryStory,
  parameters: { layout: 'fullscreen' },
  args: {
    state: 'usual',
    screen: 'repository',
    fromSpecification: false,
    mayView: true,
    locale: 'pl',
  },
  argTypes: {
    state: { control: 'select', options: projectStateNames },
    branch: { control: 'select', options: [undefined, ...namedBranchStateNames] },
    move: { control: 'select', options: moveStateNames },
    screen: { control: 'inline-radio', options: ['repository', 'branches'] },
    fromSpecification: { control: 'boolean' },
    mayView: { control: 'boolean' },
    locale: { control: 'inline-radio', options: ['pl', 'en'] },
  },
  // The state is chosen when the application starts.
  render: (args) => <ProjectRepositoryStory key={JSON.stringify(args)} {...args} />,
} satisfies Meta<typeof ProjectRepositoryStory>;

export default meta;
type Story = StoryObj<typeof meta>;

const visual = {
  tags: ['visual'],
  parameters: { chromatic: { disableSnapshot: false } },
} satisfies Partial<Story>;
const onPhone = {
  globals: { viewport: { value: 'mobile1', isRotated: false } },
} satisfies Partial<Story>;

export const Usual: Story = visual;
export const UsualOnPhone: Story = { ...visual, ...onPhone };
export const AllBranches: Story = { ...visual, args: { screen: 'branches' } };
export const AllBranchesOnPhone: Story = { ...AllBranches, ...onPhone };
/** The card of the Specification stays in the navigation, with the way back to it. */
export const FromASpecification: Story = { args: { fromSpecification: true } };
/** Nobody can say what was merged, so the counts are of commits the remote does not have. */
export const SignedOut: Story = { args: { state: 'signed-out' } };
export const AllBranchesSignedOut: Story = { args: { state: 'signed-out', screen: 'branches' } };
/** Git could not be read again: the list stays, and says how old it is. */
export const AllBranchesNotReadAgain: Story = { args: { state: 'git-old', screen: 'branches' } };
/** The last data, with its time beside each failure. */
export const NoNetwork: Story = { args: { state: 'offline' } };
export const HostStillRead: Story = { args: { state: 'host-loading' } };
export const MainBehind: Story = { args: { state: 'main-behind' } };
export const MainWithOwnCommits: Story = { ...visual, args: { state: 'main-ahead' } };
/** The dialog that moves the unpushed commits of main to a new branch. */
export const MoveCommits: Story = {
  ...visual,
  args: { state: 'main-ahead', move: 'active-again', locale: 'en' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Move…' }));
  },
};
export const MoveCommitsOnPhone: Story = { ...MoveCommits, ...onPhone };
/** SpecFlow needs files of these commits in the folder, so a person moves them in a terminal. */
export const MoveCommitsByHand: Story = {
  ...MoveCommits,
  args: { ...MoveCommits.args, move: 'archived-specifications' },
};
/** A lock file of Git stops the move, and a person decides whether it can go. */
export const MoveCommitsGitLock: Story = {
  ...MoveCommits,
  args: { ...MoveCommits.args, move: 'git-lock' },
};
export const MainDiverged: Story = { args: { state: 'main-diverged' } };
/** One check of another service may never end: how many passed is said, and nothing is green. */
export const MainWaitsForACheck: Story = { args: { state: 'ci-waiting' } };
export const MainFailed: Story = { args: { state: 'ci-failed' } };
export const NoRemote: Story = { args: { state: 'no-remote' } };
export const NoHost: Story = { args: { state: 'no-host' } };
export const OnlyMain: Story = { args: { state: 'empty' } };
export const CommitsOnNoBranch: Story = { args: { state: 'detached' } };
export const ThousandBranches: Story = { args: { state: 'thousand', screen: 'branches' } };
/** The Branch page of a branch that belongs to no Specification, with what Git and the host can do. */
export const Branch: Story = { ...visual, args: { branch: 'pull' } };
export const BranchOnPhone: Story = { ...Branch, ...onPhone };
export const BranchCheckedOutNowhere: Story = { args: { branch: 'not-checked-out' } };
/** Its Specification is archived, and the branch leads there. */
export const BranchOfArchivedSpecification: Story = { ...visual, args: { branch: 'managed' } };
export const BranchFilesNotShown: Story = { args: { branch: 'closed-files' } };
export const BranchFolderMissing: Story = { args: { branch: 'folder-missing' } };
export const BranchInRebase: Story = { args: { branch: 'rebase' } };
export const BranchMergedAndNewer: Story = { args: { branch: 'merged-newer' } };
/** Everything is in main but files under `specs/`, which are ordinary ones of such a branch. */
export const BranchWithSpecsLeft: Story = { args: { branch: 'only-specs' } };
export const BranchDeletedOnRemote: Story = { args: { branch: 'deleted-on-remote' } };
/** A pull request that can be merged from here. */
export const BranchReady: Story = { ...visual, args: { branch: 'ready' } };
export const BranchReadyOnPhone: Story = { ...BranchReady, ...onPhone };
export const BranchDraft: Story = { args: { branch: 'draft' } };
export const BranchWithoutPullRequest: Story = {
  ...visual,
  args: { branch: 'no-pull-unpushed' },
};
export const BranchToPull: Story = { args: { branch: 'to-pull' } };
/** SpecFlow changes no files in a worktree that it does not know. */
export const BranchToPullElsewhere: Story = { args: { branch: 'to-pull-elsewhere' } };
/** Two histories: this page merges none. */
export const BranchDiverged: Story = { args: { branch: 'diverged' } };
/** Neither a push nor a new pull request can start, for the reason at the pull. */
export const BranchDivergedWithoutPullRequest: Story = { args: { branch: 'diverged-no-pull' } };
/** SpecFlow does not push it, and the host still merges its pull request. */
/** The update of a branch by its name: what the dialog asks. */
export const BranchUpdate: Story = {
  ...visual,
  args: { branch: 'to-update', locale: 'en' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Update branch' }));
  },
};
export const BranchUpdateOnPhone: Story = { ...BranchUpdate, ...onPhone };
/** SpecFlow resolves no conflict here, so the row says where and offers no update. */
export const BranchUpdateConflict: Story = { ...visual, args: { branch: 'update-conflict' } };
export const BranchUpdateConflictOnPhone: Story = { ...BranchUpdateConflict, ...onPhone };
export const BranchUpdateHeldBySettings: Story = { args: { branch: 'update-settings' } };
/** All the work of the open pull request is in main: closing it is the next step, not a merge. */
export const BranchInMain: Story = { ...visual, args: { branch: 'in-main' } };
export const BranchInMainOnPhone: Story = { ...BranchInMain, ...onPhone };
export const BranchInMainWithoutRight: Story = { args: { branch: 'in-main-no-right' } };
/** Commits that are only on this computer are named before the pull request is closed. */
export const ClosePullRequest: Story = {
  ...visual,
  args: { branch: 'in-main-local', locale: 'en' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Close PR…' }));
  },
};
export const ClosePullRequestOnPhone: Story = { ...ClosePullRequest, ...onPhone };
export const BranchProtected: Story = { ...visual, args: { branch: 'protected' } };
export const BranchNameRefused: Story = { args: { branch: 'name-refused' } };
export const BranchReadOnly: Story = { args: { branch: 'read-only' } };
export const BranchMergeOnly: Story = { args: { branch: 'merge-only' } };
export const BranchAgentWorks: Story = { args: { branch: 'agent-works' } };
export const BranchMain: Story = { args: { branch: 'main' } };
export const BranchMainToPull: Story = { args: { branch: 'main-to-pull' } };
export const BranchMainDiverged: Story = { args: { branch: 'main-diverged' } };
export const BranchHuge: Story = { args: { branch: 'huge' } };
export const BranchUnknown: Story = { args: { branch: 'unknown' } };
export const NotAllowed: Story = { args: { state: 'forbidden', mayView: false } };
