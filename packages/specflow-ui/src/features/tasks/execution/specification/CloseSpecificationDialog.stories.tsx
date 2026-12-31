import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, within } from 'storybook/test';
import type { CloseResult } from '@nevo/specflow-contracts/specs';
import type { SecuredWork } from '@nevo/specflow-contracts/workflow';
import type { SpecFlowServicesOptions } from '../../../../services';
import {
  fakeBranchRemoteApi,
  remoteOf,
  remoteScenarios,
} from '../../../git/remote/remote.stories-support';
import type { CloseOperation, WorkflowExecutionApi } from '../api';
import { SESSION_ID, SESSION_TITLE } from '../agent/agentStart.stories-support';
import {
  gitDuringOperation,
  refusal,
  WorkflowExecutionFixture,
} from '../ProjectWorkflowExecution.stories-support';
import { SPEC } from '../projections.stories-support';
import {
  askingWorktree,
  interruptedClose,
  notMergedClose,
  pendingClose,
  quietWorktree,
} from './close/close.stories-support';

/*
 * The Close dialog over the routed Specification Overview, one story per outcome: the dialog is
 * opened as a person would (Now's Close specification, or the header's More actions while the
 * workflow still runs). Only the Runtime ports are fakes.
 */

const meta = {
  title: 'SpecFlow/Screens/Close specification',
  component: WorkflowExecutionFixture,
  excludeStories: ['WorkflowExecutionFixture'],
  parameters: { layout: 'fullscreen' },
  // Given here so that the address can set it: `args=locale:pl`.
  args: { scenario: 'close-integrates', locale: 'en' },
} satisfies Meta<typeof WorkflowExecutionFixture>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Opens Close from Now (an ended workflow) and returns the dialog. */
async function openFromNow(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  await userEvent.click(
    await canvas.findByRole('button', { name: 'Close specification' }, { timeout: 10000 }),
  );

  return within(await within(document.body).findByRole('dialog'));
}

/** Opens Close from the header's More actions (the workflow still runs) and returns the dialog. */
async function openFromMenu(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  await canvas.findByRole('region', { name: 'Now' }, { timeout: 10000 });
  const [more] = canvas.getAllByRole('button', { name: 'More actions' });
  await userEvent.click(more!);
  await userEvent.click(
    await within(document.body).findByRole('menuitem', { name: 'Close specification' }),
  );

  return within(await within(document.body).findByRole('dialog'));
}

type Dialog = Awaited<ReturnType<typeof openFromNow>>;

/** The row that says `name`. */
const rowOf = async (dialog: Dialog, name: string | RegExp) =>
  within((await dialog.findByText(name)).closest<HTMLElement>('li')!);

/** Opens what the row `name` keeps closed at first, and returns the row. */
async function openRow(dialog: Dialog, name: string | RegExp) {
  const row = await rowOf(dialog, name);
  await userEvent.click(row.getByRole('button', { expanded: false }));

  return row;
}

/** Opens what the status keeps closed at first. */
const openStatus = async (dialog: Dialog, name: string) =>
  userEvent.click(await dialog.findByRole('button', { name, expanded: false }));

/** The confirm of a planned Close. */
const CONFIRM = { name: 'Close specification' };

/** The archived Specification's Overview, with a Close that is not finished. */
const archived = (
  operation: CloseOperation,
  answer?: CloseOperation,
  api: Partial<WorkflowExecutionApi> = {},
) => ({
  scenario: 'completed' as const,
  initialPath: `/specs/${SPEC}?collection=archive`,
  overrideServices: withClose({
    pendingClose: () => Promise.resolve({ operation }),
    ...(answer ? { resumeClose: () => Promise.resolve(answer) } : {}),
    ...api,
  }),
});

/** The Close is confirmed and answers `result`. */
const answers = (result: CloseOperation) => ({
  scenario: 'close-integrates' as const,
  overrideServices: withClose({ close: () => Promise.resolve(result as CloseResult) }),
});

function withClose(api: Partial<WorkflowExecutionApi>) {
  return (options: SpecFlowServicesOptions): SpecFlowServicesOptions => ({
    ...options,
    workflowExecutionApi: { ...options.workflowExecutionApi!, ...api },
  });
}

/** The project has a Git remote, in the state `remote`. */
const withRemote =
  (remote: ReturnType<typeof remoteOf>, api: Partial<WorkflowExecutionApi> = {}) =>
  (options: SpecFlowServicesOptions): SpecFlowServicesOptions => ({
    ...withClose(api)(options),
    branchRemoteApi: fakeBranchRemoteApi(remote),
  });

/** The check runs: one live line, and after 3 s the slow part; only Cancel. */
export const Checking: Story = {
  args: { scenario: 'close-checking' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await expect(dialog.getByText('Checking whether it can close…')).toBeVisible();
    await expect(
      await dialog.findByText('This can take a few seconds.', {}, { timeout: 5000 }),
    ).toBeVisible();
    await expect(dialog.queryByRole('button', CONFIRM)).toBeNull();
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeVisible();
  },
};

/** Saved documents are still being committed: the check repeats by itself. */
export const CheckingDocumentCommits: Story = {
  args: { scenario: 'close-commit-pending' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await expect(await dialog.findByText('Saving document commits…')).toBeVisible();
  },
};

/** The check itself failed: what to do, Dismiss and Check again. */
export const CheckFailed: Story = {
  args: { scenario: 'close-check-failed' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await expect(await dialog.findByText('Could not check whether it can close')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Check again' })).toBeVisible();
  },
};

/**
 * Document commits of the checkout failed: a row for each, with the way to where it is resolved (this
 * Specification's Documents, another one's); a manual commit has its CLI command behind it.
 */
export const DocumentCommitFailed: Story = {
  args: { scenario: 'close-commit-failed' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await expect(await dialog.findByText('A document commit failed')).toBeVisible();
    const list = within(await dialog.findByRole('list', { name: 'Failed document commits' }));
    await expect(list.getAllByRole('button', { name: 'Open Documents' }).length).toBeGreaterThan(1);
    await expect(list.queryByRole('button', { name: 'Copy command' })).toBeNull();
    const manual = await openRow(dialog, 'Manual commit');
    await expect(manual.getByRole('button', { name: 'Copy command' })).toBeVisible();
  },
};

/**
 * Files SpecFlow wrote and did not commit hold the Close: one row for the Specification they are of,
 * and behind it its files (eight named, the rest counted) and the way to it.
 */
export const BlockedByUncommittedEngineFiles: Story = {
  args: { scenario: 'close-engine-uncommitted' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await expect(await dialog.findByText('Some files are not committed')).toBeVisible();
    await expect(
      dialog.getByText('Commit them with Git, or finish the step in progress there.'),
    ).toBeVisible();
    await expect(dialog.queryByRole('alert')).toBeNull();
    await expect(dialog.queryByText('and 3 more')).toBeNull();
    const row = await openRow(dialog, 'Passkeys spike · 11 files');
    await expect(row.getByText('and 3 more')).toBeVisible();
    await expect(row.getByRole('button', { name: 'Open Specification' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Check again' })).toBeVisible();
  },
};

/**
 * Two repository problems, a row each: the uncommitted files with Copy path, and the choice of an
 * integration branch, both closed at first.
 */
export const BlockedRepository: Story = {
  args: { scenario: 'close-repository' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await expect(await dialog.findByText('Cannot close yet')).toBeVisible();
    await expect(dialog.queryByRole('radio')).toBeNull();
    const files = await openRow(dialog, 'There are uncommitted changes');
    // The worktree's path comes from the registered workspaces.
    await expect(
      await files.findByText('D:\\repos\\acme-portal\\.nevo\\worktrees\\nevo-1'),
    ).toBeVisible();
    await expect(files.getByRole('button', { name: 'Copy path' })).toBeVisible();
    const branch = await openRow(dialog, 'No integration branch configured');
    for (const radio of branch.getAllByRole('radio')) {
      await expect(radio).not.toBeChecked();
    }

    // The setting comes with a choice.
    await expect(dialog.queryByRole('button', { name: 'Copy setting' })).toBeNull();
    await expect(dialog.queryByRole('button', { name: 'Abandon instead' })).toBeNull();
  },
};

/** A candidate chosen: the setting that names it, to copy. */
export const BlockedRepositoryBranchChosen: Story = {
  args: { scenario: 'close-repository' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await openRow(dialog, 'No integration branch configured');
    await userEvent.click(await dialog.findByRole('radio', { name: 'release/2026.11' }));
    await expect(dialog.getByLabelText('Setting for .nevo/config.yaml')).toHaveTextContent(
      'integrationTargetBranch: release/2026.11',
    );
    await expect(dialog.getByRole('button', { name: 'Copy setting' })).toBeEnabled();
  },
};

/** "Another local branch…", then one chosen from the select: the setting names it. */
export const BlockedRepositoryOtherBranch: Story = {
  args: { scenario: 'close-repository' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await openRow(dialog, 'No integration branch configured');
    await userEvent.click(await dialog.findByRole('radio', { name: 'Another local branch…' }));
    await expect(dialog.queryByRole('button', { name: 'Copy setting' })).toBeNull();
    await userEvent.click(dialog.getByRole('combobox', { name: 'Local branch' }));
    await userEvent.click(
      await within(document.body).findByRole('option', { name: 'hotfix/login-timeout' }),
    );
    await expect(dialog.getByLabelText('Setting for .nevo/config.yaml')).toHaveTextContent(
      'integrationTargetBranch: hotfix/login-timeout',
    );
    await expect(dialog.getByRole('button', { name: 'Copy setting' })).toBeEnabled();
  },
};

/** Without `workspace.view` the checkout is only named: no path, nothing to copy. */
export const BlockedRepositoryWithoutWorkspaces: Story = {
  args: { scenario: 'close-repository-no-workspaces' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await openRow(dialog, 'There are uncommitted changes');
    await expect(dialog.getByText('scratch-notes.txt')).toBeVisible();
    await expect(dialog.queryByRole('button', { name: 'Copy path' })).toBeNull();
  },
};

/** Files not committed in the main folder the Specification merges into: seven of eight named. */
export const BlockedIntegrationTargetFiles: Story = {
  args: { scenario: 'close-repository-target' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await expect(
      await dialog.findByText(/The folder this branch merges into has uncommitted changes/),
    ).toBeVisible();
    await userEvent.click(dialog.getByRole('button', { name: 'Show files' }));
    await expect(dialog.getByText('and 1 more')).toBeVisible();
    await expect(await dialog.findByText('D:\\repos\\acme-portal')).toBeVisible();
  },
};

/** No candidate: only the other local branches, "Showing 3 of 240". */
export const BlockedOtherBranchesOnly: Story = {
  args: { scenario: 'close-repository-other-branches' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await expect(await dialog.findByText('Showing 3 of 240 local branches.')).toBeVisible();
    await expect(dialog.queryByRole('radio')).toBeNull();
    await expect(dialog.getByRole('combobox', { name: 'Local branch' })).toBeVisible();
  },
};

/** No local branch can receive the Close: nothing to choose or copy. */
export const BlockedNoBranches: Story = {
  args: { scenario: 'close-repository-no-branches' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await expect(await dialog.findByText('Create it in the repository first.')).toBeVisible();
    await expect(dialog.queryByRole('button', { name: 'Copy setting' })).toBeNull();
  },
};

/** The workflow still runs and Tasks are open: a row each, and the way to Abandon in the last. */
export const BlockedTasks: Story = {
  args: { scenario: 'close-blocked' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromMenu(canvasElement);
    await expect(await dialog.findByText('Cannot close yet')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Abandon instead' })).toBeVisible();
    await expect(dialog.queryByRole('button', { name: 'Check again' })).toBeNull();
    // A held Task names why, as its Tasks page row does.
    await openRow(dialog, 'The workflow is waiting for 4 tasks');
    await expect(
      await dialog.findByText('Waiting for the identity provider sandbox account from IT.'),
    ).toBeVisible();
  },
};

/** What the branch itself makes the Close wait for: a row each, their files behind it. */
export const BlockedByTheBranch: Story = {
  args: {
    scenario: 'close-repository-branch',
    overrideServices: withRemote(remoteScenarios['local-main-behind']()),
  },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await expect(
      await dialog.findByText('The branch also changes another Specification'),
    ).toBeVisible();
    await expect(dialog.getByText('Local main is out of date')).toBeVisible();
    // At its row: the footer leads to the update of the branch.
    await expect(await dialog.findByRole('button', { name: 'Pull' })).toBeVisible();
    await openRow(dialog, /^Conflicts with/);
    await expect(dialog.getByText('and 4 more')).toBeVisible();
  },
};

/** The fetch before the check failed: one line, and the Close goes on with the last fetched state. */
export const FetchFailed: Story = {
  args: {
    scenario: 'close-integrates',
    overrideServices: withRemote(remoteScenarios.offline()),
  },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await expect(
      await dialog.findByText('Cannot reach origin. Last fetched 3 hours ago.'),
    ).toBeVisible();
    await expect(dialog.getByRole('button', CONFIRM)).toBeEnabled();
  },
};

/** The local integration branch is out of date: Pull, then the check runs again. */
export const LocalBranchOutOfDate: Story = {
  args: {
    scenario: 'close-integrates',
    overrideServices: withRemote(remoteScenarios['local-main-behind'](), {
      closePreview: () =>
        Promise.reject(
          refusal('CLOSE_PREFLIGHT', {
            repository: [
              { kind: 'target-behind-upstream', branch: 'main', upstream: 'origin/main' },
            ],
          }),
        ),
    }),
  },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await expect(await dialog.findByText('Local main is out of date')).toBeVisible();
    await expect(dialog.getByText('Pull the changes before closing.')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Pull' })).toBeEnabled();
  },
};

/** Ready, and the local integration branch is behind: Pull at its row, and Close stays available. */
export const ReadyBranchOutOfDate: Story = {
  args: {
    scenario: 'close-integrates',
    overrideServices: withRemote(remoteScenarios['local-main-behind'](), {
      closePreview: () =>
        Promise.resolve({
          operationId: '2b7f0c1e-93d4-4a55-8f0e-5c1d2e3f4a5b',
          merge: {
            status: 'integrates',
            sourceBranch: 'nevo-1/sso',
            targetBranch: 'main',
            commitsAhead: 4,
          },
          worktree: quietWorktree,
        }),
    }),
  },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await expect(await dialog.findByText('Ready to close')).toBeVisible();
    const row = await rowOf(dialog, 'Local main is out of date');
    await expect(row.getByRole('button', { name: 'Pull' })).toBeEnabled();
    await expect(dialog.getByRole('button', CONFIRM)).toBeEnabled();
  },
};

/** The answer to the Close was lost, and nothing tells whether it closed. */
export const CloseAnswerLost: Story = {
  args: {
    scenario: 'close-integrates',
    overrideServices: withClose({
      close: () =>
        Promise.reject(Object.assign(refusal('NETWORK'), { outcome: 'unknown' as const })),
      pendingClose: () => Promise.reject(refusal('INTERNAL')),
    }),
  },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await userEvent.click(await dialog.findByRole('button', CONFIRM));
    await expect(await dialog.findByText('It is not known whether it closed')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Check again' })).toBeVisible();
  },
};

/** Ready: what closing does, then a row for the worktree and one for the documents nobody wrote. */
export const ReadyIntegrates: Story = {
  args: { scenario: 'close-integrates' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await expect(await dialog.findByRole('button', CONFIRM)).toBeEnabled();
    await expect(dialog.getByText(/with initial content only$/)).toBeVisible();
    // The Close names content states only, never a workflow relation.
    await expect(dialog.queryByText(/needed to (finish|start)/i)).toBeNull();
    await expect(dialog.queryByText('Files not in Git')).toBeNull();
    await openRow(dialog, 'The worktree will be removed');
    await expect(dialog.getByText('node_modules/')).toBeVisible();
  },
};

/** Agents tried things out: the build output of their folder is named before it is deleted. */
export const ScratchBuildOutput: Story = {
  args: { scenario: 'close-scratch' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    const row = await openRow(dialog, 'The worktree will be removed');
    const deleted = within(row.getByRole('list', { name: 'To be deleted' }));
    await expect(deleted.getByText('.nevo/local/scratch/portal-prototype/')).toBeVisible();
    await expect(deleted.getByText('bin, dist, obj in 13 places')).toBeVisible();
    await expect(
      within(row.getByRole('list', { name: 'To be copied' })).getByText('.nevo/local/scratch'),
    ).toBeVisible();
  },
};

/** Files that are not in Git: all kept, and the counts warn once one is deselected. */
export const FilesToDecide: Story = {
  args: { scenario: 'close-files' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    const env = await dialog.findByRole('checkbox', { name: 'web/.env.local' });
    await expect(dialog.getByText('2 to keep · 0 to delete')).toBeVisible();
    await userEvent.click(env);
    await expect(dialog.getByText('1 to keep · 1 to delete')).toBeVisible();
  },
};

/** The worktree is kept: nothing is asked about its files. */
export const KeepTheWorktree: Story = {
  args: { scenario: 'close-files' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await userEvent.click(await dialog.findByRole('radio', { name: 'Keep the worktree' }));
    await expect(dialog.getByText('SpecFlow will stop managing it.')).toBeVisible();
    await expect(dialog.queryByRole('checkbox')).toBeNull();
  },
};

/** Long paths, an unfinished count, and more rows than fit: the list scrolls, the choice stays near. */
export const FilesToDecideLong: Story = {
  args: { scenario: 'close-files-long' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await expect(await dialog.findByText('at least 3.9 GB')).toBeVisible();
  },
};

/** The worktree cannot be removed: only what happens to it, nothing to choose. */
export const OnlyKeep: Story = {
  args: { scenario: 'close-keep-only' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    const row = await openRow(dialog, 'The worktree stays on disk');
    await expect(row.getByText('Too many files. Remove it by hand.')).toBeVisible();
    await expect(row.getByText('.nevo/local/scratch')).toBeVisible();
    await expect(dialog.queryByRole('radio')).toBeNull();
  },
};

/** Closed, and a program holds the worktree: a success with something left to do. */
export const ClosedWorktreeOnDisk: Story = {
  args: answers(pendingClose({ reason: 'files-in-use' })),
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await userEvent.click(await dialog.findByRole('button', CONFIRM));
    await expect(await dialog.findByRole('button', { name: 'Try removing again' })).toBeVisible();
    await expect(dialog.queryByRole('alert')).toBeNull();
  },
};

/** The program still holds it after another attempt. */
export const ClosedStillInUse: Story = {
  args: {
    scenario: 'close-integrates',
    overrideServices: withClose({
      close: () => Promise.resolve(pendingClose({ reason: 'files-in-use' })),
      resumeClose: () => Promise.resolve(pendingClose({ reason: 'files-in-use' })),
    }),
  },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await userEvent.click(await dialog.findByRole('button', CONFIRM));
    await userEvent.click(await dialog.findByRole('button', { name: 'Try removing again' }));
    await expect(await dialog.findByText(/It is still in use/)).toBeVisible();
  },
};

/** Something changed in the worktree after the merge: only Keep the worktree. */
export const ClosedWorktreeChanged: Story = {
  args: answers(pendingClose({ reason: 'worktree-changed' })),
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await userEvent.click(await dialog.findByRole('button', CONFIRM));
    await expect(await dialog.findByRole('button', { name: 'Keep the worktree' })).toBeVisible();
    await expect(dialog.queryByRole('button', { name: 'Remove the worktree' })).toBeNull();
  },
};

/** Archived, and the branch conflicts: Update branch leads to Repository, never another merge. */
export const ArchivedConflict: Story = {
  args: answers({
    ...notMergedClose,
    refusal: {
      code: 'CLOSE_PREFLIGHT',
      reason: 'repository',
      message: '',
      repository: [{ kind: 'merge-conflict', paths: ['src/auth/session.ts'], count: 1 }],
    },
  }),
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await userEvent.click(await dialog.findByRole('button', CONFIRM));
    await expect(await dialog.findByRole('button', { name: 'Update branch' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Check again' })).toBeVisible();
    await expect(dialog.queryByRole('button', { name: 'Finish closing' })).toBeNull();
  },
};

/** An update of the branch waits in conflicts: it is finished on the Branch page, not asked for again. */
export const ArchivedUpdateNotFinished: Story = {
  args: {
    ...archived({ ...notMergedClose, mergeState: 'pending' }, undefined, {
      worktreeClosePreview: () =>
        Promise.reject(
          refusal('CLOSE_PREFLIGHT', {
            reason: 'repository',
            repository: [
              { kind: 'git-operation-in-progress', checkout: 'specification' },
              { kind: 'merge-conflict', paths: ['src/auth/session.ts'], count: 1 },
            ],
          }),
        ),
    }),
    git: gitDuringOperation('merge'),
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      await within(canvasElement).findByRole(
        'button',
        { name: 'Finish closing' },
        { timeout: 10000 },
      ),
    );
    const dialog = within(await within(document.body).findByRole('dialog'));
    await expect(await dialog.findByText('Merge in progress')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Open branch' })).toBeVisible();
  },
};

/** An agent works after the archive: the same state, and the merge is what is checked again. */
export const ArchivedAgentWorking: Story = {
  args: answers({
    ...notMergedClose,
    refusal: { code: 'CLOSE_CONFLICT', reason: 'agent-working', message: '' },
  }),
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await userEvent.click(await dialog.findByRole('button', CONFIRM));
    await expect(await dialog.findByText('An agent is still working')).toBeVisible();
    await expect(dialog.getByRole('heading', { name: 'Finish closing' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Check again' })).toBeVisible();
  },
};

const agentTurn = {
  blockers: [{ kind: 'session-turn-running' as const, subjectIds: [SESSION_ID], message: '' }],
};

/** An agent stops the removal of the worktree: it is the status, until it has finished. */
export const ClosedAgentWorking: Story = {
  args: {
    scenario: 'close-integrates',
    overrideServices: withClose({
      close: () => Promise.resolve(pendingClose({ reason: 'interrupted' })),
      resumeClose: () =>
        Promise.reject(refusal('CLOSE_BLOCKED', { reason: 'agent-working', ...agentTurn })),
      closeOccupancy: () => Promise.resolve(agentTurn),
    }),
  },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await userEvent.click(await dialog.findByRole('button', CONFIRM));
    await userEvent.click(await dialog.findByRole('button', { name: 'Remove the worktree' }));
    await expect(await dialog.findByText('An agent is still working')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Try again' })).toBeVisible();
  },
};

/** An agent works in the worktree: its Session is linked, and the check runs again when it ends. */
export const AgentWorking: Story = {
  args: {
    scenario: 'close-integrates',
    overrideServices: (options) => ({
      ...withClose({
        closePreview: () =>
          Promise.reject(refusal('CLOSE_BLOCKED', { reason: 'agent-working', ...agentTurn })),
        closeOccupancy: () => Promise.resolve(agentTurn),
      })(options),
      specificationApi: {
        getSpecificationWorkspace: async (specId) => {
          const workspace = await options.specificationApi!.getSpecificationWorkspace(specId);
          const items = [
            {
              id: SESSION_ID,
              title: SESSION_TITLE,
              status: 'active' as const,
              taskIds: [],
              providerId: 'claude',
              updatedAt: '2026-11-13T10:05:00.000Z',
              lastActivityAt: '2026-11-13T10:05:00.000Z',
            },
          ];

          return {
            ...workspace,
            sections: {
              ...workspace.sections,
              sessions: { state: 'available', data: { items, hasMore: false, attention: [] } },
            },
          };
        },
      },
    }),
  },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await expect(await dialog.findByText('An agent is still working')).toBeVisible();
    const row = await rowOf(dialog, SESSION_TITLE);
    await expect(row.getByRole('button', { name: 'Open session' })).toBeVisible();
    await expect(dialog.queryByRole('button', CONFIRM)).toBeNull();
  },
};

/** Finds the archived Overview's message and its action. */
async function expectNotice(canvasElement: HTMLElement, title: string, action: string) {
  const canvas = within(canvasElement);
  await expect(
    await canvas.findByRole('heading', { name: title }, { timeout: 10000 }),
  ).toBeVisible();
  await expect(canvas.getByRole('button', { name: action })).toBeVisible();

  return canvas;
}

/** The branch is not merged. */
export const OverviewNotMerged: Story = {
  args: archived({ ...notMergedClose, mergeState: 'pending' }),
  play: async ({ canvasElement }) => {
    await expectNotice(canvasElement, 'The branch is waiting to be merged', 'Finish closing');
  },
};

/** Merged; the Close stopped before it removed the worktree. */
export const OverviewWorktreeLeft: Story = {
  args: archived({ ...interruptedClose, mergeState: 'done' }),
  play: async ({ canvasElement }) => {
    await expectNotice(canvasElement, 'Only the worktree is left to remove', 'Remove the worktree');
  },
};

const removesWorktree = (api: Partial<WorkflowExecutionApi> = {}) => ({
  ...archived({ ...notMergedClose, mergeState: 'done' }),
  overrideServices: withClose({
    pendingClose: () => Promise.resolve({ operation: { ...notMergedClose, mergeState: 'done' } }),
    worktreeClosePreview: () =>
      Promise.resolve({
        operationId: '2b7f0c1e-93d4-4a55-8f0e-5c1d2e3f4a5b',
        merge: {
          status: 'integrates',
          sourceBranch: 'nevo-1/sso',
          targetBranch: 'main',
          commitsAhead: 0,
        },
        worktree: quietWorktree,
      }),
    ...api,
  }),
});

/** The branch is merged: the new Close only removes the worktree, and says so. */
export const ReadyToRemove: Story = {
  args: removesWorktree(),
  play: async ({ canvasElement }) => {
    const canvas = await expectNotice(
      canvasElement,
      'Only the worktree is left to remove',
      'Remove the worktree',
    );
    await userEvent.click(canvas.getByRole('button', { name: 'Remove the worktree' }));
    const dialog = within(await within(document.body).findByRole('dialog'));
    await expect(await dialog.findByText('Ready to remove')).toBeVisible();
  },
};

/** The removal stopped part way: never "Not merged", and the command that inspects it. */
export const RemovalRefused: Story = {
  args: removesWorktree({
    closeWorktree: () => Promise.reject(refusal('CLOSE_RECOVERY_REQUIRED', { reason: 'recovery' })),
  }),
  play: async ({ canvasElement }) => {
    const canvas = await expectNotice(
      canvasElement,
      'Only the worktree is left to remove',
      'Remove the worktree',
    );
    await userEvent.click(canvas.getByRole('button', { name: 'Remove the worktree' }));
    const dialog = within(await within(document.body).findByRole('dialog'));
    await userEvent.click(await dialog.findByRole('button', { name: 'Remove the worktree' }));
    await expect(await dialog.findByText('The worktree was not removed')).toBeVisible();
    await openStatus(dialog, 'What to do');
    await expect(dialog.getByRole('button', { name: 'Copy command' })).toBeVisible();
  },
};

/** Merged, and a program holds the folder; also after a reload. */
export const OverviewWorktreeInUse: Story = {
  args: archived(pendingClose({ reason: 'files-in-use' })),
  play: async ({ canvasElement }) => {
    await expectNotice(
      canvasElement,
      'Another program is using the worktree',
      'Try removing again',
    );
  },
};

/** Something changed in the worktree after the merge: it stays, and only that is left to say. */
export const OverviewWorktreeChanged: Story = {
  args: archived(pendingClose({ reason: 'worktree-changed' })),
  play: async ({ canvasElement }) => {
    await expectNotice(canvasElement, 'The worktree is still on disk', 'Keep the worktree');
  },
};

/** Files nobody decided about: Remove the worktree asks about them in a dialog. */
export const OverviewAsksAboutFiles: Story = {
  args: archived(
    pendingClose({ reason: 'files-need-decision' }),
    pendingClose({ reason: 'files-need-decision', files: askingWorktree }),
  ),
  play: async ({ canvasElement }) => {
    const canvas = await expectNotice(
      canvasElement,
      'Only the worktree is left to remove',
      'Remove the worktree',
    );
    await userEvent.click(canvas.getByRole('button', { name: 'Remove the worktree' }));
    const dialog = within(await within(document.body).findByRole('dialog'));
    await expect(dialog.getAllByRole('checkbox')).toHaveLength(2);
    await expect(dialog.getByRole('button', { name: 'Remove the worktree' })).toBeVisible();
  },
};

/** The Close stopped on its way, and nothing tells whether the branch is merged. */
export const OverviewInterrupted: Story = {
  args: archived(interruptedClose),
  play: async ({ canvasElement }) => {
    await expectNotice(canvasElement, 'Closing was interrupted', 'Finish closing');
  },
};

/** The Runtime does not continue a Close whose merge it cannot prove; it names the commit. */
const unproven = (mergeState: 'pending' | 'done', later: { laterCommits?: true } = {}) => {
  const operation = { ...interruptedClose, mergeState };

  return {
    ...archived(operation),
    overrideServices: withClose({
      pendingClose: () => Promise.resolve({ operation }),
      resumeClose: () =>
        Promise.reject(
          refusal('CLOSE_RECOVERY_REQUIRED', {
            reason: 'recovery',
            unfinishedMerge: {
              branch: 'main',
              commit: '9f3c2a1b7d4e5f60718293a4b5c6d7e8f9012345',
              ...later,
            },
          }),
        ),
    }),
  };
};

export const OverviewMergeNotFinished: Story = {
  args: unproven('pending'),
  play: async ({ canvasElement }) => {
    const canvas = await expectNotice(
      canvasElement,
      'The branch is waiting to be merged',
      'Finish closing',
    );
    await userEvent.click(canvas.getByRole('button', { name: 'Finish closing' }));
    await expect(
      await canvas.findByRole('heading', { name: 'The merge is not finished' }),
    ).toBeVisible();
    await expect(canvas.queryByRole('button', { name: 'Copy commit id' })).toBeNull();
    await userEvent.click(canvas.getByRole('button', { name: 'What to do', expanded: false }));
    await expect(canvas.getByRole('button', { name: 'Copy commit id' })).toBeVisible();
  },
};

/** The target went on after the merge: its later commits are kept before the branch moves back. */
export const OverviewMergeHasLaterCommits: Story = {
  args: unproven('done', { laterCommits: true }),
  play: async ({ canvasElement }) => {
    const canvas = await expectNotice(
      canvasElement,
      'Only the worktree is left to remove',
      'Remove the worktree',
    );
    await userEvent.click(canvas.getByRole('button', { name: 'Remove the worktree' }));
    await expect(
      await canvas.findByRole('heading', {
        name: 'The branch is merged, but main has later commits',
      }),
    ).toBeVisible();
  },
};

/** The target has the commit, and its folder is changed or on another branch. */
export const OverviewMergedFolderChanged: Story = {
  args: unproven('done'),
  play: async ({ canvasElement }) => {
    const canvas = await expectNotice(
      canvasElement,
      'Only the worktree is left to remove',
      'Remove the worktree',
    );
    await userEvent.click(canvas.getByRole('button', { name: 'Remove the worktree' }));
    await expect(
      await canvas.findByRole('heading', {
        name: 'The branch is merged, but the main folder has changed',
      }),
    ).toBeVisible();
  },
};

const securedWork = (
  taskId: string,
  attempt: number,
  count: number,
  restore: SecuredWork['restore'],
): SecuredWork => ({
  disposition: 'discard',
  attemptId: `0f1e2d3c-4b5a-4968-8778-${String(attempt).padStart(4, '0')}a1b2c3d4`,
  subject: { kind: 'task', specId: SPEC, taskId },
  step: 'implement',
  stepTitle: 'Implementation',
  attempt,
  ended: 'interrupted',
  at: '2026-12-15T11:40:00Z',
  sha: '9f3c2a1b7d4e5f60718293a4b5c6d7e8f9012345',
  base: '1a2b3c4d5e6f708192a3b4c5d6e7f80910111213',
  paths: ['src/auth/refresh.ts'],
  count,
  restore,
});

/**
 * The agents' discarded work a Close deletes for good (ADR 0037), work waiting to be restored
 * included: one row, and what it is behind it.
 */
export const ReadyWithSecuredWork: Story = {
  args: {
    scenario: 'close-integrates',
    work: {
      discarded: [
        securedWork('t-04', 2, 3, { kind: 'available', tier: 'A' }),
        securedWork('t-02', 1, 1, { kind: 'requested' }),
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    const row = await openRow(dialog, 'Discarded work will be deleted');
    await expect(row.getByText(/It cannot be recovered after the Close/)).toBeVisible();
    await expect(row.getByText(/Implementation attempt 2 \(3 files\)/)).toBeVisible();
  },
};

/**
 * Stashed (set-aside) changes block the Close (ADR 0037): a Close never deletes them. A row each: its
 * Task, where it is restored or dropped; a stash no attempt record names keeps its manual remedy
 * behind What to do. Close is not offered, and discarded work is not named.
 */
export const BlockedBySetAsideWork: Story = {
  args: {
    scenario: 'close-integrates',
    work: {
      discarded: [
        {
          ...securedWork('t-04', 2, 3, { kind: 'available', tier: 'A' }),
          disposition: 'set-aside',
        },
        securedWork('t-02', 1, 1, { kind: 'available', tier: 'A' }),
      ],
      unreadableSetAside: [
        `refs/nevo/set-aside/${SPEC}/task/t-03/7c1d2e3f-4a5b-4c6d-8e7f-90a1b2c3d4e5`,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await expect(await dialog.findByText('2 attempts have stashed changes')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Open task' })).toBeVisible();
    await expect(dialog.queryByText(/git update-ref/)).toBeNull();
    const stash = await openRow(dialog, 'Unreadable stash');
    await expect(stash.getByText(/git update-ref -d refs\/nevo\/set-aside\//)).toBeVisible();
    await expect(dialog.queryByRole('button', CONFIRM)).toBeNull();
    await expect(dialog.queryByText('Discarded work will be deleted')).toBeNull();
  },
};

/** The same blocker in Polish. */
export const BlockedBySetAsideWorkPolish: Story = {
  args: {
    scenario: 'close-integrates',
    locale: 'pl',
    work: {
      discarded: [
        {
          ...securedWork('t-04', 2, 3, { kind: 'available', tier: 'A' }),
          disposition: 'set-aside',
        },
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Zamknij specyfikację' }, { timeout: 10000 }),
    );
    const dialog = within(await within(document.body).findByRole('dialog'));
    await expect(await dialog.findByText('1 próba ma zmiany w stashu')).toBeVisible();
  },
};

/**
 * The discarded work cannot be read: Close cannot name what it would delete, so it is not offered
 * (Dismiss and Check again only), and nothing is deleted.
 */
export const SecuredWorkUnreadable: Story = {
  args: { scenario: 'close-discarded-unreadable' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await expect(
      await dialog.findByText(/The discarded work of agents cannot be read/),
    ).toBeVisible();
    await expect(dialog.queryByRole('button', CONFIRM)).toBeNull();
    await expect(dialog.getByRole('button', { name: 'Check again' })).toBeVisible();
  },
};

export const ReadyNothingToMerge: Story = {
  args: { scenario: 'close-nothing-to-merge' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await expect(await dialog.findByText(/^Archives the Specification on/)).toHaveTextContent(
      'Archives the Specification on release/2026.11.',
    );
  },
};

export const ReadyPrimaryCheckout: Story = {
  args: { scenario: 'close-primary' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await expect(await dialog.findByText(/^Archives the Specification on/)).toHaveTextContent(
      'Archives the Specification on develop.',
    );
    await expect(dialog.queryByText('The worktree will be removed')).toBeNull();
  },
};

export const ReadyGitOff: Story = {
  args: { scenario: 'close-git-off' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await expect(
      await dialog.findByText('Archives the Specification in its worktree, without a commit.'),
    ).toBeVisible();
  },
};

/** Abandoned: the cancelled Tasks, and the reason behind the row. */
export const Abandoned: Story = {
  args: { scenario: 'abandoned' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    const row = await openRow(dialog, /cancelled tasks?$/);
    await expect(row.getByText(/Recorded as not delivered\.$/)).toBeVisible();
    await expect(dialog.getByRole('button', CONFIRM)).toBeEnabled();
  },
};

/**
 * Agent work whose commit failed holds the Close beside another specification's files: a row each.
 * The attempt has Retry commit; why it failed and its files are behind its name.
 */
export const BlockedByAgentWorkWhoseCommitFailed: Story = {
  args: { scenario: 'close-agent-commit' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await expect(await dialog.findByText('Some files are not committed')).toBeVisible();
    await expect(dialog.queryByText(/The commit failed:/)).toBeNull();
    const work = await openRow(dialog, /^Agent work/);
    // The Task by its title (the workspace read), as every Task dialog names it.
    await expect(
      await work.findByText(/Implementation of Return users to where they were, attempt 2/),
    ).toBeVisible();
    await expect(work.getByText(/The commit failed:/)).toBeVisible();
    await expect(work.getByText('src/auth/refresh.test.ts')).toBeVisible();
    await expect(work.getByRole('button', { name: 'Retry commit' })).toBeEnabled();
    const other = await openRow(dialog, 'Passkeys spike · 3 files');
    await expect(
      other.getByText(/Commit them with Git, or finish the step in progress there/),
    ).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Check again' })).toBeVisible();
    // The way on from the attempt is at its row only.
    await expect(dialog.getAllByRole('button', { name: /Retry commit/ })).toHaveLength(1);
  },
};

/** The same attempt among the repository's own preconditions (files changed outside SpecFlow). */
export const BlockedRepositoryWithAgentWork: Story = {
  args: { scenario: 'close-agent-commit-repository' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    const work = await rowOf(dialog, /^Agent work/);
    await expect(work.getByRole('button', { name: 'Retry commit' })).toBeVisible();
    await expect(dialog.getByText('There are uncommitted changes')).toBeVisible();
  },
};

/** The confirmed Close runs: the facts stay, the button is busy, Cancel is off. */
export const Closing: Story = {
  args: { scenario: 'close-closing' },
  play: async ({ canvasElement }) => {
    const dialog = await openFromNow(canvasElement);
    await userEvent.click(await dialog.findByRole('button', CONFIRM));
    await expect(await dialog.findByRole('button', { name: 'Closing…' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  },
};

const keptWork = [
  { ...securedWork('t-04', 2, 3, { kind: 'available', tier: 'A' }), disposition: 'set-aside' },
  securedWork('t-02', 1, 1, { kind: 'available', tier: 'A' }),
] as const satisfies readonly SecuredWork[];

/** Opens Abandon from the blocked Close (Abandon instead) and returns its dialog. */
async function openAbandon(canvasElement: HTMLElement, name: string, abandonLabel: string) {
  const canvas = within(canvasElement);
  await canvas.findByRole('region', { name }, { timeout: 10000 });
  const [more] = canvas.getAllByRole('button', { name: /More actions|Więcej akcji/ });
  await userEvent.click(more!);
  await userEvent.click(await within(document.body).findByRole('menuitem', { name: abandonLabel }));

  return within(await within(document.body).findByRole('dialog'));
}

/**
 * Abandon keeps the agents' secured work (ADR 0037, O1): the confirmation names each attempt's
 * work with its Task, step, attempt and files, and what it means for the Close.
 */
export const AbandonKeepsSecuredWork: Story = {
  args: { scenario: 'close-blocked', work: { discarded: keptWork } },
  play: async ({ canvasElement }) => {
    const dialog = await openAbandon(canvasElement, 'Now', 'Abandon specification');
    await expect(
      await dialog.findByText(
        /^Kept: stashed changes of t-04 \(3 files\)/,
        {},
        {
          timeout: 10000,
        },
      ),
    ).toBeVisible();
    await expect(dialog.getByText(/Stashed changes block closing/)).toBeVisible();
  },
};

/** The same in Polish. */
export const AbandonKeepsSecuredWorkPolish: Story = {
  args: { scenario: 'close-blocked', locale: 'pl', work: { discarded: keptWork } },
  play: async ({ canvasElement }) => {
    const dialog = await openAbandon(canvasElement, 'Teraz', 'Porzuć specyfikację');
    await expect(
      await dialog.findByText(/^Zachowane: zmiany w stashu t-04/, {}, { timeout: 10000 }),
    ).toBeVisible();
  },
};
