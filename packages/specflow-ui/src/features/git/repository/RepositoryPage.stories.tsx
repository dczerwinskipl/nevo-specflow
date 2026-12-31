import { expect, fireEvent, waitFor, within } from 'storybook/test';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { pageStates } from './pageStates.stories-support';
import { RepositoryPageStory } from './RepositoryPage.stories-support';

/** The Branch page of a Specification: its pull request, what waits on the branch, and the changes. */
const meta = {
  title: 'SpecFlow/Git/Repository page',
  component: RepositoryPageStory,
  parameters: { layout: 'fullscreen' },
  args: { state: 'everything', search: '', locale: 'pl' },
  argTypes: {
    state: { control: 'select', options: Object.keys(pageStates) },
    search: { control: 'text' },
    locale: { control: 'inline-radio', options: ['pl', 'en'] },
  },
  // The state is chosen when the application starts.
  render: (args) => <RepositoryPageStory key={JSON.stringify(args)} {...args} />,
} satisfies Meta<typeof RepositoryPageStory>;

export default meta;
type Story = StoryObj<typeof meta>;

const visual = {
  tags: ['visual'],
  parameters: { chromatic: { disableSnapshot: false } },
} satisfies Partial<Story>;
const phone = { viewport: { value: 'mobile1', isRotated: false } };

export const Everything: Story = visual;
export const EverythingOnPhone: Story = { ...visual, globals: phone };

const onPhone = { globals: phone } satisfies Partial<Story>;

/** Files on disk, two commits here and five in main: the pull request leads, and says what it lacks. */
export const OpenPullRequest: Story = { ...visual, args: { state: 'local-work' } };
export const OpenPullRequestOnPhone: Story = { ...OpenPullRequest, ...onPhone };
export const PullRequestReady: Story = { args: { state: 'pull-ready' } };
export const PullRequestReadyOnPhone: Story = { ...PullRequestReady, ...onPhone };
export const ChecksFailed: Story = { args: { state: 'pull-ci-failed' } };
export const ChecksFailedOnPhone: Story = { ...ChecksFailed, ...onPhone };
export const ChecksRun: Story = { args: { state: 'pull-ci-running' } };
export const ChecksRunOnPhone: Story = { ...ChecksRun, ...onPhone };
/** The host still speaks of the commit before the push. */
export const RightAfterAPush: Story = {
  args: { state: 'pull-before-push' },
  play: async ({ canvas, userEvent }) => {
    const push = await canvas.findByRole('button', { name: 'Push' }, { timeout: 10000 });
    await waitFor(() => expect(push).toBeEnabled());
    await userEvent.click(push);
  },
};
export const RightAfterAPushOnPhone: Story = { ...RightAfterAPush, ...onPhone };
/** Opened while the host and the remote differ: pushed from elsewhere, or not read there yet. */
export const HostAtAnotherCommit: Story = { args: { state: 'pull-other-commit' } };
export const HostAtAnotherCommitOnPhone: Story = { ...HostAtAnotherCommit, ...onPhone };
export const CommitsOnAnotherBranchOnPhone: Story = {
  args: { state: 'pull-two-elsewhere' },
  ...onPhone,
};
export const Draft: Story = { args: { state: 'pull-draft' } };
export const DraftOnPhone: Story = { ...Draft, ...onPhone };
export const WaitsForReviewOnPhone: Story = { args: { state: 'pull-review' }, ...onPhone };
export const ConflictOnTheHostOnPhone: Story = { args: { state: 'pull-conflict' }, ...onPhone };
export const NoPullRequest: Story = { args: { state: 'no-pull' } };
export const NoPullRequestOnPhone: Story = { ...NoPullRequest, ...onPhone };
export const NothingToDo: Story = { args: { state: 'clean-no-pull' } };
export const NothingToDoOnPhone: Story = { ...NothingToDo, ...onPhone };
export const ManyFiles: Story = { args: { state: 'local-files' } };
export const ManyFilesOnPhone: Story = { ...ManyFiles, ...onPhone };
export const AgentWorks: Story = { args: { state: 'agent-works' } };
export const AgentWorksOnPhone: Story = { ...AgentWorks, ...onPhone };
export const Conflict: Story = { ...visual, args: { state: 'merge-open' } };
export const ConflictOnPhone: Story = { ...Conflict, ...onPhone };
/** The pull request stays on the first screen, however many files are in conflict. */
export const ConflictOfManyFiles: Story = { args: { state: 'merge-many' } };
export const ConflictOfManyFilesOnPhone: Story = { ...ConflictOfManyFiles, ...onPhone };
export const VersionsToChooseOnPhone: Story = { args: { state: 'merge-many-choices' }, ...onPhone };
export const FilesOutsideTheConflictOnPhone: Story = {
  args: { state: 'merge-many-last' },
  ...onPhone,
};
export const ReviewOfTheConflictOnPhone: Story = {
  args: { state: 'conflict-resolved' },
  ...onPhone,
};
/** Files that Git left without markers: a version is chosen beside its diff, and one is binary. */
export const VersionsToChooseBesideTheDiff: Story = { args: { state: 'conflict-choice' } };
export const VersionsToChooseBesideTheDiffOnPhone: Story = {
  ...VersionsToChooseBesideTheDiff,
  ...onPhone,
};
/** Without the right to see the files there is no diff: the versions are chosen on the page. */
export const VersionsToChooseWithoutTheDiff: Story = {
  args: { state: 'conflict-choice-closed-files' },
};
export const VersionsToChooseWithoutTheDiffOnPhone: Story = {
  ...VersionsToChooseWithoutTheDiff,
  ...onPhone,
};
/** Right after the conflict: Git leaves the branch's own picture in the checkout. */
export const PictureOfTheBranchToChoose: Story = { args: { state: 'conflict-binary' } };
export const PictureOfTheBranchToChooseOnPhone: Story = {
  ...PictureOfTheBranchToChoose,
  ...onPhone,
};
/** Git merged, and SpecFlow ended before it recorded that. */
export const MergeWithoutARecordedResult: Story = { args: { state: 'merge-unconfirmed' } };
export const MergeWithoutARecordedResultOnPhone: Story = {
  ...MergeWithoutARecordedResult,
  ...onPhone,
};
/** 38 files are resolved, and 12 of them were read. */
export const HalfReviewed: Story = { ...visual, args: { state: 'merge-review' } };
export const HalfReviewedOnPhone: Story = { ...HalfReviewed, ...onPhone };
export const ChangedAfterItsReview: Story = { args: { state: 'merge-review-changed' } };
export const ChangedAfterItsReviewOnPhone: Story = { ...ChangedAfterItsReview, ...onPhone };
/** It opens at the last file, before the diffs around it are read: its button is on the screen anyway. */
export const LastFileToReview: Story = {
  tags: ['contract'],
  args: { state: 'merge-review-last' },
  play: async ({ canvasElement }) => {
    const button = () =>
      canvasElement.querySelector('[data-merge-file="src/ui/TimeRange.tsx"] [data-review-file]');
    await waitFor(() => expect(button()).not.toBeNull(), { timeout: 10000 });
    await waitFor(() => {
      const { bottom } = button()!.closest('[data-changes-viewer]')!.getBoundingClientRect();
      void expect(button()!.getBoundingClientRect().bottom).toBeLessThan(
        Math.min(bottom, window.innerHeight),
      );
    });

    const list = button()!.closest<HTMLElement>('[data-changes-viewer]')!;
    let place = '';
    await waitFor(
      async () => {
        // A diff that is read late moves the list: nothing is measured before those on the screen are there.
        const screen = list.getBoundingClientRect();
        const unread = [...list.querySelectorAll('[data-changes-skeleton]')].filter((diff) => {
          const { top, bottom } = diff.getBoundingClientRect();

          return bottom > screen.top && top < screen.bottom;
        });
        await expect(unread).toHaveLength(0);
        const before = place;
        place = `${list.scrollTop} of ${list.scrollHeight}`;
        await expect(place).toBe(before);

        // Where the list ends, its toolbar or the header of a file can stand over a button, and the check
        // of the target sizes would measure what is left of it. How much depends on the fonts of the
        // machine. The reader scrolls up until no bar covers one; the room under the last file is more.
        const toolbar = list
          .querySelector('[data-changes-toolbar]')!
          .getBoundingClientRect().bottom;
        const covered = [...list.querySelectorAll('[data-changes-card] button')].map((target) => {
          const header = target
            .closest('[data-changes-card]')!
            .querySelector('[data-changes-file-header]')!;
          const line = header.contains(target)
            ? toolbar
            : Math.max(toolbar, header.getBoundingClientRect().bottom);
          const { top, bottom } = target.getBoundingClientRect();

          return top < line && bottom > screen.top ? line - top : 0;
        });
        const by = Math.max(...covered);
        if (by > 0) {
          await fireEvent.wheel(list);
          list.scrollTop -= by;
        }

        // Once more after a scroll: what it brought to the screen may move the list again.
        await expect(by).toBe(0);
      },
      { interval: 100, timeout: 10000 },
    );
    await waitFor(() =>
      expect(button()!.getBoundingClientRect().bottom).toBeLessThan(window.innerHeight),
    );
  },
};
/** On a phone the page opens no file by itself. */
export const LastFileToReviewOnPhone: Story = { args: LastFileToReview.args, ...onPhone };
/** Newer work after a squash merge. */
export const MergedWithNewerWork: Story = { args: { state: 'after-merge' } };
export const MergedWithNewerWorkOnPhone: Story = { ...MergedWithNewerWork, ...onPhone };
export const Merged: Story = { args: { state: 'merged-all' } };
export const MergedOnPhone: Story = { ...Merged, ...onPhone };

/** The paths of an open list are shortened: none of them pushes an action under the changes. */
export const LongPathsKeepTheActions: Story = {
  tags: ['contract'],
  args: { state: 'scale-all', locale: 'en' },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const commit = await canvas.findByRole('button', { name: 'Commit' }, { timeout: 10000 });
    const page = canvasElement.querySelector('[data-repository-page]')!;
    const row = within(commit.closest<HTMLElement>('[data-repository-section]')!);
    const name = row.getByRole('button', { name: /uncommitted files$/ });
    if (name.getAttribute('aria-expanded') !== 'true') {
      await userEvent.click(name);
    }

    await waitFor(() => expect(row.getAllByRole('button').length).toBeGreaterThan(2));
    const { right } = page.getBoundingClientRect();
    await expect(commit.getBoundingClientRect().right).toBeLessThanOrEqual(right + 1);
  },
};
