// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
  notMergedClose,
  pendingClose,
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
    closeOccupancy: vi.fn(() => Promise.resolve({ blockers: [] })),
    close,
    worktreeClosePreview,
    closeWorktree: vi.fn(never),
    pendingClose: vi.fn(never),
    closeOperation: vi.fn(never),
    resumeClose,
  };
  const defaults = createSpecFlowAppServices();
  const services = createSpecFlowAppServices({
    workflowExecutionApi,
    branchRemoteApi,
    workspaceApi: { list: listWorkspaces },
    taskApi: { ...defaults.taskApi, getTaskList },
  });

  render(
    <QueryClientProvider client={createSpecFlowQueryClient()}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <CloseSpecificationDialog
            open
            onOpenChange={onOpenChange}
            specId={SPEC}
            specTitle="SSO sign-in"
            projection={projection}
            tasks={tasks}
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
    </QueryClientProvider>,
  );

  return screen.getByRole('dialog');
}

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

    expect(await within(dialog).findByText('Local main is out of date.')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Pull' }));

    expect(await within(dialog).findByRole('button', { name: 'Close specification' })).toBeTruthy();
    expect(calls.at(-1)).toEqual({ name: 'pullIntegration', input: { branch: 'main' } });
    expect(closePreview).toHaveBeenCalledTimes(2);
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
        'Local main has uncommitted changes. Commit or discard them.',
      ),
    ).toBeTruthy();
    expect(closePreview).toHaveBeenCalledOnce();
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

    expect(
      await within(dialog).findByText('Local main is out of date. Run git pull.'),
    ).toBeTruthy();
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

  it('lists the attempt in its own group and retries its commit, then checks again', async () => {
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

    expect(
      await within(dialog).findByRole('heading', { name: 'Agent work whose commit failed · 7' }),
    ).toBeTruthy();
    expect(
      within(dialog).getByText(
        /Implementation of t-04, attempt 2: the commit failed: Git cannot do/,
      ),
    ).toBeTruthy();
    expect(within(dialog).getByText('and 2 more')).toBeTruthy();
    // Nothing else is left uncommitted: no second group, and no discard warning.
    expect(within(dialog).queryByText(/Uncommitted files in this checkout/)).toBeNull();
    expect(within(dialog).queryByText('Commit them first.')).toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry commit of Implementation' }));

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
    expect(within(dialog).getByText('SSO sign-in cannot close yet.')).toBeTruthy();
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringMatching(/^2 changes of this specification/),
      expect.stringMatching(/^1 change of Passkeys spike in the same checkout/),
      expect.stringContaining(`nevo-specflow specs documents recover ${MANUAL} --resume`),
      'and 2 more',
    ]);
    fireEvent.click(within(rows[0]!).getByRole('button', { name: 'Open Documents' }));
    expect(onOpenDocuments).toHaveBeenLastCalledWith(SPEC);
    fireEvent.click(within(rows[1]!).getByRole('button', { name: 'Open its Documents' }));
    expect(onOpenDocuments).toHaveBeenLastCalledWith(OTHER);
    // A manual commit is the CLI's: no link, the command to copy.
    expect(within(rows[2]!).queryByRole('button', { name: /Documents/ })).toBeNull();
    expect(within(rows[2]!).getByRole('button', { name: 'Copy command' })).toBeTruthy();
  });

  it('with another specification’s files too, summarises both and leads each group on its own', async () => {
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

    expect(
      await within(dialog).findByText(
        'SSO sign-in cannot close yet: files in its checkout are not committed.',
      ),
    ).toBeTruthy();
    expect(within(dialog).queryByText(/another specification has uncommitted changes/)).toBeNull();
    const group = within(dialog).getByRole('region', { name: 'passkeys · 2' });
    expect(
      within(group).getByText(/Commit them with Git, or finish the step in progress/),
    ).toBeTruthy();
    expect(
      within(dialog).getByRole('region', { name: 'Agent work whose commit failed · 7' }),
    ).toBeTruthy();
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

    expect(
      await within(dialog).findByText(/An agent finished its work, but its commit failed/),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry commit of Implementation' }));

    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Check again' })).toBeTruthy();
  });
});

describe('CloseSpecificationDialog', () => {
  it('names uncommitted files before any press, then checks again to ready', async () => {
    const closePreview = vi
      .fn<WorkflowExecutionApi['closePreview']>()
      .mockRejectedValueOnce(dirtyPreview())
      .mockResolvedValue(planned());
    const dialog = renderDialog({ closePreview });

    expect(
      await within(dialog).findByText('There are uncommitted changes. Commit or discard them.'),
    ).toBeTruthy();
    expect(within(dialog).queryByText('scratch-notes.txt')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Show files' }));
    expect(within(dialog).getByText('scratch-notes.txt')).toBeTruthy();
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
    const warning = 'Files you did not select will be deleted.';
    const submit = () =>
      fireEvent.click(within(dialog).getByRole('button', { name: 'Close specification' }));

    const seed = await within(dialog).findByRole('checkbox', { name: 'tools/local-seed.json' });
    expect(seed.getAttribute('aria-checked')).toBe('true');
    expect(within(dialog).queryByText(warning)).toBeNull();
    fireEvent.click(seed);
    expect(within(dialog).getByText(warning)).toBeTruthy();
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
    expect(within(dialog).queryByText(warning)).toBeNull();
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Keep the worktree' }));
    submit();
    await waitFor(() =>
      expect(close).toHaveBeenLastCalledWith(SPEC, {
        operationId: 'op-1',
        files: { worktree: 'keep' },
      }),
    );
  });

  it('is closed while its worktree is still on disk, and removes it on Try again', async () => {
    const inUse = pendingClose({ reason: 'files-in-use' });
    const asks = pendingClose({ reason: 'files-need-decision', files: askingWorktree });
    const resumeClose = vi
      .fn<WorkflowExecutionApi['resumeClose']>()
      .mockResolvedValueOnce(inUse)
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

    expect(
      await within(dialog).findByRole('heading', { name: 'Closed. The worktree is still on disk' }),
    ).toBeTruthy();
    expect(onClosed).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Try again' }));
    expect(await within(dialog).findByText(/Another program is still using it/)).toBeTruthy();
    expect(resumeClose).toHaveBeenLastCalledWith(SPEC, inUse, undefined);

    // The program is gone, and a file appeared meanwhile.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Try again' }));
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

    expect((await within(dialog).findByRole('alert')).textContent).toContain('Not closed');
    expect(within(dialog).queryByRole('button', { name: 'Close specification' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Check again' }));

    expect(await within(dialog).findByRole('button', { name: 'Close specification' })).toBeTruthy();
    expect(within(dialog).queryByRole('alert')).toBeNull();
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

    expect(
      await within(dialog).findByText(
        'Close deletes the discarded work of 1 agent attempt for good: t-04: Implementation attempt 2 (3 files).',
      ),
    ).toBeTruthy();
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

    expect((await within(dialog).findByRole('alert')).textContent).toContain(
      "The agents' discarded work of this specification cannot be read",
    );
    expect(within(dialog).queryByRole('button', { name: 'Close specification' })).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Check again' })).toBeTruthy();
  });

  it('says what it merges, or why it merges nothing', async () => {
    const effect = async (merge: CloseMerge) => {
      const dialog = renderDialog({ closePreview: vi.fn(() => Promise.resolve(planned(merge))) });
      await within(dialog).findByRole('button', { name: 'Close specification' });
      const text = dialog.querySelector('[data-close-fact="circle-check"]')?.textContent;
      cleanup();

      return text;
    };

    expect(await effect(integrates)).toBe(
      'Merges the branch into release/2026.11 and archives the Specification.',
    );
    expect(await effect({ ...integrates, contentOnTarget: true })).toBe(
      'The branch is already in release/2026.11. The Specification goes to the archive.',
    );
    expect(await effect({ ...integrates, commitsAhead: 0 })).toBe(
      'Archives the Specification on release/2026.11.',
    );
    expect(await effect({ status: 'not-integrated', reason: 'git-off', checkout: 'primary' })).toBe(
      'Archives the Specification without a commit.',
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

    expect(
      await within(dialog).findByRole('heading', { name: 'Archived. The branch is not merged' }),
    ).toBeTruthy();
    expect(
      within(dialog).getByText('Conflicts with release/2026.11. Update the branch.'),
    ).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Merge the branch' })).toBeNull();

    // Checked again, it still conflicts: the same way on.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Check again' }));
    expect(await within(dialog).findByText('The branch cannot be merged yet.')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Update branch' }));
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

    fireEvent.click(await within(dialog).findByRole('button', { name: 'Open repository' }));
    // The update that runs is the answer to the conflict: it is not asked for again.
    expect(within(dialog).queryByText(/Update the branch/)).toBeNull();
    expect(onOpenRepository).toHaveBeenCalledWith(false);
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
    expect(await within(dialog).findByText('Recorded as not delivered.')).toBeTruthy();
    expect(within(dialog).getByRole('region', { name: 'Cancelled, not delivered' })).toBeTruthy();
    expect(within(dialog).getByText('ux.md, backend.md, research.md, +1 more')).toBeTruthy();
    cleanup();

    const none = renderDialog({
      closePreview: vi.fn(() => Promise.resolve(planned())),
      documents: [doc('overview', 'authored')],
    });
    await within(none).findByRole('button', { name: 'Close specification' });
    expect(within(none).queryByText('Documents with initial content only')).toBeNull();
    expect(within(none).queryByText('Cancelled, not delivered')).toBeNull();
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

  it('presents files of another specification as a hold, with its name as a link', async () => {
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

    expect(
      await within(dialog).findByText(
        'SSO sign-in cannot close yet: another specification has uncommitted changes in this checkout.',
      ),
    ).toBeTruthy();
    expect(within(dialog).queryByRole('alert')).toBeNull();
    // Check again is the primary action, Dismiss secondary.
    expect(within(dialog).getByRole('button', { name: 'Check again' })).toBeTruthy();
    // This specification is named, not linked.
    expect(within(dialog).queryByRole('button', { name: /sso/ })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'passkeys' }));
    expect(onOpenSpecification).toHaveBeenCalledWith(OTHER);
  });
});
