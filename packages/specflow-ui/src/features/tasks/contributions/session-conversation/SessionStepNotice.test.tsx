// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  AppShell,
  AppWorkspace,
  AppWorkspaceProvider,
  WorkspaceHeader,
  useSecondaryNavigation,
} from '@nevo/ui';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AgentOption,
  AgentStepExecutionResult,
  ResultAnswer,
  WorkflowActionProjection,
} from '@nevo/specflow-contracts/workflow';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { createSpecFlowAppServices } from '../../../../services';
import { NotificationProvider } from '../../../../shared/notifications/notifications';
import { storyCommitChangesApi } from '../../../git/changes/ChangesViewer.stories-support';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { stubLayoutApis } from '../../../../../test-support/app/stubLayoutApis';
import { installWorkspaceWidth } from '../../../../test-support/workspaceWidth.test-support';
import { pushedLocations } from '../../../../../test-support/app/pushedLocations';
import { fakeTaskAuthoringApi } from '../../authoring/authoring.test-support';
import { taskAuthoringKeys } from '../../authoring/queries';
import type { WorkflowExecutionApi } from '../../execution/api';
import { SPEC, TASK } from '../../execution/projections.stories-support';
import { refusal } from '../../execution/ProjectWorkflowExecution.stories-support';
import {
  ATTEMPT_ID,
  agentActor,
  agentAttemptProjection,
  finishedAttemptProjection,
  type AttemptCase,
} from '../../execution/agent/agentAttempt.stories-support';
import { SESSION_ID, agentOptions } from '../../execution/agent/agentStart.stories-support';
import { POLL_MS } from '../../execution/agent/usePolling';
import { managedProviders } from '../../../sessions/start/catalogue/providerDescriptors.stories-support';
import {
  RESULT_ARTIFACTS,
  resultAttemptHistory,
  resultDocumentApi,
  resultTask,
} from './resultPreview.stories-support';
import type { AgentTaskChange, SessionStepAttempt } from '@nevo/specflow-contracts/sessions';
import type { SessionWorkflowNoticeContext } from '../../../sessions';
import { SessionStepHistoryEntry, SessionStepNotice } from './SessionStepNotice';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  // Back to jsdom's own visibility (the document's prototype says `visible`).
  Reflect.deleteProperty(document, 'visibilityState');
});

/** Long enough for any poll: five minutes. */
const LONG_MS = 5 * 60_000;

/** The tab hides or becomes visible again, as the browser says it (`visibilitychange`). */
function tabBecomes(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  act(() => {
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  });
}

/** The owner comes back to the tab: it becomes visible and its window takes the focus, together. */
function ownerComesBack() {
  tabBecomes('visible');
  act(() => {
    window.dispatchEvent(new Event('focus'));
  });
}

/** Lets every pending read settle. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

const never = () => new Promise<never>(() => undefined);
/** The Runtime's answer to a Continue that went through, in `sessionId`. */
const continued = (sessionId: string) => ({
  kind: 'continued' as const,
  subject: { kind: 'task' as const, specId: SPEC, taskId: TASK },
  attemptId: ATTEMPT_ID,
  step: 'implement',
  attempt: 2,
  sessionId,
  turnId: 't2',
  session: 'reuse' as const,
});
/** A Continue the start refused: a file changed since the agent stopped. */
const baselineRefusal = () =>
  refusal('WORKFLOW_AGENT_UNAVAILABLE', {
    details: {
      agent: { kind: 'unavailable', reason: 'baseline-changed', paths: ['a.md'], count: 1 },
    },
  });

/** Lists the Secondary tabs the workspace holds, so a test can count them. */
function TabProbe() {
  const { tabs } = useSecondaryNavigation();

  return (
    <output data-testid="tabs" data-active={tabs.activeTabId ?? ''}>
      {tabs.tabs.map((tab) => tab.title).join('|')}
    </output>
  );
}

/** The Git state of a checkout with an unfinished operation, as the Engine answers it. */
function gitDuring({
  kind,
  forAll,
}: {
  readonly kind: 'merge' | 'rebase';
  readonly forAll?: boolean;
}) {
  const held = 'git-operation-in-progress' as const;

  return {
    git: 'on' as const,
    canCommit: true,
    canViewWorktree: true,
    branch: 'feature/sso',
    revision: 'r1',
    files: [],
    attempts: [],
    operation: { kind, startedBy: 'git' as const },
    waits: { runWithAgent: held, commit: held, close: held, ...(forAll ? { confirm: held } : {}) },
  };
}

function renderNotice(
  projection: WorkflowActionProjection,
  options: {
    readonly startAgentExecution?: WorkflowExecutionApi['startAgentExecution'];
    /** The Session shown (the attempt's own by default). */
    readonly sessionId?: string;
    readonly runningTurnId?: string;
    readonly collection?: 'current' | 'archive';
    readonly messageContinuesAttempt?: boolean;
    readonly composerBusy?: boolean;
    readonly composerBusyReason?:
      'sending' | 'pending-message' | 'pending-unreadable' | 'unknown-turn';
    readonly canManage?: boolean;
    readonly checkAgentExecution?: WorkflowExecutionApi['checkAgentExecution'];
    readonly confirmResult?: WorkflowExecutionApi['confirmResult'];
    readonly rejectResult?: WorkflowExecutionApi['rejectResult'];
    readonly withdrawAnswer?: WorkflowExecutionApi['withdrawAnswer'];
    /** The workspace's width: 1400 splits (the preview is a tab), 600 stacks (a screen). */
    readonly width?: number;
    readonly history?: WorkflowExecutionApi['history'];
    /** The Session's step attempts (`stepAttempts`): by default Implementation 2, ended here. */
    readonly attempts?: readonly SessionStepAttempt[];
    /** The project Runtime, which offers the Changes viewer (the demo's by default). */
    readonly projectRuntime?: boolean;
    /** The step's projection is never answered (it is still being read). */
    readonly projectionPending?: boolean;
    readonly taskChanges?: SessionWorkflowNoticeContext['taskChanges'];
    /** The Composer's last message was refused with this. */
    readonly messageRefusal?: SessionWorkflowNoticeContext['messageRefusal'];
    /** The checkout has this unfinished Git operation; with `forAll` SpecFlow commits by itself. */
    readonly gitOperation?: { readonly kind: 'merge' | 'rebase'; readonly forAll?: boolean };
  } = {},
) {
  const attempts = options.attempts ?? [sessionAttempt()];
  const refreshAttempts = vi.fn();
  stubLayoutApis();
  installWorkspaceWidth(options.width ?? 1400);
  const startAgentExecution = options.startAgentExecution ?? vi.fn(never);
  const taskActions = vi.fn(() =>
    options.projectionPending ? never() : Promise.resolve(projection),
  );
  const release = vi.fn();
  const holdComposer = vi.fn(() => release);
  const unblock = vi.fn();
  const blockComposer = vi.fn((_reason: string) => unblock);
  const answered = vi.fn();
  const expectAnswer = vi.fn(() => answered);
  const dismissMessageRefusal = vi.fn();
  const defaults = createSpecFlowAppServices();
  // A result waiting for the owner: its committed attempt and its Task's documents (the preview).
  const confirming = projection.position.kind === 'awaiting-confirmation';
  const services = createSpecFlowAppServices({
    taskAuthoringApi: fakeTaskAuthoringApi({ taskActions }),
    ...(options.gitOperation
      ? {
          checkoutGitApi: {
            ...defaults.checkoutGitApi,
            state: () => Promise.resolve(gitDuring(options.gitOperation!)),
          },
        }
      : {}),
    ...(options.projectRuntime
      ? {
          runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode: 'project' as const }) },
          commitChangesApi: storyCommitChangesApi({ delayMs: 0 }),
        }
      : {}),
    ...(confirming
      ? {
          taskApi: { ...defaults.taskApi, getTask: () => Promise.resolve(resultTask()) },
          documentApi: resultDocumentApi,
        }
      : {}),
    managedSessionsApi: {
      ...defaults.managedSessionsApi,
      providers: () => Promise.resolve({ items: managedProviders }),
    },
    workflowExecutionApi: {
      ...defaults.workflowExecutionApi,
      startAgentExecution,
      ...(options.checkAgentExecution ? { checkAgentExecution: options.checkAgentExecution } : {}),
      ...(options.confirmResult ? { confirmResult: options.confirmResult } : {}),
      ...(options.rejectResult ? { rejectResult: options.rejectResult } : {}),
      ...(options.withdrawAnswer ? { withdrawAnswer: options.withdrawAnswer } : {}),
      history:
        options.history ??
        (confirming ? () => Promise.resolve(resultAttemptHistory()) : historyOf(implementDone())),
    },
  });
  const { history, pushed } = pushedLocations();
  const client = createSpecFlowQueryClient();
  const context = (runningTurnId: string | undefined) => ({
    sessionId: options.sessionId ?? SESSION_ID,
    specId: SPEC,
    collection: options.collection ?? ('current' as const),
    step: { stepId: 'implement', title: 'Implementation', attempt: 2, taskId: TASK },
    attempts,
    refreshAttempts,
    ...(options.taskChanges ? { taskChanges: options.taskChanges } : {}),
    ...(runningTurnId ? { runningTurnId } : {}),
    messageContinuesAttempt: options.messageContinuesAttempt ?? true,
    composerBusy: options.composerBusy ?? false,
    ...(options.composerBusyReason ? { composerBusyReason: options.composerBusyReason } : {}),
    canManage: options.canManage ?? true,
    holdComposer,
    blockComposer,
    expectAnswer,
    ...(options.messageRefusal ? { messageRefusal: options.messageRefusal } : {}),
    dismissMessageRefusal,
  });
  const tree = (runningTurnId: string | undefined) => (
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services} history={history}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <NotificationProvider>
            <AppShell navigation={<div>Navigation</div>}>
              <AppWorkspaceProvider>
                <AppWorkspace split="dynamic">
                  <AppWorkspace.Primary header={<WorkspaceHeader title="Session" />}>
                    <TabProbe />
                    <div data-testid="notice">
                      {/* The transcript's entries at the end of each finishing Turn, then the
                        notice above the Composer, as the Session places them. */}
                      {attempts.flatMap((item) =>
                        item.finishedTurnId === undefined
                          ? []
                          : [
                              <div key={item.attemptId} data-testid="history">
                                <SessionStepHistoryEntry
                                  {...context(runningTurnId)}
                                  attemptId={item.attemptId}
                                />
                              </div>,
                            ],
                      )}
                      <div data-testid="composer">
                        <SessionStepNotice {...context(runningTurnId)} />
                      </div>
                    </div>
                  </AppWorkspace.Primary>
                </AppWorkspace>
              </AppWorkspaceProvider>
            </AppShell>
          </NotificationProvider>
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
  const rendered = render(tree(options.runningTurnId));

  return {
    ...rendered,
    /** The notice alone, without the workspace around it. */
    container: rendered.getByTestId('notice'),
    /** A Turn starts (an id) or ends (`undefined`) in the Session. */
    turn: (runningTurnId: string | undefined) => rendered.rerender(tree(runningTurnId)),
    pushed,
    client,
    taskActions,
    holdComposer,
    release,
    blockComposer,
    unblock,
    expectAnswer,
    dismissMessageRefusal,
    answered,
    refreshAttempts,
    /** The notice above the Composer alone. */
    composer: () => rendered.getByTestId('composer'),
    /** The transcript's entries alone. */
    history: () => rendered.queryAllByTestId('history'),
    /** The Task's projection has been read and rendered. */
    read: () =>
      waitFor(() =>
        expect(client.getQueryState(taskAuthoringKeys.taskActions(SPEC, TASK))?.status).toBe(
          'success',
        ),
      ),
  };
}

const attempt = (c: AttemptCase) => agentAttemptProjection(c);

type HistoryItem = Awaited<ReturnType<WorkflowExecutionApi['history']>>['items'][number];
type AttemptRecord = Extract<HistoryItem, { kind: 'attempt' }>;

/** The subject's workflow history of `items`, newest first as the Runtime answers it. */
const historyOf =
  (...items: readonly HistoryItem[]): WorkflowExecutionApi['history'] =>
  () =>
    Promise.resolve({
      subject: { kind: 'task' as const, specId: SPEC, taskId: TASK },
      items: [...items].sort((a, b) => b.sequence - a.sequence),
    });

/** An attempt still open in the history: `step`#`attempt`, by `actor` (this Session's agent). */
function openRecord(record: Partial<AttemptRecord> & { readonly sequence: number }): AttemptRecord {
  return {
    kind: 'attempt',
    step: 'implement',
    stepTitle: 'Implementation',
    attempt: 2,
    startedAt: '2026-11-14T08:00:00Z',
    actor: agentActor,
    ...record,
  };
}

/** An attempt that performed `transition` (`label`) to `to`: a step, or the end of the workflow. */
function handedRecord(
  record: Partial<AttemptRecord> & { readonly sequence: number },
  transition: { readonly id: string; readonly label: string; readonly to: string },
): AttemptRecord {
  return {
    ...openRecord(record),
    endedAt: '2026-11-14T09:00:00Z',
    outcome: { kind: 'transition', transition: transition.id, artifacts: [] },
    transitionLabel: transition.label,
    transitionTarget:
      transition.to === 'completed'
        ? { kind: 'terminal', outcome: 'completed' }
        : {
            kind: 'step',
            step: transition.to,
            stepTitle: transition.to === 'review' ? 'Review' : 'Implementation',
          },
  };
}

/** This Session's Implementation 2: Done, handed off to Review (the history's second record). */
const implementDone = () =>
  handedRecord({ sequence: 2 }, { id: 'done', label: 'Done', to: 'review' });

/** One step attempt of the Session: by default Implementation 2, ended in Turn `turn-2`. */
function sessionAttempt(overrides: Partial<SessionStepAttempt> = {}): SessionStepAttempt {
  return {
    attemptId: ATTEMPT_ID,
    stepId: 'implement',
    stepTitle: 'Implementation',
    attempt: 2,
    taskId: TASK,
    finishedTurnId: 'turn-2',
    ...overrides,
  };
}

/** The change of its Task the agent asked for, in `state`. */
const asked = (
  state: AgentTaskChange['state'],
  facts: Partial<AgentTaskChange> = {},
): NonNullable<SessionWorkflowNoticeContext['taskChanges']> => ({
  attemptId: ATTEMPT_ID,
  changes: [
    {
      proposalId: 'p-1',
      taskId: TASK,
      reason: 'The design says 410.',
      proposedAt: '2026-11-14T08:30:00Z',
      state,
      ...facts,
    },
  ],
  canAnswer: true,
});

const resume = () => screen.queryByRole('button', { name: 'Resume agent' });

/** Opens the ⋯ of the notice above the Composer, on its summary row. */
function openNoticeMenu() {
  fireEvent.keyDown(screen.getByRole('button', { name: 'More actions' }), { key: 'Enter' });
}

/** The innermost element whose whole text, across its child elements, is `text`. */
const wholeText = (text: string) => (_content: string, element: Element | null) =>
  element?.textContent === text &&
  Array.from(element.children).every((child) => child.textContent !== text);

/** Opens a hand-off record's ⋯ menu: its items' names. */
function recordMenu(entry: HTMLElement): string[] {
  fireEvent.keyDown(within(entry).getByRole('button', { name: 'More actions' }), { key: 'Enter' });

  return screen.getAllByRole('menuitem').map((item) => item.textContent ?? '');
}

describe('the Session of a step whose agent ended its Turn without a result', () => {
  const WAITS = 'The step is not finished yet. The agent is waiting for your answer.';

  it('says once that the step goes on and the agent waits, and asks for the answer in the Composer', async () => {
    const { container, expectAnswer, answered, turn } = renderNotice(attempt('no-result'));

    const note = await screen.findByText(WAITS);
    expect(container.querySelector('[data-step-notice="answer"]')?.textContent).toBe(WAITS);
    // Nothing went wrong and no button competes with the answer.
    expect(note.closest('p')?.querySelector('.text-status-attention')).toBeNull();
    expect(resume()).toBeNull();
    expect(screen.queryByText('Ended without a result.')).toBeNull();
    expect(expectAnswer).toHaveBeenCalledOnce();

    // The answer continues the attempt: the Composer goes back to its own words.
    turn('t3');
    expect(answered).toHaveBeenCalledOnce();
  });

  it('keeps resuming without an answer, Switch agent… and the routes in its ⋯', async () => {
    const start = vi.fn(() => Promise.resolve(continued(SESSION_ID)));
    renderNotice(attempt('no-result'), { startAgentExecution: start });

    await screen.findByText(WAITS);
    openNoticeMenu();
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Resume without an answer',
      'Switch agent…',
      'Open the Specification',
      'Open the Task',
    ]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Resume without an answer' }));
    await waitFor(() =>
      expect(start).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        { requestId: expect.any(String) as string, expected: { step: 'implement', attempt: 2 } },
      ),
    );
  });

  it('stays while the answer is sent, and then resumes nothing beside it', async () => {
    renderNotice(attempt('no-result'), {
      composerBusy: true,
      composerBusyReason: 'sending',
      messageContinuesAttempt: false,
    });

    await screen.findByText('Sending message in the composer…');
    openNoticeMenu();
    const item = screen.getByRole('menuitem', { name: 'Resume without an answer' });
    expect(item.getAttribute('aria-disabled')).toBe('true');
  });

  it('asks nothing of someone who may only view the Session', async () => {
    const { expectAnswer } = renderNotice(attempt('no-result'), {
      canManage: false,
      messageContinuesAttempt: false,
    });

    await screen.findByText('The step is not finished yet. The agent is waiting for an answer.');
    expect(expectAnswer).not.toHaveBeenCalled();
  });

  it('asks for no answer while the agent has not got what the owner wrote: resuming passes it on', async () => {
    const { expectAnswer } = renderNotice(attempt('message-waits'));

    expect(await screen.findByRole('button', { name: 'Resume agent' })).toBeTruthy();
    expect(screen.getByText('Resume the agent to pass on your message.')).toBeTruthy();
    expect(screen.queryByText(WAITS)).toBeNull();
    expect(expectAnswer).not.toHaveBeenCalled();
  });

  it('says why at once when the answer was refused, as for a refused Resume', async () => {
    const { container, expectAnswer, blockComposer, dismissMessageRefusal } = renderNotice(
      attempt('no-result'),
      {
        messageRefusal: {
          kind: 'unavailable',
          reason: 'baseline-changed',
          paths: ['docs/notes.md', 'src/session.ts'],
          count: 2,
        },
      },
    );

    expect(await screen.findByText('2 files changed since it stopped.')).toBeTruthy();
    expect(screen.getByText('Your message was not sent.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Switch agent…' })).toBeTruthy();
    expect(container.querySelector('[data-step-notice="answer"]')).toBeNull();
    expect(expectAnswer).not.toHaveBeenCalled();
    expect(blockComposer).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(dismissMessageRefusal).toHaveBeenCalledOnce());
  });

  it.each([
    'owner-stopped',
    'runtime-interrupted',
    'process-stopped',
    'interrupted',
    'provider-error',
    'failed',
  ] as const)('leaves an agent that ended by %s as it was', async (cause) => {
    const projection = attempt('no-result');
    const { expectAnswer } = renderNotice({
      ...projection,
      agentAttempt: {
        ...projection.agentAttempt!,
        turn: { ...projection.agentAttempt!.turn, end: { cause } },
      },
    });

    expect(await screen.findByRole('button', { name: 'Resume agent' })).toBeTruthy();
    expect(screen.queryByText(WAITS)).toBeNull();
    expect(expectAnswer).not.toHaveBeenCalled();
  });
});

describe('the Session of a step whose agent stopped', () => {
  it('resumes the attempt the owner was shown, and stays in this Session', async () => {
    const start = vi.fn(() => Promise.resolve(continued(SESSION_ID)));
    const { pushed } = renderNotice(attempt('stopped'), { startAgentExecution: start });

    expect(await screen.findByTitle('Implementation · Interrupted')).toBeTruthy();
    expect(screen.getByText('You can also resume with a message.')).toBeTruthy();
    fireEvent.click(resume()!);

    await waitFor(() =>
      expect(start).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        { requestId: expect.any(String) as string, expected: { step: 'implement', attempt: 2 } },
      ),
    );
    await waitFor(() => expect(start).toHaveReturned());
    expect(pushed).toEqual([]);
  });

  it('holds the Composer while Resume agent is sent, and releases it once answered', async () => {
    let answer: (value: ReturnType<typeof continued>) => void = () => undefined;
    const start = vi.fn(() => new Promise<ReturnType<typeof continued>>((r) => (answer = r)));
    const { holdComposer, release } = renderNotice(attempt('stopped'), {
      startAgentExecution: start,
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Resume agent' }));
    await waitFor(() => expect(holdComposer).toHaveBeenCalledOnce());
    expect(release).not.toHaveBeenCalled();
    act(() => answer(continued(SESSION_ID)));

    await waitFor(() => expect(release).toHaveBeenCalledOnce());
  });

  it('waits while the Composer sends its own message to the attempt and explains why', async () => {
    renderNotice(attempt('stopped'), { composerBusy: true, composerBusyReason: 'sending' });

    const button = await screen.findByRole('button', { name: 'Resume agent' });
    expect(button).toHaveProperty('disabled', true);
    // Not the action to take while it waits: no strong primary fill.
    expect(button.className.split(' ')).not.toContain('bg-action-primary');
    expect(screen.getByText('Sending message in the composer…')).toBeTruthy();
  });

  it('explains why Resume waits when a pending message is kept for retry in the Composer', async () => {
    renderNotice(attempt('stopped'), {
      composerBusy: true,
      composerBusyReason: 'pending-message',
      messageContinuesAttempt: false,
    });

    const button = await screen.findByRole('button', { name: 'Resume agent' });
    expect(button).toHaveProperty('disabled', true);
    expect(button.className.split(' ')).not.toContain('bg-action-primary');
    expect(
      screen.getByText(
        'Retry sending or check the Session below before resuming without that message.',
      ),
    ).toBeTruthy();
  });

  it('opens the Session the answer names when it is another one', async () => {
    const start = vi.fn(() => Promise.resolve(continued('s-other')));
    const { pushed } = renderNotice(attempt('stopped'), { startAgentExecution: start });

    fireEvent.click(await screen.findByRole('button', { name: 'Resume agent' }));

    await waitFor(() => expect(pushed).toEqual(['/sessions/s-other?collection=current']));
  });

  it('opens Switch agent… from the notice’s ⋯ over the Session, interrupting the shown attempt', async () => {
    renderNotice(attempt('stopped'));

    await screen.findByRole('button', { name: 'Resume agent' });
    openNoticeMenu();
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Open the Specification',
      'Open the Task',
    ]);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Other ways to run this step' }), {
      button: 0,
      pointerType: 'mouse',
    });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Switch agent…' }));

    expect(
      await screen.findByRole('dialog', {
        name: 'Switch agent',
        description: /Attempt 2 → 3$/,
      }),
    ).toBeTruthy();
  });

  it('offers Retry start when the agent never got its Turn', async () => {
    renderNotice(attempt('session-missing'));

    expect(await screen.findByRole('button', { name: 'Retry start' })).toBeTruthy();
    expect(screen.getByTitle('Implementation · Did not start')).toBeTruthy();
  });

  it('offers no action to a caller who may only view the Session', async () => {
    const { read } = renderNotice(attempt('stopped'), { canManage: false });

    await read();
    expect(await screen.findByTitle('Implementation · Interrupted')).toBeTruthy();
    expect(resume()).toBeNull();
    // The rows and the ways to the subject, nothing that acts on the attempt.
    openNoticeMenu();
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Open the Specification',
      'Open the Task',
    ]);
    expect(screen.queryByText('You can also resume with a message.')).toBeNull();
  });
});

describe('while a Git operation is unfinished', () => {
  it('names it with the way to the Repository instead of resuming the stopped agent', async () => {
    renderNotice(attempt('stopped'), { gitOperation: { kind: 'rebase' } });

    expect(await screen.findByText(/^Rebase in progress/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open repository' })).toBeTruthy();
    expect(resume()).toBeNull();
  });

  it.each([
    ['leaves the next step to a person', false],
    ['starts no next step when SpecFlow commits by itself', true],
  ])('%s', async (_name, forAll) => {
    renderNotice(finished(), { gitOperation: { kind: 'merge', forAll } });

    expect(await screen.findByText(/^Merge in progress/)).toBeTruthy();
    expect(runWithAgent()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Execute manually' }) !== null).toBe(!forAll);
  });

  it.each([
    ['this Session’s commit', finished({ reason: 'attempt-commit-pending' })],
    ['its result’s commit', awaitingAcceptance({ reason: 'attempt-commit-pending' })],
    ['another Task’s commit', heldBy(finished(), { reason: 'attempt-commit-pending' })],
  ])('says that %s waits for it, with no spinner', async (_name, projection) => {
    const { container } = renderNotice(projection, { gitOperation: { kind: 'merge' } });

    expect(
      await screen.findByText('The commit of Implementation waits for the Git operation to end.'),
    ).toBeTruthy();
    expect(screen.getByText(/^Merge in progress/)).toBeTruthy();
    expect(screen.queryByText(/Saving|to be saved/)).toBeNull();
    expect(container.querySelector('.animate-spin')).toBeNull();
  });

  it('takes the place of the decision about a result', async () => {
    renderNotice(awaitingAcceptance(), { gitOperation: { kind: 'merge', forAll: true } });

    expect(await screen.findByText(/^Merge in progress/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^(Confirm|Reject)/ })).toBeNull();
  });
});

describe('Continue refused', () => {
  it('says why in one line, with the full reason behind Blocker details, and no Resume agent', async () => {
    renderNotice(attempt('continue-refused'));

    expect(await screen.findByTitle('Implementation · The agent cannot resume')).toBeTruthy();
    expect(screen.getByText('2 files changed since it stopped.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Blocker details' })).toBeTruthy();
    expect(resume()).toBeNull();
  });

  it('names a proposed suspension once, with what it proposes under it', async () => {
    renderNotice(attempt('suspension-held'));

    expect(await screen.findByTitle('Implementation · Suspension proposed')).toBeTruthy();
    expect(screen.getByText('The Specification needs a change')).toBeTruthy();
    expect(screen.queryByText(/proposes to suspend this step/)).toBeNull();
    expect(
      screen
        .getAllByRole('button', { name: /^(Reject|Confirm and suspend)$/ })
        .map((b) => b.textContent),
    ).toEqual(['Confirm and suspend', 'Reject']);
  });

  it('gives a viewer the reason and the ⋯, with no band for actions', async () => {
    const { composer } = renderNotice(attempt('continue-refused'), { canManage: false });

    expect(await screen.findByTitle('Implementation · The agent cannot resume')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Check again' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Switch agent…' })).toBeNull();
    // Only the row's ⋯ and the details' disclosure: no actions row under the row.
    expect(
      within(composer())
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['', 'Blocker details']);
    const section = composer().querySelector('[data-step-notice="continue"]')!;
    expect(section.querySelector(':scope > .justify-end')).toBeNull();
  });

  it('after a refused resume: Resume agent leads when Switch agent… cannot run', async () => {
    renderNotice(attempt('resume-refused-no-switch'));

    const lead = await screen.findByRole('button', { name: 'Resume agent' });
    expect(lead.className.split(' ')).toContain('bg-action-primary');
    expect(lead.hasAttribute('disabled')).toBe(false);
    expect(screen.queryByRole('button', { name: 'Switch agent…' })).toBeNull();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Other ways to run this step' }), {
      button: 0,
      pointerType: 'mouse',
    });
    const item = await screen.findByRole('menuitem', { name: /Switch agent/ });
    expect(item.getAttribute('aria-disabled')).toBe('true');
  });

  it('after a refused resume: Switch agent… leads, Resume agent stays available in the SplitButton menu with why', async () => {
    const start = vi.fn(() => Promise.resolve(continued(SESSION_ID)));
    renderNotice(attempt('resume-refused'), { startAgentExecution: start });

    const lead = await screen.findByRole('button', { name: 'Switch agent…' });
    expect(lead.className.split(' ')).toContain('bg-action-primary');
    expect(resume()).toBeNull();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Other ways to run this step' }), {
      button: 0,
      pointerType: 'mouse',
    });
    const item = await screen.findByRole('menuitem', { name: /Resume agent/ });
    expect(item.getAttribute('aria-disabled')).not.toBe('true');
    expect(item.textContent).toContain('Provider refused to resume');
    fireEvent.click(item);
    await waitFor(() => expect(start).toHaveBeenCalled());
  });

  it('folds only the files and what resolves it, without repeating the headline', async () => {
    renderNotice(attempt('continue-refused'));

    fireEvent.click(await screen.findByRole('button', { name: 'Blocker details' }));

    expect(await screen.findByText('docs/notes.md')).toBeTruthy();
    expect(screen.getByText(/then resume the agent\./)).toBeTruthy();
    expect(screen.queryByText(/The agent cannot resume:/)).toBeNull();
  });

  it('blocks a message that would resume the agent, saying why in the Composer', async () => {
    const { blockComposer } = renderNotice(attempt('continue-refused'));

    await waitFor(() =>
      expect(blockComposer).toHaveBeenCalledWith('Resume is blocked — see above.'),
    );
  });

  it('when sent: says why, offers no Resume agent, and lets it go after Check again', async () => {
    const start = vi.fn(() => Promise.reject(baselineRefusal()));
    const { pushed, taskActions, blockComposer, unblock } = renderNotice(attempt('stopped'), {
      startAgentExecution: start,
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Resume agent' }));
    expect(await screen.findByText('1 file changed since it stopped.')).toBeTruthy();
    expect(resume()).toBeNull();
    expect(pushed).toEqual([]);
    expect(blockComposer).toHaveBeenCalledOnce();

    const reads = taskActions.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    // Read again; the projection no longer refuses, so Resume agent is back (verified anew by it).
    await waitFor(() => expect(taskActions.mock.calls.length).toBeGreaterThan(reads));
    expect(await screen.findByRole('button', { name: 'Resume agent' })).toBeTruthy();
    expect(screen.queryByText('1 file changed since it stopped.')).toBeNull();
    // The Composer may resume it with a message again.
    expect(unblock).toHaveBeenCalledOnce();
  });

  it('says Check again is reading, and takes no second click meanwhile', async () => {
    const { taskActions } = renderNotice(attempt('continue-refused'));
    const check = await screen.findByRole('button', { name: 'Check again' });
    await waitFor(() => expect(taskActions).toHaveBeenCalled());
    taskActions.mockImplementation(never);
    const reads = taskActions.mock.calls.length;

    fireEvent.click(check);
    const checking = await screen.findByRole('button', { name: 'Checking…' });
    expect(checking.getAttribute('aria-busy')).toBe('true');
    expect(checking).toHaveProperty('disabled', true);
    fireEvent.click(checking);

    await waitFor(() => expect(taskActions.mock.calls.length).toBe(reads + 1));
  });
});

describe('after a later Turn', () => {
  it('forgets an earlier answer once a Turn ran here, so the agent stopping again is shown anew', async () => {
    const start = vi.fn(() => Promise.reject(baselineRefusal()));
    const { turn } = renderNotice(attempt('stopped'), { startAgentExecution: start });

    fireEvent.click(await screen.findByRole('button', { name: 'Resume agent' }));
    expect(await screen.findByText('1 file changed since it stopped.')).toBeTruthy();

    // The owner resumed with a message from the Composer: a Turn ran, and the agent stopped again.
    turn('t-2');
    turn(undefined);
    expect(await screen.findByRole('button', { name: 'Resume agent' })).toBeTruthy();
    expect(screen.queryByText('1 file changed since it stopped.')).toBeNull();
  });
});

describe('the notice is not shown', () => {
  it.each<AttemptCase>(['working', 'waiting-for-owner', 'stopping', 'unknown', 'return-requested'])(
    'while the attempt is %s',
    async (c) => {
      const { container, read } = renderNotice(attempt(c));

      // The projection is read; nothing is offered for it.
      await read();
      expect(container.textContent).toBe('');
    },
  );

  it('while a Turn runs in the Session (a message continued the attempt)', async () => {
    const { container, read } = renderNotice(attempt('stopped'), { runningTurnId: 'turn-2' });

    await read();
    expect(container.textContent).toBe('');
  });

  it.each<[string, WorkflowActionProjection, string]>([
    [
      'for another step’s attempt in another Session',
      {
        ...attempt('stopped'),
        agentAttempt: { ...attempt('stopped').agentAttempt!, step: 'review' },
      },
      's-earlier',
    ],
  ])('%s', async (_case, projection, sessionId) => {
    const { container, read } = renderNotice(projection, { sessionId });

    await read();
    expect(container.textContent).toBe('');
  });

  it('for an archived Specification, whose workflow is not read', async () => {
    const { container, taskActions } = renderNotice(attempt('stopped'), { collection: 'archive' });

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(taskActions).not.toHaveBeenCalled();
    expect(container.textContent).toBe('');
  });
});

describe('while what the notice says is read', () => {
  const loading = (within: HTMLElement) => within.querySelector('[data-handoff-loading]');

  it('keeps the notice’s card in place, rows only, until the step’s state is read', async () => {
    const { composer } = renderNotice(finished(), { projectionPending: true });

    await settle();
    expect(loading(composer())?.getAttribute('aria-busy')).toBe('true');
    expect(composer().querySelectorAll('li')).toHaveLength(3);
    expect(screen.queryAllByRole('button')).toEqual([]);
  });

  it('shows no card while a Turn shows the work', async () => {
    const { composer } = renderNotice(finished(), {
      projectionPending: true,
      runningTurnId: 'turn-3',
    });

    await settle();
    expect(composer().textContent).toBe('');
  });

  it('keeps the commit’s row in place until the history is read', async () => {
    const { composer } = renderNotice(finished(), { projectRuntime: true, history: never });

    await screen.findByTitle('Implementation · Done');
    expect(loading(composer())).toBeNull();
    expect(composer().querySelectorAll('[data-handoff-loading], li')).toHaveLength(3);
    expect(screen.queryByRole('button', { name: /View changes/ })).toBeNull();
  });
});

/** Implementation 2, still open, in its own Session (`SESSION_ID`). */
const goesOnInItsSession = historyOf(openRecord({ sequence: 2 }));

describe('a step that goes on in another Session', () => {
  it('says so once, flat at the end of this Session’s attempt, with the way there and no action', async () => {
    const { pushed, composer, history } = renderNotice(attempt('stopped'), {
      sessionId: 's-earlier',
      history: goesOnInItsSession,
    });

    const entry = history()[0]!;
    // From the attempt's own record: it is open, and its Session is another one.
    expect(await within(entry).findByText('Goes on in another session')).toBeTruthy();
    // The attempt did not end: never said as ended.
    expect(within(entry).getByTitle('Implementation · attempt 2')).toBeTruthy();
    expect(entry.textContent).not.toMatch(/ended/i);
    // Nothing to do here: not above the Composer, whose placeholder says what a message does.
    expect(composer().textContent).toBe('');
    expect(resume()).toBeNull();
    fireEvent.click(
      within(entry).getByRole('button', { name: /^Goes on in another session Claude/ }),
    );

    await waitFor(() => expect(pushed).toEqual([`/sessions/${SESSION_ID}?collection=current`]));
  });

  it('reads where the step goes on again when the owner comes back, never on a timer', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { taskActions, read } = renderNotice(attempt('stopped'), {
      sessionId: 's-earlier',
      history: goesOnInItsSession,
    });
    await screen.findByText('Goes on in another session');
    await read();
    await settle();
    const reads = taskActions.mock.calls.length;

    act(() => {
      vi.advanceTimersByTime(LONG_MS);
    });
    await settle();
    expect(taskActions.mock.calls.length).toBe(reads);
    tabBecomes('hidden');
    ownerComesBack();
    await settle();

    expect(taskActions.mock.calls.length).toBe(reads + 1);
  });
});

// Slice 3: this Session's attempt (Implementation, attempt 2) is over; Review comes next.
const finished = finishedAttemptProjection;
/** The finished projection with another agent option for the next step (Review). */
function nextWith(agent: AgentOption): WorkflowActionProjection {
  const base = finished();
  if (base.position.kind !== 'ready') {
    throw new Error('Review is ready in the fixture.');
  }

  return { ...base, position: { ...base.position, next: { ...base.position.next, agent } } };
}

/**
 * This Session's Implementation (attempt 2) waits for the owner's acceptance; `hold`: the commit of
 * its work runs or failed, so Confirm and Reject wait for it.
 */
function awaitingAcceptance(hold?: {
  readonly reason: 'attempt-commit-pending' | 'attempt-commit-failed';
}): WorkflowActionProjection {
  const confirmation = attempt('confirmation').position;
  if (confirmation.kind !== 'awaiting-confirmation') {
    throw new Error('The fixture waits for confirmation.');
  }

  const action = { step: 'implement', attempt: 2, ...(hold ? { unavailable: hold } : {}) };

  return {
    ...finished(),
    position: {
      ...confirmation,
      step: { ...confirmation.step, id: 'implement', title: 'Implementation' },
      attempt: { ...confirmation.attempt, number: 2, actor: agentActor },
      proposal: {
        ...confirmation.proposal,
        transition: {
          ...confirmation.proposal.transition,
          id: 'done',
          label: 'Done',
          target: { kind: 'step', step: 'review' },
          targetTitle: 'Review',
        },
        artifacts: [...RESULT_ARTIFACTS],
      },
      confirms: {},
    },
    actions: { confirm: action, reject: action },
  };
}

/** The result of `awaitingAcceptance`, answered by the owner (ADR 0049). */
const APPLIED_AFTER_AGENT = 'It will be applied automatically when the other agent finishes.';

function answeredResult(answer: Partial<ResultAnswer>): WorkflowActionProjection {
  const base = awaitingAcceptance();

  return {
    ...base,
    position: {
      ...base.position,
      answer: {
        state: 'saved',
        decision: 'confirm',
        requestId: 'request',
        savedAt: '2026-12-29T10:00:00.000Z',
        ...answer,
      },
    } as WorkflowActionProjection['position'],
    ...(answer.state === 'needs-review'
      ? {}
      : { actions: { withdrawAnswer: { step: 'implement', attempt: 2, requestId: 'request' } } }),
  };
}

/** The finished projection whose hand-off came from `from` (its actor, step and attempt). */
function handedOffFrom(from: {
  readonly step: string;
  readonly attempt: number;
  readonly title: string;
  readonly sessionId?: string;
}): WorkflowActionProjection {
  const base = finished();
  const { sessionId, ...rest } = from;

  return {
    ...base,
    handoff: {
      kind: 'transition',
      from: {
        ...rest,
        ...(sessionId
          ? { actor: { ...agentActor, details: { ...agentActor.details, sessionId } } }
          : {}),
      },
      transition: 'approved',
      label: 'Approved',
      artifacts: [],
    },
  };
}

/** A commit hold of `subject` on `step`#`attempt` (another Task's, by default). */
function heldBy(
  projection: WorkflowActionProjection,
  hold: {
    readonly reason: 'attempt-commit-pending' | 'attempt-commit-failed';
    readonly taskId?: string;
    readonly step?: string;
    readonly attempt?: number;
    readonly stepTitle?: string;
  },
): WorkflowActionProjection {
  const unavailable = { reason: hold.reason };

  return {
    ...projection,
    attemptCommit: {
      reason: hold.reason,
      attemptId: 'a-other',
      subject: { specId: SPEC, taskId: hold.taskId ?? 't-09' },
      step: hold.step ?? 'implement',
      attempt: hold.attempt ?? 2,
      stepTitle: hold.stepTitle ?? 'Implementation',
    },
    actions: {
      ...projection.actions,
      ...(projection.actions.start ? { start: { ...projection.actions.start, unavailable } } : {}),
    },
  };
}

/** Review, the next step, already runs: its agent works in another Session. */
function reviewActiveElsewhere(): WorkflowActionProjection {
  return {
    ...finished(),
    position: {
      kind: 'active',
      step: {
        id: 'review',
        title: 'Review',
        kind: 'work',
        purpose: 'Review of the change.',
        executors: ['agent'],
      },
      attempt: {
        number: 1,
        startedAt: '2026-11-14T09:20:00Z',
        actor: { class: 'agent', details: { provider: 'claude', model: 'opus' } },
      },
      exits: [],
    },
    agentAttempt: { ...attempt('working').agentAttempt!, step: 'review', sessionId: 's-review' },
  };
}

/** An implementer agent that ran in `sessionId`. */
const implementer = (sessionId: string) => ({
  class: 'agent' as const,
  details: { archetype: 'implementer', provider: 'claude', model: 'Sonnet 5', sessionId },
});

/** A reviewer agent that ran in `sessionId`. */
const reviewer = (sessionId: string) => ({
  class: 'agent' as const,
  details: { archetype: 'reviewer', provider: 'claude', model: 'opus', sessionId },
});

/** Implementation 2 handed off to Review, whose attempt 1 started in `s-review`. */
const reviewStarted = historyOf(
  implementDone(),
  openRecord({
    sequence: 3,
    step: 'review',
    stepTitle: 'Review',
    attempt: 1,
    actor: reviewer('s-review'),
  }),
);

/** Implementation 2 completed the workflow. */
const implementCompleted = historyOf(
  handedRecord({ sequence: 2 }, { id: 'done', label: 'Done', to: 'completed' }),
);

const runWithAgent = () => screen.queryByRole('button', { name: 'Run with agent…' });
const previewLink = () => screen.queryByRole('button', { name: /^Next: Review/ });
const buttons = () =>
  screen
    .queryAllByRole('button')
    // An icon button (the record's ⋯) by its name.
    .map((button) => button.textContent || button.getAttribute('aria-label'));
const TASK_NOW = `/specs/${SPEC}/tasks/${TASK}?collection=current#task-workflow-heading`;

describe('after this Session’s attempt ended', () => {
  it('says the step is done, names the next step and how it runs, in a few words', async () => {
    renderNotice(finished());

    expect(await screen.findByTitle('Implementation · Done')).toBeTruthy();
    expect(previewLink()).toBeNull();
    expect(screen.getByText('Review')).toBeTruthy();
    expect(screen.getByText('New session')).toBeTruthy();
    // The purpose is in the preview, not here.
    expect(screen.queryByText(/Review of the change|does not see this conversation/)).toBeNull();
    // The hand-off record's rows: row 1 has its ⋯, the next step's row has no navigation
    // chevron and carries the unified SplitButton (primary action + Execution options trigger).
    expect(buttons()).toEqual(['More actions', 'Run with agent…', 'Other ways to run this step']);
    expect(recordMenu(screen.getByRole('region', { name: 'Implementation' }))).toEqual([
      'Open the Specification',
      'Open the Task',
    ]);
  });

  it('runs the next step with an agent only when the owner starts it, and opens its Session', async () => {
    const started: AgentStepExecutionResult = {
      kind: 'started',
      subject: { kind: 'task', specId: SPEC, taskId: TASK },
      attemptId: 'a-review',
      step: 'review',
      attempt: 1,
      sessionId: 's-review',
      turnId: 't1',
      session: 'fresh',
    };
    const start = vi.fn(() => Promise.resolve(started));
    const { pushed } = renderNotice(finished(), {
      startAgentExecution: start,
      checkAgentExecution: () =>
        Promise.resolve({ position: { step: 'review' }, agent: agentOptions.review }),
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Run with agent…' }));
    const dialog = await screen.findByRole('dialog');
    expect(start).not.toHaveBeenCalled();
    await within(dialog).findByRole('radio', { name: /Claude/ });
    const footer = within(
      within(dialog).getByRole('button', { name: 'Cancel' }).parentElement!,
    ).getAllByRole('button');
    fireEvent.click(footer[1]!);

    await waitFor(() => expect(pushed).toEqual(['/sessions/s-review?collection=current']));
    expect(start).toHaveBeenCalledOnce();
  });

  it('accepts the default of the next step as the default, so a changed one is refused', async () => {
    const start = vi.fn<WorkflowExecutionApi['startAgentExecution']>(never);
    const agent: AgentOption = {
      ...agentOptions.fresh,
      recommendation: { state: 'recommended', excluded: [] },
    };
    renderNotice(nextWith(agent), {
      startAgentExecution: start,
      checkAgentExecution: () => Promise.resolve({ position: { step: 'review' }, agent }),
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Run with agent…' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('radio', { name: /Claude/ });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Run with agent' }));

    await waitFor(() => expect(start).toHaveBeenCalledOnce());
    expect(start.mock.lastCall![1]).toMatchObject({ asRecommended: true });
  });

  it('shows the compact session and agent target for a next step', async () => {
    renderNotice(nextWith(agentOptions.fresh));

    await screen.findByTitle('Implementation · Done');
    expect(screen.getByText('New session')).toBeTruthy();
    expect(screen.getByText(/claude/i)).toBeTruthy();
  });

  it('shows the attempt’s commit as its own row with View changes, only when it committed', async () => {
    const sha = '02f8a1c9d3e4b5a6978877665544332211009988';
    const committed = (commit: object) =>
      historyOf({
        ...implementDone(),
        agent: { work: { documents: [], mixed: [], tasks: [], declared: [], commit } },
      } as unknown as HistoryItem);
    renderNotice(finished(), {
      projectRuntime: true,
      history: committed({ state: 'committed', runs: 1, sha }),
    });

    const viewChanges = await screen.findByRole('button', { name: '02f8a1c View changes' });
    expect(buttons()).toEqual([
      'More actions',
      '02f8a1c View changes',
      'Run with agent…',
      'Other ways to run this step',
    ]);
    fireEvent.click(viewChanges);
    await waitFor(() => expect(screen.getByTestId('tabs').textContent).toBe('Changes · 02f8a1c'));

    cleanup();
    renderNotice(finished(), {
      projectRuntime: true,
      history: committed({ state: 'pending', runs: 1 }),
    });
    await screen.findByRole('button', { name: 'Run with agent…' });
    await settle();
    expect(screen.queryByRole('button', { name: /View changes/ })).toBeNull();
  });

  it('offers Execute manually for a human-only next step', async () => {
    renderNotice(nextWith({ kind: 'unavailable', reason: 'not-an-executor' }));

    expect(await screen.findByRole('button', { name: 'Execute manually' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Run with agent…' })).toBeNull();
    expect(screen.getByText('Manual step')).toBeTruthy();
  });

  it('offers Execute manually when no agent is chosen, with Configure execution in options', async () => {
    const { read } = renderNotice(nextWith(agentOptions['no-agent']));

    await read();
    expect(await screen.findByText('Review')).toBeTruthy();
    expect(screen.getByText('Agent unavailable')).toBeTruthy();
    expect(buttons()).toEqual(['More actions', 'Execute manually', 'Other ways to run this step']);
  });

  it('waits, reading again, while the agent’s work is being saved: finished, not done', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { taskActions, container } = renderNotice(finished({ reason: 'attempt-commit-pending' }));

    expect(await screen.findByTitle('Implementation · The agent finished')).toBeTruthy();
    expect(screen.getByText('Saving the result')).toBeTruthy();
    expect(container.textContent).not.toMatch(/done|complete/i);
    // Nothing to do here: only the ways on, in the ⋯.
    expect(buttons()).toEqual(['More actions']);
    const reads = taskActions.mock.calls.length;
    act(() => {
      vi.advanceTimersByTime(POLL_MS);
    });

    await waitFor(() => expect(taskActions.mock.calls.length).toBe(reads + 1));
  });

  it('leads to the step when the agent’s work was not saved (its retry is there)', async () => {
    renderNotice(finished({ reason: 'attempt-commit-failed', code: 'GIT_COMMIT_FAILED' }));

    expect(await screen.findByText('The result was not saved')).toBeTruthy();
    // Its Retry commit is on the Task's NOW: that route is the one action, the ⋯ keeps the
    // Specification.
    expect(buttons()).toEqual(['More actions', 'Open the Task']);
    expect(recordMenu(screen.getByRole('region', { name: 'Implementation' }))).toEqual([
      'Open the Specification',
    ]);
  });

  it('says a result waits for the owner’s acceptance, never that the step is done', async () => {
    const { container } = renderNotice(awaitingAcceptance());

    expect(await screen.findByTitle('Implementation · The agent finished')).toBeTruthy();
    expect(container.textContent).toContain('Result to confirm:');
    expect(screen.getByText('After confirming, you will move on to Review.')).toBeTruthy();
    expect(container.textContent).not.toMatch(/complete/i);
    // The result's name opens its preview; Confirm and Reject are inline beside it.
    expect(buttons()).toEqual(['More actions', 'Done', 'Confirm', 'Reject']);
    expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy();
  });

  it('confirms the result the owner was shown: its step, attempt and what Confirm applies', async () => {
    const confirmResult = vi.fn(never);
    renderNotice(awaitingAcceptance(), { confirmResult });

    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));

    await waitFor(() =>
      expect(confirmResult).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        {
          requestId: expect.any(String) as string,
          step: 'implement',
          attempt: 2,
          confirmsDigest: 'a'.repeat(64),
        },
      ),
    );
    expect(screen.getByRole('button', { name: 'Confirming…' })).toHaveProperty('disabled', true);
  });

  it('rejects with the owner’s feedback through the Now block’s dialog', async () => {
    const rejectResult = vi.fn(never);
    renderNotice(awaitingAcceptance(), { rejectResult });

    fireEvent.click(await screen.findByRole('button', { name: 'Reject' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reject the agent’s result' });
    const submit = within(dialog).getByRole('button', { name: 'Reject' });
    expect(submit).toHaveProperty('disabled', true);
    fireEvent.change(within(dialog).getByRole('textbox'), {
      target: { value: 'Cover the expired token.' },
    });
    fireEvent.click(submit);

    await waitFor(() =>
      expect(rejectResult).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        {
          requestId: expect.any(String) as string,
          step: 'implement',
          attempt: 2,
          feedback: 'Cover the expired token.',
        },
      ),
    );
  });

  it('says that the answer is saved and what it waits for, with only Withdraw, and reads on', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { container, taskActions } = renderNotice(answeredResult({ waitsFor: 'agent-turn' }));

    expect(await screen.findByText(APPLIED_AFTER_AGENT)).toBeTruthy();
    expect(container.textContent).toContain('Confirmation saved:');
    expect(container.textContent).not.toContain('Result to confirm:');
    // Neither clock is the one that waits for the owner.
    expect(container.querySelector('[data-step-notice] .text-status-info')).toBeNull();
    expect(screen.queryByText('After confirming, you will move on to Review.')).toBeNull();
    expect(buttons()).toEqual(['More actions', 'Done', 'Withdraw']);
    const reads = taskActions.mock.calls.length;
    act(() => {
      vi.advanceTimersByTime(POLL_MS);
    });
    await waitFor(() => expect(taskActions.mock.calls.length).toBe(reads + 1));
  });

  it('asks to decide again with the reason, and offers both decisions', async () => {
    renderNotice(
      answeredResult({
        state: 'needs-review',
        reason: { code: 'WORKFLOW_CONFIRMATION_CHANGED', message: 'Changed.' },
      }),
    );

    expect(
      await screen.findByText('What you confirmed has changed.', { exact: false }),
    ).toBeTruthy();
    expect(screen.getByText('Decide again:').className).toContain('text-status-attention');
    // It waits for the owner again, so the projection offers what it offered before.
    expect(buttons()).toEqual([
      'More actions',
      'Done',
      'See the current content',
      'Confirm',
      'Reject',
    ]);

    // The way beside the reason opens what is decided now, with the same decision in the same order.
    fireEvent.click(screen.getByRole('button', { name: 'See the current content' }));
    const heading = await screen.findByRole('heading', { name: 'Implementation', level: 2 });
    const panel = heading.closest<HTMLElement>('[data-result-preview]')!;
    expect(
      within(panel.querySelector<HTMLElement>('[data-result-actions]')!)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Confirm', 'Reject']);
    // What Confirm applies leads, before the agent's result.
    expect(
      within(panel)
        .getAllByRole('heading', { level: 3 })
        .map((title) => title.textContent),
    ).toEqual(['Your decision', "The agent's result", 'Summary', expect.any(String)]);
  });

  it('says why the answer came back also when the result can only be rejected', async () => {
    const answered = answeredResult({
      state: 'needs-review',
      reason: { code: 'COMMIT_BLOCKED', message: 'HEAD is detached.' },
    });
    renderNotice({
      ...answered,
      actions: {
        ...answered.actions,
        confirm: {
          ...answered.actions.confirm!,
          unavailable: { reason: 'task-decisions-conflict', conflictingDecisions: [] },
        },
      },
    });

    expect(await screen.findByText(/^The confirmation could not be applied/)).toBeTruthy();
    expect(buttons()).toEqual(['More actions', 'Done', 'Why', 'Open repository', 'Reject']);
  });

  it('gives the focus of Withdraw to the row, and in the preview to its heading', async () => {
    const withdrawAnswer = vi.fn(() => Promise.resolve({} as never));
    renderNotice(answeredResult({ waitsFor: 'agent-turn' }), { withdrawAnswer });

    const inRow = await screen.findByRole('button', { name: 'Withdraw' });
    inRow.focus();
    fireEvent.click(inRow);
    await waitFor(() =>
      expect(document.activeElement?.textContent).toBe('Confirmation saved: Done'),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    const heading = await screen.findByRole('heading', { name: 'Implementation', level: 2 });
    const inPanel = within(heading.closest<HTMLElement>('[data-result-preview]')!).getByRole(
      'button',
      { name: 'Withdraw' },
    );
    inPanel.focus();
    fireEvent.click(inPanel);
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('leaves the focus where the owner went while the answer was withdrawn', async () => {
    let done: () => void = () => undefined;
    const withdrawAnswer = vi.fn(
      () => new Promise<never>((resolve) => (done = () => resolve({} as never))),
    );
    renderNotice(answeredResult({ waitsFor: 'agent-turn' }), { withdrawAnswer });

    fireEvent.click(await screen.findByRole('button', { name: 'Withdraw' }));
    await waitFor(() => expect(withdrawAnswer).toHaveBeenCalled());
    const elsewhere = screen.getByRole('button', { name: 'More actions' });
    elsewhere.focus();
    act(() => done());
    await screen.findByRole('button', { name: 'Withdraw' });
    expect(document.activeElement).toBe(elsewhere);
  });

  it('follows the saved answer in the result’s preview, with Withdraw in place of the decision', async () => {
    renderNotice(
      answeredResult({
        decision: 'reject',
        waitsFor: 'agent-turn',
        feedback: 'Cover the expired token.\nAnd the clock skew.',
      }),
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Done' }));

    const preview = await screen.findByRole('heading', { name: 'Implementation', level: 2 });
    const panel = within(preview.closest<HTMLElement>('[data-result-preview]')!);
    expect(panel.getByText(`Rejection saved · ${APPLIED_AFTER_AGENT}`)).toBeTruthy();
    expect(panel.getByRole('region', { name: 'Your comment' }).textContent).toContain(
      'Cover the expired token.\nAnd the clock skew.',
    );
    expect(panel.queryByText(/awaiting your decision/)).toBeNull();
    expect(panel.queryByText('Your decision')).toBeNull();
    expect(panel.getByRole('button', { name: 'Withdraw' })).toBeTruthy();
    expect(panel.queryByRole('button', { name: 'Confirm' })).toBeNull();
  });

  it('offers no decision while the agent’s work is saved, and leads to the step once it failed', async () => {
    renderNotice(awaitingAcceptance({ reason: 'attempt-commit-pending' }));

    expect(await screen.findByText('Saving the result')).toBeTruthy();
    expect(buttons()).toEqual(['More actions', 'Done']);
    cleanup();

    renderNotice(awaitingAcceptance({ reason: 'attempt-commit-failed' }));

    expect(await screen.findByText('The result was not saved')).toBeTruthy();
    expect(buttons()).toEqual(['More actions', 'Done', 'Open the Task']);
  });

  it('gives a viewer the way to the step, never the decision', async () => {
    renderNotice(awaitingAcceptance(), { canManage: false });

    expect(await screen.findByText('After confirming, you will move on to Review.')).toBeTruthy();
    // A viewer gets the rows and the ways on in the ⋯, no decision.
    expect(buttons()).toEqual(['More actions', 'Done']);
    expect(recordMenu(screen.getByRole('region', { name: 'Implementation' }))).toEqual([
      'Open the Specification',
      'Open the Task',
    ]);
  });

  it('opens the result’s preview beside the Session: its files and where each decision leads', async () => {
    renderNotice(awaitingAcceptance());

    fireEvent.click(await screen.findByRole('button', { name: 'Done' }));

    await waitFor(() => expect(screen.getByTestId('tabs').textContent).toBe('Result'));
    const preview = await screen.findByRole('heading', { name: 'Implementation', level: 2 });
    const screenOf = preview.closest<HTMLElement>('[data-result-preview]')!;
    // The result is said once: the hand-off's row, not the title too.
    expect(within(screenOf).getAllByText('Done')).toHaveLength(1);
    // The work commit of the attempt, from its history.
    expect(await within(screenOf).findByText('Work committed · 3f9c2a1')).toBeTruthy();
    expect(within(screenOf).getByText('token-exchange.ts')).toBeTruthy();
    expect(within(screenOf).queryByRole('button', { name: /^token-exchange\.ts/ })).toBeNull();
    expect(
      within(screenOf).getByText('After confirming, you will move on to Review.'),
    ).toBeTruthy();
    expect(screenOf.querySelector('[data-result-reject-leads]')?.textContent).toBe(
      'If you reject, Implementation goes back to the start with your feedback.',
    );
    expect(within(screenOf).getByRole('region', { name: 'Summary' })).toBeTruthy();
    expect(within(screenOf).queryByRole('button', { name: /View feedback/i })).toBeNull();
    // The Task's registered document opens over the preview, as from the Task's Now block.
    fireEvent.click(await within(screenOf).findByRole('button', { name: /^backend\.md/ }));
    expect(await screen.findByText('The token exchange runs in the Runtime.')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'backend.md' })).toBeTruthy();
    expect(document.querySelector('[data-result-preview]')).toBeNull();
  });

  it('shows a picture the result hands over', async () => {
    renderNotice(awaitingAcceptance(), { width: 600 });

    fireEvent.click(await screen.findByRole('button', { name: 'Done' }));
    fireEvent.click(await screen.findByRole('button', { name: /^sign-in\.png/ }));

    const picture = await screen.findByRole('img', { name: 'sign-in.png' });
    expect(picture.getAttribute('src')).toBe(
      `/api/specs/${SPEC}/tasks/${TASK}/documents/sign-in/raw?v=1`,
    );
  });

  it('says all that Confirm does in one sentence', async () => {
    const base = awaitingAcceptance();
    const waiting = base.position.kind === 'awaiting-confirmation' ? base.position : undefined;
    const { composer } = renderNotice({
      ...base,
      position: {
        ...waiting!,
        confirms: {
          approvesDrafts: ['t-05', 't-06', 't-07'],
          taskDecisions: [{ taskId: 't-02', status: 'on-hold' }],
        },
      },
    });

    expect(
      await within(composer()).findByText(
        'You will approve 3 tasks, record the agent’s decision on 1 task, and move on to Review.',
      ),
    ).toBeTruthy();
  });

  it('names in the preview the Tasks Confirm decides on, and says that Reject keeps the drafts', async () => {
    const base = awaitingAcceptance();
    const waiting = base.position.kind === 'awaiting-confirmation' ? base.position : undefined;
    renderNotice({
      ...base,
      position: {
        ...waiting!,
        confirms: {
          approvesDrafts: ['t-05', 't-06'],
          taskDecisions: [{ taskId: 't-02', status: 'cancelled', reason: 'Covered by t-05.' }],
        },
      },
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Done' }));

    await waitFor(() =>
      expect(document.querySelector('[data-result-reject-leads]')?.textContent).toMatch(
        /draft tasks and documents stay\.$/,
      ),
    );
    const listed = (name: string) =>
      within(screen.getByRole('region', { name }))
        .getAllByRole('listitem')
        .map((item) => item.textContent);
    expect(listed('Tasks to approve')).toEqual([
      expect.stringMatching(/^t-05/),
      expect.stringMatching(/^t-06/),
    ]);
    expect(listed('The agent’s decisions on tasks')).toEqual([
      't-02 · Cancelled: Covered by t-05.',
    ]);
    // The current text of a draft opens over the result, where the decision is one Back away.
    fireEvent.click(
      (
        await within(screen.getByRole('region', { name: 'Tasks to approve' })).findAllByRole(
          'button',
          { name: /^backend\.md/ },
        )
      )[0]!,
    );
    expect(await screen.findByText('The token exchange runs in the Runtime.')).toBeTruthy();
  });

  it('takes Show the step to the Now block itself', async () => {
    const { pushed } = renderNotice(
      finished({ reason: 'attempt-commit-failed', code: 'GIT_COMMIT_FAILED' }),
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Open the Task' }));

    await waitFor(() => expect(pushed).toEqual([TASK_NOW]));
  });

  it('leads to the Session of the next step’s attempt once someone started it', async () => {
    const { pushed, history } = renderNotice(reviewActiveElsewhere(), { history: reviewStarted });

    const entry = history()[0]!;
    expect(await within(entry).findByText(wholeText('Handed off to Review'))).toBeTruthy();
    // The agent that really runs it, never the step's default option, and never its role (O9).
    expect(within(entry).getByText(/^Claude/)).toBeTruthy();
    expect(entry.textContent).not.toMatch(/Reviewer/);
    // The next step is named once: row 1 says what happened only.
    expect(entry.textContent?.match(/Review(?!er)/g)).toHaveLength(1);
    fireEvent.click(within(entry).getByRole('button', { name: /^Handed off to Review Claude/ }));

    await waitFor(() => expect(pushed).toEqual(['/sessions/s-review?collection=current']));
  });

  it('says the step was handed off, and nothing of who runs it, while it has not started', async () => {
    // A viewer: nothing to start here, so the record is all there is.
    const { history } = renderNotice(finished(), { canManage: false });

    const entry = history()[0]!;
    expect(await within(entry).findByText(wholeText('Handed off to Review'))).toBeTruthy();
    expect(within(entry).getByTitle('Implementation · Done')).toBeTruthy();
    // No recipient line: never the step's default provider or model.
    expect(entry.textContent).not.toMatch(/Reviewer|Claude|session/i);
    // A viewer gets the same ways on, in the record's ⋯.
    expect(buttons()).toEqual(['More actions']);
    expect(recordMenu(entry)).toEqual(['Open the Specification', 'Open the Task']);
  });

  it('says the attempt completed the workflow, with the ways to the Specification and the Task, only where it did', async () => {
    const { history, pushed } = renderNotice(
      { ...finished(), position: { kind: 'terminal', outcome: 'completed' } },
      { history: implementCompleted },
    );

    const entry = history()[0]!;
    expect(await within(entry).findByText('Task workflow completed')).toBeTruthy();
    expect(within(entry).getByTitle('Implementation · Done')).toBeTruthy();
    // Nothing waits here: the Specification is the way on (row 3), the Task is in ⋯.
    expect(
      within(entry)
        .getAllByRole('button')
        .map((button) => button.textContent || button.getAttribute('aria-label')),
    ).toEqual(['More actions', 'Specification']);
    fireEvent.click(within(entry).getByRole('button', { name: 'Specification' }));
    expect(recordMenu(entry)).toEqual(['Open the Task']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open the Task' }));

    await waitFor(() =>
      expect(pushed).toEqual([`/specs/${SPEC}?collection=current#spec-workflow-heading`, TASK_NOW]),
    );
  });

  it('shows nothing while a Turn runs in the Session', async () => {
    const { container, read } = renderNotice(finished(), { runningTurnId: 'turn-9' });

    await read();
    expect(container.textContent).toBe('');
  });

  it('briefs the next step while another Task’s commit holds the Specification, saying why no agent starts', async () => {
    renderNotice(heldBy(finished(), { reason: 'attempt-commit-pending' }));

    expect(await screen.findByTitle('Implementation · Done')).toBeTruthy();
    expect(screen.queryByText(/Saving/)).toBeNull();
    expect(screen.getByText('Waiting for another agent’s work to be saved')).toBeTruthy();
    expect(buttons()).toEqual(['More actions']);
  });

  it('reads again while the start waits for another Task’s commit, and offers Run with agent once it ran', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { taskActions } = renderNotice(heldBy(finished(), { reason: 'attempt-commit-pending' }));

    expect(await screen.findByText(/Waiting for another agent/)).toBeTruthy();
    taskActions.mockImplementation(() => Promise.resolve(finished()));
    act(() => {
      vi.advanceTimersByTime(POLL_MS);
    });

    expect(await screen.findByRole('button', { name: 'Run with agent…' })).toBeTruthy();
  });

  it('never says another Task’s failed commit is this Session’s work, nor that it still runs', async () => {
    renderNotice(heldBy(finished(), { reason: 'attempt-commit-failed' }));

    expect(await screen.findByTitle('Implementation · Done')).toBeTruthy();
    expect(screen.queryByText('The result was not saved')).toBeNull();
    expect(screen.queryByText(/Waiting for another agent/)).toBeNull();
    expect(
      screen.getByText('Another agent’s work was not saved – retry it from its step'),
    ).toBeTruthy();
    expect(buttons()).toEqual(['More actions', 'Open the Task']);
  });

  it('says a later step this Session ran is being saved, not done (a reused Session)', async () => {
    renderNotice(
      heldBy(
        handedOffFrom({ step: 'review', attempt: 1, title: 'Review', sessionId: SESSION_ID }),
        {
          reason: 'attempt-commit-pending',
          taskId: TASK,
          step: 'review',
          attempt: 1,
          stepTitle: 'Review',
        },
      ),
    );

    expect(await screen.findByTitle('Review · The agent finished')).toBeTruthy();
    expect(screen.getByText('Saving the result')).toBeTruthy();
    expect(screen.queryByTitle('Implementation · Done')).toBeNull();
    expect(screen.queryByTitle('Review · Approved')).toBeNull();
  });

  it('never polls while the next step’s agent works in another Session', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { taskActions, history } = renderNotice(reviewActiveElsewhere(), {
      history: reviewStarted,
    });

    expect(await within(history()[0]!).findByText(wholeText('Handed off to Review'))).toBeTruthy();
    const reads = taskActions.mock.calls.length;
    act(() => {
      vi.advanceTimersByTime(LONG_MS);
    });
    await settle();

    expect(taskActions.mock.calls.length).toBe(reads);
  });

  it('stops offering Run with agent once the owner comes back from the tab that started the next step', async () => {
    const { taskActions } = renderNotice(finished());

    expect(await screen.findByRole('button', { name: 'Run with agent…' })).toBeTruthy();
    taskActions.mockImplementation(() => Promise.resolve(reviewActiveElsewhere()));
    tabBecomes('hidden');
    ownerComesBack();

    await waitFor(() => expect(runWithAgent()).toBeNull());
    expect(await screen.findByText(wholeText('Handed off to Review'))).toBeTruthy();
  });

  it('keeps the start dialog and its Session intent when the workflow moves on meanwhile', async () => {
    let answer: (result: AgentStepExecutionResult) => void = () => undefined;
    const start = vi.fn(
      () => new Promise<AgentStepExecutionResult>((resolve) => (answer = resolve)),
    );
    const { pushed, taskActions, client } = renderNotice(finished(), {
      startAgentExecution: start,
      checkAgentExecution: () =>
        Promise.resolve({ position: { step: 'review' }, agent: agentOptions.review }),
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Run with agent…' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('radio', { name: /Claude/ });
    const footer = within(
      within(dialog).getByRole('button', { name: 'Cancel' }).parentElement!,
    ).getAllByRole('button');
    fireEvent.click(footer[1]!);
    await waitFor(() => expect(start).toHaveBeenCalledOnce());
    // The workflow moved past this Session before the start answered: the outcome is gone.
    // …and to another next step: the dialog keeps the step it was opened for.
    const movedOn = handedOffFrom({ step: 'review', attempt: 1, title: 'Review' });
    taskActions.mockImplementation(() =>
      Promise.resolve(
        movedOn.position.kind === 'ready'
          ? {
              ...movedOn,
              position: {
                ...movedOn.position,
                next: {
                  ...movedOn.position.next,
                  step: { ...movedOn.position.next.step, id: 'breakdown', title: 'Breakdown' },
                },
              },
            }
          : movedOn,
      ),
    );
    await act(() =>
      client.invalidateQueries({ queryKey: taskAuthoringKeys.taskActions(SPEC, TASK) }),
    );
    expect(await screen.findByText(wholeText('Handed off to Review'))).toBeTruthy();
    expect(screen.getByRole('dialog')).toBe(dialog);
    expect(within(dialog).getByRole('heading', { name: /Review/ })).toBeTruthy();

    act(() =>
      answer({
        kind: 'started',
        subject: { kind: 'task', specId: SPEC, taskId: TASK },
        attemptId: 'a-review',
        step: 'review',
        attempt: 1,
        sessionId: 's-review',
        turnId: 't1',
        session: 'fresh',
      }),
    );

    await waitFor(() => expect(pushed).toEqual(['/sessions/s-review?collection=current']));
  });

  it('briefs the next step for a later step this Session ran (a reused Session)', async () => {
    // The Session was made for Implementation 2, and Review 1 ran in it afterwards.
    renderNotice(
      handedOffFrom({ step: 'review', attempt: 1, title: 'Review', sessionId: SESSION_ID }),
    );

    expect(await screen.findByTitle('Review · Approved')).toBeTruthy();
    expect(runWithAgent()).toBeTruthy();
  });
});

describe('where the Session’s notice shows', () => {
  it('keeps what the owner can act on above the Composer, never in the transcript', async () => {
    const { composer, history } = renderNotice(awaitingAcceptance());

    expect(await within(composer()).findByRole('button', { name: 'Confirm' })).toBeTruthy();
    expect(history().every((entry) => entry.textContent === '')).toBe(true);
  });

  it('puts what leaves nothing to do here at the end of the Turn that finished the attempt', async () => {
    const { composer, history } = renderNotice(
      { ...finished(), position: { kind: 'terminal', outcome: 'completed' } },
      { history: implementCompleted },
    );

    expect(await within(history()[0]!).findByText('Task workflow completed')).toBeTruthy();
    expect(composer().textContent).toBe('');
  });

  it('reads the Session’s attempts again when the attempt’s finishing Turn is not known yet', async () => {
    const { refreshAttempts, history } = renderNotice(
      { ...finished(), position: { kind: 'terminal', outcome: 'completed' } },
      { attempts: [sessionAttempt({ finishedTurnId: undefined })] },
    );

    await waitFor(() => expect(refreshAttempts).toHaveBeenCalledTimes(1));
    // No place yet: nothing shows until the Turn is known (and loaded).
    expect(history()).toEqual([]);
  });

  /** The subject's history: this Session's Implementation 2, then `after` (the next record). */
  const historyWith = (after: Record<string, unknown>) => () =>
    Promise.resolve({
      subject: { kind: 'task' as const, specId: SPEC, taskId: TASK },
      items: [
        // The Review this Session ran later, after whatever came first.
        {
          kind: 'attempt' as const,
          sequence: 9,
          step: 'review',
          stepTitle: 'Review',
          attempt: 2,
          startedAt: '2026-11-14T11:00:00Z',
          actor: agentActor,
        },
        { sequence: 3, ...after },
        {
          kind: 'attempt' as const,
          sequence: 2,
          step: 'implement',
          stepTitle: 'Implementation',
          attempt: 2,
          startedAt: '2026-11-14T08:00:00Z',
          endedAt: '2026-11-14T09:00:00Z',
          actor: agentActor,
          outcome: { kind: 'transition' as const, transition: 'done', artifacts: [] },
          transitionLabel: 'Done',
          transitionTarget: { kind: 'step' as const, step: 'review', stepTitle: 'Review' },
        },
      ],
    }) as ReturnType<WorkflowExecutionApi['history']>;
  const reviewBy = (actor: Record<string, unknown>) => ({
    kind: 'attempt',
    step: 'review',
    stepTitle: 'Review',
    attempt: 1,
    startedAt: '2026-11-14T09:10:00Z',
    actor,
  });
  /** This Session's Implementation 2 (finished in Turn 1), then its Review, still open. */
  function renderEarlier(after: Record<string, unknown>) {
    const earlier = sessionAttempt({
      attemptId: '1b2c3d4e-0000-4000-8000-000000000001',
      finishedTurnId: 'turn-1',
    });
    const review = sessionAttempt({ stepId: 'review', stepTitle: 'Review', attempt: 2 });

    return renderNotice(
      {
        ...finished(),
        position: {
          kind: 'active',
          step: {
            id: 'review',
            title: 'Review',
            kind: 'work',
            purpose: 'Review of the change.',
            executors: ['agent'],
          },
          attempt: { number: 2, startedAt: '2026-11-14T11:00:00Z', actor: agentActor },
          exits: [],
        },
      },
      {
        attempts: [earlier, { ...review, finishedTurnId: undefined }],
        history: historyWith(after),
      },
    );
  }

  it('keeps an earlier attempt’s record where it was, saying the next step ran in this Session', async () => {
    const { history } = renderEarlier(reviewBy(agentActor));

    expect(history()).toHaveLength(1);
    const entry = history()[0]!;
    expect(await within(entry).findByTitle('Implementation · Done')).toBeTruthy();
    expect(within(entry).getByText(wholeText('Handed off to Review'))).toBeTruthy();
    expect(within(entry).getByText('In this session')).toBeTruthy();
    // Only the ⋯: the row of this Session opens nothing.
    expect(
      within(entry)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual(['More actions']);
  });

  it('names the step it was handed off to in another Session, its role and the way there', async () => {
    const { history, pushed } = renderEarlier(
      reviewBy({
        class: 'agent',
        details: { archetype: 'solution-designer', provider: 'claude', sessionId: 's-other' },
      }),
    );

    const entry = history()[0]!;
    expect(await within(entry).findByText(wholeText('Handed off to Review'))).toBeTruthy();
    // Its executor, never its role (O9).
    expect(within(entry).getByText(/^Claude/)).toBeTruthy();
    expect(entry.textContent).not.toMatch(/Solution designer/);
    fireEvent.click(within(entry).getByRole('button', { name: /^Handed off to Review Claude/ }));

    await waitFor(() => expect(pushed).toEqual(['/sessions/s-other?collection=current']));
  });

  it('says the step was handed back to the owner', async () => {
    const { history } = renderEarlier(
      reviewBy({ class: 'human', details: { actorId: 'runtime:trusted-local', trust: 'local' } }),
    );

    const entry = history()[0]!;
    expect(await within(entry).findByText('Handed back to you: Review')).toBeTruthy();
    expect(
      within(entry)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual(['More actions']);
    cleanup();

    // Someone else took it: handed off, and who.
    const { history: other } = renderEarlier(
      reviewBy({ class: 'human', details: { actorId: 'user:ola', trust: 'local' } }),
    );

    const theirs = other()[0]!;
    expect(await within(theirs).findByText(wholeText('Handed off to Review'))).toBeTruthy();
    expect(within(theirs).getByText('ola')).toBeTruthy();
  });

  it('says the owner returned the work to an earlier step before the next one started', async () => {
    const { history } = renderEarlier({
      kind: 'return',
      at: '2026-11-14T09:10:00Z',
      to: 'implement',
    });

    const entry = history()[0]!;
    expect(await within(entry).findByText('Handed off to Review')).toBeTruthy();
    expect(within(entry).getByText('Returned to Implementation')).toBeTruthy();
  });
});

describe('the projection follows the owner back to the tab', () => {
  it('reads it again when the tab becomes visible again, however fresh the last read', async () => {
    const { taskActions, read } = renderNotice(finished());
    await read();
    await settle();
    const reads = taskActions.mock.calls.length;

    // Well within the 30 s the application's reads stay fresh.
    tabBecomes('hidden');
    tabBecomes('visible');

    await waitFor(() => expect(taskActions.mock.calls.length).toBe(reads + 1));
  });

  it('reads it again when a visible window that lost the focus takes it back', async () => {
    const { taskActions, read } = renderNotice(finished());
    await read();
    await settle();
    const reads = taskActions.mock.calls.length;

    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });

    await waitFor(() => expect(taskActions.mock.calls.length).toBe(reads + 1));
  });

  it('reads once when the tab’s visibility and the window’s focus come back together', async () => {
    const { taskActions, read } = renderNotice(finished());
    await read();
    await settle();
    const reads = taskActions.mock.calls.length;
    tabBecomes('hidden');

    ownerComesBack();
    await settle();

    expect(taskActions.mock.calls.length).toBe(reads + 1);
  });

  it('reads nothing when the tab hides or the window loses focus', async () => {
    const { taskActions, read } = renderNotice(finished());
    await read();
    await settle();
    const reads = taskActions.mock.calls.length;

    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    tabBecomes('hidden');
    await settle();

    expect(taskActions.mock.calls.length).toBe(reads);
  });

  it('reads nothing for an archived Specification when the owner comes back', async () => {
    const { taskActions } = renderNotice(attempt('stopped'), { collection: 'archive' });
    tabBecomes('hidden');
    ownerComesBack();
    await settle();

    expect(taskActions).not.toHaveBeenCalled();
  });

  it('pauses the poll of a commit being saved while the tab is hidden', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { taskActions } = renderNotice(heldBy(finished(), { reason: 'attempt-commit-pending' }));
    expect(await screen.findByText(/Waiting for another agent/)).toBeTruthy();
    await settle();
    const reads = taskActions.mock.calls.length;

    tabBecomes('hidden');
    act(() => {
      vi.advanceTimersByTime(POLL_MS * 5);
    });
    await settle();

    expect(taskActions.mock.calls.length).toBe(reads);
  });

  it.each([
    ['this Session’s stopped agent', () => attempt('stopped')],
    ['a result waiting for Confirm', () => awaitingAcceptance()],
    ['the next step waiting to be started', () => finished()],
    [
      'a workflow that ended',
      (): WorkflowActionProjection => ({
        ...finished(),
        position: { kind: 'terminal', outcome: 'completed' },
      }),
    ],
    [
      'a Session the workflow moved past',
      () => handedOffFrom({ step: 'review', attempt: 1, title: 'Review' }),
    ],
  ])('never polls %s', async (_case, projection) => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { taskActions, read } = renderNotice(projection());
    await read();
    await settle();
    const reads = taskActions.mock.calls.length;

    act(() => {
      vi.advanceTimersByTime(LONG_MS);
    });
    await settle();

    expect(taskActions.mock.calls.length).toBe(reads);
  });
});

describe('the Session’s attempts follow the workflow', () => {
  const open = [sessionAttempt({ finishedTurnId: undefined })];
  /** The next step (Review) started: its attempt 1 is the run's active one. */
  const reviewStarted = (): WorkflowActionProjection => ({
    ...finished(),
    position: {
      kind: 'active',
      step: {
        id: 'review',
        title: 'Review',
        kind: 'work',
        purpose: 'Review of the change.',
        executors: ['agent'],
      },
      attempt: { number: 1, startedAt: '2026-11-14T09:20:00Z', actor: agentActor },
      exits: [],
    },
  });
  /** The owner took the stopped attempt over: the owner's attempt 3 of the step is active. */
  const takenOver = (): WorkflowActionProjection => {
    const { agentAttempt: _gone, ...stopped } = attempt('stopped');
    if (stopped.position.kind !== 'active') {
      throw new Error('The stopped fixture is active.');
    }

    const number = stopped.position.attempt.number;

    return {
      ...stopped,
      position: {
        ...stopped.position,
        attempt: {
          ...stopped.position.attempt,
          number: number + 1,
          takenOverFrom: { attempt: number },
        },
      },
    };
  };

  /** The owner rejected the result: the step is returned to ready with the feedback. */
  const rejected = (): WorkflowActionProjection => ({
    ...finished(),
    handoff: { kind: 'return', at: '2026-11-14T10:00:00Z', feedback: 'Not yet.' },
  });
  /** The shared projection, read anew (a command of any view of this tab, or a poll). */
  const projectionRead = (
    client: ReturnType<typeof renderNotice>['client'],
    next: WorkflowActionProjection,
  ) =>
    act(() => {
      client.setQueryData(taskAuthoringKeys.taskActions(SPEC, TASK), next);
    });

  it('reads them again when the Turn that ends the attempt is followed by its end in the workflow', async () => {
    const { taskActions, refreshAttempts, turn, read } = renderNotice(attempt('working'), {
      runningTurnId: 'turn-2',
      attempts: open,
    });
    await read();
    taskActions.mockResolvedValue(finished());
    turn(undefined);

    await waitFor(() => expect(refreshAttempts).toHaveBeenCalledOnce());
  });

  it('waits for the workflow when the Turn settles before the attempt’s end is written', async () => {
    const { taskActions, refreshAttempts, turn, read } = renderNotice(attempt('working'), {
      runningTurnId: 'turn-2',
      attempts: open,
    });
    await read();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    // The Turn ended; the run does not show it yet: the projection read on the Turn's end is the
    // same, and nothing is read again on the Turn event alone.
    const reads = taskActions.mock.calls.length;
    turn(undefined);
    await waitFor(() => expect(taskActions.mock.calls.length).toBe(reads + 1));
    expect(refreshAttempts).not.toHaveBeenCalled();
    // The attempt is read again while it settles; once the workflow shows its end, so is the Session.
    taskActions.mockResolvedValue(finished());
    act(() => {
      vi.advanceTimersByTime(POLL_MS);
    });

    await waitFor(() => expect(refreshAttempts).toHaveBeenCalledOnce());
  });

  it.each([
    ['another attempt starts in this Session', finished, () => attempt('working')],
    ['the owner takes the attempt over', () => attempt('stopped'), takenOver],
    ['the owner rejects the result', awaitingAcceptance, rejected],
    ['the owner confirms the result', awaitingAcceptance, finished],
    ['the next step starts', finished, reviewStarted],
  ])('reads them again when %s', async (_case, before, after) => {
    const { client, refreshAttempts, read } = renderNotice(before(), { attempts: open });
    await read();
    expect(refreshAttempts).not.toHaveBeenCalled();

    projectionRead(client, after());

    await waitFor(() => expect(refreshAttempts).toHaveBeenCalledOnce());
  });

  it('never reads them again when the read on the owner’s return shows the same run', async () => {
    const { taskActions, refreshAttempts, read } = renderNotice(finished(), { attempts: open });
    await read();
    await settle();
    const reads = taskActions.mock.calls.length;

    tabBecomes('hidden');
    ownerComesBack();
    await waitFor(() => expect(taskActions.mock.calls.length).toBe(reads + 1));
    await settle();

    expect(refreshAttempts).not.toHaveBeenCalled();
  });

  it('never reads them again for what leaves the workflow as it was', async () => {
    const { client, refreshAttempts, turn, read } = renderNotice(finished(), { attempts: open });
    await read();
    // A conversation Turn here, and a fresh read showing the same run.
    turn('turn-3');
    turn(undefined);
    projectionRead(client, finished());
    await read();

    expect(refreshAttempts).not.toHaveBeenCalled();
  });
});

describe('a Session reused for a later step', () => {
  it('speaks of its latest attempt, not of the one it was made for', async () => {
    const implementation = sessionAttempt({
      attemptId: '1b2c3d4e-0000-4000-8000-000000000001',
      finishedTurnId: 'turn-1',
    });
    const review = sessionAttempt({ stepId: 'review', stepTitle: 'Review', attempt: 1 });
    // Implementation ran again elsewhere after this Session's Review.
    const { history } = renderNotice(
      handedOffFrom({ step: 'implement', attempt: 3, title: 'Implementation' }),
      {
        attempts: [implementation, review],
        history: historyOf(
          implementDone(),
          handedRecord(
            { sequence: 3, step: 'review', stepTitle: 'Review', attempt: 1 },
            { id: 'changes', label: 'Changes requested', to: 'implement' },
          ),
          openRecord({ sequence: 4, attempt: 3, actor: implementer('s-implement-3') }),
        ),
      },
    );

    const latest = history()[1]!;
    expect(await within(latest).findByTitle('Review · Changes requested')).toBeTruthy();
    expect(within(latest).getByText(wholeText('Handed off to Implementation'))).toBeTruthy();
    expect(
      within(latest).getByRole('button', { name: /^Handed off to Implementation Claude/ }),
    ).toBeTruthy();
  });
});

describe('an attempt’s record, wherever the workflow is now', () => {
  /** Implementation 2 handed off to Review 1 (`s-review`), which sent it back to Implementation 3. */
  const reworked = historyOf(
    implementDone(),
    handedRecord(
      { sequence: 3, step: 'review', stepTitle: 'Review', attempt: 1, actor: reviewer('s-review') },
      { id: 'changes', label: 'Changes requested', to: 'implement' },
    ),
    openRecord({ sequence: 4, attempt: 3, actor: implementer('s-implement-3') }),
  );
  const ready = finished().position;
  if (ready.kind !== 'ready') {
    throw new Error('Review is ready in the fixture.');
  }

  const implementationAgain = {
    ...ready,
    next: { ...ready.next, step: { ...ready.next.step, id: 'implement', title: 'Implementation' } },
  };
  const positions: readonly [string, WorkflowActionProjection][] = [
    ['the next step runs in another Session', reviewActiveElsewhere()],
    [
      'the workflow completed',
      { ...finished(), position: { kind: 'terminal', outcome: 'completed' } },
    ],
    [
      'the workflow was abandoned',
      { ...finished(), position: { kind: 'terminal', outcome: 'abandoned' } },
    ],
    ['a later step finished', handedOffFrom({ step: 'review', attempt: 1, title: 'Review' })],
    [
      'the owner returned the work',
      {
        ...finished(),
        position: implementationAgain,
        handoff: { kind: 'return', at: '2026-11-14T09:30:00Z', feedback: 'Cover the refresh.' },
      },
    ],
    [
      'a later attempt of the step runs (rework)',
      {
        ...finished(),
        position: {
          kind: 'active',
          step: {
            id: 'implement',
            title: 'Implementation',
            kind: 'work',
            purpose: 'Implement the change.',
            executors: ['agent', 'human'],
          },
          attempt: {
            number: 3,
            startedAt: '2026-11-14T09:40:00Z',
            actor: implementer('s-implement-3'),
          },
          exits: [],
        },
      },
    ],
    [
      'the step comes again after a later step',
      {
        ...handedOffFrom({ step: 'review', attempt: 1, title: 'Review' }),
        position: implementationAgain,
      },
    ],
    [
      'another Task’s commit holds the Specification',
      heldBy(handedOffFrom({ step: 'review', attempt: 1, title: 'Review' }), {
        reason: 'attempt-commit-pending',
      }),
    ],
    [
      'another Task’s commit of the same step and attempt failed',
      heldBy(handedOffFrom({ step: 'review', attempt: 1, title: 'Review' }), {
        reason: 'attempt-commit-failed',
      }),
    ],
    [
      'the projection names another Session for the attempt',
      handedOffFrom({
        step: 'implement',
        attempt: 2,
        title: 'Implementation',
        sessionId: 's-other',
      }),
    ],
    [
      'a result of another Session waits for acceptance',
      { ...attempt('stopped'), position: attempt('confirmation').position },
    ],
  ];

  it.each(positions)(
    'reads the same when %s: its result, the step it went to and who took it over',
    async (_case, projection) => {
      const { history, pushed } = renderNotice(projection, { history: reworked });

      const entry = history()[0]!;
      expect(await within(entry).findByText(wholeText('Handed off to Review'))).toBeTruthy();
      expect(entry.textContent?.replace(/\s+/g, ' ')).toBe(
        'Implementation · DoneHanded off to Review Claude · Opus 5.6',
      );
      expect(screen.queryByText(/Saving|not saved|moved on|in progress|waits/)).toBeNull();
      fireEvent.click(within(entry).getByRole('button', { name: /^Handed off to Review Claude/ }));

      await waitFor(() => expect(pushed).toEqual(['/sessions/s-review?collection=current']));
    },
  );
});

describe('a record’s facts as they change', () => {
  it('reads the history again when the subject’s execution changes, and names who took over', async () => {
    const history = vi.fn(historyOf(implementDone()));
    const { client, taskActions } = renderNotice(finished(), { canManage: false, history });
    expect(await screen.findByText(wholeText('Handed off to Review'))).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Handed off to/ })).toBeNull();
    const reads = history.mock.calls.length;

    // Review started in another tab: the projection read on return shows it, the history has it.
    history.mockImplementation(reviewStarted);
    taskActions.mockImplementation(() => Promise.resolve(reviewActiveElsewhere()));
    await act(() =>
      client.invalidateQueries({ queryKey: taskAuthoringKeys.taskActions(SPEC, TASK) }),
    );

    expect(
      await screen.findByRole('button', { name: /^Handed off to Review Claude/ }),
    ).toBeTruthy();
    expect(screen.getByText(/^Claude/)).toBeTruthy();
    expect(history.mock.calls.length).toBeGreaterThan(reads);
  });

  /** Implementation 2's Done, held for confirmation (`decided`: what the owner decided). */
  const held = (decided?: 'rejected') => {
    const { transitionTarget: _none, ...record } = implementDone();

    return historyOf({
      ...record,
      ...(decided
        ? {
            confirmation: {
              state: decided,
              at: '2026-11-14T09:20:00Z',
              actor: {
                class: 'human',
                details: { actorId: 'runtime:trusted-local', trust: 'local' },
              },
            },
          }
        : {}),
    });
  };

  it.each([
    ['rejected', 'Implementation · Result rejected', 'Proposed: Done'],
    ['still waiting for the owner', 'Implementation · Proposed: Done', 'Not confirmed yet'],
  ] as const)(
    'says a result %s was not taken, and hands nothing off',
    async (decided, title, secondary) => {
      const { history } = renderNotice(finished(), {
        canManage: false,
        history: held(decided === 'rejected' ? 'rejected' : undefined),
      });

      const entry = history()[0]!;
      expect(await within(entry).findByTitle(title)).toBeTruthy();
      expect(within(entry).getByText(secondary)).toBeTruthy();
      // Never as if accepted.
      expect(within(entry).queryByTitle('Implementation · Done')).toBeNull();
      expect(entry.textContent).not.toMatch(/Handed|completed|session/i);
      expect(
        within(entry)
          .getAllByRole('button')
          .map((button) => button.getAttribute('aria-label')),
      ).toEqual(['More actions']);
    },
  );
});

describe('the records of a reworked step', () => {
  // Implementation 1 → Review 1 (changes requested) → Implementation 2 → Review 2 (approved), each
  // in its own Session: every record leads to the Session of the attempt that took over from it.
  const cycle = historyOf(
    handedRecord(
      { sequence: 1, attempt: 1, actor: implementer('s-implement-1') },
      { id: 'done', label: 'Done', to: 'review' },
    ),
    handedRecord(
      {
        sequence: 2,
        step: 'review',
        stepTitle: 'Review',
        attempt: 1,
        actor: reviewer('s-review-1'),
      },
      { id: 'changes', label: 'Changes requested', to: 'implement' },
    ),
    handedRecord(
      { sequence: 3, attempt: 2, actor: implementer('s-implement-2') },
      { id: 'done', label: 'Done', to: 'review' },
    ),
    handedRecord(
      {
        sequence: 4,
        step: 'review',
        stepTitle: 'Review',
        attempt: 2,
        actor: reviewer('s-review-2'),
      },
      { id: 'approved', label: 'Approved', to: 'completed' },
    ),
  );
  const completed: WorkflowActionProjection = {
    ...finished(),
    position: { kind: 'terminal', outcome: 'completed' },
  };

  it.each([
    ['implement', 'Implementation', 1, 'Done', 'Review', 's-review-1'],
    ['review', 'Review', 1, 'Changes requested', 'Implementation', 's-implement-2'],
    ['implement', 'Implementation', 2, 'Done', 'Review', 's-review-2'],
  ] as const)(
    '%s %i of %s leads to the Session that took over from it',
    async (stepId, stepTitle, number, result, to, successor) => {
      const own = sessionAttempt({
        attemptId: `a-${stepId}-${number}`,
        stepId,
        stepTitle,
        attempt: number,
      });
      const { history, pushed } = renderNotice(completed, {
        sessionId: `s-${stepId}-${number}`,
        attempts: [own],
        history: cycle,
      });

      const entry = history()[0]!;
      expect(await within(entry).findByTitle(`${stepTitle} · ${result}`)).toBeTruthy();
      expect(within(entry).getByText(wholeText(`Handed off to ${to}`))).toBeTruthy();
      fireEvent.click(
        within(entry).getByRole('button', { name: new RegExp(`^Handed off to ${to} Claude`) }),
      );

      await waitFor(() => expect(pushed).toEqual([`/sessions/${successor}?collection=current`]));
    },
  );

  it('says only in the Session of the attempt that completed it that the workflow completed', async () => {
    const own = sessionAttempt({ attemptId: 'a-review-2', stepId: 'review', stepTitle: 'Review' });
    const { history } = renderNotice(completed, {
      sessionId: 's-review-2',
      attempts: [own],
      history: cycle,
    });

    const entry = history()[0]!;
    expect(await within(entry).findByTitle('Review · Approved')).toBeTruthy();
    expect(within(entry).getByText('Task workflow completed')).toBeTruthy();
    expect(within(entry).getByRole('button', { name: 'Specification' })).toBeTruthy();
    expect(recordMenu(entry)).toEqual(['Open the Task']);
  });
});

/** The next step's preview, wherever the workspace shows it (a tab, or a screen over the Session). */
const preview = async () => {
  await waitFor(() => expect(document.querySelector('[data-next-step-preview]')).not.toBeNull());

  return within(document.querySelector<HTMLElement>('[data-next-step-preview]')!);
};

const openStepPreview = async () => {
  await waitFor(() => expect(document.querySelector('[data-step-notice]')).not.toBeNull());
  const noticeEl = document.querySelector<HTMLElement>('[data-step-notice]')!;
  const trigger = await within(noticeEl).findByRole('button', {
    name: 'Other ways to run this step',
  });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByRole('menuitem', { name: 'View step details' }));
};

const tabs = () => screen.getByTestId('tabs').textContent;

describe('the next step’s preview', () => {
  it('opens in the existing tabs with the step in full, and once only', async () => {
    renderNotice(finished());

    await openStepPreview();
    const step = await preview();
    expect(step.getByRole('heading', { name: 'Review', level: 2 })).toBeTruthy();
    expect(step.getByText('Reviewer or manually')).toBeTruthy();
    // The whole of what the notice may cut: the previous step and its result.
    expect(step.getByText('Implementation – result: Done')).toBeTruthy();
    expect(step.getByText('Review of the change.')).toBeTruthy();
    expect(step.getByText('New session')).toBeTruthy();
    expect(step.getByRole('button', { name: 'Open the Task' })).toBeTruthy();
    expect(tabs()).toBe('Next step');

    await openStepPreview();
    // Let the second opening finish before looking: the same tab, not a second one.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(tabs()).toBe('Next step');
    expect(document.querySelectorAll('[data-next-step-preview]')).toHaveLength(1);
  });

  it('runs the step with the notice’s own dialog and opens the agent’s Session', async () => {
    const start = vi.fn(() =>
      Promise.resolve({
        kind: 'started' as const,
        subject: { kind: 'task' as const, specId: SPEC, taskId: TASK },
        attemptId: 'a-review',
        step: 'review',
        attempt: 1,
        sessionId: 's-review',
        turnId: 't1',
        session: 'fresh' as const,
      }),
    );
    const { pushed } = renderNotice(finished(), {
      startAgentExecution: start,
      checkAgentExecution: () =>
        Promise.resolve({ position: { step: 'review' }, agent: agentOptions.review }),
    });

    await openStepPreview();
    fireEvent.click((await preview()).getByRole('button', { name: 'Run with agent…' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: /Review/ })).toBeTruthy();
    await within(dialog).findByRole('radio', { name: /Claude/ });
    const footer = within(
      within(dialog).getByRole('button', { name: 'Cancel' }).parentElement!,
    ).getAllByRole('button');
    fireEvent.click(footer[1]!);

    await waitFor(() => expect(pushed).toEqual(['/sessions/s-review?collection=current']));
    expect(start).toHaveBeenCalledOnce();
  });

  it('never opens the agent’s Session once the owner closed the dialog while the start was sent', async () => {
    let answer: (result: AgentStepExecutionResult) => void = () => undefined;
    const start = vi.fn(
      () =>
        new Promise<AgentStepExecutionResult>((resolve) => {
          answer = resolve;
        }),
    );
    const { pushed } = renderNotice(finished(), {
      startAgentExecution: start,
      checkAgentExecution: () =>
        Promise.resolve({ position: { step: 'review' }, agent: agentOptions.review }),
    });

    await openStepPreview();
    fireEvent.click((await preview()).getByRole('button', { name: 'Run with agent…' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('radio', { name: /Claude/ });
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    fireEvent.click(within(cancel.parentElement!).getAllByRole('button')[1]!);
    await waitFor(() => expect(start).toHaveBeenCalledOnce());
    // The dialog is modal while the start is sent: closing it is the only way away from it.
    fireEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await act(async () => {
      answer({
        kind: 'started',
        subject: { kind: 'task', specId: SPEC, taskId: TASK },
        attemptId: 'a-review',
        step: 'review',
        attempt: 1,
        sessionId: 's-review',
        turnId: 't1',
        session: 'fresh',
      });
      await Promise.resolve();
    });

    expect(pushed).toEqual([]);
  });

  it('keeps its step when the workflow moves on, says so and offers no start', async () => {
    const { taskActions, client } = renderNotice(finished());
    await openStepPreview();
    const step = await preview();
    expect(step.getByRole('button', { name: 'Run with agent…' })).toBeTruthy();

    const movedOn = handedOffFrom({ step: 'review', attempt: 1, title: 'Review' });
    taskActions.mockImplementation(() =>
      Promise.resolve(
        movedOn.position.kind === 'ready'
          ? {
              ...movedOn,
              position: {
                ...movedOn.position,
                next: {
                  ...movedOn.position.next,
                  step: { ...movedOn.position.next.step, id: 'breakdown', title: 'Breakdown' },
                },
              },
            }
          : movedOn,
      ),
    );
    await act(() =>
      client.invalidateQueries({ queryKey: taskAuthoringKeys.taskActions(SPEC, TASK) }),
    );

    expect(await step.findByText('Review is no longer the workflow’s next step.')).toBeTruthy();
    expect(step.getByRole('heading', { name: 'Review', level: 2 })).toBeTruthy();
    expect(step.getByText('The workflow moved on — next: Breakdown.')).toBeTruthy();
    expect(step.queryByRole('button', { name: 'Run with agent…' })).toBeNull();
  });

  it('says why no agent starts while a commit holds the Specification', async () => {
    const { taskActions, client } = renderNotice(finished());
    await openStepPreview();
    const step = await preview();

    taskActions.mockImplementation(() =>
      Promise.resolve(heldBy(finished(), { reason: 'attempt-commit-pending' })),
    );
    await act(() =>
      client.invalidateQueries({ queryKey: taskAuthoringKeys.taskActions(SPEC, TASK) }),
    );

    expect(await step.findByText('Waiting for another agent’s work to be saved')).toBeTruthy();
    expect(step.queryByRole('button', { name: 'Run with agent…' })).toBeNull();
  });

  it('opens over the Session below the split width, which stays mounted under it', async () => {
    const { container } = renderNotice(finished(), { width: 600 });

    await openStepPreview();

    expect((await preview()).getByText('Review of the change.')).toBeTruthy();
    // The Session (its draft and conversation position) is not unmounted by the screen over it.
    expect(container.isConnected).toBe(true);
  });
});

describe('a change of its Task the agent asks for', () => {
  const heading = () => screen.queryByRole('heading', { name: 'Response required' });

  it.each([
    ['its Turn ended', 'stopped', undefined],
    ['its Turn runs', 'working', 'turn-3'],
  ] as const)('asks the owner before anything else while %s', async (_name, state, turnId) => {
    const { read } = renderNotice(attempt(state), {
      attempts: [],
      taskChanges: asked('open'),
      ...(turnId ? { runningTurnId: turnId } : {}),
    });
    await read();

    expect(heading()).toBeTruthy();
    expect(screen.getByText('The design says 410.')).toBeTruthy();
    expect(resume()).toBeNull();
  });

  it('leaves Resume agent to pass on an answer the agent did not hear', async () => {
    const projection = attempt('stopped');
    renderNotice(
      {
        ...projection,
        agentAttempt: { ...projection.agentAttempt!, ownerMessageWaits: true },
      },
      { attempts: [], taskChanges: asked('allowed', { messageId: 'm-1' }) },
    );

    expect(await screen.findByText('Resume the agent to pass on your message.')).toBeTruthy();
    expect(resume()).toBeTruthy();
    expect(heading()).toBeNull();
    expect(screen.queryByText(/with a message/)).toBeNull();
  });

  it('leads to the note left when the step ended first', async () => {
    const { history } = renderNotice(finished(), {
      taskChanges: asked('closed', { noteId: 'note-1' }),
    });

    const link = await within(history()[0]!).findByRole('link', { name: 'Open note' });
    expect(link.getAttribute('href')).toContain(`/specs/${SPEC}/notes/note-1`);
    expect(heading()).toBeNull();
  });
});
