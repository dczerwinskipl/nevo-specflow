import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import {
  BranchUpdateFixture,
  RepositoryPageFixture,
  branchUpdateScenarios,
} from './BranchUpdate.stories-support';

/*
 * Updating a Specification branch from its integration branch (#264) on the Branch page: the
 * real page and commit history against an in-memory Runtime. Default switches
 * every status through Controls; one story per status, the dialogs opened the way the owner does.
 */
const meta = {
  title: 'SpecFlow/Git/Branch update',
  component: BranchUpdateFixture,
  parameters: { layout: 'fullscreen' },
  args: { scenario: 'behind', locale: 'en' },
  argTypes: {
    scenario: { control: 'select', options: Object.keys(branchUpdateScenarios) },
    locale: { control: 'inline-radio', options: ['en', 'pl'] },
    historyOpen: { control: 'boolean' },
  },
} satisfies Meta<typeof BranchUpdateFixture>;
export default meta;
type Story = StoryObj<typeof meta>;

const phone = { viewport: { value: 'mobile1', isRotated: false } };

/** The page, once the branch is read. */
async function section(canvasElement: HTMLElement) {
  await waitFor(() =>
    expect(canvasElement.querySelector('[data-repository-page]')).toBeInTheDocument(),
  );

  return within(canvasElement);
}

const dialog = (role: 'dialog' | 'alertdialog' = 'dialog') =>
  within(document.body).findByRole(role);

export const Default: Story = {};

export const UpToDate: Story = {
  tags: ['contract'],
  args: { scenario: 'up-to-date' },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await expect(await block.findByText(/up to date with main/)).toBeVisible();
    await expect(block.queryByRole('button', { name: 'Update branch' })).toBeNull();
  },
};

export const Behind: Story = {
  tags: ['contract'],
  args: { scenario: 'behind' },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await expect(block.getByRole('button', { name: 'Update branch' })).toBeEnabled();
    await userEvent.click(block.getByRole('button', { name: /new commits? in\smain$/ }));
    await expect(
      await block.findByText('fix(identity): keep the return URL after a session refresh (#409)'),
    ).toBeVisible();
  },
};

export const BehindPhonePolish: Story = {
  tags: ['contract'],
  args: { scenario: 'behind', locale: 'pl' },
  globals: phone,
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await expect(block.getByRole('button', { name: 'Aktualizuj branch' })).toBeVisible();
  },
};

export const BehindBlocked: Story = {
  tags: ['contract'],
  args: { scenario: 'behind-blocked' },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await expect(block.getByRole('button', { name: 'Update branch' })).toBeDisabled();
    await expect(block.getByText(/^Commit or stash /u)).toBeVisible();
  },
};

/** What it waits for, in the user's language, with the files on request. */
export const RecordsChanged: Story = { args: { scenario: 'records-changed', locale: 'pl' } };
export const RecordsNotKnown: Story = { args: { scenario: 'records-unknown', locale: 'pl' } };
export const BehindHeld: Story = {
  args: { scenario: 'behind-held', locale: 'pl' },
  globals: phone,
};

export const Preview: Story = {
  tags: ['contract'],
  args: { scenario: 'behind' },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await userEvent.click(block.getByRole('button', { name: 'Update branch' }));
    const confirm = within(await dialog());
    await expect(confirm.getByText('Merge main into feature/nevo-3-single-sign-on.')).toBeVisible();
  },
};

export const PreviewWithWarnings: Story = {
  tags: ['contract'],
  args: { scenario: 'behind-warnings' },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await userEvent.click(block.getByRole('button', { name: 'Update branch' }));
    const confirm = await dialog();
    await expect(confirm.querySelector('[data-branch-update-project-home]')).not.toBeNull();
    const documents = within(confirm).getByText('2 saved document changes are committed first.');
    await expect(documents).not.toBeVisible();
    await userEvent.click(within(confirm).getByRole('button', { name: 'Details' }));
    await waitFor(() => expect(documents).toBeVisible());
  },
};

export const PreviewPhone: Story = {
  ...PreviewWithWarnings,
  tags: ['contract'],
  globals: phone,
};

/** A calm line: nothing is blocked because of it. */
export const MergedUnknown: Story = {
  tags: ['contract'],
  args: { scenario: 'merged-unknown', locale: 'pl' },
  globals: phone,
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await userEvent.click(block.getByRole('button', { name: 'Aktualizuj branch' }));
    const confirm = within(await dialog());
    await waitFor(() => expect(confirm.getByText(/^Nie udało się sprawdzić/)).toBeVisible());
    await expect(confirm.getByRole('button', { name: 'Aktualizuj branch' })).toBeEnabled();
  },
};

/** `main` no longer has a part of the merged pull request: the person chooses what happens to it here. */
export const TakenBack: Story = {
  tags: ['contract', 'visual'],
  parameters: { chromatic: { disableSnapshot: false } },
  args: { scenario: 'taken-back', locale: 'pl' },
  globals: phone,
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await userEvent.click(block.getByRole('button', { name: 'Aktualizuj branch' }));
    const confirm = within(await dialog());
    await waitFor(() =>
      expect(confirm.getByText('main nie ma już części zmian z #82')).toBeVisible(),
    );
    await expect(confirm.getByRole('radio', { name: 'Zostaw je na branchu' })).not.toBeChecked();
    await expect(confirm.getByRole('radio', { name: 'Usuń je też z brancha' })).not.toBeChecked();
  },
};

/** The update was asked for without a choice: nothing is sent, and the options say what is missing. */
export const TakenBackChooseFirst: Story = {
  tags: ['contract', 'visual'],
  parameters: { chromatic: { disableSnapshot: false } },
  args: { scenario: 'taken-back', locale: 'pl' },
  globals: phone,
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await userEvent.click(block.getByRole('button', { name: 'Aktualizuj branch' }));
    const confirm = within(await dialog());
    await userEvent.click(confirm.getByRole('button', { name: 'Aktualizuj branch' }));
    await expect(confirm.getByRole('alert')).toHaveTextContent(
      'Wybierz, co zrobić z tymi zmianami.',
    );
    await expect(confirm.getByRole('radio', { name: 'Zostaw je na branchu' })).toHaveFocus();
    await expect(confirm.getByRole('radio', { name: 'Zostaw je na branchu' })).not.toBeChecked();
  },
};

/** Beside the question: what could not be checked, and the files `main` has newer. */
export const TakenBackUnknown: Story = {
  tags: ['contract'],
  args: { scenario: 'taken-back-unknown', locale: 'pl' },
  globals: phone,
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await userEvent.click(block.getByRole('button', { name: 'Aktualizuj branch' }));
    const confirm = within(await dialog());
    await waitFor(() => expect(confirm.getByText(/^Nie udało się sprawdzić/)).toBeVisible());
    await expect(confirm.getByRole('radio', { name: 'Zostaw je na branchu' })).toBeVisible();
  },
};

/** The dialog with "remove" chosen, after the window got the focus back and read the branch again. */
const removeThenReturn: NonNullable<Story['play']> = async ({ canvasElement }) => {
  const block = await section(canvasElement);
  await userEvent.click(block.getByRole('button', { name: 'Aktualizuj branch' }));
  const confirm = within(await dialog());
  await userEvent.click(confirm.getByRole('radio', { name: 'Usuń je też z brancha' }));
  window.dispatchEvent(new Event('visibilitychange'));
};

/** The new preview says one thing more and asks the same, so the answer stays. */
export const TakenBackAnswerKept: Story = {
  tags: ['contract'],
  args: { scenario: 'taken-back', later: 'taken-back-rewritten', locale: 'pl' },
  globals: phone,
  play: async (context) => {
    await removeThenReturn(context);
    const confirm = within(await dialog());
    await expect(await confirm.findByText(/main ma nowszą wersję 2 plików/)).toBeVisible();
    await expect(confirm.getByRole('radio', { name: 'Usuń je też z brancha' })).toBeChecked();
    await expect(confirm.getByRole('button', { name: 'Aktualizuj i usuń' })).toBeEnabled();
  },
};

/** The new preview asks about other work: the answer was not about it, so it is asked again. */
export const TakenBackAnswerCleared: Story = {
  tags: ['contract'],
  args: { scenario: 'taken-back', later: 'taken-back-several', locale: 'pl' },
  globals: phone,
  play: async (context) => {
    await removeThenReturn(context);
    const confirm = within(await dialog());
    await expect(await confirm.findByRole('button', { name: 'Aktualizuj branch' })).toBeEnabled();
    await expect(confirm.getByRole('radio', { name: 'Usuń je też z brancha' })).not.toBeChecked();
  },
};

/** Of two pull requests, with more files than are listed. */
export const TakenBackFiles: Story = {
  tags: ['contract'],
  args: { scenario: 'taken-back-several' },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await userEvent.click(block.getByRole('button', { name: 'Update branch' }));
    const confirm = within(await dialog());
    await userEvent.click(confirm.getByRole('button', { name: 'Show' }));
    await waitFor(() => expect(confirm.getByText('and 200 more files')).toBeVisible());
  },
};

/** `main` changed the same places since: SpecFlow can only remove them. */
export const TakenBackOnlyRemove: Story = {
  tags: ['contract'],
  args: { scenario: 'taken-back-only-remove' },
  globals: phone,
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await userEvent.click(block.getByRole('button', { name: 'Update branch' }));
    const confirm = within(await dialog());
    await expect(confirm.queryByRole('radio')).toBeNull();
    await expect(confirm.getByRole('button', { name: 'Update and remove' })).toBeEnabled();
  },
};

/** `main` changed some of the merged files later: told, and nothing is asked. */
export const Rewritten: Story = {
  tags: ['contract'],
  args: { scenario: 'rewritten', locale: 'pl' },
  globals: phone,
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await userEvent.click(block.getByRole('button', { name: 'Aktualizuj branch' }));
    const confirm = within(await dialog());
    await userEvent.click(confirm.getByRole('button', { name: 'Pokaż' }));
    await waitFor(() => expect(confirm.getByText('Calendar.tsx')).toBeVisible());
    await expect(confirm.getByRole('button', { name: 'Aktualizuj branch' })).toBeEnabled();
  },
};

export const StartPoint: Story = {
  tags: ['contract'],
  args: { scenario: 'behind-advanced' },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await userEvent.click(block.getByRole('button', { name: 'Repository details' }));
    await userEvent.click(block.getByRole('button', { name: 'Update from the start point…' }));
    const confirm = within(await dialog());
    await expect(confirm.getByRole('button', { name: 'Update from start point' })).toBeDisabled();
  },
};

export const RefusedNotConfigured: Story = {
  tags: ['contract'],
  args: { scenario: 'refused-not-configured' },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await expect(block.getByText('No integration branch is set.')).toBeVisible();
  },
};

export const RefusedMissingBranch: Story = {
  tags: ['contract'],
  args: { scenario: 'refused-missing' },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await expect(block.getByText('There is no branch main.')).toBeVisible();
  },
};

export const Updating: Story = {
  tags: ['contract'],
  args: { scenario: 'updating' },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await expect(block.getByRole('group', { name: 'Branch update progress' })).toBeVisible();
  },
};

const UPDATE = /^(Update branch|Aktualizuj \p{L}+)$/u;
const updatesAt = (step: 1 | 2 | 3, stage?: 'reserved' | 'commit-initiated'): Story => ({
  tags: ['contract'],
  args: { scenario: 'behind', runsAt: { stage } },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await userEvent.click(block.getByRole('button', { name: UPDATE }));
    const opened = within(await dialog());
    await userEvent.click(opened.getByRole('button', { name: UPDATE }));
    const bar = await opened.findByRole('img', {
      name: new RegExp(`^(Step|Krok) ${String(step)} (of|z) 3: `),
    });
    await expect(bar).toBeVisible();
  },
});

/** The dialog while its request runs: the bar, and the step it is at. */
export const UpdateChecks: Story = updatesAt(1);
export const UpdateMerges: Story = updatesAt(2, 'reserved');
export const UpdateCommits: Story = updatesAt(3, 'commit-initiated');

export const Conflicts: Story = {
  tags: ['contract'],
  args: { scenario: 'conflicts' },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await expect(block.getByRole('heading', { name: 'Conflict with main' })).toBeVisible();
    await expect(block.getByRole('button', { name: 'Resolve with agent' })).toBeVisible();
    await expect(block.getByRole('button', { name: 'Abort merge…' })).toBeVisible();
  },
};

export const ConflictsPhone: Story = { ...Conflicts, tags: ['contract'], globals: phone };

export const ResolveWithAgent: Story = {
  tags: ['contract'],
  args: { scenario: 'conflicts' },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await userEvent.click(block.getByRole('button', { name: 'Resolve with agent' }));
    const picker = within(await dialog());
    await expect(picker.getByRole('button', { name: 'Start agent' })).toBeVisible();
  },
};

export const ResolvingWithAgent: Story = {
  tags: ['contract'],
  args: { scenario: 'resolving' },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await expect(block.getByRole('button', { name: 'Stop agent' })).toBeEnabled();
    await expect(block.getByText(/^An agent is resolving the conflict/)).toBeVisible();
  },
};

export const ManyConflicts: Story = {
  tags: ['contract'],
  args: { scenario: 'many-conflicts' },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await expect(block.getByRole('button', { name: /^Show all \(412\)$/ })).toBeVisible();
  },
};

export const Ready: Story = {
  tags: ['contract'],
  args: { scenario: 'ready' },
  beforeEach: () => sessionStorage.clear(),
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await expect(block.getByRole('button', { name: 'Finish merge' })).toBeDisabled();
    await userEvent.click(
      block.getByRole('checkbox', {
        name: 'Include in the merge commit: src/Persistence/OutboxWriter.cs',
      }),
    );
    // Every file has its answer: what is left is to read them.
    await waitFor(() => expect(block.getByRole('button', { name: 'Review files' })).toBeEnabled());
  },
};

/** Binary, delete/modify and rename conflicts as Git left them: each needs its version kept. */
export const ChooseVersion: Story = {
  tags: ['contract'],
  args: { scenario: 'choose-version' },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await expect(block.getByText(/^Decide about 3 files first/)).toBeVisible();
    await userEvent.click(
      block.getByRole('checkbox', {
        name: 'Keep the version that is in the worktree now: docs/assets/sign-in-flow.png',
      }),
    );
    await expect(await block.findByText(/^Decide about 2 files first/)).toBeVisible();
  },
};

export const BlockedMarkers: Story = {
  tags: ['contract'],
  args: { scenario: 'blocked-markers' },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await expect(block.getByText(/^To resolve: 2 of 6 files/)).toBeVisible();
  },
};

export const BlockedIndex: Story = {
  tags: ['contract'],
  args: { scenario: 'blocked-index' },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await expect(block.getByText(/^Unstage the changes outside the conflict/)).toBeVisible();
  },
};

export const MergeWithoutARecordedResult: Story = {
  tags: ['contract'],
  args: { scenario: 'unconfirmed' },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await expect(
      block.getByText(/^SpecFlow stopped before it recorded the result of this merge/),
    ).toBeVisible();
  },
};

export const Recovery: Story = {
  tags: ['contract'],
  args: { scenario: 'recovery' },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await expect(block.queryByRole('button', { name: 'Abort merge…' })).toBeNull();
    await userEvent.click(block.getByRole('button', { name: 'Check again' }));
    // Check again confirmed the merge is this update's: Abort is offered with the conflicts.
    await waitFor(() => expect(block.getByRole('button', { name: 'Abort merge…' })).toBeEnabled());
  },
};

export const ConcludedOutside: Story = {
  tags: ['contract'],
  args: { scenario: 'concluded-outside' },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await expect(block.getByText(/^The merge was finished in Git/)).toBeVisible();
    await expect(block.queryByRole('button', { name: 'Abort merge…' })).toBeNull();
  },
};

export const ReadOnly: Story = {
  tags: ['contract'],
  args: { scenario: 'read-only' },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await expect(block.getByRole('button', { name: 'Update branch' })).toBeDisabled();
  },
};

export const Aborted: Story = {
  tags: ['contract'],
  args: { scenario: 'conflicts' },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await userEvent.click(block.getByRole('button', { name: 'Abort merge…' }));
    const confirm = within(await dialog('alertdialog'));
    await userEvent.click(confirm.getByRole('button', { name: 'Abort merge' }));
    const canvas = within(canvasElement);
    await expect(await canvas.findByText(/^Merge of main aborted/)).toBeVisible();
    // The branch is behind again: Update branch is back, under the line that says so.
    await expect(await canvas.findByRole('button', { name: 'Update branch' })).toBeEnabled();
  },
};

/** In the workspace, with the diffs in which its files are read. */
export const Completed: Story = {
  tags: ['contract'],
  args: { scenario: 'ready' },
  beforeEach: () => sessionStorage.clear(),
  render: ({ scenario, locale }) => <RepositoryPageFixture {...{ scenario, locale }} />,
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    const pressIt = async (button: HTMLElement) => {
      await waitFor(() => expect(button).toBeEnabled());
      await waitFor(() => expect(button).not.toHaveAttribute('aria-disabled', 'true'));
      await userEvent.click(button);
    };

    const press = async (name: string) => pressIt(await block.findByRole('button', { name }));
    // Each open file has an answer of its own under its diff.
    const nextFile = () =>
      waitFor(() => {
        const left = [...canvasElement.querySelectorAll<HTMLElement>('[data-merge-file]')].find(
          (file) => within(file).queryByRole('button', { name: /^Mark as reviewed: / }),
        );
        if (!left) {
          throw new Error('No open file is left to review.');
        }

        return left;
      });

    await userEvent.click(
      block.getByRole('checkbox', {
        name: 'Include in the merge commit: src/Persistence/OutboxWriter.cs',
      }),
    );
    await press('Review files');
    for (let done = 0; done < 7; done += 1) {
      await expect(await block.findByText(new RegExp(`^Reviewed: ${done} of 7\\.`))).toBeVisible();
      const file = within(await nextFile());
      await pressIt(file.getByRole('button', { name: /^Mark as reviewed: / }));
    }

    await press('Finish merge');
    const canvas = within(canvasElement);
    await expect(await canvas.findByText('Merged main.')).toBeVisible();
  },
};

export const Stopping: Story = {
  tags: ['contract'],
  args: { scenario: 'resolving' },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await userEvent.click(block.getByRole('button', { name: 'Stop agent' }));
    await expect(await block.findByText('Stopping the agent…')).toBeVisible();
  },
};

export const AgentLimit: Story = {
  tags: ['contract'],
  args: { scenario: 'agent-limit' },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await expect(await block.findByText(/usage limit/i)).toBeVisible();
  },
};

export const RenamedFrom: Story = {
  tags: ['contract'],
  args: { scenario: 'choose-renamed' },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await expect(
      block.getByText('One side renamed this file from EnterpriseSaml.cs.'),
    ).toBeVisible();
  },
};

/** The commit history panel's content (the route shows it in the page's Secondary). */
export const CommitHistoryNarrow: Story = {
  tags: ['contract'],
  args: { scenario: 'behind', historyOpen: true },
  globals: phone,
  play: async ({ canvasElement }) => {
    // The agent attempt (its trailers name the model alone) and the update merge's resolver, each
    // named by the catalogue.
    const agents = await within(canvasElement).findAllByText(
      'Agent: Claude · Opus 4.7',
      undefined,
      { timeout: 3000 },
    );
    await expect(agents).toHaveLength(2);
    await expect(within(canvasElement).getByText('Task TASK-04')).toBeVisible();
    // The page allows it: every entry offers View changes at the end of its commit line.
    const history = canvasElement.querySelector<HTMLElement>('[data-repository-history]')!;
    const entries = history.querySelectorAll('[data-branch-commit]');
    await expect(
      await within(history).findAllByRole('button', { name: 'View changes' }),
    ).toHaveLength(entries.length);
  },
};

/** Long repository, branch, file, agent, Session and commit names: wrapped or truncated, never wider. */
export const LongNames: Story = {
  tags: ['contract'],
  args: { scenario: 'long-names' },
  play: async ({ canvasElement }) => {
    const block = await section(canvasElement);
    await expect(block.getByRole('heading', { name: 'Conflict with main' })).toBeVisible();
    const root = canvasElement.querySelector<HTMLElement>('[data-repository-page]')!;
    // The background of a row reaches 8 px out on each side.
    await waitFor(() => expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth + 8));
  },
};
