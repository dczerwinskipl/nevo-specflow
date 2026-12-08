// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { createSpecFlowAppServices } from '../../../../services';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { stubLayoutApis } from '../../../../../test-support/app/stubLayoutApis';
import { pushedLocations } from '../../../../../test-support/app/pushedLocations';
import { fakeTaskAuthoringApi } from '../../authoring/authoring.test-support';
import { taskAuthoringKeys } from '../../authoring/queries';
import type { WorkflowExecutionApi } from '../../execution/api';
import { SPEC, TASK } from '../../execution/projections.stories-support';
import { refusal } from '../../execution/ProjectWorkflowExecution.stories-support';
import {
  ATTEMPT_ID,
  agentAttemptProjection,
  type AttemptCase,
} from '../../execution/agent/agentAttempt.stories-support';
import { SESSION_ID } from '../../execution/agent/agentStart.stories-support';
import { ELSEWHERE_POLL_MS, StepContinueNotice } from './StepContinueNotice';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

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

function renderNotice(
  projection: WorkflowActionProjection,
  options: {
    readonly startAgentExecution?: WorkflowExecutionApi['startAgentExecution'];
    /** The Session shown (the attempt's own by default). */
    readonly sessionId?: string;
    readonly runningTurnId?: string;
    readonly collection?: 'current' | 'archive';
    readonly composerBusy?: boolean;
    readonly canManage?: boolean;
  } = {},
) {
  stubLayoutApis();
  const startAgentExecution = options.startAgentExecution ?? vi.fn(never);
  const taskActions = vi.fn(() => Promise.resolve(projection));
  const release = vi.fn();
  const holdComposer = vi.fn(() => release);
  const unblock = vi.fn();
  const blockComposer = vi.fn((_reason: string) => unblock);
  const services = createSpecFlowAppServices({
    taskAuthoringApi: fakeTaskAuthoringApi({ taskActions }),
    workflowExecutionApi: {
      ...createSpecFlowAppServices().workflowExecutionApi,
      startAgentExecution,
    },
  });
  const { history, pushed } = pushedLocations();
  const client = createSpecFlowQueryClient();
  const tree = (runningTurnId: string | undefined) => (
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services} history={history}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <StepContinueNotice
            sessionId={options.sessionId ?? SESSION_ID}
            specId={SPEC}
            collection={options.collection ?? 'current'}
            step={{ stepId: 'implement', taskId: TASK }}
            {...(runningTurnId ? { runningTurnId } : {})}
            messageContinuesAttempt
            composerBusy={options.composerBusy ?? false}
            canManage={options.canManage ?? true}
            holdComposer={holdComposer}
            blockComposer={blockComposer}
          />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
  const rendered = render(tree(options.runningTurnId));

  return {
    ...rendered,
    /** A Turn starts (an id) or ends (`undefined`) in the Session. */
    turn: (runningTurnId: string | undefined) => rendered.rerender(tree(runningTurnId)),
    pushed,
    taskActions,
    holdComposer,
    release,
    blockComposer,
    unblock,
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
const resume = () => screen.queryByRole('button', { name: 'Resume agent' });

describe('the Session of a step whose agent stopped', () => {
  it('resumes the attempt the owner was shown, and stays in this Session', async () => {
    const start = vi.fn(() => Promise.resolve(continued(SESSION_ID)));
    const { pushed } = renderNotice(attempt('stopped'), { startAgentExecution: start });

    expect(await screen.findByText('Attempt 2 · Interrupted')).toBeTruthy();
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

  it('waits while the Composer sends its own message to the attempt', async () => {
    renderNotice(attempt('stopped'), { composerBusy: true });

    const button = await screen.findByRole('button', { name: 'Resume agent' });
    expect(button).toHaveProperty('disabled', true);
    // Not the action to take while it waits: no strong primary fill.
    expect(button.className.split(' ')).not.toContain('bg-action-primary');
  });

  it('opens the Session the answer names when it is another one', async () => {
    const start = vi.fn(() => Promise.resolve(continued('s-other')));
    const { pushed } = renderNotice(attempt('stopped'), { startAgentExecution: start });

    fireEvent.click(await screen.findByRole('button', { name: 'Resume agent' }));

    await waitFor(() => expect(pushed).toEqual(['/sessions/s-other?collection=current']));
  });

  it('offers Retry start when the agent never got its Turn', async () => {
    renderNotice(attempt('session-missing'));

    expect(await screen.findByRole('button', { name: 'Retry start' })).toBeTruthy();
    expect(screen.getByText('Attempt 2 · Did not start')).toBeTruthy();
  });

  it('offers no action to a caller who may only view the Session', async () => {
    const { read } = renderNotice(attempt('stopped'), { canManage: false });

    await read();
    expect(await screen.findByText('Attempt 2 · Interrupted')).toBeTruthy();
    expect(resume()).toBeNull();
    expect(screen.queryByText('You can also resume with a message.')).toBeNull();
  });
});

describe('Continue refused', () => {
  it('says why in one line, with the full reason behind Blocker details, and no Resume agent', async () => {
    renderNotice(attempt('continue-refused'));

    expect(await screen.findByText('The agent cannot resume')).toBeTruthy();
    expect(screen.getByText('2 files changed since it stopped.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Blocker details' })).toBeTruthy();
    expect(resume()).toBeNull();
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
    [
      'when no step is active',
      { ...attempt('stopped'), position: attempt('confirmation').position },
      SESSION_ID,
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

describe('a step that goes on in another Session', () => {
  it('leads there, says what a message here does, and offers no action on the attempt', async () => {
    const { pushed } = renderNotice(attempt('stopped'), { sessionId: 's-earlier' });

    expect(await screen.findByText('This step goes on in another session.')).toBeTruthy();
    expect(screen.getByText(/starts an ordinary conversation/)).toBeTruthy();
    expect(resume()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Go to the session' }));

    await waitFor(() => expect(pushed).toEqual([`/sessions/${SESSION_ID}?collection=current`]));
  });

  it('reads again, slowly, where the step goes on while it says so', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { taskActions } = renderNotice(attempt('stopped'), { sessionId: 's-earlier' });
    await screen.findByText('This step goes on in another session.');
    const reads = taskActions.mock.calls.length;

    act(() => {
      vi.advanceTimersByTime(ELSEWHERE_POLL_MS);
    });

    await waitFor(() => expect(taskActions.mock.calls.length).toBe(reads + 1));
  });
});
