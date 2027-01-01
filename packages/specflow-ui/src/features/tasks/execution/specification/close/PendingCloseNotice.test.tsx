// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { CloseResult } from '@nevo/specflow-contracts/specs';
import { stubLayoutApis } from '../../../../../../test-support/app/stubLayoutApis';
import { TestServicesRouterContext } from '../../../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../../../app/queryClient';
import { runtimeKeys } from '../../../../../app/useRuntimeMode';
import { createSpecFlowI18n, LocalizationProvider } from '../../../../../i18n';
import { createSpecFlowAppServices } from '../../../../../services';
import { fakeBranchRemoteApi } from '../../../../git/remote/remote.stories-support';
import { remoteOf } from '../../../../git/repository/reads.stories-support';
import { refusal } from '../../../authoring/authoring.test-support';
import { beforeClosing, closings } from '../../../../git/next-action/closing.stories-support';
import type { WorkflowExecutionApi } from '../../api';
import { SPEC } from '../../projections.stories-support';
import { interruptedClose, notMergedClose, pendingClose } from './close.stories-support';
import type { SpecificationSession } from './AgentWorking';
import { closeKeys } from './closeQueries';
import { PendingCloseNotice } from './PendingCloseNotice';

afterEach(cleanup);

/** Anything that announces its content. */
const LIVE = '[role="status"], [role="alert"], [aria-live]';
const never = () => new Promise<never>(() => undefined);
const closeWorktree = vi.fn(never);

const mergedPreview: WorkflowExecutionApi['worktreeClosePreview'] = () =>
  Promise.resolve({
    operationId: 'op-2',
    merge: {
      status: 'integrates',
      sourceBranch: 'nevo-1/sso',
      targetBranch: 'main',
      commitsAhead: 0,
    },
  });

function renderNotice(
  operation: CloseResult,
  resumeClose: WorkflowExecutionApi['resumeClose'],
  worktreeClosePreview = mergedPreview,
  inRequests = false,
  mayViewProject = false,
) {
  stubLayoutApis();
  const history = createMemoryHistory({ initialEntries: ['/'] });
  const defaults = createSpecFlowAppServices();
  const services = createSpecFlowAppServices({
    workflowExecutionApi: {
      ...defaults.workflowExecutionApi,
      pendingClose: () => Promise.resolve({ operation }),
      resumeClose,
      worktreeClosePreview,
      closeWorktree,
    },
    projectRepositoryApi: {
      ...defaults.projectRepositoryApi,
      access: () => Promise.resolve({ view: mayViewProject, 'view-worktree': false, fetch: false }),
    },
    ...(inRequests ? { branchRemoteApi: fakeBranchRemoteApi(remoteOf()) } : {}),
  });
  const queryClient = createSpecFlowQueryClient();
  queryClient.setQueryData(runtimeKeys.info, { dataMode: 'project' });
  const ui = (sessions: readonly SpecificationSession[]) => (
    <QueryClientProvider client={queryClient}>
      <TestServicesRouterContext services={services} history={history}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <PendingCloseNotice
            specId={SPEC}
            specTitle="SSO sign-in"
            integrationBranch="main"
            sessions={sessions}
            {...(inRequests ? { onOpenRepository: vi.fn() } : {})}
          />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
  const { rerender } = render(ui([]));

  return {
    history,
    client: queryClient,
    readSessions: (sessions: readonly SpecificationSession[]) => rerender(ui(sessions)),
  };
}

it.each(['in-progress', 'recovery-required'] as const)(
  'finishes a Close that stopped on its way (%s), and says what is in the way',
  async (status) => {
    const stopped = { ...interruptedClose, status };
    const held = refusal('CLOSE_CONFLICT', 409);
    Object.assign((held.cause as { data: object }).data, {
      reason: 'held-by-operation',
      heldBy: { kind: 'close', operationId: 'op-2' },
    });
    const resumeClose = vi
      .fn<WorkflowExecutionApi['resumeClose']>()
      .mockRejectedValueOnce(held)
      .mockImplementation(never);
    renderNotice(stopped, resumeClose);

    expect(await screen.findByRole('heading', { name: 'Closing was interrupted' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Finish closing' }));
    expect(
      await screen.findByText("Another Specification's Close is not finished. Finish it first."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Finish closing' }));
    await waitFor(() => expect(resumeClose).toHaveBeenCalledTimes(2));
    expect(resumeClose).toHaveBeenLastCalledWith(SPEC, stopped, undefined);
  },
);

const inUse = pendingClose({ reason: 'files-in-use' });

it.each<[string, CloseResult, string, string]>([
  [
    'waits for its merge',
    { ...interruptedClose, mergeState: 'pending' },
    'The branch is waiting to be merged',
    'Finish closing',
  ],
  [
    'waits for its merge after the archive',
    { ...notMergedClose, mergeState: 'pending' },
    'The branch is waiting to be merged',
    'Finish closing',
  ],
  [
    'is merged, and the Close stopped after it',
    { ...interruptedClose, mergeState: 'done' },
    'Only the worktree is left to remove',
    'Remove the worktree',
  ],
  [
    'is merged, and recovery finishes it',
    { ...interruptedClose, status: 'recovery-required', mergeState: 'done' },
    'Only the worktree is left to remove',
    'Remove the worktree',
  ],
  [
    'is closed but for its worktree',
    pendingClose({ reason: 'interrupted' }),
    'Only the worktree is left to remove',
    'Remove the worktree',
  ],
  ['is held by a program', inUse, 'Another program is using the worktree', 'Try removing again'],
])('says what is left of a Close that %s', async (_name, operation, title, action) => {
  renderNotice(operation, vi.fn());

  expect(await screen.findByRole('heading', { name: title })).toBeTruthy();
  expect(screen.getByRole('button', { name: action })).toBeTruthy();
});

it('removes the worktree of a merged archive with a new Close, never by resuming the old one', async () => {
  const resumeClose = vi.fn();
  renderNotice({ ...notMergedClose, mergeState: 'done' }, resumeClose);

  expect(
    await screen.findByRole('heading', { name: 'Only the worktree is left to remove' }),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Remove the worktree' }));

  // The preview merges nothing: the target has the branch.
  expect(await screen.findByText('Ready to remove')).toBeTruthy();
  expect(await screen.findByText('The branch is already in', { exact: false })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Remove the worktree' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Remove the worktree' }));
  expect(await screen.findByRole('button', { name: 'Removing…' })).toBeTruthy();
  await waitFor(() => expect(closeWorktree).toHaveBeenCalledWith(SPEC, { operationId: 'op-2' }));
  expect(resumeClose).not.toHaveBeenCalled();
});

it('never says that a merged branch was not merged', async () => {
  closeWorktree.mockImplementationOnce(() => Promise.reject(refusal('CLOSE_CONFLICT', 409)));
  const preview = vi.fn(mergedPreview).mockRejectedValueOnce(refusal('GIT_OPERATION_FAILED', 503));
  renderNotice({ ...notMergedClose, mergeState: 'done' }, vi.fn(), preview);
  fireEvent.click(await screen.findByRole('button', { name: 'Remove the worktree' }));

  expect(await screen.findByText('Could not check whether it can close')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Remove the worktree' }));

  expect(await screen.findByText('The worktree was not removed')).toBeTruthy();
  expect(screen.queryByText('Not merged')).toBeNull();
});

it('drops the note about an agent once the Overview shows that it ended', async () => {
  const working = refusal('CLOSE_BLOCKED', 409);
  Object.assign((working.cause as { data: object }).data, {
    reason: 'agent-working',
    blockers: [{ kind: 'session-turn-running', subjectIds: ['session-1'], message: '' }],
  });
  const { readSessions } = renderNotice(inUse, () => Promise.reject(working));
  const session = (navigationStatus: 'active' | 'quiet') => [
    { id: 'session-1', title: 'Implementation of sign-in', navigationStatus },
  ];
  fireEvent.click(await screen.findByRole('button', { name: 'Try removing again' }));
  expect(await screen.findByText(/An agent is still working/)).toBeTruthy();

  // Read before the refusal, it may still show the Session at rest: the note stays.
  readSessions(session('quiet'));
  expect(screen.getByText(/An agent is still working/)).toBeTruthy();
  readSessions(session('active'));
  expect(screen.getByRole('button', { name: 'Implementation of sign-in' })).toBeTruthy();
  readSessions(session('quiet'));
  await waitFor(() => expect(screen.queryByText(/An agent is still working/)).toBeNull());
  expect(screen.getByRole('button', { name: 'Try removing again' })).toBeTruthy();
});

it.each([
  [
    'the commit of a merge that is not finished',
    { unfinishedMerge: { branch: 'main', commit: '9f3c2a1b7d4e5f60718293a4b5c6d7e8f9012345' } },
    'The merge is not finished',
    /9f3c2a1/,
    'Copy commit id',
    'Try again',
  ],
  [
    'the command that inspects the Close',
    {},
    'The branch is waiting to be merged',
    /specs close-inspect/,
    'Copy command',
    'Finish closing',
  ],
])('keeps %s behind What to do', async (_name, details, title, what, copy, action) => {
  const stopped = refusal('CLOSE_RECOVERY_REQUIRED', 503);
  Object.assign((stopped.cause as { data: object }).data, { reason: 'recovery', ...details });
  renderNotice({ ...interruptedClose, mergeState: 'pending' }, () => Promise.reject(stopped));
  fireEvent.click(await screen.findByRole('button', { name: 'Finish closing' }));

  const toggle = await screen.findByRole('button', { name: 'What to do', expanded: false });
  // Only the message is announced, not what the person opens.
  const announced = screen.getByRole('heading', { name: title }).closest('[role="status"]')!;
  expect(announced).not.toBeNull();
  expect(toggle.closest(LIVE)).toBeNull();
  expect(screen.getByRole('heading', { name: title })).toBeTruthy();
  expect(screen.getByRole('button', { name: action })).toBeTruthy();
  expect(screen.queryByText(what)).toBeNull();
  expect(screen.queryByRole('button', { name: copy })).toBeNull();

  const message = announced.textContent;
  fireEvent.click(toggle);
  expect(screen.getByText(what).closest(LIVE)).toBeNull();
  expect(announced.textContent).toBe(message);
  expect(screen.getByRole('button', { name: copy })).toBeTruthy();
});

const throughRequest = (closing: CloseResult['closing']): CloseResult => ({
  operationId: closings.worktree().operationId,
  specId: SPEC,
  kind: 'specification-close',
  status:
    closing?.closedAt === undefined
      ? 'in-progress'
      : closing.step === 'worktree'
        ? 'cleanup-pending'
        : 'main-pending',
  ...(closing?.step === 'worktree'
    ? { cleanup: { reason: closing.cleanup ?? 'interrupted', worktree: 'nevo-1' } }
    : {}),
  ...(closing ? { closing } : {}),
});

it('says that it is closed while the local branch waits for the person, and tries again', async () => {
  const operation = throughRequest(closings['main-behind']());
  const resumeClose = vi.fn<WorkflowExecutionApi['resumeClose']>(never);
  renderNotice(operation, resumeClose);

  expect((await screen.findByRole('heading')).textContent?.replaceAll('\u00a0', ' ')).toBe(
    'The local copy of main has 2 unpushed commits',
  );
  expect(
    screen.getByText('Move them to another branch. The Specification is closed.'),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
  await waitFor(() => expect(resumeClose).toHaveBeenCalledWith(SPEC, operation, undefined));
  // Nobody who may not see the Repository of the project is sent there.
  expect(screen.queryByRole('button', { name: 'Open Repository' })).toBeNull();
});

it('leads to the Repository of the project, where the commits of the local branch are moved', async () => {
  const { history } = renderNotice(
    throughRequest(closings['main-behind']()),
    vi.fn(),
    mergedPreview,
    false,
    true,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Open Repository' }));

  await waitFor(() => expect(history.location.pathname).toBe('/repository'));
  expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy();
});

it('says nothing of a Close that is not closed yet and goes on by itself', async () => {
  renderNotice(throughRequest(closings['ci-running']()), vi.fn());

  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(screen.queryByRole('heading')).toBeNull();
});

it('says that SpecFlow removes the worktree, without a button', async () => {
  renderNotice(throughRequest(closings.worktree()), vi.fn());

  const heading = await screen.findByRole('heading', { name: 'Removing the worktree' });
  const band = heading.closest('[data-close-pending]')!;
  expect(band.querySelector('.animate-spin')).toBeTruthy();
  expect(band.querySelector('.text-status-attention, .border-status-attention')).toBeNull();
  expect(band.className).not.toContain('border-status-attention');
  expect(screen.queryByRole('button')).toBeNull();
});

it('offers to remove the worktree when the removal was cut off', async () => {
  renderNotice(throughRequest({ ...closings.worktree(), cleanup: 'interrupted' }), vi.fn());

  expect(
    await screen.findByRole('heading', { name: 'Only the worktree is left to remove' }),
  ).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Remove the worktree' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Keep the worktree' })).toBeTruthy();
});

it('asks about the worktree once SpecFlow could not remove it, and keeps the band until the answer', async () => {
  const answer = Promise.withResolvers<CloseResult>();
  const operation = throughRequest(closings['worktree-in-use']());
  const { client } = renderNotice(operation, () => answer.promise);

  expect(
    await screen.findByRole('heading', { name: 'Another program is using the worktree' }),
  ).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Keep the worktree' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Try removing again' }));
  expect(await screen.findByRole('button', { name: 'Removing…' })).toBeTruthy();
  // The page reads it while the request runs: nothing stops the removal then.
  act(() => {
    client.setQueryData(closeKeys.pending(SPEC), {
      operation: throughRequest(closings.worktree()),
    });
  });
  expect(screen.getByRole('button', { name: 'Removing…' })).toBeTruthy();
});

it('says that an error stopped the removal', async () => {
  renderNotice(throughRequest({ ...closings.worktree(), failedAt: beforeClosing(1) }), vi.fn());

  expect(await screen.findByRole('button', { name: 'Check again' })).toBeTruthy();
});

it('leads an archive that is not merged to its branch where pull requests merge it', async () => {
  const resumeClose = vi.fn();
  renderNotice(notMergedClose, resumeClose, mergedPreview, true);

  expect(await screen.findByRole('button', { name: 'Open branch' })).toBeTruthy();
  expect(resumeClose).not.toHaveBeenCalled();
});
