// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../../api';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { createSpecFlowAppServices } from '../../../../services';
import { NotificationProvider } from '../../../../shared/notifications/notifications';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { stubLayoutApis } from '../../../../../test-support/app/stubLayoutApis';
import { pushedLocations } from '../../../../../test-support/app/pushedLocations';
import { fakeTaskAuthoringApi } from '../../authoring/authoring.test-support';
import type { ProviderLimits } from '@nevo/specflow-contracts/sessions';
import { providerLimitsScenario } from '../../../sessions/limits/providerLimits.stories-support';
import type { SecuredWork, WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import type { WorkflowExecutionApi, WorkflowSubjectRef } from '../api';
import { SPEC, TASK, taskWorkflowProjection } from '../projections.stories-support';
import { refusal } from '../ProjectWorkflowExecution.stories-support';
import { WorkflowNow } from '../WorkflowNow';
import { needsPolling } from './agentAttempt';
import { ContinueDialog } from './ContinueDialog';
import { POLL_MS, usePolling } from './usePolling';
import { returnHeld } from '../inspector/inspectorModel';
import {
  ATTEMPT_ID,
  agentAttemptProjection,
  confirmationAnswered,
  confirmationAttemptHistory,
  confirmationWithCommit,
  finishedAttemptHistory,
  finishedAttemptProjection,
  limitStop,
  type AttemptCase,
} from './agentAttempt.stories-support';
import { SESSION_ID, agentOptions } from './agentStart.stories-support';
import { forbiddenAnswer, lostAnswer, stillUnknownAnswer } from './checkTurnOutcome.test-support';

afterEach(cleanup);

const never = () => new Promise<never>(() => undefined);
const settled = { postActions: [] };
const G = 'git-operation-in-progress' as const;
/** What an unfinished Git operation holds without automatic commits: agents and commits. */
const HELD_BY_GIT = { runWithAgent: G, commit: G, close: G } as const;
/** The Runtime's answer to a Continue (or Retry start) that went through. */
const continued = {
  kind: 'continued' as const,
  subject: { kind: 'task' as const, specId: SPEC, taskId: TASK },
  attemptId: ATTEMPT_ID,
  step: 'implement',
  attempt: 2,
  sessionId: SESSION_ID,
  turnId: 't2',
  session: 'reuse' as const,
};

function renderNow(
  attempt: AttemptCase,
  api: Partial<WorkflowExecutionApi> = {},
  options: {
    readonly reconcile?: ReturnType<typeof vi.fn>;
    readonly projection?: WorkflowActionProjection;
    /** The Specification's own Now (the same component, the Specification's data). */
    readonly specification?: boolean;
    /** The checkout's Git state (`GET /api/specs/:specId/git`); unanswered when absent. */
    readonly git?: CheckoutGitState;
    /** The providers' limits reading; unanswered when absent. */
    readonly limits?: ProviderLimits;
    readonly onReviewResult?: () => void;
  } = {},
) {
  stubLayoutApis();
  const defaults = createSpecFlowAppServices();
  const services = createSpecFlowAppServices({
    ...(options.git
      ? {
          checkoutGitApi: {
            state: vi.fn(() => Promise.resolve(options.git!)),
            commit: vi.fn(never),
          },
        }
      : {}),
    taskAuthoringApi: fakeTaskAuthoringApi(),
    managedSessionsApi: {
      ...defaults.managedSessionsApi,
      reconcile: (options.reconcile ?? vi.fn(never)) as never,
      ...(options.limits ? { providerLimits: () => Promise.resolve(options.limits!) } : {}),
    },
    workflowExecutionApi: {
      start: vi.fn(never),
      finish: vi.fn(never),
      returnTo: vi.fn(never),
      reevaluateWait: vi.fn(never),
      abandon: vi.fn(never),
      checkAgentExecution: vi.fn(never),
      startAgentExecution: vi.fn(never),
      stopAgentExecution: vi.fn(never),
      taskChange: vi.fn(never),
      answerTaskChange: vi.fn(never),
      findings: vi.fn(never),
      decideFinding: vi.fn(never),
      answerFinding: vi.fn(never),
      retryAttemptCommit: vi.fn(never),
      confirmResult: vi.fn(never),
      takeOverAgentExecution: vi.fn(never),
      checkAgentInterrupt: vi.fn(never),
      interruptAgentExecution: vi.fn(never),
      checkHeldSuspensionSecure: vi.fn(never),
      listSecuredWork: vi.fn(() => Promise.resolve({ items: [] })),
      restoreSecuredWork: vi.fn(never),
      dropSecuredWork: vi.fn(never),
      history: vi.fn(() =>
        Promise.resolve({ subject: { kind: 'specification' as const, specId: SPEC }, items: [] }),
      ),
      rejectResult: vi.fn(never),
      withdrawAnswer: vi.fn(never),
      closePreview: vi.fn(never),
      closeOccupancy: vi.fn(never),
      close: vi.fn(never),
      worktreeClosePreview: vi.fn(never),
      closeWorktree: vi.fn(never),
      pendingClose: vi.fn(never),
      closeOperation: vi.fn(never),
      resumeClose: vi.fn(never),
      ...api,
    },
  });
  const given = options.projection ?? agentAttemptProjection(attempt);
  const projection = options.specification
    ? ({ ...given, subject: { kind: 'specification', specId: SPEC } } as WorkflowActionProjection)
    : given;
  const subject =
    attempt === 'confirmation' || options.specification
      ? { specId: SPEC }
      : { specId: SPEC, taskId: TASK };

  // Where a Continue that went through takes the owner (the agent's Session).
  const { history, pushed: opened } = pushedLocations();

  const client = createSpecFlowQueryClient();
  const i18n = createSpecFlowI18n('en');
  const tree = (shown: WorkflowActionProjection) => (
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services} history={history}>
        <LocalizationProvider instance={i18n}>
          <NotificationProvider>
            <WorkflowNow
              subject={subject}
              projection={shown}
              headingId="now"
              links={options.onReviewResult ? { reviewResult: options.onReviewResult } : {}}
              artifactOptions={[]}
            />
          </NotificationProvider>
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
  const rendered = render(tree(projection));

  return {
    ...rendered,
    opened,
    /** The same Now with the projection a read after a command returns. */
    showAfterRead: (shown: WorkflowActionProjection) => rendered.rerender(tree(shown)),
    /** Every command sent has settled, its own callbacks included (TanStack marks it last). */
    commandsSettled: () =>
      waitFor(() =>
        expect(
          client
            .getMutationCache()
            .getAll()
            .map((mutation) => mutation.state.status),
        ).toEqual(['success']),
      ),
  };
}

/**
 * The buttons the owner sees for the attempt: the agent-work row's commands, then the Now's action
 * row (the `⋯` menus are not part of it).
 */
function actions(container: HTMLElement) {
  return Array.from(
    container.querySelectorAll(
      '[data-now-executor] [data-now-row-commands] button, [data-slot="workflow-actions"] button',
    ),
  )
    .map((button) => button.textContent)
    .filter(Boolean);
}

/** The agent-work row's `⋯` operations, opened (as on the Specification: Stop agent). */
function rowMenu(container: HTMLElement) {
  const trigger = container.querySelector(
    '[data-now-executor] [data-now-row-commands] button[aria-label]',
  );
  if (!trigger) {
    return [];
  }

  fireEvent.pointerDown(trigger, { button: 0, pointerType: 'mouse' });

  return screen.queryAllByRole('menuitem').map((item) => item.textContent);
}

/** Take over… from the row's `⋯` (owner, 2026-12-15 round 4). */
async function openTakeOver() {
  const trigger = document.querySelector(
    '[data-now-executor] [data-now-row-commands] button[aria-label]',
  )!;
  fireEvent.pointerDown(trigger, { button: 0, pointerType: 'mouse' });
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Take over…' }));
}

/** The agent-work row's state, as the Specification's NOW names it. */
const rowState = (container: HTMLElement) =>
  container.querySelector('[data-now-executor]')?.getAttribute('data-now-executor');

describe('an agent working on a step', () => {
  it('stops the agent of the attempt the owner was shown', async () => {
    const stop = vi.fn(never);
    const { container } = renderNow('working', { stopAgentExecution: stop });

    // The Specification's agent-work row (owner, 2026-12-11): the state, Open session, and Stop
    // agent in the row's ⋯.
    expect(rowState(container)).toBe('working');
    expect(screen.getByText('Agent working')).toBeTruthy();
    expect(actions(container)).toEqual(['Open session']);
    expect(rowMenu(container)).toEqual(['Stop agent']);
    expect(screen.queryByText("You don't need to do anything until it finishes.")).toBeNull();
    expect(container.querySelector('[data-now-active]')).not.toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Stop agent' }));

    await waitFor(() =>
      expect(stop).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        { requestId: expect.any(String) as string, attemptId: ATTEMPT_ID },
      ),
    );
  });

  it('says the agent waits for the owner while a permission is pending, never "nothing to do"', () => {
    const working = agentAttemptProjection('working');
    const projection = {
      ...working,
      agentAttempt: {
        ...working.agentAttempt!,
        turn: {
          ...working.agentAttempt!.turn,
          waitingForOwner: { kind: 'permission' as const, interactionId: 'i-1' },
        },
      },
    } as WorkflowActionProjection;
    const { container } = renderNow('working', {}, { projection });

    expect(screen.getAllByText(/waiting for you/i)).toHaveLength(1);
    expect(screen.getByText('asks for permission')).toBeTruthy();
    expect(screen.queryByText(/You don't need to do anything/)).toBeNull();
    expect(rowState(container)).toBe('waiting-for-owner');
    expect(actions(container)).toEqual(['Answer the permission request']);
    expect(rowMenu(container)).toEqual(['Stop agent']);
    // The agent waits for the owner: nothing runs, so no in-progress mark.
    expect(container.querySelector('[data-now-active]')).toBeNull();
  });

  it('waits for the answer to a change of its Task, also once its Turn ended', () => {
    const { container } = renderNow('task-change');

    expect(rowState(container)).toBe('waiting-for-owner');
    expect(screen.getAllByText(/waiting for you/i)).toHaveLength(1);
    expect(screen.getByText('asks to change its Task')).toBeTruthy();
    expect(actions(container)).toEqual(['Open session']);
    expect(rowMenu(container)).toEqual([]);
    expect(screen.queryByText(/stopped/i)).toBeNull();
  });

  it('says it is stopping, and never says stopped, until the process is proven ended', () => {
    const { container } = renderNow('stopping');

    expect(screen.getAllByText(/Stopping the agent/).length).toBeGreaterThan(0);
    // As the Specification's row: Open session, no second Stop.
    expect(rowState(container)).toBe('stopping');
    expect(actions(container)).toEqual(['Open session']);
    expect(rowMenu(container)).toEqual([]);
    expect(container.querySelector('[data-now-active]')).not.toBeNull();
    expect(screen.queryByText(/stopped without/)).toBeNull();
  });

  it('asks the Session again for an outcome that is unknown', async () => {
    const reconcile = vi.fn(never);
    const { container } = renderNow('unknown', {}, { reconcile });
    const filled = () =>
      Array.from(container.querySelectorAll('button.bg-action-primary'), (it) => it.textContent);

    expect(screen.getByRole('status').textContent).toBe('Check whether the agent has finished.');
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'About the agent’s status' }));
    expect(await screen.findByText(/end the agent’s process/)).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByText(/end the agent’s process/)).toBeNull());
    expect(filled()).toEqual(['Check outcome']);
    fireEvent.click(screen.getByRole('button', { name: 'Check outcome' }));

    // Under way: still the one primary, and it cannot be pressed again.
    const checking = await screen.findByRole<HTMLButtonElement>('button', { name: 'Checking…' });
    expect(filled()).toEqual(['Checking…']);
    expect(checking.disabled).toBe(true);
    expect(checking.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(checking);

    await waitFor(() =>
      expect(reconcile).toHaveBeenCalledWith(SESSION_ID, 'turn-1', expect.any(String) as string),
    );
    expect(reconcile).toHaveBeenCalledTimes(1);
  });

  it('does not lead with a check that the person may not make', async () => {
    const reconcile = vi.fn(() => Promise.reject(forbiddenAnswer()));
    const { container } = renderNow('unknown', {}, { reconcile });
    fireEvent.click(screen.getByRole('button', { name: 'Check outcome' }));

    await waitFor(() => expect(container.querySelector('button.bg-action-primary')).toBeNull());
    expect(await screen.findByRole('button', { name: 'Check outcome' })).toBeTruthy();
  });

  it('says that the outcome is still unknown, until the attempt shows another state', async () => {
    const reconcile = vi.fn(() => Promise.reject(stillUnknownAnswer()));
    const { showAfterRead } = renderNow('unknown', {}, { reconcile });
    fireEvent.click(screen.getByRole('button', { name: 'Check outcome' }));

    // The one line changes in place, in a live region: no box, no second message.
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe(
        'The agent may still be working. Check again in a moment.',
      ),
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/The answer was lost/)).toBeNull();

    showAfterRead(agentAttemptProjection('stopped'));
    expect(screen.queryByText(/may still be working/)).toBeNull();
  });

  it('says that the answer of a check was lost when none arrived', async () => {
    renderNow('unknown', {}, { reconcile: vi.fn(() => Promise.reject(lostAnswer())) });
    fireEvent.click(screen.getByRole('button', { name: 'Check outcome' }));

    expect((await screen.findByRole('alert')).textContent).toContain('The answer was lost');
    expect(screen.queryByText('Check whether the agent has finished.')).toBeNull();
    expect(screen.queryByText(/may still be working/)).toBeNull();
  });
});

it('offers no check of an unknown outcome without the Session, and says why', () => {
  const given = agentAttemptProjection('unknown');
  const { container } = renderNow(
    'unknown',
    {},
    {
      projection: {
        ...given,
        agentAttempt: {
          ...given.agentAttempt!,
          turn: { ...given.agentAttempt!.turn, turnId: '' },
        },
      },
    },
  );

  expect(actions(container)).not.toContain('Check outcome');
  expect(
    screen.getByText(/session is missing, so its outcome cannot be checked here/),
  ).toBeTruthy();
  expect(screen.queryByText('Check whether the agent has finished.')).toBeNull();
});

describe('an attempt this Project has no record of', () => {
  it('never says that the agent works, and offers Take over… after a confirmation', async () => {
    const takeOver = vi.fn(never);
    const { container } = renderNow(
      'unrecorded',
      { takeOverAgentExecution: takeOver },
      { git: gitState([]) },
    );

    expect(rowState(container)).toBe('outcome-unknown');
    // The safety condition of Take over stays in view.
    expect(screen.getByRole('status').textContent).toBe(
      'Take the step over if no agent works on it in another clone.',
    );
    expect(actions(container)).toEqual(['Take over…']);
    fireEvent.click(screen.getByRole('button', { name: 'Take over…' }));
    const dialog = await screen.findByRole('dialog');
    expect(takeOver).not.toHaveBeenCalled();
    // Without the record nobody can tell which files the agent changed.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(within(dialog).queryByText('The agent left no uncommitted files.')).toBeNull();
    expect(dialog.textContent).toContain(
      'still running in another clone, taking over does not stop',
    );
    // Its Session is not here, so the sentence names none.
    expect(dialog.textContent).toContain('The agent’s session no longer exists');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Take over' }));

    await waitFor(() =>
      expect(takeOver).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        { step: 'implement', attempt: 2 },
      ),
    );
  });
});

describe('an agent that stopped', () => {
  it('continues the same attempt, choosing no agent (the Session keeps its own), and opens its Session', async () => {
    const start = vi.fn(() => Promise.resolve(continued));
    const { container, opened } = renderNow('stopped', { startAgentExecution: start });

    expect(screen.getByText('The agent stopped without proposing a result.')).toBeTruthy();
    // One button (owner, 2026-12-15 round 4): Switch agent… and Take over… are the row's `⋯`.
    expect(actions(container)).toEqual(['Resume agent']);
    expect(rowMenu(container)).toEqual(['Switch agent…', 'Take over…']);
    fireEvent.click(screen.getByRole('button', { name: 'Resume agent' }));
    // The dialog asks for an optional note; Continue has the focus, so no note is one more press.
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Resume agent' });
    await waitFor(() => expect(document.activeElement).toBe(confirm));
    expect(start).not.toHaveBeenCalled();
    fireEvent.click(confirm);

    await waitFor(() =>
      expect(start).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        { requestId: expect.any(String) as string, expected: { step: 'implement', attempt: 2 } },
      ),
    );
    // The Session the agent works in opens as a new entry: Back returns to the Task.
    await waitFor(() => expect(opened).toEqual([`/sessions/${SESSION_ID}?collection=current`]));
  });

  it('waits for the owner’s answer in the Session when it ended its Turn without a result', async () => {
    const start = vi.fn(() => Promise.resolve(continued));
    const { container, opened } = renderNow('no-result', { startAgentExecution: start });

    const row = container.querySelector('[data-now-executor="waiting-for-owner"]')!;
    expect(row.textContent).toContain('Waiting for your answer');
    expect(row.textContent).toContain(
      'The step is not finished yet. Read the agent’s last message and reply.',
    );
    // It may not have asked: the row says only when it ended.
    expect(row.textContent).not.toMatch(/asked|stopped/u);
    expect(screen.queryByText('Ended without a result.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Resume agent' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Answer in the session' }));
    expect(opened.at(-1)).toContain(SESSION_ID);
    expect(start).not.toHaveBeenCalled();

    expect(rowMenu(container)).toEqual(
      expect.arrayContaining(['Resume without an answer', 'Switch agent…', 'Take over…']),
    );
    // No dialog that asks for a note: that would be the answer.
    fireEvent.click(screen.getByRole('menuitem', { name: 'Resume without an answer' }));
    await waitFor(() => expect(start).toHaveBeenCalledOnce());
  });

  it('asks for no answer while the agent has not got what the owner already gave', () => {
    const { container } = renderNow('message-waits');

    expect(container.querySelector('[data-now-executor="waiting-for-owner"]')).toBeNull();
    expect(screen.getByText('Resume the agent to pass on your message.')).toBeTruthy();
    expect(screen.queryByText('Ended without a result.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Resume agent' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Answer in the session' })).toBeNull();
  });

  it('opens nothing when the owner closed the Continue dialog while the Continue was sent', async () => {
    let answer: (result: typeof continued) => void = () => undefined;
    const start = vi.fn(() => new Promise<typeof continued>((resolve) => (answer = resolve)));
    const { opened, commandsSettled } = renderNow('stopped', { startAgentExecution: start });

    fireEvent.click(screen.getByRole('button', { name: 'Resume agent' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Note for the agent (optional)'), {
      target: { value: 'Run the tests one file at a time.' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue with the note' }));
    await waitFor(() => expect(start).toHaveBeenCalledOnce());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    act(() => answer(continued));

    await commandsSettled();
    expect(opened).toEqual([]);
  });

  it('says in the Continue dialog which work mode the continued Turn inherits', async () => {
    stubLayoutApis();
    render(
      <LocalizationProvider instance={createSpecFlowI18n('en')}>
        <ContinueDialog
          open
          onOpenChange={() => undefined}
          stepTitle="Implement"
          attempt={2}
          workMode="Auto"
          pending={false}
          onContinue={() => undefined}
        />
      </LocalizationProvider>,
    );

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/The agent works in the Auto mode\./)).toBeTruthy();
  });

  it("sends the owner's note for the agent with the Continue of the same attempt", async () => {
    const start = vi.fn(never);
    renderNow('stopped', { startAgentExecution: start });

    fireEvent.click(screen.getByRole('button', { name: 'Resume agent' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Note for the agent (optional)'), {
      target: { value: '  Run the tests one file at a time.  ' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue with the note' }));

    await waitFor(() =>
      expect(start).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        {
          requestId: expect.any(String) as string,
          expected: { step: 'implement', attempt: 2 },
          message: 'Run the tests one file at a time.',
        },
      ),
    );
  });

  it('starts a Session that was never created with Retry start, and opens it', async () => {
    const start = vi.fn(() => Promise.resolve(continued));
    const { opened } = renderNow('session-missing', { startAgentExecution: start });

    fireEvent.click(screen.getByRole('button', { name: 'Retry start' }));

    await waitFor(() => expect(start).toHaveBeenCalledOnce());
    await waitFor(() => expect(opened).toEqual([`/sessions/${SESSION_ID}?collection=current`]));
  });

  it('lists why the result was not accepted, one reason per line', () => {
    renderNow('refused');

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain(
      'proposed Ready for review, and SpecFlow did not accept it',
    );
    expect(within(alert).getByText('specs/active/single-sign-on/notes.md')).toBeTruthy();
    expect(alert.textContent).toContain('Give it a type or delete it');
  });

  it('shows before the click that Continue is refused, and why, and leads with Switch agent…', () => {
    const start = vi.fn(never);
    const { container } = renderNow('continue-refused', { startAgentExecution: start });

    expect(screen.getByRole('alert').textContent).toContain(
      'The agent cannot resume: 2 files changed since it stopped.',
    );
    expect(screen.getByText('docs/notes.md')).toBeTruthy();
    // One explanation: the refusal replaces "stopped without proposing a result".
    expect(screen.queryByText('The agent stopped without proposing a result.')).toBeNull();
    // Resuming is refused, so Switch agent… leads; Check again is the row's `⋯` (round 4).
    expect(actions(container)).toEqual(['Switch agent…']);
    expect(rowMenu(container)).toEqual(['Check again', 'Take over…']);
    expect(screen.queryByRole('button', { name: 'Resume agent' })).toBeNull();
    expect(start).not.toHaveBeenCalled();
  });

  const heldContinue = (attempt: AttemptCase, held: object) => {
    const projection = agentAttemptProjection(attempt);

    return {
      ...projection,
      agentAttempt: {
        ...projection.agentAttempt!,
        continue: { kind: 'unavailable', reason: 'provider-not-ready', ...held },
      },
    } as WorkflowActionProjection;
  };

  it('says once that the limit the agent stopped at still holds it, and leads with Switch agent…', () => {
    const { container } = renderNow(
      'stopped-limit',
      {},
      {
        projection: heldContinue('stopped-limit', {
          cause: 'provider-limit',
          until: limitStop().limit!.resetsAt,
        }),
      },
    );

    expect(screen.queryByRole('alert')).toBeNull();
    expect(container.textContent).toMatch(/reached its usage limit\./);
    expect(actions(container)).toEqual(['Switch agent…']);
    expect(rowMenu(container)[0]).toMatch(/^Resume agentUsage limit · /);
    expect(
      screen.getByRole('menuitem', { name: /Resume agent/ }).getAttribute('aria-disabled'),
    ).toBe('true');
    expect(screen.getByRole('button', { name: /^Check Claude.* limit$/ })).toBeTruthy();
  });

  it('checks the limit in place of the plain check when another stop holds the agent', () => {
    renderNow(
      'refused',
      {},
      {
        projection: heldContinue('refused', {
          cause: 'provider-limit',
          until: '2099-01-01T10:00:00Z',
        }),
      },
    );

    expect(screen.getAllByRole('button', { name: /^Check / })).toHaveLength(1);
    expect(screen.getByRole('button', { name: /^Check Claude.* limit$/ })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Check again' })).toBeNull();
  });

  it('leads with Resume agent once the owner allowed starts in spite of the limit', async () => {
    const limits = providerLimitsScenario('claudeAtLimit');
    const { container } = renderNow(
      'stopped-limit',
      {},
      {
        limits: {
          items: limits.items.map((item) => ({
            ...item,
            allowed: { at: '2026-12-24T10:00:00.000Z', until: '2099-01-01T10:00:00Z' },
          })),
        },
      },
    );

    await waitFor(() => expect(actions(container)).toEqual(['Resume agent']));
  });

  it('keeps Resume agent possible at a limit of 100% the Runtime does not hold the agent for', async () => {
    const { container } = renderNow(
      'stopped-limit',
      {},
      { limits: providerLimitsScenario('claudeAtLimit') },
    );

    await waitFor(() => expect(actions(container)).toEqual(['Switch agent…']));
    expect(rowMenu(container)[0]).toMatch(/^Resume agentUsage limit · /);
    expect(
      screen.getByRole('menuitem', { name: /Resume agent/ }).getAttribute('aria-disabled'),
    ).not.toBe('true');
  });

  it('names no limit to someone who may not see it when the agent cannot resume', () => {
    const { container } = renderNow(
      'refused',
      {},
      { projection: heldContinue('refused', { cause: 'agent-unavailable' }) },
    );

    expect(container.textContent).toContain('This agent cannot start now.');
    expect(container.textContent).not.toMatch(/limit|resets/i);
    expect(actions(container)).toEqual(['Switch agent…']);
  });

  // ADR 0036, owner option (a): Switch agent… leads; Resume agent stays possible in the ⋯, its
  // second line says why it is not the lead.
  it('leads with Switch agent… after a refused resume, Resume agent available with why in the ⋯', () => {
    const start = vi.fn(never);
    const { container } = renderNow('resume-refused', { startAgentExecution: start });

    expect(container.textContent).toContain('refused to resume the conversation');
    expect(actions(container)).toEqual(['Switch agent…']);
    expect(rowMenu(container)).toEqual(['Resume agentProvider refused to resume', 'Take over…']);
    const item = screen.getByRole('menuitem', { name: /Resume agent/ });
    expect(item.getAttribute('aria-disabled')).not.toBe('true');
    expect(start).not.toHaveBeenCalled();
  });

  // Review finding 1: a refusal prefers Switch agent… only while it can run; Resume agent can.
  it('leads with Resume agent after a refused resume when Switch agent… cannot run', () => {
    const { container } = renderNow('resume-refused-no-switch');

    expect(actions(container)).toEqual(['Resume agent']);
    const menu = rowMenu(container);
    expect(menu[0]).toMatch(/^Switch agent…./);
    expect(menu.some((item) => item.includes('Provider refused to resume'))).toBe(false);
    expect(
      screen.getByRole('menuitem', { name: /Switch agent/ }).getAttribute('aria-disabled'),
    ).toBe('true');
  });

  it('shows why a Continue the start refused was refused, with the files, not a pointer to nothing', async () => {
    const start = vi.fn(() =>
      Promise.reject(
        refusal('WORKFLOW_AGENT_UNAVAILABLE', {
          details: {
            agent: {
              kind: 'unavailable',
              reason: 'baseline-changed',
              paths: ['.scratch/tasks/a.md'],
              count: 1,
            },
          },
        }),
      ),
    );
    const { opened } = renderNow('stopped', { startAgentExecution: start });

    fireEvent.click(screen.getByRole('button', { name: 'Resume agent' }));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Resume agent' }),
    );

    // The dialog closes and the Now block says why, as before.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((await screen.findByRole('alert')).textContent).toContain(
      'The agent cannot resume: 1 file changed since it stopped.',
    );
    expect(screen.getByText('.scratch/tasks/a.md')).toBeTruthy();
    expect(screen.queryByText(/Refresh the page to see why/)).toBeNull();
    // A refused Continue opens nothing: the reason stays in the Now block.
    expect(opened).toEqual([]);
    // The shown refusal holds Resume agent (Switch agent… leads) until Check again reads anew.
    expect(screen.queryByRole('button', { name: 'Resume agent' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Switch agent…' })).toBeTruthy();
    const trigger = document.querySelector(
      '[data-now-executor] [data-now-row-commands] button[aria-label]',
    )!;
    fireEvent.pointerDown(trigger, { button: 0, pointerType: 'mouse' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Check again' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Resume agent' }).hasAttribute('disabled')).toBe(
        false,
      ),
    );
    expect(screen.queryByText('.scratch/tasks/a.md')).toBeNull();
  });

  it('says a provider the Runtime is still checking passes by itself, and reads again on its own', () => {
    const projection = providerChecking();
    renderNow('stopped', {}, { projection });

    const status = screen
      .getByText('SpecFlow is still checking the agent')
      .closest('[role="status"]');
    expect(status?.textContent).toContain('Nothing needs fixing');
    expect(screen.queryByText(/Fix that/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Resume agent' }).hasAttribute('disabled')).toBe(
      true,
    );
    // Dogfood round 5 D6: the page no longer waits for Check again.
    expect(needsPolling(projection)).toBe(true);
  });

  it('reads again after a Continue refused while the provider was being checked, and lets it go', async () => {
    const start = vi.fn(() =>
      Promise.reject(
        refusal('WORKFLOW_AGENT_UNAVAILABLE', {
          details: {
            agent: { kind: 'unavailable', reason: 'provider-not-ready', checking: true },
          },
        }),
      ),
    );
    renderNow('stopped', { startAgentExecution: start });
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Resume agent' }));
      fireEvent.click(
        within(await screen.findByRole('dialog')).getByRole('button', { name: 'Resume agent' }),
      );
      expect(await screen.findByText('SpecFlow is still checking the agent')).toBeTruthy();

      // The next read carries the provider's readiness itself: the pinned refusal gives way.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(POLL_MS);
      });
      await waitFor(() =>
        expect(screen.queryByText('SpecFlow is still checking the agent')).toBeNull(),
      );
      expect(screen.getByRole('button', { name: 'Resume agent' }).hasAttribute('disabled')).toBe(
        false,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('says the Session is gone when it is', () => {
    const { container } = renderNow('session-gone');

    expect(screen.getByRole('alert').textContent).toContain('its session no longer exists');
    // A Session that is gone is never a link: the executor row says it is deleted.
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('Session deleted')).toBeTruthy();
    // Resuming is refused: Switch agent… leads (round 4).
    expect(actions(container)).toEqual(['Switch agent…']);
  });
});

describe('a result that waits for the owner', () => {
  it("shows what the Confirm's commit left beside the confirmed result (#274)", async () => {
    const confirmResult = vi.fn(() =>
      Promise.resolve({
        postActions: [
          {
            action: 'commit-execution-state',
            status: 'skipped',
            reason: 'no-operation',
          },
        ],
      } as never),
    );
    renderNow('confirmation', { confirmResult });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    expect(
      await screen.findByText(
        'The result is confirmed. SpecFlow made no commit now, because this change was already ' +
          'recorded earlier. If its files are still uncommitted, commit them in Repository → Commit.',
      ),
    ).toBeTruthy();
  });

  it('shows the proposal and what Confirm applies, and confirms exactly what was shown', async () => {
    const confirmResult = vi.fn(() => Promise.resolve(settled as never));
    const { container } = renderNow('confirmation', { confirmResult });

    expect(rowState(container)).toBe('awaiting-confirmation');
    expect(screen.getByText('Ready for your confirmation')).toBeTruthy();
    expect(screen.getByText('Tasks approved')).toBeTruthy();
    // The result's feedback is one View feedback away (the Feedback view), never previewed here.
    expect(screen.queryByText(/Five tasks cover the token exchange/)).toBeNull();
    expect(screen.getByText(/^You will approve 5 tasks and move on to /)).toBeTruthy();
    expect(actions(container)).toEqual(['Confirm', 'Reject']);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() =>
      expect(confirmResult).toHaveBeenCalledWith(
        { specId: SPEC },
        {
          requestId: expect.any(String) as string,
          step: 'breakdown',
          attempt: 1,
          confirmsDigest: 'a'.repeat(64),
        },
      ),
    );
  });

  it('says what Confirm would apply changed, and offers it again after reading', async () => {
    const confirmResult = vi.fn(() => Promise.reject(refusal('WORKFLOW_CONFIRMATION_CHANGED')));
    renderNow('confirmation', { confirmResult });

    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    expect((await screen.findByRole('alert')).textContent).toContain('changed since you opened');
    expect(screen.getByRole('button', { name: 'Confirm' }).hasAttribute('disabled')).toBe(false);
  });

  it('waits for a failed commit of the agent’s work: Confirm disabled, Retry commit in the note', async () => {
    const retryAttemptCommit = vi.fn(never);
    renderNow(
      'confirmation',
      { retryAttemptCommit, history: () => Promise.resolve(confirmationAttemptHistory('failed')) },
      { projection: confirmationWithCommit('failed') },
    );

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('the branch is protected');
    expect(screen.getByRole('button', { name: 'Confirm' }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry commit' }));
    await waitFor(() =>
      expect(retryAttemptCommit).toHaveBeenCalledWith(
        { specId: SPEC },
        { step: 'breakdown', attempt: 1 },
      ),
    );
  });

  it('says that Confirm and Reject wait also when the owner has to commit the files', async () => {
    const failed = confirmationWithCommit('failed');
    const unavailable = {
      reason: 'attempt-commit-failed',
      code: 'MANUAL_COMMIT_CONFLICT',
    } as const;
    const waiting = { ...failed.actions.confirm!, unavailable };
    renderNow(
      'confirmation',
      { history: never },
      {
        projection: {
          ...failed,
          actions: { ...failed.actions, confirm: waiting, reject: waiting },
        },
      },
    );

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(
      'Confirm and Reject wait for this commit. ' + 'Review and commit the files · Open repository',
    );
    expect(alert.textContent).not.toContain('Fix the cause');
  });

  it('says why Confirm cannot enter a wait step while Tasks are undecided, and keeps Reject', () => {
    const base = confirmationWithCommit('committed');
    renderNow(
      'confirmation',
      {},
      {
        projection: {
          ...base,
          actions: {
            ...base.actions,
            confirm: {
              ...base.actions.confirm!,
              unavailable: {
                reason: 'tasks-undecided',
                undecidedTasks: [{ taskId: 't-06', cause: 'draft', settledBy: ['approve'] }],
              },
            },
          },
        },
      },
    );

    expect(screen.getByText(/these are undecided: t-06 is a draft/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Confirm' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Reject' }).hasAttribute('disabled')).toBe(false);
  });

  it('says why Confirm is refused once a Task changed against the result, and keeps Reject', () => {
    const base = confirmationWithCommit('committed');
    renderNow(
      'confirmation',
      {},
      {
        projection: {
          ...base,
          actions: {
            ...base.actions,
            confirm: {
              ...base.actions.confirm!,
              unavailable: {
                reason: 'task-decisions-conflict',
                conflictingDecisions: [
                  { taskId: 't-06', status: 'ready', current: 'cancelled', cause: 'status' },
                  { taskId: 't-07', status: 'ready', current: 'on-hold', cause: 'held-again' },
                ],
              },
            },
          },
        },
      },
    );

    expect(
      screen.getByText(
        /out of date: t-06 was cancelled, t-07 was put on hold again after this result/,
      ),
    ).toBeTruthy();
    // Confirm can never succeed here: neither it nor what it would apply is shown.
    expect(document.querySelector('[data-now-confirm-applies]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull();
    expect(screen.getByText('The result must be rejected')).toBeTruthy();
    expect(screen.queryByText('Ready for your confirmation')).toBeNull();
    expect(screen.getByRole('button', { name: 'Reject' }).hasAttribute('disabled')).toBe(false);
  });

  it('answers a Confirm refused for the commit by reading again, not with an alert', async () => {
    const confirmResult = vi.fn(() => Promise.reject(refusal('WORKFLOW_ATTEMPT_COMMIT_REQUIRED')));
    const history = vi.fn(() => Promise.resolve(confirmationAttemptHistory('committed')));
    renderNow('confirmation', { confirmResult, history });
    await screen.findByText(/3f9c2a1/);
    const reads = history.mock.calls.length;

    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(history.mock.calls.length).toBeGreaterThan(reads));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('lists the messages the agent never got and sends them back with Reject', async () => {
    const rejectResult = vi.fn(() => Promise.resolve(settled as never));
    const shown = agentAttemptProjection('confirmation');
    const answer =
      'Answer to: [Waiting list](artifact:00000000-0000-4000-8000-000000000001@1)\n\nBy e-mail';
    renderNow(
      'confirmation',
      { rejectResult },
      {
        projection: {
          ...shown,
          position: {
            ...shown.position,
            notDelivered: ['Also log the rollback.', answer],
          } as typeof shown.position,
        },
      },
    );

    expect(screen.getByText(/Not delivered to the agent before it finished/)).toBeTruthy();
    expect(screen.getByText('Also log the rollback.')).toBeTruthy();
    // An answer reads in plain words here; the agent gets it with the artifact's address.
    expect(screen.getByText('Answer to: Waiting list By e-mail')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Send back to the agent with Reject' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole<HTMLTextAreaElement>('textbox').value).toBe(
      `Also log the rollback.\n\n${answer}`,
    );
  });

  it('rejects only with the owner’s feedback', async () => {
    const rejectResult = vi.fn(() => Promise.resolve(settled as never));
    renderNow('confirmation', { rejectResult });

    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    const dialog = await screen.findByRole('dialog');
    const submit = within(dialog).getByRole('button', { name: 'Reject' });
    expect(submit.hasAttribute('disabled')).toBe(true);

    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: ' Split t-05. ' } });
    expect(submit.hasAttribute('disabled')).toBe(false);
    fireEvent.click(submit);

    await waitFor(() =>
      expect(rejectResult).toHaveBeenCalledWith(
        { specId: SPEC },
        {
          requestId: expect.any(String) as string,
          step: 'breakdown',
          attempt: 1,
          feedback: 'Split t-05.',
        },
      ),
    );
  });
});

describe('a saved answer to an agent’s result', () => {
  const rowText = (container: HTMLElement) =>
    container.querySelector('[data-now-executor]')!.textContent;

  it.each([
    [{ waitsFor: 'agent-turn' }, 'It will be applied automatically when the other agent finishes.'],
    [
      { waitsFor: 'agent-turn-unknown' },
      'It will be applied automatically when the other agent finishes.',
    ],
    [
      { waitsFor: 'git-operation' },
      'It will be applied automatically when the Git operation ends.Open repository',
    ],
    [
      { waitsFor: 'attempt-commit' },
      'It will be applied automatically after the other agent’s commit.',
    ],
    [{}, 'It will be applied automatically in a moment.'],
    [
      { reason: { code: 'COMMIT_BLOCKED', message: 'Git took no commit (index-locked).' } },
      'It will be applied when Git can commit. Check .git/index.lock.',
    ],
  ] as const)('says what it waits for, with only Withdraw (%o)', (wait, line) => {
    const saved = confirmationAnswered(wait);
    const { container } = renderNow('confirmation', {}, { projection: saved });

    expect(rowState(container)).toBe('answer-saved');
    expect(rowText(container)).toContain(`Confirmation saved${line}`);
    expect(screen.queryByText(/You will approve/)).toBeNull();
    expect(container.querySelector('button.bg-action-primary')).toBeNull();
    expect(actions(container).filter((name) => name !== 'Open repository')).toEqual(['Withdraw']);
    expect(container.textContent).not.toContain('index-locked');
    expect(needsPolling(saved)).toBe(true);
  });

  it('is offered while the outcome of the agent in the checkout is unknown', () => {
    const saved = confirmationAnswered({ decision: 'reject', feedback: 'Split t-05.' });
    const { container } = renderNow(
      'confirmation',
      {},
      {
        projection: {
          ...saved,
          checkoutHold: {
            kind: 'agent-outcome-unknown',
            sessionId: 'other',
            subject: { specId: SPEC, title: 'Other', taskId: 'T-9' },
          } as unknown as WorkflowActionProjection['checkoutHold'],
        },
      },
    );

    expect(screen.getByText('Rejection saved')).toBeTruthy();
    expect(actions(container)).toEqual(['Withdraw']);
  });

  it('shows what a saved Reject says, with its lines', () => {
    const feedback = 'Split t-05.\n\nKeep t-01.';
    const { container } = renderNow(
      'confirmation',
      {},
      { projection: confirmationAnswered({ decision: 'reject', feedback }) },
    );

    expect(screen.getByRole('region', { name: 'Your comment' }).textContent).toContain(feedback);
    // Answered, the agent's result does not wait for the owner any more.
    expect(container.querySelector('[data-now-handoff]')?.getAttribute('data-handoff-tone')).toBe(
      'answered',
    );
    expect(container.querySelector('[data-now-handoff] .text-status-info')).toBeNull();
    expect(actions(container)).toEqual(['Withdraw']);
  });

  it('withdraws the answer it shows, and puts the feedback of a Reject back in its dialog', async () => {
    const withdrawAnswer = vi.fn(() => Promise.resolve({} as never));
    const { container, showAfterRead, commandsSettled } = renderNow(
      'confirmation',
      { withdrawAnswer },
      { projection: confirmationAnswered({ decision: 'reject', feedback: 'Split t-05.' }) },
    );

    fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));
    expect(
      await screen.findByRole('button', { name: 'Withdrawing…' }).then((it) => it.ariaBusy),
    ).toBe('true');
    await waitFor(() => expect(withdrawAnswer).toHaveBeenCalledTimes(1));
    // The feedback stays with the client: the request names the answer only.
    expect(withdrawAnswer).toHaveBeenCalledWith(
      expect.objectContaining({ specId: SPEC }) as WorkflowSubjectRef,
      { step: 'breakdown', attempt: 1, requestId: 'request' },
    );
    await commandsSettled();

    showAfterRead(agentAttemptProjection('confirmation'));
    expect(actions(container)).toEqual(['Confirm', 'Reject']);
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole<HTMLTextAreaElement>('textbox').value).toBe('Split t-05.');
  });

  it.each([
    ['confirm', 'Too late to withdraw. The result is already confirmed.'],
    ['reject', 'Too late to withdraw. The result is already rejected.'],
  ] as const)(
    'says in a toast that the result is already decided (%s), also once the row is gone',
    async (resultDecision, text) => {
      let refuse: (error: unknown) => void = () => undefined;
      const withdrawAnswer = vi.fn(
        () => new Promise<never>((_resolve, reject) => (refuse = reject)),
      );
      const { showAfterRead } = renderNow(
        'confirmation',
        { withdrawAnswer },
        { projection: confirmationAnswered({ decision: resultDecision }) },
      );

      fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));
      await waitFor(() => expect(withdrawAnswer).toHaveBeenCalled());
      // The answer was applied meanwhile, and a poll read it before the refusal came.
      showAfterRead(agentAttemptProjection('working'));
      act(() => refuse(refusal('WORKFLOW_ATTEMPT_MISMATCH', { details: { resultDecision } })));

      expect(await screen.findByText(text)).toBeTruthy();
      expect(screen.queryByRole('alert')).toBeNull();
    },
  );

  it('keeps Withdraw and says that nothing was withdrawn while a Git operation is unfinished', async () => {
    const withdrawAnswer = vi.fn(() =>
      Promise.reject(refusal('WORKFLOW_GIT_OPERATION_IN_PROGRESS')),
    );
    const { container } = renderNow(
      'confirmation',
      { withdrawAnswer },
      { projection: confirmationAnswered({}) },
    );

    fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));

    expect(
      await screen.findByText('Not withdrawn. Finish or abort the Git operation first.'),
    ).toBeTruthy();
    await waitFor(() => expect(actions(container)).toEqual(['Withdraw']));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says that nothing was withdrawn while the workflow does not read, with what to repair in the details', async () => {
    const message =
      'Nothing was withdrawn: its workflow cannot be read (.execution/tasks/a.yaml has conflicts). Repair it, then withdraw again.';
    // A 503 of a command, which the API client classes as an unknown outcome.
    const unread = Object.assign(refusal('WORKFLOW_STATE_CORRUPT', { message }), {
      outcome: 'unknown',
    });
    const withdrawAnswer = vi.fn(() => Promise.reject(unread));
    const { container } = renderNow(
      'confirmation',
      { withdrawAnswer },
      { projection: confirmationAnswered({}) },
    );

    fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));

    const alert = await screen.findByRole('alert');
    const line = 'Not withdrawn. SpecFlow cannot read the state of this step.';
    expect(within(alert).getByText(line)).toBeTruthy();
    const details = within(alert).getByRole('button', { name: 'Details' });
    expect(details.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(details);
    expect(within(alert).getByText(message)).toBeTruthy();
    expect(actions(container)).toContain('Withdraw');
  });

  it('keeps Withdraw with the reason when it failed', async () => {
    const withdrawAnswer = vi.fn(() => Promise.reject(refusal('WORKFLOW_ANSWER_SAVED')));
    const { container } = renderNow(
      'confirmation',
      { withdrawAnswer },
      { projection: confirmationAnswered({}) },
    );

    fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(actions(container)).toEqual(['Withdraw']);
  });

  it('asks to decide again when what was confirmed changed', () => {
    const onReviewResult = vi.fn();
    const { container } = renderNow(
      'confirmation',
      {},
      {
        onReviewResult,
        projection: confirmationAnswered({
          state: 'needs-review',
          reason: { code: 'WORKFLOW_CONFIRMATION_CHANGED', message: 'Changed.' },
        }),
      },
    );

    expect(rowState(container)).toBe('awaiting-confirmation');
    expect(rowText(container)).toContain('Decide againWhat you confirmed has changed.');
    expect(actions(container)).toEqual(['Confirm', 'Reject']);
    // One way to the result: the one beside the reason.
    expect(screen.queryByRole('button', { name: 'Review full result' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'See the current content' }));
    expect(onReviewResult).toHaveBeenCalledTimes(1);
  });

  it('says that Git took no commit when the answer came back for it', async () => {
    const { container } = renderNow(
      'confirmation',
      {},
      {
        projection: confirmationAnswered({
          state: 'needs-review',
          reason: { code: 'COMMIT_BLOCKED', message: 'HEAD is detached.' },
        }),
      },
    );

    expect(rowText(container)).toContain('Decide againThe confirmation could not be applied');
    // What to do is on the Repository screen: its link is in the row, the cause behind the (i).
    expect(screen.getByRole('button', { name: 'Open repository' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Why' }));
    expect(await screen.findByText(/^Git cannot commit in this repository now/)).toBeTruthy();
  });

  describe('that is saved while the Reject dialog is open', () => {
    const waiting = agentAttemptProjection('confirmation');
    const field = () =>
      within(screen.getByRole('dialog')).getByRole<HTMLTextAreaElement>('textbox');
    const send = () =>
      within(screen.getByRole('dialog')).getByRole<HTMLButtonElement>('button', { name: 'Reject' });
    const write = async (text: string) => {
      fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
      await screen.findByRole('dialog');
      fireEvent.change(field(), { target: { value: text } });
    };

    const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    it('keeps the text and says why it waits; the dialog opens again only by Reject', async () => {
      const { showAfterRead } = renderNow('confirmation');
      await write('Split t-05.');

      showAfterRead(confirmationAnswered({ waitsFor: 'agent-turn' }));
      expect(field().value).toBe('Split t-05.');
      expect(screen.getByRole('alert').textContent).toContain('already saved');
      expect(send().disabled).toBe(true);
      fireEvent.change(field(), { target: { value: 'Split t-05 and t-06.' } });
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await closed();

      showAfterRead(waiting);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
      await screen.findByRole('dialog');
      expect(field().value).toBe('Split t-05 and t-06.');
      expect(send().disabled).toBe(false);
    });

    it('can send the text once the other answer is withdrawn', async () => {
      const rejectResult = vi.fn(never);
      const { showAfterRead } = renderNow('confirmation', { rejectResult });
      await write('Split t-05.');
      showAfterRead(confirmationAnswered({ waitsFor: 'agent-turn' }));
      showAfterRead(waiting);

      expect(screen.queryByRole('alert')).toBeNull();
      fireEvent.click(send());
      await waitFor(() => expect(rejectResult).toHaveBeenCalledTimes(1));
    });

    it('is done when the saved answer is the Reject it sent, also when its response was lost', async () => {
      const { showAfterRead } = renderNow('confirmation', {
        rejectResult: vi.fn(() => Promise.reject(lostAnswer())),
      });
      await write(' Split t-05. ');
      fireEvent.click(send());
      await screen.findByRole('alert');

      const saved = confirmationAnswered({ decision: 'reject', feedback: 'Split t-05.' });
      showAfterRead(saved);
      await closed();
      expect(screen.getByText('Rejection saved')).toBeTruthy();
      expect(screen.queryByRole('alert')).toBeNull();

      showAfterRead(waiting);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('says once that another answer was first when its own was refused', async () => {
      const { showAfterRead } = renderNow('confirmation', {
        rejectResult: vi.fn(() => Promise.reject(refusal('WORKFLOW_ANSWER_SAVED'))),
      });
      await write('Split t-05.');
      fireEvent.click(send());
      await screen.findByRole('alert');
      showAfterRead(confirmationAnswered({ waitsFor: 'agent-turn' }));

      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(field().value).toBe('Split t-05.');
    });
  });

  it('keeps what the owner wrote after the response was lost, when that Reject turns out saved', async () => {
    const { showAfterRead } = renderNow('confirmation', {
      rejectResult: vi.fn(() => Promise.reject(lostAnswer())),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    const dialog = within(await screen.findByRole('dialog'));
    const field = dialog.getByRole<HTMLTextAreaElement>('textbox');
    fireEvent.change(field, { target: { value: 'Split t-05.' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Reject' }));
    await screen.findByRole('alert');
    fireEvent.change(field, { target: { value: 'Split t-05 and t-06.' } });

    showAfterRead(confirmationAnswered({ decision: 'reject', feedback: 'Split t-05.' }));
    expect(field.isConnected).toBe(true);
    expect(field.value).toBe('Split t-05 and t-06.');
    expect(screen.getByRole('alert').textContent).toContain('already saved');
  });

  it('drops the refusal of a Confirm once the answer it speaks about is withdrawn', async () => {
    let refuse: () => void = () => undefined;
    const confirmResult = vi.fn(
      () =>
        new Promise<never>((_resolve, reject) => {
          refuse = () => reject(refusal('WORKFLOW_ANSWER_SAVED'));
        }),
    );
    const { showAfterRead } = renderNow('confirmation', { confirmResult });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(confirmResult).toHaveBeenCalled());
    // The read of the refusal shows the other answer before the refusal itself settles.
    showAfterRead(confirmationAnswered({ decision: 'reject', waitsFor: 'agent-turn' }));
    act(() => refuse());
    expect((await screen.findByRole('alert')).textContent).toContain('applied first');

    showAfterRead(agentAttemptProjection('confirmation'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('gives a rejection that could not be applied back, with its feedback', async () => {
    const { container } = renderNow(
      'confirmation',
      {},
      {
        projection: confirmationAnswered({
          state: 'needs-review',
          decision: 'reject',
          feedback: 'Split t-05.',
          reason: { code: 'WORKFLOW_TASKS_OPEN', message: 'Tasks are open: t-01.' },
        }),
      },
    );

    expect(rowText(container)).toContain('Decide againThe rejection could not be applied');
    expect(container.textContent).not.toContain('Tasks are open: t-01.');
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole<HTMLTextAreaElement>('textbox').value).toBe('Split t-05.');
  });
});

describe.each([
  ['a result', 'confirmation', 'Reject'],
  ['a suspension', 'suspension-held', 'Reject'],
  ['a suspension, then continued', 'suspension-held', 'Reject and continue'],
] as const)('while a Reject is sent: %s', (_what, attempt, submit) => {
  const dialog = () => screen.getByRole('dialog');
  const field = () => within(dialog()).getByRole<HTMLTextAreaElement>('textbox');
  /** What a person can do: a field that is read-only or disabled takes no text. */
  const type = (text: string) => {
    if (!field().readOnly && !field().disabled) {
      fireEvent.change(field(), { target: { value: text } });
    }
  };

  const send = async () => {
    let answer: { resolve: () => void; reject: (error: unknown) => void } | undefined;
    const rejectResult = vi.fn(
      () =>
        new Promise<never>((resolve, reject) => {
          answer = { resolve: () => resolve(settled as never), reject };
        }),
    );
    const now = renderNow(attempt, { rejectResult });
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    await screen.findByRole('dialog');
    type('Split t-05.');
    const pressed = within(dialog()).getByRole('button', { name: submit });
    pressed.focus();
    fireEvent.click(pressed);
    await waitFor(() => expect(rejectResult).toHaveBeenCalledTimes(1));

    return { ...now, rejectResult, pressed, answer: answer! };
  };

  it('takes no text and sends nothing again, and says that it is sending', async () => {
    const { rejectResult, pressed } = await send();

    await waitFor(() => expect(pressed.textContent).toBe('Rejecting…'));
    expect(pressed.getAttribute('aria-busy')).toBe('true');
    expect(document.activeElement).toBe(pressed);
    type('Split t-05 and t-06.');
    expect(field().value).toBe('Split t-05.');
    for (const button of within(dialog()).getAllByRole('button')) {
      fireEvent.click(button);
    }

    fireEvent.submit(dialog().querySelector('form')!);
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(rejectResult).toHaveBeenCalledTimes(1);
  });

  it('sends once when it is pressed twice before the dialog shows it', async () => {
    const rejectResult = vi.fn(never);
    renderNow(attempt, { rejectResult });
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    await screen.findByRole('dialog');
    type('Split t-05.');
    const pressed = within(dialog()).getByRole('button', { name: submit });
    fireEvent.click(pressed);
    fireEvent.click(pressed);
    await waitFor(() => expect(rejectResult).toHaveBeenCalled());
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(rejectResult).toHaveBeenCalledTimes(1);
  });

  it('does not close until it is answered, so a refusal finds the text', async () => {
    const { rejectResult, answer } = await send();

    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Close' }));
    fireEvent.pointerDown(document.body);
    fireEvent.click(document.body);
    fireEvent.keyDown(dialog(), { key: 'Escape' });
    act(() => answer.reject(lostAnswer()));

    expect(await within(dialog()).findByRole('alert')).toBeTruthy();
    expect(field().value).toBe('Split t-05.');
    await waitFor(() => expect(field().readOnly).toBe(false));
    type('Split t-05 and t-06.');
    expect(field().value).toBe('Split t-05 and t-06.');
    fireEvent.click(within(dialog()).getByRole('button', { name: submit }));
    await waitFor(() => expect(rejectResult).toHaveBeenCalledTimes(2));
    expect(rejectResult).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ feedback: 'Split t-05 and t-06.' }),
    );
  });

  it('closes once it went through', async () => {
    const { answer } = await send();

    act(() => answer.resolve());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

const unread = new ApiError({
  kind: 'server',
  operation: 'workflow',
  outcome: 'not-applied',
  retryable: false,
});

describe('a suspension that waits for the owner', () => {
  it('rejects the suspension it shows, then continues; a refused Continue is shown after the read', async () => {
    const rejectResult = vi.fn(() => Promise.resolve(settled as never));
    const start = vi.fn(() =>
      Promise.reject(
        refusal('WORKFLOW_AGENT_UNAVAILABLE', {
          details: {
            agent: {
              kind: 'unavailable',
              reason: 'baseline-changed',
              paths: ['src/auth/refresh.ts'],
              count: 1,
            },
          },
        }),
      ),
    );
    const held = agentAttemptProjection('suspension-held');
    const { showAfterRead } = renderNow('suspension-held', {
      rejectResult,
      startAgentExecution: start,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox'), {
      target: { value: 'Keep the 15 minute lifetime.' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reject and continue' }));

    await waitFor(() =>
      expect(rejectResult).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        {
          requestId: expect.any(String) as string,
          step: held.heldSuspension!.step,
          attempt: held.heldSuspension!.attempt,
          feedback: 'Keep the 15 minute lifetime.',
          rejectsDigest: held.heldSuspension!.confirmsDigest,
        },
      ),
    );
    await waitFor(() => expect(start).toHaveBeenCalled());

    // The read after the Reject shows the attempt to continue, with why its Continue was refused.
    showAfterRead(agentAttemptProjection('stopped'));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'The agent cannot resume: 1 file changed since it stopped.',
    );
    expect(screen.getByText('src/auth/refresh.ts')).toBeTruthy();
  });

  it('does not open Reject for a later suspension after the response of an earlier one was lost', async () => {
    const { showAfterRead } = renderNow('suspension-held', {
      rejectResult: vi.fn(() => Promise.reject(lostAnswer())),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'Keep the lifetime.' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Reject' }));
    await dialog.findByRole('alert');

    // The Reject went through all the same; the agent worked on and proposed again.
    showAfterRead(agentAttemptProjection('working'));
    showAfterRead(agentAttemptProjection('suspension-held'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('discards the held work from the row’s ⋯ after the owner confirms it, or says why it cannot', async () => {
    const confirmResult = vi.fn(() => Promise.resolve(settled as never));
    const held = agentAttemptProjection('suspension-held');
    renderNow('suspension-held', {
      confirmResult,
      checkHeldSuspensionSecure: vi.fn(() =>
        Promise.resolve({
          kind: 'available' as const,
          count: 2,
          paths: ['src/auth/refresh.ts', 'src/auth/state.ts'],
        }),
      ),
    });

    await screen.findByRole('button', { name: 'Confirm and suspend' });
    fireEvent.pointerDown(
      document.querySelector('[data-now-executor] [data-now-row-commands] button[aria-label]')!,
      { button: 0, pointerType: 'mouse' },
    );
    const item = await screen.findByRole('menuitem', { name: 'Discard & suspend…' });
    await waitFor(() => expect(item.getAttribute('data-disabled')).toBeNull());
    fireEvent.click(item);
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('Deleted when the specification closes');
    expect(within(dialog).getByRole('button', { name: 'View 2 files' })).toBeTruthy();
    // Only the files the discard sets back: never SpecFlow's documents, which are committed.
    expect(dialog.textContent).toContain('src/auth/state.ts');
    expect(dialog.textContent).not.toContain('task.md');
    expect(dialog.textContent).toContain('recoverable with Restore');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Discard & suspend' }));

    await waitFor(() =>
      expect(confirmResult).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        {
          requestId: expect.any(String) as string,
          step: held.heldSuspension!.step,
          attempt: held.heldSuspension!.attempt,
          confirmsDigest: held.heldSuspension!.confirmsDigest,
          work: 'discard',
          confirmDestructive: true,
        },
      ),
    );
  });

  it('preselects the agent’s proposed stash as Confirm; the owner may commit instead from ⋯', async () => {
    const confirmResult = vi.fn(() => Promise.resolve(settled as never));
    const shown = agentAttemptProjection('suspension-held');
    const held = { ...shown.heldSuspension!, proposedWork: 'set-aside' as const };
    renderNow(
      'suspension-held',
      {
        confirmResult,
        checkHeldSuspensionSecure: vi.fn(() =>
          Promise.resolve({ kind: 'available' as const, count: 2, paths: ['src/auth/state.ts'] }),
        ),
      },
      { projection: { ...shown, heldSuspension: held } },
    );

    expect(
      await screen.findByText(/Agent proposes: Stash \d+ files\. Change it in ⋯\./),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Confirm and suspend' })).toBeNull();
    const primary = await screen.findByRole('button', { name: 'Stash & suspend…' });
    await waitFor(() => expect(primary.hasAttribute('disabled')).toBe(false));
    fireEvent.click(primary);
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Stash & suspend' }));
    await waitFor(() =>
      expect(confirmResult).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        {
          requestId: expect.any(String) as string,
          step: held.step,
          attempt: held.attempt,
          confirmsDigest: held.confirmsDigest,
          work: 'set-aside',
        },
      ),
    );
  });

  it('lets the owner override the proposal: Commit & suspend from ⋯', async () => {
    const confirmResult = vi.fn(() => Promise.resolve(settled as never));
    const shown = agentAttemptProjection('suspension-held');
    const held = { ...shown.heldSuspension!, proposedWork: 'set-aside' as const };
    renderNow(
      'suspension-held',
      {
        confirmResult,
        checkHeldSuspensionSecure: vi.fn(() =>
          Promise.resolve({ kind: 'available' as const, count: 2, paths: ['src/auth/state.ts'] }),
        ),
      },
      { projection: { ...shown, heldSuspension: held } },
    );

    await screen.findByRole('button', { name: 'Stash & suspend…' });
    // The proposal is the primary; the others are in the row's ⋯.
    fireEvent.pointerDown(
      document.querySelector('[data-now-executor] [data-now-row-commands] button[aria-label]')!,
      { button: 0, pointerType: 'mouse' },
    );
    expect(screen.queryByRole('menuitem', { name: 'Stash & suspend…' })).toBeNull();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Commit & suspend' }));
    await waitFor(() =>
      expect(confirmResult).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        expect.objectContaining({ work: 'commit', confirmsDigest: held.confirmsDigest }),
      ),
    );
  });

  it('says that the files could not be checked when the proposed stash is therefore disabled', async () => {
    const shown = agentAttemptProjection('suspension-held');
    renderNow(
      'suspension-held',
      { checkHeldSuspensionSecure: vi.fn(() => Promise.reject(unread)) },
      {
        projection: {
          ...shown,
          heldSuspension: { ...shown.heldSuspension!, proposedWork: 'set-aside' as const },
        },
      },
    );

    expect(await screen.findByText(/Could not check the files\./)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Stash & suspend…' }).hasAttribute('disabled')).toBe(
      true,
    );
  });

  it('keeps Discard & suspend… disabled with why when the files cannot be secured', async () => {
    renderNow('suspension-held', {
      checkHeldSuspensionSecure: vi.fn(() =>
        Promise.resolve({
          kind: 'unavailable' as const,
          code: 'WORKFLOW_WORK_UNSUPPORTED',
          message: 'display only',
          paths: ['assets/big.bin'],
        }),
      ),
    });

    await screen.findByRole('button', { name: 'Confirm and suspend' });
    fireEvent.pointerDown(
      document.querySelector('[data-now-executor] [data-now-row-commands] button[aria-label]')!,
      { button: 0, pointerType: 'mouse' },
    );
    const item = await screen.findByRole('menuitem', { name: /Discard & suspend/ });
    await waitFor(() => expect(item.textContent).toContain('Git cannot keep these files exactly'));
    expect(item.getAttribute('data-disabled')).not.toBeNull();
  });
});

describe('discarded work', () => {
  const item = (restore: SecuredWork['restore']): SecuredWork => ({
    disposition: 'discard',
    attemptId: ATTEMPT_ID,
    subject: { kind: 'task' as const, specId: SPEC, taskId: TASK },
    step: 'implement',
    stepTitle: 'Implementation',
    attempt: 2,
    ended: 'interrupted' as const,
    at: new Date(Date.now() - 5 * 60_000).toISOString(),
    sha: 'a'.repeat(40),
    base: 'b'.repeat(40),
    paths: ['src/auth/refresh.ts', 'src/auth/state.ts'],
    count: 2,
    restore,
  });

  it('says that the list could not be read instead of showing none', async () => {
    renderNow('stopped', { listSecuredWork: vi.fn(() => Promise.reject(unread)) });

    expect(
      await screen.findByText(/^Stashed changes and discarded work could not be read\./),
    ).toBeTruthy();
  });

  it('says that the Engine could not read all of it, with and without what it could', async () => {
    const line = 'Some stashed or discarded work could not be read. It is kept.';
    const available = item({ kind: 'available', tier: 'A' });
    renderNow('stopped', {
      listSecuredWork: vi.fn(() =>
        Promise.resolve({ items: [available], unreadable: true as const }),
      ),
    });
    expect((await screen.findByText(line)).getAttribute('role')).toBe('status');
    expect(screen.getByRole('button', { name: 'Restore' })).toBeTruthy();
    cleanup();

    renderNow('stopped', {
      listSecuredWork: vi.fn(() => Promise.resolve({ items: [], unreadable: true as const })),
    });
    expect(await screen.findByText(line)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Restore' })).toBeNull();
  });

  it('restores it at the next start of its step, and says when it comes back', async () => {
    const restoreSecuredWork = vi.fn(() =>
      Promise.resolve({ attemptId: ATTEMPT_ID, step: 'implement', tier: 'B' as const }),
    );
    renderNow('stopped', {
      listSecuredWork: vi.fn(() =>
        Promise.resolve({ items: [item({ kind: 'available', tier: 'B' })] }),
      ),
      restoreSecuredWork,
    });

    const section = await screen.findByRole('region', { name: 'Discarded work' });
    expect(section.textContent).toContain('Implementation · attempt 2 · 2 files');
    expect(section.textContent).toContain('src/auth/refresh.ts, src/auth/state.ts');
    fireEvent.click(within(section).getByRole('button', { name: 'Restore' }));
    await waitFor(() =>
      expect(restoreSecuredWork).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        { attemptId: ATTEMPT_ID },
      ),
    );
  });

  it('says why Restore cannot apply, naming the files, and keeps Drop… behind a confirmation', async () => {
    const dropSecuredWork = vi.fn(() =>
      Promise.resolve({ attemptId: ATTEMPT_ID, sha: 'a'.repeat(40) }),
    );
    renderNow('stopped', {
      listSecuredWork: vi.fn(() =>
        Promise.resolve({
          items: [
            item({
              kind: 'unavailable',
              reason: 'files',
              code: 'WORKFLOW_WORK_RESTORE_REFUSED',
              message: 'display only',
              paths: ['src/auth/state.ts'],
            }),
          ],
        }),
      ),
      dropSecuredWork,
    });

    const section = await screen.findByRole('region', { name: 'Discarded work' });
    expect(section.textContent).toContain('Cannot restore: src/auth/state.ts changed since');
    expect(within(section).queryByRole('button', { name: 'Restore' })).toBeNull();
    fireEvent.pointerDown(section.querySelector('[data-now-row-menu] button')!, {
      button: 0,
      pointerType: 'mouse',
    });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Drop…' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('deleted for good');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Drop' }));
    await waitFor(() =>
      expect(dropSecuredWork).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        { attemptId: ATTEMPT_ID, confirmDestructive: true },
      ),
    );
  });
});

describe('the commit of a finished attempt', () => {
  const history = (commit: Parameters<typeof finishedAttemptHistory>[0]) =>
    vi.fn(() => Promise.resolve(finishedAttemptHistory(commit) as never));

  it('keeps Retry commit inside the one notice, and disables every workflow action until it ran', async () => {
    const retry = vi.fn(never);
    const { container } = renderNow(
      'working',
      {
        retryAttemptCommit: retry,
        history: history({
          state: 'failed',
          code: 'COMMIT_BLOCKED',
          gitMessage: 'error: open("src/a.ts"): Filename too long\nfatal: updating files failed',
        }),
      },
      {
        projection: finishedAttemptProjection({
          reason: 'attempt-commit-failed',
          code: 'COMMIT_BLOCKED',
        }),
      },
    );

    const note = await screen.findByRole('alert');
    expect(note.textContent).toContain('Committing the work of Implementation failed.');
    expect(note.textContent).toContain('The workflow waits for this commit.');
    const row = container.querySelector('[data-slot="workflow-actions"]');
    for (const button of Array.from(row?.querySelectorAll('button') ?? [])) {
      expect(button.disabled).toBe(true);
    }

    // Git's own message, never a guess about a hook (SpecFlow's commits run none).
    expect(await within(note).findByText('open("src/a.ts"): Filename too long')).toBeTruthy();
    fireEvent.click(within(note).getByRole('button', { name: /files wait for the commit/ }));
    expect(within(note).getByText('src/auth/state.ts')).toBeTruthy();
    expect(note.textContent).toContain('COMMIT_BLOCKED');
    expect(note.textContent).toContain('fatal: updating files failed');
    fireEvent.click(within(note).getByRole('button', { name: 'Retry commit' }));

    await waitFor(() =>
      expect(retry).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        { step: 'implement', attempt: 2 },
      ),
    );
  });

  it('names the unfinished merge in place of Retry commit, never of Retry discard', async () => {
    const git = duringMerge();
    const api = { history: history({ state: 'failed', code: 'COMMIT_BLOCKED' }) };
    const hold = { reason: 'attempt-commit-failed', code: 'COMMIT_BLOCKED' } as const;
    renderNow('working', api, { git, projection: finishedAttemptProjection(hold) });

    const note = await screen.findByRole('alert');
    expect(await within(note).findByText(/Merge in progress/)).toBeTruthy();
    expect(within(note).getByRole('button', { name: 'Open repository' })).toBeTruthy();
    expect(within(note).queryByRole('button', { name: 'Retry commit' })).toBeNull();
    cleanup();

    // A discard keeps its files in a snapshot, which a merge does not refuse.
    renderNow('working', api, {
      git,
      projection: finishedAttemptProjection(hold, 'work-discard'),
    });
    expect(await screen.findByRole('button', { name: 'Retry discard' })).toBeTruthy();
  });

  it('says that a pending commit waits for the Git operation, not that it is being made', async () => {
    renderNow(
      'working',
      { history: history({ state: 'pending' }) },
      {
        git: duringMerge(),
        projection: finishedAttemptProjection({ reason: 'attempt-commit-pending' }),
      },
    );

    const text = await screen.findByText(
      'The commit of Implementation waits for the Git operation to end.',
    );
    expect(within(text.closest('[role=status]')!).getByText(/Merge in progress/)).toBeTruthy();
    expect(screen.queryByText(/SpecFlow is committing the work of Implementation/)).toBeNull();
  });

  it('says that the files changed when the commit no longer is the agent’s work', async () => {
    const failed = { state: 'failed', code: 'MANUAL_COMMIT_CONFLICT' } as const;
    renderNow(
      'working',
      { history: history(failed) },
      {
        projection: finishedAttemptProjection({
          reason: 'attempt-commit-failed',
          code: failed.code,
        }),
      },
    );

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Cause: the agent’s files or their version in the repository changed' +
        'Review and commit the files · Open repository',
    );
    expect(document.body.textContent).not.toContain('Fix the cause');
  });

  it('says that the checkout is on another branch', async () => {
    const failed = { state: 'failed', code: 'ATTEMPT_COMMIT_BRANCH_CHANGED' } as const;
    const hold = { reason: 'attempt-commit-failed', code: failed.code } as const;
    renderNow(
      'working',
      { history: history(failed) },
      { projection: finishedAttemptProjection(hold) },
    );

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Cause: the checkout is on another branch',
    );
  });

  it('offers Retry discard, never Retry commit, while a discard of held work failed', async () => {
    const retry = vi.fn(never);
    renderNow(
      'working',
      { retryAttemptCommit: retry, history: history({ state: 'failed', code: 'COMMIT_BLOCKED' }) },
      {
        projection: finishedAttemptProjection(
          { reason: 'attempt-commit-failed', code: 'COMMIT_BLOCKED' },
          'work-discard',
        ),
      },
    );

    const note = await screen.findByRole('alert');
    expect(note.textContent).toContain('Discarding the agent’s work of Implementation failed');
    expect(note.textContent).toContain('Fix the cause, then Retry discard.');
    expect(note.textContent).not.toContain('commit');
    expect(within(note).queryByRole('button', { name: 'Retry commit' })).toBeNull();
    fireEvent.click(within(note).getByRole('button', { name: 'Retry discard' }));

    await waitFor(() =>
      expect(retry).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        { step: 'implement', attempt: 2 },
      ),
    );
  });

  it('says the commit is being made, and offers Retry commit once it stalls', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const retry = vi.fn(never);
      renderNow(
        'working',
        { retryAttemptCommit: retry, history: history({ state: 'pending' }) },
        { projection: finishedAttemptProjection({ reason: 'attempt-commit-pending' }) },
      );

      expect(
        await screen.findByText(/SpecFlow is committing the work of Implementation/),
      ).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Retry commit' })).toBeNull();
      // The Runtime may make it a minute after a Git operation that ended before the page was opened.
      await vi.advanceTimersByTimeAsync(70_000);
      expect(screen.queryByRole('button', { name: 'Retry commit' })).toBeNull();
      await vi.advanceTimersByTimeAsync(6_000);
      fireEvent.click(await screen.findByRole('button', { name: 'Retry commit' }));
      await waitFor(() =>
        expect(retry).toHaveBeenCalledWith(
          { specId: SPEC, taskId: TASK },
          { step: 'implement', attempt: 2 },
        ),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('counts a stalled commit from the end of the Git operation', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let git = duringMerge();
      renderNow(
        'working',
        { history: history({ state: 'pending' }) },
        {
          get git() {
            return git;
          },
          projection: finishedAttemptProjection({ reason: 'attempt-commit-pending' }),
        },
      );
      await screen.findByText(/waits for the Git operation to end/);
      await vi.advanceTimersByTimeAsync(120_000);

      git = gitState([]);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(
        await screen.findByText(/SpecFlow is committing the work of Implementation/),
      ).toBeTruthy();
      await vi.advanceTimersByTimeAsync(54_000);
      expect(screen.queryByText(/The commit has not finished/)).toBeNull();
      expect(screen.queryByRole('button', { name: 'Retry commit' })).toBeNull();
      await vi.advanceTimersByTimeAsync(22_000);
      expect(await screen.findByRole('button', { name: 'Retry commit' })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('says the work is committed', async () => {
    renderNow(
      'working',
      { history: history({ state: 'committed' }) },
      { projection: finishedAttemptProjection() },
    );

    expect(await screen.findByText('Work committed')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry commit' })).toBeNull();
  });

  it('names the commit by its short id with the counts when the history reports them', async () => {
    renderNow(
      'working',
      {
        history: vi.fn(() =>
          Promise.resolve(
            finishedAttemptHistory({
              state: 'committed',
              sha: '3f9a1c7e5b2d4a6c8e0f1b3d5a7c9e2f4b6d8a0c',
              documents: 1,
              files: 3,
            }) as never,
          ),
        ),
      },
      { projection: finishedAttemptProjection() },
    );

    // One line of the Last hand-off: what was committed, then the commit's short id.
    expect(await screen.findByText('Work committed · 3f9a1c7')).toBeTruthy();
  });

  it('reads nothing when a person finished the step before', () => {
    const read = history({ state: 'committed' });
    renderNow(
      'working',
      { history: read },
      { projection: taskWorkflowProjection('ready-agent', { agent: agentOptions.review }) },
    );

    expect(read).not.toHaveBeenCalled();
  });

  it('reads the history again while the commit is still pending, and stops once it settles', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let state: 'pending' | 'committed' = 'pending';
      const read = vi.fn(() => Promise.resolve(finishedAttemptHistory({ state }) as never));
      renderNow('working', { history: read }, { projection: finishedAttemptProjection() });
      await waitFor(() => expect(read).toHaveBeenCalledTimes(1));

      await vi.advanceTimersByTimeAsync(POLL_MS + 100);
      await waitFor(() => expect(read.mock.calls.length).toBeGreaterThan(1));

      state = 'committed';
      await vi.advanceTimersByTimeAsync(POLL_MS + 100);
      expect(await screen.findByText('Work committed')).toBeTruthy();
      const settled = read.mock.calls.length;
      await vi.advanceTimersByTimeAsync(POLL_MS * 3);
      expect(read.mock.calls.length).toBe(settled);
    } finally {
      vi.useRealTimers();
    }
  });
});

/** A stopped attempt whose Continue waits only for the Runtime's first check of its provider. */
function providerChecking(checking = true): WorkflowActionProjection {
  const base = agentAttemptProjection('stopped');

  return {
    ...base,
    agentAttempt: {
      ...base.agentAttempt!,
      continue: {
        kind: 'unavailable',
        reason: 'provider-not-ready',
        detail: 'SpecFlow is still checking the provider claude; the Runtime has just started.',
        ...(checking ? { checking: true as const } : {}),
      },
    },
  };
}

describe('polling the attempt', () => {
  it('turns on while the agent works, is stopping, may still run, a return waits or a proposal is applied', () => {
    for (const c of ['working', 'stopping', 'unknown', 'return-requested', 'return-stop-failed']) {
      expect(needsPolling(agentAttemptProjection(c as AttemptCase))).toBe(true);
    }
  });

  it('is off once the owner decides: stopped, refused, refused Continue, confirmation, no attempt', () => {
    for (const c of ['stopped', 'refused', 'continue-refused', 'session-gone', 'confirmation']) {
      expect(needsPolling(agentAttemptProjection(c as AttemptCase))).toBe(false);
    }

    expect(needsPolling({})).toBe(false);
    // A provider that is not ready for a reason of its own waits for the owner's fix.
    expect(needsPolling(providerChecking(false))).toBe(false);
    // The commit of a result that waits for Confirm changes by itself until it settles.
    expect(needsPolling(confirmationWithCommit('pending'))).toBe(true);
    expect(needsPolling(confirmationWithCommit('failed'))).toBe(false);
  });

  it('ticks only while active, and stops when the state no longer needs it', () => {
    vi.useFakeTimers();
    try {
      const tick = vi.fn();
      const { rerender } = renderHook(({ active }) => usePolling(active, tick), {
        initialProps: { active: true },
      });
      vi.advanceTimersByTime(POLL_MS * 2 + 1);
      expect(tick).toHaveBeenCalledTimes(2);

      rerender({ active: false });
      vi.advanceTimersByTime(POLL_MS * 3);
      expect(tick).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a return that waits for the agent to stop', () => {
  it('says the step goes back only once the process has ended, and offers no action', () => {
    const { container } = renderNow('return-requested');

    expect(rowState(container)).toBe('stopping');
    expect(screen.getByText(/only once its process has ended/)).toBeTruthy();
    expect(actions(container)).toEqual(['Returning…', 'Open session']);
  });

  it('offers Stop again when the agent could not be stopped', async () => {
    const stop = vi.fn(never);
    const { container } = renderNow('return-stop-failed', { stopAgentExecution: stop });

    expect(screen.getByRole('alert').textContent).toContain('could not stop the agent');
    expect(actions(container)).toEqual(['Stop again', 'Open session']);
    fireEvent.click(screen.getByRole('button', { name: 'Stop again' }));

    await waitFor(() => expect(stop).toHaveBeenCalledOnce());
  });

  it('keeps Return available in Workflow once the agent stopped, and offers no dead button', () => {
    const { container } = renderNow('return-next-action');

    expect(rowState(container)).toBe('stopped');
    expect(screen.getByText(/choose Return… in Workflow/)).toBeTruthy();
    // The agent stopped: its row offers its Session only.
    expect(actions(container)).toEqual(['Open session']);
    // The inspector offers Return (spec §5.3); only a stop still waiting for proof holds it.
    expect(returnHeld(agentAttemptProjection('return-next-action'), false)).toBeUndefined();
    expect(returnHeld(agentAttemptProjection('return-requested'), false)).toBe('return-requested');
  });
});

describe('the Specification and the Task Now say an agent works the same way', () => {
  it.each([
    ['working', ['Open session'], ['Stop agent'], true],
    ['stopping', ['Open session'], [], true],
    ['return-stop-failed', ['Stop again', 'Open session'], [], false],
  ] as const)('%s: one active mark and the same row', (attempt, buttons, menu, active) => {
    for (const specification of [false, true]) {
      const { container } = renderNow(attempt, {}, { specification });
      expect(actions(container)).toEqual(buttons);
      expect(rowMenu(container)).toEqual(menu);
      expect(container.querySelector('[data-now-active]') !== null).toBe(active);
      cleanup();
    }
  });
});

/** The checkout's Git state with the stopped attempt's work `paths` (and SpecFlow's own save). */
function duringMerge(): CheckoutGitState {
  return {
    ...gitState([]),
    operation: { kind: 'merge', startedBy: 'git' },
    waits: { ...HELD_BY_GIT, confirm: 'git-operation-in-progress' },
  } as CheckoutGitState;
}

function gitState(paths: readonly string[]): CheckoutGitState {
  const record = 'specs/active/single-sign-on/.execution/tasks/t-04.yaml';

  return {
    git: 'on',
    canCommit: true,
    canViewWorktree: true,
    branch: 'feature/sso',
    revision: 'r1',
    files: [
      ...paths.map((path) => ({
        path,
        status: 'M' as const,
        kind: 'attempt' as const,
        attemptId: ATTEMPT_ID,
      })),
      { path: record, status: 'M', kind: 'saved' },
    ],
    // The Engine names an attempt only while some of its work is uncommitted.
    attempts:
      paths.length > 0
        ? [
            {
              attemptId: ATTEMPT_ID,
              step: 'implement',
              attempt: 2,
              state: 'open',
              paths: [...paths],
            },
          ]
        : [],
    waits: { runWithAgent: 'uncommitted-files', close: 'uncommitted-files' },
  };
}

describe('while a Git operation is unfinished', () => {
  const during = (kind: 'merge' | 'rebase', confirm = false) =>
    ({
      ...gitState([]),
      operation: { kind, startedBy: 'git' },
      waits: { ...HELD_BY_GIT, ...(confirm ? { confirm: G } : {}) },
    }) as CheckoutGitState;

  it('says it once in place of what continues the stopped agent, and leaves its Session', async () => {
    const { container } = renderNow('stopped', {}, { git: during('rebase') });

    expect(await screen.findByText(/^Rebase in progress/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open repository' })).toBeTruthy();
    // Where Resume agent stood; the rest of the row stays as it was.
    expect(actions(container)).toEqual(['Open repository']);
    const menu = rowMenu(container);
    expect(menu).toContain('Open session');
    expect(menu).not.toContain('Switch agent…');
    // A person may still work on: nothing SpecFlow commits waits for the operation.
    expect(menu).toContain('Take over…');
  });

  it('offers no Take over when SpecFlow commits by itself: the Engine refuses it too', async () => {
    const { container } = renderNow('stopped', {}, { git: during('merge', true) });

    expect(await screen.findByText(/^Merge in progress/)).toBeTruthy();
    expect(rowMenu(container)).not.toContain('Take over…');
  });

  it('reads the operation from the attempt too, before the Git state was read', () => {
    const base = agentAttemptProjection('stopped');
    renderNow(
      'stopped',
      {},
      {
        projection: {
          ...base,
          agentAttempt: {
            ...base.agentAttempt!,
            continue: {
              kind: 'unavailable',
              reason: G,
              gitOperation: { kind: 'cherry-pick', startedBy: 'git' },
            },
          },
        },
      },
    );

    expect(screen.getByText(/^Cherry-pick in progress/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Resume agent' })).toBeNull();
  });

  it.each([
    ['takes the decision’s place when SpecFlow commits by itself', true],
    ['leaves Confirm and Reject without automatic commits', false],
  ])('%s', async (_name, automatic) => {
    renderNow('confirmation', {}, { git: during('merge', automatic) });
    const offered = () => screen.queryByRole('button', { name: /^Confirm/ }) !== null;

    if (automatic) {
      expect(await screen.findByText(/^Merge in progress/)).toBeTruthy();
      expect(offered()).toBe(false);
      expect(screen.queryByRole('button', { name: /^Reject/ })).toBeNull();
    } else {
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
      expect(offered()).toBe(true);
      expect(screen.queryByText(/Merge in progress/)).toBeNull();
    }
  });
});

describe('taking over an agent that stopped', () => {
  it('shows what the agent kept, and Continue with Take over beside it', () => {
    const { container } = renderNow('stopped');

    expect(document.body.textContent).toContain(
      'Kept so far: task.md, screens.md and 3 changed files',
    );
    expect(screen.getByText('The agent stopped without proposing a result.')).toBeTruthy();
    expect(actions(container)).toEqual(['Resume agent']);
    expect(rowMenu(container)).toContain('Take over…');
  });

  it('names no files and does not claim there are none while the checkout is not read', async () => {
    renderNow('stopped');

    await openTakeOver();
    const dialog = await screen.findByRole('dialog');
    // The body names no list it does not show.
    expect(
      within(dialog).getByText(/The agent’s files stay uncommitted until you commit them/),
    ).toBeTruthy();
    expect(within(dialog).queryByText(/These files stay/)).toBeNull();
    expect(within(dialog).queryByText('src/auth/refresh.ts')).toBeNull();
    expect(within(dialog).queryByText('The agent left no uncommitted files.')).toBeNull();
  });

  it('names no files and does not claim there are none when the checkout cannot tell them apart', async () => {
    renderNow(
      'stopped',
      {},
      { git: { ...gitState([]), incompleteCause: 'too-many-files' } as CheckoutGitState },
    );

    await openTakeOver();
    const dialog = await screen.findByRole('dialog');
    expect(
      await within(dialog).findByText(/The agent’s files stay uncommitted until you commit them/),
    ).toBeTruthy();
    expect(within(dialog).queryByText('The agent left no uncommitted files.')).toBeNull();
  });

  it('says the agent left no files when the checkout names none of its work', async () => {
    renderNow('stopped', {}, { git: gitState([]) });

    await openTakeOver();
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('The agent left no uncommitted files.')).toBeTruthy();
    // The projection's files recorded when the Turn ended are not the list.
    expect(within(dialog).queryByText('src/auth/refresh.ts')).toBeNull();
  });

  it('is not offered while the agent works or its outcome is unknown', () => {
    const { container } = renderNow('unknown');

    expect(actions(container)).toEqual(['Check outcome', 'Open session']);
  });

  it('says the agent’s files stay uncommitted, then takes over the attempt it was shown', async () => {
    const takeOver = vi.fn(never);
    // The checkout's Git state names the attempt's work now: one of the files the agent changed
    // was committed since its Turn ended, so the list and its count follow the checkout.
    renderNow(
      'stopped',
      { takeOverAgentExecution: takeOver },
      { git: gitState(['src/auth/refresh.ts', 'src/auth/state.ts']) },
    );

    await openTakeOver();
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Take over Implementation')).toBeTruthy();
    expect(within(dialog).getByText(/your own attempt 3 starts/)).toBeTruthy();
    expect(within(dialog).getByText(/Finishing the step does not commit them/)).toBeTruthy();
    expect(await within(dialog).findByText('src/auth/refresh.ts')).toBeTruthy();
    expect(within(dialog).getByText('The agent’s work stays: 2 files')).toBeTruthy();
    expect(within(dialog).queryByText('src/auth/refresh.test.ts')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Take over' }));

    await waitFor(() =>
      expect(takeOver).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        { step: 'implement', attempt: 2 },
      ),
    );
  });
});
