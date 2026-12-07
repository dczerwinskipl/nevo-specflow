// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
import {
  ATTEMPT_ID,
  agentAttemptProjection,
  type AttemptCase,
} from '../../execution/agent/agentAttempt.stories-support';
import { SESSION_ID } from '../../execution/agent/agentStart.stories-support';
import { refusal } from '../../execution/ProjectWorkflowExecution.stories-support';
import { StepContinueNotice } from './StepContinueNotice';

afterEach(() => {
  cleanup();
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

function renderNotice(
  projection: WorkflowActionProjection,
  options: {
    readonly startAgentExecution?: WorkflowExecutionApi['startAgentExecution'];
    /** The Session shown (the attempt's own by default). */
    readonly sessionId?: string;
    readonly runningTurnId?: string;
    readonly collection?: 'current' | 'archive';
    readonly composerBusy?: boolean;
  } = {},
) {
  stubLayoutApis();
  const startAgentExecution = options.startAgentExecution ?? vi.fn(never);
  const taskActions = vi.fn(() => Promise.resolve(projection));
  const services = createSpecFlowAppServices({
    taskAuthoringApi: fakeTaskAuthoringApi({ taskActions }),
    workflowExecutionApi: {
      ...createSpecFlowAppServices().workflowExecutionApi,
      startAgentExecution,
    },
  });
  const { history, pushed } = pushedLocations();
  const client = createSpecFlowQueryClient();
  const rendered = render(
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services} history={history}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <StepContinueNotice
            sessionId={options.sessionId ?? SESSION_ID}
            specId={SPEC}
            collection={options.collection ?? 'current'}
            step={{ stepId: 'implement', taskId: TASK }}
            {...(options.runningTurnId ? { runningTurnId: options.runningTurnId } : {})}
            messageContinuesAttempt
            composerBusy={options.composerBusy ?? false}
          />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );

  return {
    ...rendered,
    pushed,
    startAgentExecution,
    taskActions,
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

describe('the Session of a step whose agent stopped', () => {
  it('resumes the attempt the owner was shown, and stays in this Session', async () => {
    const start = vi.fn(() => Promise.resolve(continued(SESSION_ID)));
    const { pushed } = renderNotice(attempt('stopped'), { startAgentExecution: start });

    expect(await screen.findByText(/Attempt 2 · the agent stopped without a result/)).toBeTruthy();
    expect(screen.getByText(/write it below and send it/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Resume agent' }));

    await waitFor(() =>
      expect(start).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        { requestId: expect.any(String) as string, expected: { step: 'implement', attempt: 2 } },
      ),
    );
    await waitFor(() => expect(start).toHaveReturned());
    expect(pushed).toEqual([]);
  });

  it('opens the Session the answer names when it is another one', async () => {
    const start = vi.fn(() => Promise.resolve(continued('s-other')));
    const { pushed } = renderNotice(attempt('stopped'), { startAgentExecution: start });

    fireEvent.click(await screen.findByRole('button', { name: 'Resume agent' }));

    await waitFor(() => expect(pushed).toEqual(['/sessions/s-other?collection=current']));
  });

  it('says why Continue is refused and offers no Resume agent that would fail', async () => {
    renderNotice(attempt('continue-refused'));

    expect(await screen.findByText(/2 files changed since it stopped/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Resume agent' })).toHaveProperty('disabled', true);
  });

  it('shows why a Continue refused when it was sent was refused, and opens nothing', async () => {
    const start = vi.fn(() =>
      Promise.reject(
        refusal('WORKFLOW_AGENT_UNAVAILABLE', {
          details: {
            agent: { kind: 'unavailable', reason: 'baseline-changed', paths: ['a.md'], count: 1 },
          },
        }),
      ),
    );
    const { pushed } = renderNotice(attempt('stopped'), { startAgentExecution: start });

    fireEvent.click(await screen.findByRole('button', { name: 'Resume agent' }));

    expect(await screen.findByText(/1 file changed since it stopped/)).toBeTruthy();
    expect(pushed).toEqual([]);
  });

  it('waits while the Composer sends its own message to the attempt', async () => {
    renderNotice(attempt('stopped'), { composerBusy: true });

    expect(await screen.findByRole('button', { name: 'Resume agent' })).toHaveProperty(
      'disabled',
      true,
    );
  });

  it('offers Retry start when the agent never got its Turn', async () => {
    renderNotice(attempt('session-missing'));

    expect(await screen.findByRole('button', { name: 'Retry start' })).toBeTruthy();
    expect(screen.getByText(/the agent did not start/)).toBeTruthy();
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
});

describe('nothing either', () => {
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
  it('leads there and offers no action', async () => {
    const { pushed } = renderNotice(attempt('stopped'), { sessionId: 's-earlier' });

    expect(await screen.findByText(/This step goes on in another session/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Resume agent' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open that session' }));

    await waitFor(() => expect(pushed).toEqual([`/sessions/${SESSION_ID}?collection=current`]));
  });
});
