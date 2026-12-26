// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppShell, AppWorkspaceProvider } from '@nevo/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionSnapshot } from '@nevo/specflow-contracts/sessions';
import type { ManagedSessionsApi } from './api';
import { HttpClientError } from '@nevo/http-client';
import { ApiError } from '../../../api';
import { contributeTo } from '../../../app/ui-modules/contracts';
import { createUiRegistry } from '../../../app/ui-modules/registry';
import { UiModulesProvider } from '../../../app/ui-modules/UiModulesProvider';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { NotificationProvider } from '../../../shared/notifications/notifications';
import { installWorkspaceWidth } from '../../../test-support/workspaceWidth.test-support';
import {
  sessionWorkflowNotices,
  type SessionWorkflowHistoryContext,
  type SessionWorkflowNoticeContext,
} from '../extensions/sessionWorkflowNotices';
import { ManagedSession } from './ManagedSession';
import { fixtureSessionId } from './managedSession.stories-support';
import {
  attemptStoppedSnapshot,
  attemptWorkingSnapshot,
  resumedSnapshot,
  transcriptApi,
} from './managedSession.transcript.stories-support';

beforeEach(() => {
  Element.prototype.scrollIntoView = () => undefined;
  Element.prototype.scrollTo = () => undefined;
  window.scrollTo = () => undefined;
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: () => false,
    onchange: null,
  }));
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

let release: (() => void) | undefined;
let unblock: (() => void) | undefined;
let answered: (() => void) | undefined;

/** A contributed notice that shows what the Session screen gave it, and can hold its Composer. */
function ProbeNotice(context: SessionWorkflowNoticeContext) {
  return (
    <>
      <p data-testid="probe">{JSON.stringify(context)}</p>
      <button type="button" onClick={() => (release = context.holdComposer())}>
        Hold
      </button>
      <button
        type="button"
        onClick={() => (unblock = context.blockComposer('Resume is blocked — see above.'))}
      >
        Block
      </button>
      <button type="button" onClick={() => (answered = context.expectAnswer())}>
        Expect
      </button>
      <button type="button" onClick={context.dismissMessageRefusal}>
        Dismiss
      </button>
    </>
  );
}

/** A contributed history entry that names the attempt it ends. */
function ProbeHistoryEntry(context: SessionWorkflowHistoryContext) {
  return <p data-testid="probe-history">{context.attemptId}</p>;
}

const modules = createUiRegistry(
  [sessionWorkflowNotices],
  [
    {
      id: 'probe',
      contributions: [
        contributeTo(sessionWorkflowNotices, {
          id: 'probe',
          Component: ProbeNotice,
          HistoryEntry: ProbeHistoryEntry,
        }),
      ],
    },
  ],
);

function renderSession(
  snapshot: SessionSnapshot,
  workflowSpecification?: { specId: string; collection: 'current' | 'archive' },
  start?: ManagedSessionsApi['start'],
) {
  installWorkspaceWidth(1280);
  render(
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <QueryClientProvider client={new QueryClient()}>
        <UiModulesProvider modules={modules}>
          <NotificationProvider>
            <AppShell navigation={<div>Navigation</div>}>
              <AppWorkspaceProvider>
                <ManagedSession
                  sessionId={fixtureSessionId}
                  owner="owner-1"
                  api={{ ...transcriptApi(snapshot), ...(start ? { start } : {}) }}
                  {...(workflowSpecification ? { workflowSpecification } : {})}
                />
              </AppWorkspaceProvider>
            </AppShell>
          </NotificationProvider>
        </UiModulesProvider>
      </QueryClientProvider>
    </LocalizationProvider>,
  );
}

const specification = { specId: 'spec-converge', collection: 'current' as const };
const stopped = () => {
  const served = attemptStoppedSnapshot();

  return {
    ...served,
    session: { ...served.session, agentStep: { ...served.session.agentStep!, taskId: 't-1' } },
  };
};

describe('notices about the workflow step a Session was made for', () => {
  it('gives the contributed notice the Specification, the step and the Session’s own state', async () => {
    renderSession(stopped(), specification);

    const probe = await screen.findByTestId('probe');
    expect(JSON.parse(probe.textContent ?? '')).toEqual({
      sessionId: fixtureSessionId,
      specId: 'spec-converge',
      collection: 'current',
      step: { stepId: 'design', title: 'Design the solution', attempt: 1, taskId: 't-1' },
      // The agent stopped and its attempt is open: a message continues it.
      messageContinuesAttempt: true,
      composerBusy: false,
      canManage: true,
      attempts: [],
    });
  });

  it('places an ended attempt’s entry at the end of the Turn that finished it, before later Turns', async () => {
    const served = resumedSnapshot();
    const [first] = served.entries;
    const later = served.entries.find((entry) => entry.turnId !== first!.turnId)!;
    const attemptId = '5d1c1a52-8f3e-4a6b-9a0e-3b7f2c9d1e44';
    renderSession(
      {
        ...served,
        session: {
          ...served.session,
          agentStep: { ...served.session.agentStep!, taskId: 't-1' },
          stepAttempts: [
            {
              attemptId,
              stepId: 'design',
              stepTitle: 'Design the solution',
              attempt: 1,
              taskId: 't-1',
              finishedTurnId: first!.turnId,
            },
          ],
        },
      },
      specification,
    );

    const entry = await screen.findByTestId('probe-history');
    expect(entry.textContent).toBe(attemptId);
    const laterEntry = document.querySelector(`[data-entry-id="${later.id}"]`)!;
    expect(
      entry.compareDocumentPosition(laterEntry) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // Flat in the transcript, not on the Composer's notice surface.
    expect(entry.closest('[data-composer-notice]')).toBeNull();
    expect(entry.closest('[data-workflow-history-entry]')).not.toBeNull();
  });

  it('names the running Turn, while a message no longer continues the attempt', async () => {
    renderSession(attemptWorkingSnapshot(), specification);

    const probe = await screen.findByTestId('probe');
    expect(JSON.parse(probe.textContent ?? '')).toMatchObject({
      runningTurnId: expect.any(String) as string,
      messageContinuesAttempt: false,
    });
  });

  it('shows none for a Session without a Specification', async () => {
    renderSession(stopped());

    await screen.findByLabelText('Message');
    expect(screen.queryByTestId('probe')).toBeNull();
  });

  it('shows none for a Session not made for a workflow step', async () => {
    const served = stopped();
    const { agentStep: _agentStep, ...session } = served.session;
    renderSession({ ...served, session }, specification);

    await screen.findByLabelText('Message');
    expect(screen.queryByTestId('probe')).toBeNull();
  });

  it('holds the Composer while the notice resumes the agent, and lets it go after', async () => {
    renderSession(stopped(), specification);
    const editor = await screen.findByLabelText<HTMLTextAreaElement>('Message');
    fireEvent.change(editor, { target: { value: 'Please go on.' } });
    const send = () =>
      screen.getByRole<HTMLButtonElement>('button', { name: 'Resume with a message' });
    expect(send().disabled).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Hold' }));
    expect(send().disabled).toBe(true);
    act(() => release?.());

    expect(send().disabled).toBe(false);
  });

  it('asks for the answer with the ordinary Send while the notice waits for one', async () => {
    const start = vi.fn<ManagedSessionsApi['start']>(() => new Promise(() => undefined));
    renderSession(stopped(), specification, start);
    const editor = await screen.findByLabelText<HTMLTextAreaElement>('Message');

    fireEvent.click(screen.getByRole('button', { name: 'Expect' }));
    expect(editor.placeholder).toBe('Reply to the agent…');
    fireEvent.change(editor, { target: { value: 'Eight hours.' } });
    expect(screen.queryByRole('button', { name: 'Resume with a message' })).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(false);

    // Any other stop keeps its own label.
    act(() => answered?.());
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Expect' }));

    // The answer is a message to the same attempt.
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(start.mock.calls[0]?.[1]).toMatchObject({
        agentAttempt: { attemptId: stopped().session.agentAttempt!.attemptId },
      }),
    );
  });

  it('tells the notice the Composer is busy while its message to the attempt is unanswered', async () => {
    const start = vi.fn<ManagedSessionsApi['start']>(() => new Promise(() => undefined));
    renderSession(stopped(), specification, start);
    const editor = await screen.findByLabelText<HTMLTextAreaElement>('Message');
    fireEvent.change(editor, { target: { value: 'Please go on.' } });

    fireEvent.click(screen.getByRole('button', { name: 'Resume with a message' }));

    await waitFor(() =>
      expect(JSON.parse(screen.getByTestId('probe').textContent ?? '')).toMatchObject({
        composerBusy: true,
        composerBusyReason: 'sending',
      }),
    );
  });

  it('keeps a simple message placeholder once the step’s attempt is over', async () => {
    const served = stopped();
    renderSession(
      {
        ...served,
        session: {
          ...served.session,
          agentAttempt: { ...served.session.agentAttempt!, open: false },
        },
      },
      specification,
    );

    const editor = await screen.findByLabelText<HTMLTextAreaElement>('Message');
    expect(editor.placeholder).toMatch(/^Message .+…$/);
  });

  it('keeps the attempt’s own placeholder while it is open', async () => {
    renderSession(stopped(), specification);

    const editor = await screen.findByLabelText<HTMLTextAreaElement>('Message');
    expect(editor.placeholder).not.toMatch(/does not resume the step/);
  });

  it('while the notice says the agent cannot resume: typing stays, a new message is not sent', async () => {
    const start = vi.fn<ManagedSessionsApi['start']>(() => new Promise(() => undefined));
    renderSession(stopped(), specification, start);
    const editor = await screen.findByLabelText<HTMLTextAreaElement>('Message');
    const send = () =>
      screen.getByRole<HTMLButtonElement>('button', { name: 'Resume with a message' });

    fireEvent.click(screen.getByRole('button', { name: 'Block' }));
    expect(editor.placeholder).toBe('Resume is blocked — see above.');
    fireEvent.change(editor, { target: { value: 'Please go on.' } });
    expect(editor.value).toBe('Please go on.');
    expect(send().disabled).toBe(true);
    fireEvent.submit(editor.closest('form')!);
    expect(start).not.toHaveBeenCalled();

    // The notice no longer says so: the message may resume the agent again.
    act(() => unblock?.());
    expect(send().disabled).toBe(false);
    fireEvent.click(send());
    await waitFor(() => expect(start).toHaveBeenCalledOnce());
  });

  it('gives the notice why the agent could not continue with the answer, and sends it again after', async () => {
    const agent = {
      kind: 'unavailable',
      reason: 'baseline-changed',
      paths: ['docs/notes.md'],
      count: 1,
    };
    const start = vi
      .fn<ManagedSessionsApi['start']>()
      .mockRejectedValueOnce(
        new ApiError({
          kind: 'conflict',
          operation: 'sessions.start',
          outcome: 'not-applied',
          retryable: false,
          status: 409,
          code: 'TURN_CONFLICT',
          cause: new HttpClientError('409', {
            kind: 'http',
            status: 409,
            data: { code: 'TURN_CONFLICT', details: { reason: 'agent-attempt-refused', agent } },
          }),
        }),
      )
      .mockReturnValue(new Promise(() => undefined));
    renderSession(stopped(), specification, start);
    const editor = await screen.findByLabelText<HTMLTextAreaElement>('Message');
    const probe = () => JSON.parse(screen.getByTestId('probe').textContent ?? '') as object;
    const send = () =>
      screen.getByRole<HTMLButtonElement>('button', { name: 'Resume with a message' });
    fireEvent.change(editor, { target: { value: 'Eight hours.' } });
    fireEvent.click(send());

    await waitFor(() => expect(probe()).toMatchObject({ messageRefusal: agent }));
    expect(editor.value).toBe('Eight hours.');
    // Once the notice shows the reason, no second text points to it elsewhere.
    fireEvent.click(screen.getByRole('button', { name: 'Block' }));
    expect(screen.queryByText(/cannot continue this attempt now/)).toBeNull();

    // Checked again: the same answer goes out.
    act(() => unblock?.());
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(probe()).not.toHaveProperty('messageRefusal');
    expect(screen.queryByText(/cannot continue this attempt now/)).toBeNull();
    fireEvent.click(send());
    await waitFor(() => expect(start).toHaveBeenCalledTimes(2));
    expect(start.mock.calls[1]?.[1]).toMatchObject({ message: 'Eight hours.' });
  });

  it('still retries a kept request while the agent cannot resume: it was sent before', async () => {
    const start = vi.fn<ManagedSessionsApi['start']>().mockRejectedValue(
      new ApiError({
        kind: 'timeout',
        operation: 'sessions.start',
        outcome: 'unknown',
        retryable: true,
      }),
    );
    renderSession(stopped(), specification, start);
    const editor = await screen.findByLabelText<HTMLTextAreaElement>('Message');
    fireEvent.change(editor, { target: { value: 'Please go on.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Resume with a message' }));
    const retry = await screen.findByRole('button', { name: 'Retry sending' });

    fireEvent.click(screen.getByRole('button', { name: 'Block' }));
    fireEvent.click(retry);

    await waitFor(() => expect(start).toHaveBeenCalledTimes(2));
    expect(start.mock.calls[1]).toEqual(start.mock.calls[0]);
  });
});

describe('a change of its Task the agent asks for', () => {
  const messageId = '6b1f0a52-1c3d-4e5f-8a9b-0c1d2e3f4a5c';
  const asking = (state: 'open' | 'allowed'): SessionSnapshot => {
    const served = stopped();
    const attempt = served.session.agentAttempt!;

    return {
      ...served,
      session: {
        ...served.session,
        capabilities: { ...served.session.capabilities, taskChange: true },
        agentAttempt: {
          ...attempt,
          messages:
            state === 'open'
              ? []
              : [{ messageId, text: 'The owner allowed it.', sentAt: 'x', state: 'queued' }],
          taskChanges: [
            {
              proposalId: 'p-1',
              taskId: 't-1',
              reason: 'The design says so.',
              proposedAt: '2026-12-15T11:40:00.000Z',
              state,
              ...(state === 'open' ? {} : { messageId }),
            },
          ],
        },
      },
    };
  };

  const given = async () =>
    JSON.parse((await screen.findByTestId('probe')).textContent ?? '') as {
      taskChanges?: unknown;
    };

  it('gives it to the notice, and the header asks for a response', async () => {
    renderSession(asking('open'), specification);

    expect((await given()).taskChanges).toMatchObject({
      changes: [{ proposalId: 'p-1' }],
      canAnswer: true,
    });
    expect(screen.getByText('Response required')).toBeTruthy();
  });

  it('shows the answer in place of the message that waits for the agent', async () => {
    renderSession(asking('allowed'), specification);

    await given();
    expect(document.querySelector('[data-task-change-answer="allowed"]')?.textContent).toBe(
      'Allowed',
    );
    expect(screen.queryByText('The owner allowed it.')).toBeNull();
    expect(screen.queryByText('Response required')).toBeNull();
  });
});
