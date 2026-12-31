// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import type { CloseMerge, RepositoryBlocker } from '@nevo/specflow-contracts/specs';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import type { WorkspaceList } from '@nevo/specflow-contracts/workspaces';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { createSpecFlowAppServices } from '../../../../services';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { stubLayoutApis } from '../../../../../test-support/app/stubLayoutApis';
import type { BranchRemoteApi } from '../../../git/read-model';
import { fakeBranchRemoteApi, remoteOf } from '../../../git/remote/remote.stories-support';
import { refusal } from '../../authoring/authoring.test-support';
import type { WorkflowExecutionApi } from '../api';
import { SPEC, specificationWorkflowProjection } from '../projections.stories-support';
import type { BlockerTask } from './BlockerGroups';
import {
  askingWorktree,
  changedWorktree,
  interruptedClose,
  notMergedClose,
  pendingClose as cleanupPending,
} from './close/close.stories-support';
import {
  CloseSpecificationDialog,
  type CloseSpecificationDialogProps,
} from './CloseSpecificationDialog';

afterEach(cleanup);

const never = () => new Promise<never>(() => undefined);
const integrates: CloseMerge = {
  status: 'integrates',
  sourceBranch: 'nevo-1/sso',
  targetBranch: 'release/2026.11',
  commitsAhead: 2,
};
const planned = (merge: CloseMerge = integrates) => ({ operationId: 'op-1', merge });
const done = (id: string): [string, BlockerTask] => [
  id,
  { id, title: `Task ${id}`, state: 'Done', statusId: 'completed' },
];
const WORKTREE = '7b1e2c3d-4f5a-4b6c-8d7e-9f0a1b2c3d4e';
const workspaces: WorkspaceList = {
  projectFolderId: WORKTREE,
  workspaces: [
    {
      workspaceId: WORKTREE,
      kind: 'linked',
      name: 'nevo-1',
      path: 'D:\\repos\\acme\\.nevo\\worktrees\\nevo-1',
      available: true,
      isRuntimeWorkspace: false,
      specifications: [],
    },
  ],
};

let refreshSessions: (sessions: CloseSpecificationDialogProps['sessions']) => void;

function renderDialog({
  closePreview,
  close = vi.fn(never),
  tasks = new Map([done('t-1'), done('t-2')]),
  projection = specificationWorkflowProjection('completed'),
  listWorkspaces = () => Promise.resolve(workspaces),
  getTaskList = never,
  documents,
  onOpenSpecification = vi.fn(),
  onOpenDocuments,
  retryAttemptCommit = vi.fn(never),
  resumeClose = vi.fn(never),
  onClosed = vi.fn(),
  onArchived = vi.fn(),
  onOpenChange = vi.fn(),
  onOpenRepository = vi.fn(),
  worktreeClosePreview = vi.fn(never),
  branchRemoteApi = fakeBranchRemoteApi(undefined),
  closeOccupancy = vi.fn(() => Promise.resolve({ blockers: [] })),
  pendingClose = vi.fn(never),
  closeOperation = vi.fn(never),
  sessions = [],
  git = never,
}: {
  readonly closePreview: WorkflowExecutionApi['closePreview'];
  readonly close?: WorkflowExecutionApi['close'];
  readonly tasks?: ReadonlyMap<string, BlockerTask>;
  readonly projection?: WorkflowActionProjection;
  readonly listWorkspaces?: () => Promise<WorkspaceList>;
  readonly getTaskList?: () => Promise<never>;
  readonly documents?: CloseSpecificationDialogProps['documents'];
  readonly onOpenSpecification?: (specId: string) => void;
  readonly onOpenDocuments?: () => void;
  readonly retryAttemptCommit?: WorkflowExecutionApi['retryAttemptCommit'];
  readonly resumeClose?: WorkflowExecutionApi['resumeClose'];
  readonly onClosed?: () => void;
  readonly onArchived?: () => void;
  readonly onOpenChange?: (open: boolean) => void;
  readonly onOpenRepository?: (archived: boolean) => void;
  readonly worktreeClosePreview?: WorkflowExecutionApi['worktreeClosePreview'];
  readonly branchRemoteApi?: BranchRemoteApi;
  readonly closeOccupancy?: WorkflowExecutionApi['closeOccupancy'];
  readonly pendingClose?: WorkflowExecutionApi['pendingClose'];
  readonly closeOperation?: WorkflowExecutionApi['closeOperation'];
  readonly sessions?: CloseSpecificationDialogProps['sessions'];
  readonly git?: () => Promise<CheckoutGitState>;
}) {
  stubLayoutApis();
  const workflowExecutionApi: WorkflowExecutionApi = {
    start: vi.fn(never),
    finish: vi.fn(never),
    returnTo: vi.fn(never),
    reevaluateWait: vi.fn(never),
    abandon: vi.fn(never),
    checkAgentExecution: vi.fn(never),
    startAgentExecution: vi.fn(never),
    closePreview,
    stopAgentExecution: vi.fn(never),
    taskChange: vi.fn(never),
    answerTaskChange: vi.fn(never),
    findings: vi.fn(never),
    decideFinding: vi.fn(never),
    answerFinding: vi.fn(never),
    retryAttemptCommit,
    confirmResult: vi.fn(never),
    takeOverAgentExecution: vi.fn(never),
    checkAgentInterrupt: vi.fn(never),
    interruptAgentExecution: vi.fn(never),
    checkHeldSuspensionSecure: vi.fn(never),
    listSecuredWork: vi.fn(() => Promise.resolve({ items: [] })),
    restoreSecuredWork: vi.fn(never),
    dropSecuredWork: vi.fn(never),
    history: vi.fn(never),
    rejectResult: vi.fn(never),
    withdrawAnswer: vi.fn(never),
    closeOccupancy,
    close,
    worktreeClosePreview,
    closeWorktree: vi.fn(never),
    pendingClose,
    closeOperation,
    resumeClose,
    cancelClose: vi.fn(never),
  };
  const defaults = createSpecFlowAppServices();
  const services = createSpecFlowAppServices({
    workflowExecutionApi,
    branchRemoteApi,
    checkoutGitApi: { state: git, commit: vi.fn(never) },
    workspaceApi: { list: listWorkspaces },
    taskApi: { ...defaults.taskApi, getTaskList },
  });

  const queryClient = createSpecFlowQueryClient();
  const ui = (now: CloseSpecificationDialogProps['sessions']) => (
    <QueryClientProvider client={queryClient}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <CloseSpecificationDialog
            open
            onOpenChange={onOpenChange}
            specId={SPEC}
            specTitle="SSO sign-in"
            projection={projection}
            tasks={tasks}
            sessions={now ?? []}
            {...(documents ? { documents } : {})}
            onAbandonInstead={vi.fn()}
            onSeeWorkflow={vi.fn()}
            onSeeTasks={vi.fn()}
            onOpenTask={vi.fn()}
            onOpenSpecification={onOpenSpecification}
            {...(onOpenDocuments ? { onOpenDocuments } : {})}
            onClosed={onClosed}
            onArchived={onArchived}
            onOpenRepository={onOpenRepository}
          />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
  const { rerender } = render(ui(sessions));
  /** The Overview behind the dialog read its Sessions again. */
  refreshSessions = (now) => rerender(ui(now));

  return screen.getByRole('dialog');
}

/**
 * Opens the disclosure of a row or of the status. It must not be in a live region: what the person
 * opens is not announced.
 */
const open = (dialog: HTMLElement, name: string) => {
  const toggle = within(dialog).getByRole('button', { name, expanded: false });
  expect(toggle.closest('[role="status"], [role="alert"], [aria-live]')).toBeNull();
  fireEvent.click(toggle);
};

const rowOf = (dialog: HTMLElement, name: string) =>
  within(dialog).getByText(name).closest<HTMLElement>('[data-dialog-row]')!;

/** The names of the rows, in their order. */
const rowNames = (dialog: HTMLElement) =>
  [...dialog.querySelectorAll('[data-dialog-row]')].map(
    (row) => row.querySelector('[id]')?.textContent,
  );

/** The status has the only icon of the dialog; those of its controls do not count. */
const expectOneIcon = (dialog: HTMLElement) =>
  expect(
    [...dialog.querySelectorAll('svg')].filter((icon) => !icon.closest('button')),
  ).toHaveLength(1);

const uncommitted: RepositoryBlocker = {
  kind: 'uncommitted-changes',
  checkout: 'specification',
  workspaceId: WORKTREE,
  paths: [
    { path: 'specs/active/sso/overview.md', scope: 'specification' },
    { path: 'scratch-notes.txt', scope: 'other' },
  ],
  count: 2,
  specificationCount: 1,
};

function dirtyPreview() {
  const dirty = refusal('CLOSE_PREFLIGHT', 422);
  (dirty.cause as { data: Record<string, unknown> }).data.repository = [uncommitted];

  return dirty;
}

describe('the integration branch on the remote', () => {
  const behind = refusal('CLOSE_PREFLIGHT', 422);
  (behind.cause as { data: Record<string, unknown> }).data.repository = [
    { kind: 'target-behind-upstream', branch: 'main', upstream: 'origin/main' },
  ];
  const localMain = (overrides: Parameters<typeof remoteOf>[1] = {}) =>
    remoteOf('in-sync', {
      integration: { branch: 'main', ref: 'origin/main', local: { ahead: 0, behind: 2 } },
      ...overrides,
    });

  it('is fetched before the check; a failed fetch is one line and never holds the Close', async () => {
    const at = new Date(Date.now() - 3 * 3_600_000).toISOString();
    const remote = fakeBranchRemoteApi(remoteOf('in-sync'), {
      fetches: [{ at, failure: { kind: 'unreachable' } }],
    });
    const answered = Promise.withResolvers<void>();
    const fetch = vi.fn<BranchRemoteApi['fetch']>((input) =>
      answered.promise.then(() => remote.fetch(input)),
    );
    const closePreview = vi.fn(() => Promise.resolve(planned()));
    const dialog = renderDialog({ closePreview, branchRemoteApi: { ...remote, fetch } });

    expect(await within(dialog).findByText('Fetching from origin…')).toBeTruthy();
    expect(closePreview).not.toHaveBeenCalled();
    answered.resolve();

    const confirm = await within(dialog).findByRole('button', { name: 'Close specification' });
    expect(confirm.hasAttribute('disabled')).toBe(false);
    expect(within(dialog).getByText('Cannot reach origin. Last fetched 3 hours ago.')).toBeTruthy();
    expect(fetch).toHaveBeenCalledExactlyOnceWith({ ifOlderThanSeconds: 60 });
    expect(closePreview).toHaveBeenCalledOnce();
  });

  it('is not waited for when the remote does not answer', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const dialog = renderDialog({
        closePreview: vi.fn(() => Promise.resolve(planned())),
        branchRemoteApi: { ...fakeBranchRemoteApi(remoteOf('in-sync')), fetch: never },
      });
      await within(dialog).findByText('Fetching from origin…');
      await vi.advanceTimersByTimeAsync(10_000);

      expect(
        await within(dialog).findByRole('button', { name: 'Close specification' }),
      ).toBeTruthy();
      expect(
        within(dialog).getByText(/^origin did not answer in time\. Last fetched/),
      ).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('is pulled here when the local one is out of date, and the Close is checked again', async () => {
    const calls: { name: string; input?: unknown }[] = [];
    const closePreview = vi
      .fn<WorkflowExecutionApi['closePreview']>()
      .mockRejectedValueOnce(behind)
      .mockResolvedValue(planned());
    const dialog = renderDialog({
      closePreview,
      branchRemoteApi: fakeBranchRemoteApi(localMain(), { calls }),
    });

    expect(await within(dialog).findByText('Local main is out of date')).toBeTruthy();
    expect(within(dialog).getByText('Pull the changes before closing.')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Pull' }));

    expect(await within(dialog).findByRole('button', { name: 'Close specification' })).toBeTruthy();
    expect(calls.at(-1)).toEqual({ name: 'pullIntegration', input: { branch: 'main' } });
    expect(closePreview).toHaveBeenCalledTimes(2);
  });

  it('says which files of the main folder the merge would overwrite', async () => {
    const refused = refusal('CLOSE_PREFLIGHT', 422);
    (refused.cause as { data: Record<string, unknown> }).data.repository = [
      { kind: 'ignored-file-in-the-way', paths: ['local.env'], count: 1 },
    ];
    const dialog = renderDialog({
      closePreview: vi.fn(() => Promise.resolve(planned())),
      close: vi.fn(() => Promise.reject(refused)),
    });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Close specification' }));

    expect(await within(dialog).findByText(/^The merge would overwrite files in/)).toBeTruthy();
    expect(within(dialog).getByText('Move or rename them.')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Show files' }));
    expect(within(dialog).getByText('local.env')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Check again' })).toBeTruthy();
  });

  it('is pulled at its row when something else is in the way too', async () => {
    const calls: { name: string; input?: unknown }[] = [];
    const both = refusal('CLOSE_PREFLIGHT', 422);
    (both.cause as { data: Record<string, unknown> }).data.repository = [
      { kind: 'merge-conflict', paths: ['src/a.ts'], count: 1 },
      { kind: 'target-behind-upstream', branch: 'main', upstream: 'origin/main' },
    ];
    const closePreview = vi
      .fn<WorkflowExecutionApi['closePreview']>()
      .mockRejectedValueOnce(both)
      .mockResolvedValue(planned());
    const dialog = renderDialog({
      closePreview,
      branchRemoteApi: fakeBranchRemoteApi(localMain(), { calls }),
    });

    // The footer keeps the way on from the conflict.
    expect(await within(dialog).findByRole('button', { name: 'Update branch' })).toBeTruthy();
    expect(within(dialog).getByText('Cannot close yet')).toBeTruthy();
    expect(rowNames(dialog)).toEqual([
      'Conflicts with the integration branch',
      'Local main is out of date',
    ]);
    expectOneIcon(dialog);
    // What is behind a row is closed at first, and no line explains it.
    expect(within(dialog).queryByText('Pull the changes before closing.')).toBeNull();
    expect(within(dialog).queryByText('src/a.ts')).toBeNull();
    open(dialog, 'Show files');
    expect(within(dialog).getByText('src/a.ts')).toBeTruthy();
    expect(within(dialog).getByText('Update the branch.')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Pull' }));
    expect(await within(dialog).findByText('Ready to close')).toBeTruthy();
    expect(calls.at(-1)).toEqual({ name: 'pullIntegration', input: { branch: 'main' } });
  });

  it('is not named by a Close through a pull request, which brings it up to date', async () => {
    const dialog = renderDialog({
      closePreview: () => Promise.resolve({ ...planned(), via: 'pull-request' }),
      branchRemoteApi: fakeBranchRemoteApi(localMain(), {}),
    });

    expect(await within(dialog).findByRole('button', { name: 'Close specification' })).toBeTruthy();
    expect(within(dialog).queryByText('Local main is out of date')).toBeNull();
  });

  it('is named out of date although the Close is ready, and never holds it', async () => {
    const calls: { name: string; input?: unknown }[] = [];
    const closePreview = vi.fn(() =>
      Promise.resolve(planned({ ...integrates, targetBranch: 'main' })),
    );
    const dialog = renderDialog({
      closePreview,
      branchRemoteApi: fakeBranchRemoteApi(localMain(), { calls }),
    });

    expect(await within(dialog).findByText('Ready to close')).toBeTruthy();
    expect(rowNames(dialog)).toEqual(['Local main is out of date']);
    expectOneIcon(dialog);
    expect(
      within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Close specification' })
        .disabled,
    ).toBe(false);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Pull' }));
    await waitFor(() => expect(closePreview).toHaveBeenCalledTimes(2));
    expect(calls.at(-1)).toEqual({ name: 'pullIntegration', input: { branch: 'main' } });
    expect(await within(dialog).findByText('Ready to close')).toBeTruthy();
    expect(rowNames(dialog)).toEqual([]);
  });

  it.each([
    ['the ready Close goes to another branch', 'release/2026.11', {}],
    [
      'the reader may not pull it',
      'main',
      { can: { fetch: true, push: true, pull: true, pullIntegration: false } },
    ],
  ])('is not named when %s', async (_name, targetBranch, overrides) => {
    const dialog = renderDialog({
      closePreview: vi.fn(() => Promise.resolve(planned({ ...integrates, targetBranch }))),
      branchRemoteApi: fakeBranchRemoteApi(localMain(overrides)),
    });
    expect(await within(dialog).findByText('Ready to close')).toBeTruthy();
    expect(rowNames(dialog)).toEqual([]);
  });

  it('says why a pull moved nothing, and does not check again', async () => {
    const closePreview = vi.fn(() => Promise.reject(behind));
    const remote = fakeBranchRemoteApi(localMain());
    const dialog = renderDialog({
      closePreview,
      branchRemoteApi: {
        ...remote,
        pullIntegration: ({ branch }) =>
          Promise.resolve({
            branch,
            result: { moved: false, reason: 'dirty' },
            state: { remote: { name: 'origin' } },
          }),
      },
    });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Pull' }));

    expect(
      await within(dialog).findByText(
        'Local main has uncommitted changes. Stash them, new files too, and pull again.',
      ),
    ).toBeTruthy();
    expect(closePreview).toHaveBeenCalledOnce();
    expectOneIcon(dialog);
  });

  it.each([
    [
      'the reader may not pull it',
      { can: { fetch: true, push: true, pull: true, pullIntegration: false } },
    ],
    [
      'the Close merges into another branch',
      {
        integration: { branch: 'develop', ref: 'origin/develop', local: { ahead: 0, behind: 2 } },
      },
    ],
  ])('leaves the pull to Git when %s', async (_name, overrides) => {
    const dialog = renderDialog({
      closePreview: vi.fn(() => Promise.reject(behind)),
      branchRemoteApi: fakeBranchRemoteApi(localMain(overrides)),
    });

    expect(await within(dialog).findByText('Local main is out of date')).toBeTruthy();
    expect(within(dialog).getByText('Pull the changes before closing.')).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Pull' })).toBeNull();
  });
});

describe('agent work whose commit failed', () => {
  const attempt = {
    attemptId: '5d1c1a52-8f3e-4a6b-9a0e-3b7f2c9d1e44',
    specId: SPEC,
    taskId: 't-04',
    step: 'implement',
    attempt: 2,
    stepTitle: 'Implementation',
    code: 'COMMIT_BLOCKED',
    count: 7,
    paths: ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts'],
  };

  it('is a row that retries the commit, then checks again; why it failed is behind it', async () => {
    const preview = refusal('CLOSE_PREFLIGHT', 422);
    (preview.cause as { data: Record<string, unknown> }).data.repository = [
      { ...uncommitted, paths: [], count: 0, specificationCount: 0, attempts: [attempt] },
    ];
    const closePreview = vi
      .fn<WorkflowExecutionApi['closePreview']>()
      .mockRejectedValueOnce(preview)
      .mockResolvedValue(planned());
    const retryAttemptCommit = vi.fn(() => Promise.resolve({} as never));
    const dialog = renderDialog({ closePreview, retryAttemptCommit });

    expect(await within(dialog).findByText('Some files are not committed')).toBeTruthy();
    // Nothing else is left uncommitted.
    expect(rowNames(dialog)).toEqual(['Agent work · 7 files']);
    expect(within(dialog).queryByText('a.ts')).toBeNull();
    open(dialog, 'Agent work · 7 files');
    expect(within(dialog).getByText('Implementation of t-04, attempt 2')).toBeTruthy();
    expect(within(dialog).getByText(/^The commit failed: Git cannot do/)).toBeTruthy();
    expect(within(dialog).getByText('and 2 more')).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry commit' }));

    await waitFor(() =>
      expect(retryAttemptCommit).toHaveBeenCalledWith(
        { specId: SPEC, taskId: 't-04' },
        { step: 'implement', attempt: 2 },
      ),
    );
    expect(await within(dialog).findByRole('button', { name: 'Close specification' })).toBeTruthy();
    expect(closePreview).toHaveBeenCalledTimes(2);
  });

  it('leads every failed commit to where it is resolved: Documents, another one’s, or the CLI', async () => {
    const OTHER = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
    const MANUAL = '3c4d5e6f-7a8b-4c9d-8e0f-2a3b4c5d6e7f';
    const onOpenDocuments = vi.fn();
    const failed = refusal('DOCUMENT_COMMITS_PENDING', 409, {
      cause: 'commit-failed',
      operations: [
        { operationId: 'op-1', kind: 'document-change', specId: SPEC },
        { operationId: 'op-2', kind: 'document-change', specId: OTHER, title: 'Passkeys spike' },
        { operationId: 'op-3', kind: 'document-change', specId: SPEC },
        { operationId: MANUAL, kind: 'manual-commit' },
      ],
      operationCount: 6,
    });
    const dialog = renderDialog({
      closePreview: vi.fn(() => Promise.reject(failed)),
      onOpenDocuments,
    });

    const list = await within(dialog).findByRole('list', { name: 'Failed document commits' });
    const rows = within(list).getAllByRole('listitem');
    // A refusal the check made, not a check that failed.
    expect(within(dialog).getByText('A document commit failed')).toBeTruthy();
    expectOneIcon(dialog);
    expect(rows.map((row) => row.textContent)).toEqual([
      'This Specification · 2 changesOpen Documents',
      'Passkeys spike · 1 changeOpen Documents',
      'Manual commitWhat to do',
      'and 2 more',
    ]);
    fireEvent.click(within(rows[0]!).getByRole('button', { name: 'Open Documents' }));
    expect(onOpenDocuments).toHaveBeenLastCalledWith(SPEC);
    fireEvent.click(within(rows[1]!).getByRole('button', { name: 'Open Documents' }));
    expect(onOpenDocuments).toHaveBeenLastCalledWith(OTHER);
    // A manual commit is the CLI's: no link, the command to copy.
    expect(within(rows[2]!).queryByRole('button', { name: /Documents/ })).toBeNull();
    open(rows[2]!, 'What to do');
    expect(rows[2]!.textContent).toContain(
      `nevo-specflow specs documents recover ${MANUAL} --resume`,
    );
    expect(within(rows[2]!).getByRole('button', { name: 'Copy command' })).toBeTruthy();
  });

  it('is a row beside another specification’s files, which say behind theirs how to commit them', async () => {
    const OTHER = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
    const hold = refusal('DOCUMENT_COMMITS_PENDING', 409, {
      cause: 'commit-uncommitted',
      uncommitted: {
        reasons: ['auto-commit-off'],
        owners: [
          {
            kind: 'specification',
            specId: OTHER,
            title: 'passkeys',
            workflowState: 2,
            documents: 0,
            stepInProgress: true,
            count: 2,
            paths: ['specs/active/passkeys/tasks/index.yaml'],
          },
        ],
        attempts: [attempt],
        unreadable: 0,
      },
    });
    const dialog = renderDialog({ closePreview: vi.fn(() => Promise.reject(hold)) });

    expect(await within(dialog).findByText('Some files are not committed')).toBeTruthy();
    expect(rowNames(dialog)).toEqual(['Agent work · 7 files', 'passkeys · 2 files']);
    expectOneIcon(dialog);
    expect(within(dialog).queryByText(/Commit them with Git/)).toBeNull();
    const row = rowOf(dialog, 'passkeys · 2 files');
    open(row, 'Show files');
    expect(
      within(row).getByText(/Commit them with Git, or finish the step in progress/),
    ).toBeTruthy();
    expect(within(row).getByText('Do not discard them, Git has no copy.')).toBeTruthy();
  });

  it('names the unfinished merge in place of the retry, and closes for the Repository screen', async () => {
    const hold = refusal('DOCUMENT_COMMITS_PENDING', 409, {
      cause: 'commit-uncommitted',
      uncommitted: { reasons: [], owners: [], attempts: [attempt], unreadable: 0 },
    });
    const onOpenRepository = vi.fn();
    const onOpenChange = vi.fn();
    const dialog = renderDialog({
      closePreview: vi.fn(() => Promise.reject(hold)),
      onOpenRepository,
      onOpenChange,
      git: () =>
        Promise.resolve({
          git: 'on',
          canCommit: true,
          canViewWorktree: true,
          branch: 'feature/sign-in',
          revision: 'r1',
          files: [],
          operation: { kind: 'merge', startedBy: 'git' },
          attempts: [],
          waits: {
            commit: 'git-operation-in-progress',
            runWithAgent: 'attempt-commit-failed',
            close: 'attempt-commit-failed',
            confirm: 'attempt-commit-failed',
          },
        }),
    });

    expect(await within(dialog).findByText(/Merge in progress/)).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Retry commit' })).toBeNull();
    expectOneIcon(dialog);
    open(rowOf(dialog, 'Agent work · 7 files'), 'Show files');
    expect(within(dialog).getByText('Implementation of t-04, attempt 2')).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Open branch' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onOpenRepository).toHaveBeenCalledTimes(1);
  });

  it('says the retry was refused and stays', async () => {
    const hold = refusal('DOCUMENT_COMMITS_PENDING', 409, {
      cause: 'commit-uncommitted',
      uncommitted: { reasons: [], owners: [], attempts: [attempt], unreadable: 0 },
    });
    const dialog = renderDialog({
      closePreview: vi.fn(() => Promise.reject(hold)),
      retryAttemptCommit: vi.fn(() => Promise.reject(refusal('COMMIT_BLOCKED', 409))),
    });

    fireEvent.click(await within(dialog).findByRole('button', { name: 'Retry commit' }));

    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    expectOneIcon(dialog);
    expect(within(dialog).getByRole('button', { name: 'Check again' })).toBeTruthy();
  });
});

describe('an agent that still works', () => {
  const working = (code: string, subjectIds: readonly string[]) => {
    const error = refusal(code, 409);
    Object.assign((error.cause as { data: object }).data, {
      reason: 'agent-working',
      blockers: [{ kind: 'session-turn-running', subjectIds, message: '' }],
    });

    return error;
  };

  const session = (navigationStatus: 'active' | 'quiet') => [
    { id: 'session-1', title: 'Implementation of sign-in', navigationStatus },
  ];
  const occupied = (subjectIds: string[]) => ({
    blockers: [{ kind: 'session-turn-running' as const, subjectIds, message: '' }],
  });

  it('is named with a link to its Session, and seen to end on the Overview', async () => {
    const closePreview = vi
      .fn<WorkflowExecutionApi['closePreview']>()
      .mockRejectedValueOnce(working('CLOSE_BLOCKED', ['session-1']))
      .mockResolvedValue(planned());
    const close = vi.fn(never);
    const closeOccupancy = vi.fn(() => Promise.resolve(occupied(['session-1'])));
    const onOpenChange = vi.fn();
    const dialog = renderDialog({
      closePreview,
      close,
      closeOccupancy,
      onOpenChange,
      sessions: session('active'),
    });

    expect(await within(dialog).findByText('An agent is still working')).toBeTruthy();
    expect(within(dialog).getByText('Wait until the session ends.')).toBeTruthy();
    expect(rowNames(dialog)).toEqual(['Implementation of sign-in']);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Open session' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);

    refreshSessions(session('quiet'));
    expect(await within(dialog).findByText('Ready to close')).toBeTruthy();
    expect(closePreview).toHaveBeenCalledTimes(2);
    expect(closeOccupancy).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  });

  it('is followed through the worktree when its Session is not on the Overview', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      // The Close is refused for a checkout the occupancy may not cover: an empty read says nothing.
      const close = vi.fn(() => Promise.reject(working('CLOSE_CONFLICT', [])));
      const closePreview = vi.fn(() => Promise.resolve(planned()));
      const closeOccupancy = vi
        .fn<WorkflowExecutionApi['closeOccupancy']>()
        .mockResolvedValueOnce({ blockers: [] })
        .mockResolvedValueOnce(occupied(['session-9']))
        .mockResolvedValue({ blockers: [] });
      const dialog = renderDialog({ closePreview, close, closeOccupancy });
      fireEvent.click(await within(dialog).findByRole('button', { name: 'Close specification' }));

      expect(await within(dialog).findByText('An agent is still working')).toBeTruthy();
      // No Session the person may see: no link.
      expect(within(dialog).queryByRole('button', { name: /session/i })).toBeNull();
      await vi.advanceTimersByTimeAsync(4_000);
      expect(closePreview).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(4_000);
      expect(await within(dialog).findByRole('button', { name: 'Open session' })).toBeTruthy();
      await vi.advanceTimersByTimeAsync(4_000);

      expect(await within(dialog).findByText('Ready to close')).toBeTruthy();
      expect(close).toHaveBeenCalledOnce();
      const reads = closeOccupancy.mock.calls.length;
      await vi.advanceTimersByTimeAsync(12_000);
      expect(closeOccupancy).toHaveBeenCalledTimes(reads);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never resets a Close that has started with an answer that comes late', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const late = Promise.withResolvers<{ blockers: [] }>();
      const closePreview = vi
        .fn<WorkflowExecutionApi['closePreview']>()
        .mockRejectedValueOnce(working('CLOSE_BLOCKED', []))
        .mockResolvedValue(planned());
      const closeOccupancy = vi.fn(() => late.promise);
      const dialog = renderDialog({ closePreview, closeOccupancy });
      await within(dialog).findByText('An agent is still working');
      await vi.advanceTimersByTimeAsync(4_000);
      expect(closeOccupancy).toHaveBeenCalledOnce();

      fireEvent.click(within(dialog).getByRole('button', { name: 'Check again' }));
      fireEvent.click(await within(dialog).findByRole('button', { name: 'Close specification' }));
      await within(dialog).findByRole('button', { name: 'Closing…' });
      late.resolve({ blockers: [] });
      await vi.advanceTimersByTimeAsync(100);

      expect(within(dialog).getByRole('button', { name: 'Closing…' })).toBeTruthy();
      expect(closePreview).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is the status when it stops the removal of the worktree, until it has finished', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const inUse = cleanupPending({ reason: 'files-in-use' });
      const resumeClose = vi.fn(() => Promise.reject(working('CLOSE_BLOCKED', ['session-1'])));
      const dialog = renderDialog({
        closePreview: vi.fn(() => Promise.resolve(planned())),
        close: vi.fn(() => Promise.resolve(inUse)),
        closeOccupancy: vi
          .fn<WorkflowExecutionApi['closeOccupancy']>()
          .mockResolvedValueOnce(occupied(['session-1']))
          .mockResolvedValue({ blockers: [] }),
        resumeClose,
        sessions: session('active'),
      });
      fireEvent.click(await within(dialog).findByRole('button', { name: 'Close specification' }));
      fireEvent.click(await within(dialog).findByRole('button', { name: 'Try removing again' }));

      expect(await within(dialog).findByText('An agent is still working')).toBeTruthy();
      expect(within(dialog).queryByText('Another program is using the worktree')).toBeNull();
      expect(within(dialog).getByRole('button', { name: 'Try again' })).toBeTruthy();
      await vi.advanceTimersByTimeAsync(8_000);

      // Back to what is left; the removal waits for the person.
      expect(await within(dialog).findByText('Another program is using the worktree')).toBeTruthy();
      expect(resumeClose).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('CloseSpecificationDialog', () => {
  it.each([
    ['pending', {}, 'The merge is not finished', 'Finish merging commit 9f3c2a1 into main in Git,'],
    [
      'done',
      {},
      'The branch is merged, but the main folder has changed',
      'Switch it to main, stash its changes and try again.',
    ],
    [
      undefined,
      {},
      'The merge cannot be confirmed',
      'Check branch main and commit 9f3c2a1 in Git,',
    ],
    [
      'done',
      { laterCommits: true },
      'The branch is merged, but main has later commits',
      'Keep them on another branch, then set main to commit 9f3c2a1 and try again.',
    ],
    [
      'pending',
      { laterCommits: true },
      'The branch is merged, but main has later commits',
      'Keep them on another branch, then set main to commit 9f3c2a1 and try again.',
    ],
  ] as const)(
    'names the commit of a merge that is not proven (%s, %o)',
    async (mergeState, later, title, line) => {
      const unproven = refusal('CLOSE_RECOVERY_REQUIRED', 503);
      Object.assign((unproven.cause as { data: object }).data, {
        reason: 'recovery',
        unfinishedMerge: {
          branch: 'main',
          commit: '9f3c2a1b7d4e5f60718293a4b5c6d7e8f9012345',
          ...later,
        },
      });
      const stopped = { ...interruptedClose, ...(mergeState ? { mergeState } : {}) };
      const resumeClose = vi.fn(() => Promise.reject(unproven));
      const dialog = renderDialog({
        closePreview: vi.fn(() => Promise.resolve(planned())),
        close: vi.fn(() => Promise.reject(unproven)),
        pendingClose: vi.fn(() => Promise.resolve({ operation: stopped })),
        resumeClose,
      });
      fireEvent.click(await within(dialog).findByRole('button', { name: 'Close specification' }));

      expect(await within(dialog).findByText(title)).toBeTruthy();
      // A commit id is behind What to do.
      if (line.includes('9f3c2a1')) {
        expect(within(dialog).queryByText(line, { exact: false })).toBeNull();
        open(dialog, 'What to do');
      }

      expect(within(dialog).getByText(line, { exact: false })).toBeTruthy();
      expect(within(dialog).queryAllByRole('button', { name: 'Copy commit id' })).toHaveLength(
        line.includes('9f3c2a1') ? 1 : 0,
      );
      // The title keeps naming the operation.
      expect(
        within(dialog).getByRole('heading', {
          name: mergeState === 'done' ? 'Remove the worktree' : 'Finish closing',
        }),
      ).toBeTruthy();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Try again' }));
      await waitFor(() => expect(resumeClose).toHaveBeenCalledWith(SPEC, stopped, undefined));
      expect(await within(dialog).findByText(title)).toBeTruthy();
    },
  );

  it('names the command that inspects a Close only with the id of its operation', async () => {
    const recovery = refusal('CLOSE_RECOVERY_REQUIRED', 503);
    const sent = renderDialog({
      closePreview: vi.fn(() => Promise.resolve(planned())),
      close: vi.fn(() => Promise.reject(recovery)),
    });
    fireEvent.click(await within(sent).findByRole('button', { name: 'Close specification' }));
    fireEvent.click(await within(sent).findByRole('button', { name: 'What to do' }));
    expect(within(sent).getByText('nevo-specflow specs close-inspect op-1')).toBeTruthy();
    expect(within(sent).getByRole('button', { name: 'Copy command' })).toBeTruthy();
    cleanup();

    const unknown = renderDialog({ closePreview: vi.fn(() => Promise.reject(recovery)) });
    expect(await within(unknown).findByText('The Close stopped part way.')).toBeTruthy();
    expect(within(unknown).queryByRole('button', { name: 'What to do' })).toBeNull();
  });

  it('says a state that changes by itself in the region that announced the check', async () => {
    const answered = Promise.withResolvers<ReturnType<typeof planned>>();
    const dialog = renderDialog({ closePreview: vi.fn(() => answered.promise) });
    const checking = await within(dialog).findByText('Checking whether it can close…');
    const region = checking.closest('[role="status"]');
    expect(region).not.toBeNull();
    answered.resolve(planned());

    const ready = await within(dialog).findByText('Ready to close');
    expect(ready.closest('[role="status"]')).toBe(region);
  });

  it('names uncommitted files before any press, then checks again to ready', async () => {
    const closePreview = vi
      .fn<WorkflowExecutionApi['closePreview']>()
      .mockRejectedValueOnce(dirtyPreview())
      .mockResolvedValue(planned());
    const dialog = renderDialog({ closePreview });

    expect(await within(dialog).findByText('There are uncommitted changes')).toBeTruthy();
    expect(within(dialog).getByText('Commit or discard them.')).toBeTruthy();
    expect(within(dialog).queryByText('scratch-notes.txt')).toBeNull();
    const status = within(dialog)
      .getByText('There are uncommitted changes')
      .closest('[role="status"]')!;
    open(dialog, 'Show files');
    expect(within(dialog).getByText('scratch-notes.txt')).toBeTruthy();
    expect(status.textContent).toBe('There are uncommitted changesCommit or discard them.');
    // The checkout's path comes from the registered workspaces, not from the refusal.
    expect(
      await within(dialog).findByText('D:\\repos\\acme\\.nevo\\worktrees\\nevo-1'),
    ).toBeTruthy();
    // Abandoning needs the same repository checks: not offered for them.
    expect(within(dialog).queryByRole('button', { name: 'Abandon instead' })).toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Check again' }));

    expect(await within(dialog).findByRole('button', { name: 'Close specification' })).toBeTruthy();
    expect(closePreview).toHaveBeenCalledTimes(2);
  });

  it('copies every file but the deselected ones, and shows the list again when it changed', async () => {
    const stale = refusal('CLOSE_FILES_NEED_DECISION', 409);
    (stale.cause as { data: Record<string, unknown> }).data.worktree = changedWorktree;
    const close = vi
      .fn<WorkflowExecutionApi['close']>()
      .mockRejectedValueOnce(stale)
      .mockImplementation(never);
    const dialog = renderDialog({
      closePreview: vi.fn(() => Promise.resolve({ ...planned(), worktree: askingWorktree })),
      close,
    });
    const counts = () => dialog.querySelector('[data-close-files-counts]')?.textContent;
    const submit = () =>
      fireEvent.click(within(dialog).getByRole('button', { name: 'Close specification' }));

    const seed = await within(dialog).findByRole('checkbox', { name: 'tools/local-seed.json' });
    expect(seed.getAttribute('aria-checked')).toBe('true');
    expect(counts()).toBe(`${askingWorktree.ask.count} to keep · 0 to delete`);
    fireEvent.click(seed);
    expect(counts()).toBe(`${askingWorktree.ask.count - 1} to keep · 1 to delete`);
    submit();

    expect(await within(dialog).findByText('The files changed. Check the list.')).toBeTruthy();
    expect(close).toHaveBeenLastCalledWith(SPEC, {
      operationId: 'op-1',
      files: {
        worktree: 'remove',
        delete: ['tools/local-seed.json'],
        seen: askingWorktree.ask.seen,
      },
    });
    // The new list starts with every file copied; keeping the worktree decides nothing about files.
    expect(within(dialog).getByRole('checkbox', { name: 'web/coverage/' })).toBeTruthy();
    expect(counts()).toBe(`${changedWorktree.ask.count} to keep · 0 to delete`);
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Keep the worktree' }));
    submit();
    await waitFor(() =>
      expect(close).toHaveBeenLastCalledWith(SPEC, {
        operationId: 'op-1',
        files: { worktree: 'keep' },
      }),
    );
  });

  it('is closed while its worktree is still on disk, and removes it on Try removing again', async () => {
    const inUse = cleanupPending({ reason: 'files-in-use' });
    const asks = cleanupPending({ reason: 'files-need-decision', files: askingWorktree });
    const answered = Promise.withResolvers<typeof inUse>();
    const resumeClose = vi
      .fn<WorkflowExecutionApi['resumeClose']>()
      .mockReturnValueOnce(answered.promise)
      .mockResolvedValueOnce(asks)
      .mockResolvedValue({ ...inUse, status: 'completed' });
    const onClosed = vi.fn();
    const dialog = renderDialog({
      closePreview: vi.fn(() => Promise.resolve(planned())),
      close: vi.fn(() => Promise.resolve(inUse)),
      resumeClose,
      onClosed,
    });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Close specification' }));

    expect(await within(dialog).findByText('Another program is using the worktree')).toBeTruthy();
    expect(within(dialog).getByRole('heading', { name: 'Remove the worktree' })).toBeTruthy();
    expect(within(dialog).getByText('The Specification is closed.')).toBeTruthy();
    expect(onClosed).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Try removing again' }));
    expect(await within(dialog).findByRole('button', { name: 'Removing…' })).toBeTruthy();
    answered.resolve(inUse);
    expect(await within(dialog).findByText(/It is still in use/)).toBeTruthy();
    expect(resumeClose).toHaveBeenLastCalledWith(SPEC, inUse, undefined);

    // The program is gone, and a file appeared meanwhile.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Try removing again' }));
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Remove the worktree' }));
    await waitFor(() => expect(onClosed).toHaveBeenCalledTimes(1));
    expect(resumeClose).toHaveBeenLastCalledWith(SPEC, asks, {
      worktree: 'remove',
      delete: [],
      seen: askingWorktree.ask.seen,
    });
  });

  it('replaces ready with a refused Close, and checks again from there', async () => {
    const closePreview = vi.fn(() => Promise.resolve(planned()));
    const close = vi.fn(() => Promise.reject(refusal('CLOSE_CONFLICT', 409)));
    const dialog = renderDialog({ closePreview, close });

    fireEvent.click(await within(dialog).findByRole('button', { name: 'Close specification' }));

    expect(await within(dialog).findByText('Not closed')).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Close specification' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Check again' }));

    expect(await within(dialog).findByRole('button', { name: 'Close specification' })).toBeTruthy();
    expect(within(dialog).queryByText('Not closed')).toBeNull();
    await waitFor(() => expect(closePreview).toHaveBeenCalledTimes(2));
  });

  it('names the discarded work from the preview, and Close sends exactly what it named', async () => {
    const shown = {
      ref: 'refs/nevo/discarded/sso/task/t-04/0f1e2d3c-4b5a-4968-8778-0002a1b2c3d4',
      attemptId: '0f1e2d3c-4b5a-4968-8778-0002a1b2c3d4',
      subject: { kind: 'task' as const, specId: SPEC, taskId: 't-04' },
      step: 'implement',
      stepTitle: 'Implementation',
      attempt: 2,
      disposition: 'discard' as const,
      ended: 'interrupted' as const,
      at: '2026-12-15T11:40:00Z',
      sha: '9f3c2a1b7d4e5f60718293a4b5c6d7e8f9012345',
      base: '1a2b3c4d5e6f708192a3b4c5d6e7f80910111213',
      paths: ['src/auth/refresh.ts'],
      count: 3,
    };
    const close = vi.fn(never);
    const dialog = renderDialog({
      closePreview: vi.fn(() => Promise.resolve({ ...planned(), securedWork: [shown] })),
      close,
    });

    expect(await within(dialog).findByText('Discarded work will be deleted')).toBeTruthy();
    open(dialog, 'Show');
    expect(
      within(dialog).getByText('It is the work of agents. It cannot be recovered after the Close.'),
    ).toBeTruthy();
    expect(within(dialog).getByText('t-04: Implementation attempt 2 (3 files)')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close specification' }));
    await waitFor(() =>
      expect(close).toHaveBeenCalledWith(SPEC, {
        operationId: 'op-1',
        securedWork: [{ ref: shown.ref, sha: shown.sha }],
      }),
    );
  });

  it('offers no Close while the discarded work cannot be read, only Check again', async () => {
    const dialog = renderDialog({
      closePreview: vi.fn(() => Promise.reject(refusal('CLOSE_SECURED_WORK_UNREADABLE', 503))),
    });

    expect(
      await within(dialog).findByText(/^The discarded work of agents cannot be read/),
    ).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Close specification' })).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Check again' })).toBeTruthy();
  });

  it('says what it merges, or why it merges nothing', async () => {
    const effect = async (merge: CloseMerge) => {
      const dialog = renderDialog({ closePreview: vi.fn(() => Promise.resolve(planned(merge))) });
      await within(dialog).findByRole('button', { name: 'Close specification' });
      const text = dialog.querySelector('[role="status"]')?.textContent;
      cleanup();

      return text;
    };

    expect(await effect(integrates)).toBe('Ready to closeThe branch goes to release/2026.11.');
    expect(await effect({ ...integrates, contentOnTarget: true })).toBe(
      'Ready to closeThe branch is already in release/2026.11. The Specification goes to the archive.',
    );
    expect(await effect({ ...integrates, commitsAhead: 0 })).toBe(
      'Ready to closeArchives the Specification on release/2026.11.',
    );
    expect(await effect({ status: 'not-integrated', reason: 'git-off', checkout: 'primary' })).toBe(
      'Ready to closeArchives the Specification without a commit.',
    );
  });

  it('leads a conflict after the archive to Repository, never to another merge', async () => {
    const conflict: RepositoryBlocker = { kind: 'merge-conflict', paths: ['src/a.ts'], count: 1 };
    const onOpenRepository = vi.fn();
    const onArchived = vi.fn();
    const stillConflicts = refusal('CLOSE_PREFLIGHT', 422);
    (stillConflicts.cause as { data: Record<string, unknown> }).data.repository = [conflict];
    const dialog = renderDialog({
      closePreview: vi.fn(() => Promise.resolve(planned())),
      close: vi.fn(() =>
        Promise.resolve({
          ...notMergedClose,
          refusal: {
            code: 'CLOSE_PREFLIGHT',
            reason: 'repository' as const,
            message: '',
            repository: [conflict],
          },
        }),
      ),
      worktreeClosePreview: vi.fn(() => Promise.reject(stillConflicts)),
      onOpenRepository,
      onArchived,
    });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Close specification' }));

    expect(await within(dialog).findByText('Merge conflict')).toBeTruthy();
    expect(within(dialog).getByRole('heading', { name: 'Finish closing' })).toBeTruthy();
    expect(
      within(dialog).getByText('The Specification is archived. The branch needs an update.'),
    ).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Finish closing' })).toBeNull();

    // Checked again, it still conflicts: the same way on.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Check again' }));
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Update branch' }));
    expect(onOpenRepository).toHaveBeenCalledWith(true);
    expect(onArchived).not.toHaveBeenCalled();
  });

  it('leads an update of the branch that waits in conflicts to Repository', async () => {
    const openMerge = refusal('CLOSE_PREFLIGHT', 422);
    (openMerge.cause as { data: Record<string, unknown> }).data.repository = [
      { kind: 'git-operation-in-progress', checkout: 'specification' },
      { kind: 'merge-conflict', paths: ['src/a.ts'], count: 1 },
    ] satisfies RepositoryBlocker[];
    const onOpenRepository = vi.fn();
    const dialog = renderDialog({
      closePreview: vi.fn(() => Promise.reject(openMerge)),
      onOpenRepository,
    });

    fireEvent.click(await within(dialog).findByRole('button', { name: 'Open branch' }));
    // The update that runs is the answer to the conflict: it is not asked for again.
    expect(within(dialog).queryByText(/Update the branch/)).toBeNull();
    expect(onOpenRepository).toHaveBeenCalledWith(false);
  });

  it('does not say that a Close whose answer was lost was interrupted', async () => {
    const lost = Object.assign(refusal('NETWORK', 0), { outcome: 'unknown' });
    const dialog = renderDialog({
      closePreview: vi.fn(() => Promise.resolve(planned())),
      close: vi.fn(() => Promise.reject(lost)),
      pendingClose: vi.fn(() => Promise.reject(refusal('INTERNAL', 503))),
    });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Close specification' }));

    expect(await within(dialog).findByText('It is not known whether it closed')).toBeTruthy();
    expect(within(dialog).getByText('The answer was lost. Check again.')).toBeTruthy();
    expect(within(dialog).queryByText('Closing was interrupted')).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Check again' })).toBeTruthy();
    expectOneIcon(dialog);
  });

  it('says that nothing was closed when the answer was lost and there is no such Close', async () => {
    const lost = Object.assign(refusal('NETWORK', 0), { outcome: 'unknown' });
    const dialog = renderDialog({
      closePreview: vi.fn(() => Promise.resolve(planned())),
      close: vi.fn(() => Promise.reject(lost)),
      pendingClose: vi.fn(() => Promise.resolve({})),
      closeOperation: vi.fn(() =>
        Promise.reject(Object.assign(refusal('NOT_FOUND', 404), { kind: 'not-found' })),
      ),
    });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Close specification' }));

    expect(await within(dialog).findByText('Nothing was closed. Check again.')).toBeTruthy();
    expect(within(dialog).getByText('Not closed')).toBeTruthy();
    expect(within(dialog).queryByText('It is not known whether it closed')).toBeNull();
    expectOneIcon(dialog);
  });

  it('shows the running Close busy, with Cancel off, and does not close the dialog', async () => {
    const onOpenChange = vi.fn();
    const dialog = renderDialog({
      closePreview: vi.fn(() => Promise.resolve(planned())),
      onOpenChange,
    });

    fireEvent.click(await within(dialog).findByRole('button', { name: 'Close specification' }));

    const busy = await within(dialog).findByRole<HTMLButtonElement>('button', { name: 'Closing…' });
    expect(busy.getAttribute('aria-busy')).toBe('true');
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Cancel' }).disabled).toBe(
      true,
    );
    fireEvent.keyDown(dialog, { key: 'Escape' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('names what is not delivered and the documents nobody wrote, only when there are any', async () => {
    const doc = (id: string, contentState?: 'baseline' | 'authored') => ({
      id,
      title: id,
      filename: `${id}.md`,
      ...(contentState ? { contentState } : {}),
    });
    const dialog = renderDialog({
      closePreview: vi.fn(() => Promise.resolve(planned())),
      projection: specificationWorkflowProjection('abandoned'),
      tasks: new Map([
        done('t-1'),
        ['t-2', { id: 't-2', title: 'Two', state: 'Cancelled', statusId: 'cancelled' }],
      ]),
      documents: [
        doc('overview', 'authored'),
        doc('ux', 'baseline'),
        doc('backend', 'baseline'),
        doc('notes'),
        doc('research', 'baseline'),
        doc('decisions', 'baseline'),
      ],
    });
    expect(await within(dialog).findByText('1 cancelled task')).toBeTruthy();
    expect(rowNames(dialog)).toEqual(['4 documents with initial content only', '1 cancelled task']);
    expectOneIcon(dialog);
    open(rowOf(dialog, '1 cancelled task'), 'Show');
    expect(within(dialog).getByText(/Recorded as not delivered\.$/)).toBeTruthy();
    expect(within(dialog).getByText('Two')).toBeTruthy();
    open(rowOf(dialog, '4 documents with initial content only'), 'Show');
    expect(within(dialog).getByText('decisions.md')).toBeTruthy();
    cleanup();

    const none = renderDialog({
      closePreview: vi.fn(() => Promise.resolve(planned())),
      documents: [doc('overview', 'authored')],
    });
    await within(none).findByRole('button', { name: 'Close specification' });
    expect(rowNames(none)).toEqual([]);
  });

  it('gives a held blocking Task its hold reason, as the Tasks page row does', async () => {
    const dialog = renderDialog({
      closePreview: vi.fn(never),
      projection: specificationWorkflowProjection('close-blocked'),
      tasks: new Map([
        ['t-03', { id: 't-03', title: 'Sign-in button', state: 'On hold', statusId: 'on-hold' }],
      ]),
      getTaskList: () =>
        Promise.resolve({
          groups: [{ tasks: [{ id: 't-03', holdReason: 'Waiting for the sandbox account.' }] }],
        } as never),
    });

    fireEvent.click(
      await within(dialog).findByRole('button', { name: 'The workflow is waiting for 1 task' }),
    );
    expect(await within(dialog).findByText('Waiting for the sandbox account.')).toBeTruthy();
    // As on a Task row: the title first, the id on its own secondary line, at every width.
    const row = dialog.querySelector<HTMLElement>('[data-task-id="t-03"]')!;
    expect([...row.children].map((line) => line.textContent)).toEqual([
      'Sign-in button',
      't-03',
      'On hold',
      'Waiting for the sandbox account.',
    ]);
  });

  it('presents files of another specification as a hold, with a way to it', async () => {
    const OTHER = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
    const owner = (specId: string, title: string) => ({
      kind: 'specification' as const,
      specId,
      title,
      workflowState: 1,
      documents: 0,
      count: 1,
      paths: [`specs/active/${title}/.execution/specification.yaml`],
    });
    const held = refusal('DOCUMENT_COMMITS_PENDING', 409, {
      cause: 'commit-uncommitted',
      uncommitted: {
        reasons: ['auto-commit-off'],
        owners: [owner(OTHER, 'passkeys'), owner(SPEC, 'sso')],
        unreadable: 0,
      },
    });
    const onOpenSpecification = vi.fn();
    const dialog = renderDialog({
      closePreview: vi.fn(() => Promise.reject(held)),
      onOpenSpecification,
    });

    expect(await within(dialog).findByText('Some files are not committed')).toBeTruthy();
    // The same for all of them, so the status says it.
    expect(within(dialog).getByText('Commit them with Git.')).toBeTruthy();
    expect(rowNames(dialog)).toEqual(['passkeys · 1 file', 'This Specification · 1 file']);
    // Check again is the primary action, Dismiss secondary.
    expect(within(dialog).getByRole('button', { name: 'Check again' })).toBeTruthy();
    const own = rowOf(dialog, 'This Specification · 1 file');
    open(own, 'Show files');
    expect(within(own).queryByRole('button', { name: 'Open Specification' })).toBeNull();
    open(rowOf(dialog, 'passkeys · 1 file'), 'Show files');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Open Specification' }));
    expect(onOpenSpecification).toHaveBeenCalledWith(OTHER);
  });
});
