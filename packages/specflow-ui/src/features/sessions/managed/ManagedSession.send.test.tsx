// @vitest-environment jsdom
import { NotificationProvider } from '../../../shared/notifications/notifications';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppShell, AppWorkspaceProvider } from '@nevo/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpClientError } from '@nevo/http-client';
import type { SessionSnapshot } from '@nevo/specflow-contracts/sessions';
import { ApiError } from '../../../api';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { installWorkspaceWidth } from '../../../test-support/workspaceWidth.test-support';
import type { ManagedSessionsApi } from './api';
import { ManagedSession } from './ManagedSession';
import { liveFixtureApi } from './managedSession.liveFeed.stories-support';
import {
  fixtureApi,
  fixtureSessionId,
  providerFixture,
  sessionFixture,
  withRuntimeTitles,
} from './managedSession.stories-support';

beforeEach(() => {
  Element.prototype.scrollIntoView = () => undefined;
  Element.prototype.scrollTo = () => undefined;
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => undefined;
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
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderSession(
  start: ManagedSessionsApi['start'],
  overrides: Partial<ManagedSessionsApi> = {},
  snapshot: SessionSnapshot = sessionFixture(),
) {
  installWorkspaceWidth(1280);
  const api = { ...fixtureApi(withRuntimeTitles(snapshot)), start, ...overrides };

  render(
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <NotificationProvider>
          <AppShell navigation={<div>Navigation</div>}>
            <AppWorkspaceProvider>
              <ManagedSession sessionId={fixtureSessionId} owner="owner-1" api={api} />
            </AppWorkspaceProvider>
          </AppShell>
        </NotificationProvider>
      </QueryClientProvider>
    </LocalizationProvider>,
  );
}

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

async function typeAndSend(message: string) {
  await settle();
  const editor = await screen.findByLabelText('Message');
  fireEvent.change(editor, { target: { value: message } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await settle();

  return editor as HTMLTextAreaElement;
}

/** The bubbles saying what these tests send. */
const sentMessages = () =>
  screen
    .queryAllByText('Please review', { ignore: 'textarea' })
    .map((message) => message.textContent);

const refusal = (code: string) =>
  new ApiError({
    kind: 'conflict',
    operation: 'sessions.start',
    outcome: 'not-applied',
    retryable: false,
    status: 409,
    code,
  });

describe('the Composer Send', () => {
  it('shows the send at once and takes the next message while the Runtime has not answered', async () => {
    let answer!: (value: { turnId: string }) => void;
    const start = vi.fn<ManagedSessionsApi['start']>(
      () => new Promise((resolve) => (answer = resolve)),
    );
    renderSession(start);

    const editor = await typeAndSend('Please review');

    expect(screen.getByRole('status', { name: 'Sending…' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
    expect(editor.disabled).toBe(false);
    expect(document.activeElement).toBe(editor);
    expect(editor.value).toBe('');
    expect(sentMessages()).toEqual(['Please review']);
    fireEvent.change(editor, { target: { value: 'And the tests' } });
    // No second request while the first is in flight.
    fireEvent.submit(editor.closest('form')!);
    await settle();
    expect(start).toHaveBeenCalledOnce();

    await act(async () => {
      answer({ turnId: 'turn-2' });
      await Promise.resolve();
    });
    await settle();
    expect(screen.queryByRole('status', { name: 'Sending…' })).toBeNull();
    expect(editor.value).toBe('And the tests');
  });

  it('says in plain words why the Runtime refused it and keeps the message', async () => {
    renderSession(vi.fn<ManagedSessionsApi['start']>().mockRejectedValue(refusal('TURN_CONFLICT')));

    const editor = await typeAndSend('Please review');

    expect(screen.getByText(/writing to this checkout right now/)).toBeTruthy();
    expect(sentMessages()).toEqual([]);
    expect(editor.disabled).toBe(false);
    expect(editor.value).toBe('Please review');
    expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy();
  });

  it('keeps a send whose answer timed out and says it may still start', async () => {
    const start = vi.fn<ManagedSessionsApi['start']>().mockRejectedValue(
      new ApiError({
        kind: 'timeout',
        operation: 'sessions.start',
        outcome: 'unknown',
        retryable: true,
      }),
    );
    renderSession(start);

    const editor = await typeAndSend('Please review');

    expect(screen.getByText(/does not know whether the message arrived/)).toBeTruthy();
    expect(sentMessages()).toEqual([]);
    expect(editor.value).toBe('Please review');
    start.mockReturnValue(new Promise(() => undefined));
    fireEvent.click(screen.getByRole('button', { name: 'Retry sending' }));
    await settle();
    // The Composer is in use again, as after the first press.
    expect(sentMessages()).toEqual(['Please review']);
    expect(document.activeElement).toBe(editor);
    // The retry is the same request (its id makes it run at most once).
    expect(start.mock.calls[1]).toEqual(start.mock.calls[0]);
  });

  it('releases the Composer on a recovery refusal: nothing was started, and says the way on', async () => {
    const start = vi.fn<ManagedSessionsApi['start']>().mockRejectedValue(
      new ApiError({
        kind: 'recovery-required',
        operation: 'sessions.start',
        // The transport keeps this code open for every command; a start refused it definitely.
        outcome: 'unknown',
        retryable: false,
        status: 409,
        code: 'SESSION_RECOVERY_REQUIRED',
      }),
    );
    renderSession(start);

    const editor = await typeAndSend('Please review');

    expect(screen.getByText(/Start a new Session to go on/)).toBeTruthy();
    expect(screen.queryByText(/does not know whether the message arrived/)).toBeNull();
    expect(editor.disabled).toBe(false);
    expect(editor.value).toBe('Please review');
    expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy();
  });

  it('names a refused work mode and model pair instead of calling the model unavailable', async () => {
    const start = vi.fn<ManagedSessionsApi['start']>().mockRejectedValue(
      new ApiError({
        kind: 'validation',
        operation: 'sessions.start',
        outcome: 'not-applied',
        retryable: false,
        status: 422,
        code: 'MODEL_UNSUPPORTED',
        cause: new HttpClientError('422', {
          kind: 'http',
          status: 422,
          data: {
            code: 'MODEL_UNSUPPORTED',
            details: { reason: 'mode-model-unsupported', field: 'providerModeId' },
          },
        }),
      }),
    );
    renderSession(start);

    const editor = await typeAndSend('Please review');

    expect(screen.getByText(/work mode does not run this model/)).toBeTruthy();
    expect(screen.queryByText(/The chosen model is not available/)).toBeNull();
    expect(editor.disabled).toBe(false);
  });

  it.each([
    ['did not arrive: frees the message to edit', false],
    ['arrived: confirms it with the same request', true],
  ])('checks the Session after a lost answer; the message %s', async (_name, arrived) => {
    const timeout = new ApiError({
      kind: 'timeout',
      operation: 'sessions.start',
      outcome: 'unknown',
      retryable: true,
    });
    const start = vi
      .fn<ManagedSessionsApi['start']>()
      .mockRejectedValueOnce(timeout)
      .mockResolvedValue({ turnId: 'turn-2' });
    const served = withRuntimeTitles(sessionFixture());
    const snapshot = vi.fn<ManagedSessionsApi['snapshot']>().mockResolvedValue(served);
    renderSession(start, { snapshot });
    const editor = await typeAndSend('Please review');
    expect(editor.disabled).toBe(true);
    if (arrived) {
      snapshot.mockResolvedValue({
        ...served,
        entries: [
          ...served.entries,
          {
            id: 'arrived',
            turnId: 'turn-2',
            ordinal: 9,
            revision: 1,
            kind: 'request',
            createdAt: '2026-10-25T10:05:00Z',
            text: { text: 'Please review', complete: true },
          },
        ],
      });
    }

    fireEvent.click(screen.getByRole('button', { name: 'Check the Session' }));
    await settle();

    if (arrived) {
      expect(start).toHaveBeenCalledTimes(2);
      expect(start.mock.calls[1]).toEqual(start.mock.calls[0]);
      expect(editor.value).toBe('');
    } else {
      expect(start).toHaveBeenCalledOnce();
      expect(editor.disabled).toBe(false);
      expect(editor.value).toBe('Please review');
      expect(screen.queryByText(/does not know whether the message arrived/)).toBeNull();
      expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy();
    }
  });

  it('says before sending that the work mode does not run the model, and does not send', async () => {
    const provider = providerFixture();
    const start = vi.fn<ManagedSessionsApi['start']>();
    const served = sessionFixture();
    renderSession(
      start,
      {
        providers: () =>
          Promise.resolve({
            items: [
              {
                ...provider,
                providerModes: provider.providerModes!.map((mode) =>
                  mode.modeId === 'default' ? { ...mode, modelIds: ['mock-standard'] } : mode,
                ),
              },
            ],
          }),
      },
      {
        ...served,
        session: { ...served.session, modelId: 'mock-fast', providerModeId: 'default' },
      },
    );
    await settle();
    const editor = await screen.findByLabelText('Message');
    fireEvent.change(editor, { target: { value: 'Please review' } });
    await settle();

    expect(
      screen.getByText('Agent does not run Fast. Pick another model or work mode to send.'),
    ).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(true);
    fireEvent.submit(editor.closest('form')!);
    await settle();
    expect(start).not.toHaveBeenCalled();
  });

  it('sends where crypto.randomUUID is missing (plain http)', async () => {
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
    const start = vi.fn<ManagedSessionsApi['start']>().mockResolvedValue({ turnId: 'turn-2' });
    renderSession(start);

    await typeAndSend('Please review');

    expect(start).toHaveBeenCalledOnce();
    expect(start.mock.calls[0]![1].requestId).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('the conversation', () => {
  it('says an interrupted Turn once, with the SpecFlow notice that caused it, apart from the agent words', async () => {
    const served = sessionFixture();
    const turnId = served.entries[0]!.turnId;
    renderSession(
      vi.fn<ManagedSessionsApi['start']>(),
      {},
      {
        ...served,
        history: { hasOlder: false },
        entries: [
          served.entries[0]!,
          {
            id: 'agent-commentary',
            turnId,
            ordinal: 2,
            revision: 1,
            kind: 'commentary',
            createdAt: '2026-10-25T10:00:01Z',
            text: { text: 'Reading the files.', complete: true },
          },
          {
            id: 'notice',
            turnId,
            ordinal: 3,
            revision: 1,
            kind: 'commentary',
            notice: { severity: 'error' },
            createdAt: '2026-10-25T10:00:02Z',
            text: { text: 'SpecFlow stopped the Claude process.', complete: true },
          },
          {
            id: 'outcome',
            turnId,
            ordinal: 4,
            revision: 1,
            kind: 'outcome',
            createdAt: '2026-10-25T10:00:03Z',
            text: { text: 'interrupted', complete: true },
            error: { code: 'PROCESS_STOPPED', message: 'The agent process stopped.' },
          },
        ],
      },
    );
    await settle();

    // The error notice is the cause of the interruption: said once, in the Turn's outcome event,
    // never as a row of its own.
    expect(document.querySelector('[data-entry-id="notice"]')).toBeNull();
    const commentary = document.querySelector('[data-entry-id="agent-commentary"]')!;
    expect(commentary.textContent).not.toContain('SpecFlow');
    const outcome = document.querySelector('[data-entry-id="outcome"]')!;
    expect(outcome.getAttribute('data-turn-outcome')).toBe('interrupted');
    expect(outcome.querySelector('svg')).toBeTruthy();
    expect(outcome.textContent).toContain('Turn interrupted');
    expect(outcome.textContent).toContain('SpecFlow stopped the Claude process.');
    expect(document.body.textContent?.match(/SpecFlow stopped the Claude process/g)).toHaveLength(
      1,
    );
  });
});

/** The Runtime's definite refusal of a message to an agent attempt, with its reason. */
const attemptRefusal = (reason: string) =>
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
      data: { code: 'TURN_CONFLICT', details: { reason } },
    }),
  });

describe("the Composer of an open agent attempt's Session", () => {
  const ATTEMPT = '00000000-0000-4000-8000-0000000000a1';
  const M1 = '00000000-0000-4000-8000-0000000000f1';
  type Attempt = NonNullable<SessionSnapshot['session']['agentAttempt']>;
  /** The Session an agent attempt works in (`open`) or last worked in; `working`: its Turn runs. */
  function attemptSession(working: boolean, attempt: Partial<Attempt> = {}): SessionSnapshot {
    const served = sessionFixture();

    return {
      ...served,
      session: {
        ...served.session,
        // As the Runtime projects them: Start waits for the running Turn, a message does not.
        capabilities: {
          ...served.session.capabilities,
          start: !working,
          cancel: working,
          message: true,
        },
        agentAttempt: { attemptId: ATTEMPT, open: true, input: 'live', messages: [], ...attempt },
      },
      ...(working
        ? {
            activeTurn: {
              turnId: served.entries[0]!.turnId,
              state: 'active' as const,
              revision: 1,
              startedAt: '2026-10-25T10:00:00Z',
            },
          }
        : {}),
    };
  }

  const queued = (text: string) => ({ messageId: M1, text, sentAt: 't', state: 'queued' as const });

  it('lets the owner persist a mode change while the workflow attempt stays open', async () => {
    const served = withRuntimeTitles(attemptSession(true));
    const selected = vi.fn<ManagedSessionsApi['selectMode']>((_id, input) =>
      Promise.resolve({
        session: { ...served.session, mode: input.mode, providerModeId: input.providerModeId },
      }),
    );
    renderSession(vi.fn<ManagedSessionsApi['start']>(), { selectMode: selected }, served);
    await settle();

    const picker = await screen.findByRole<HTMLButtonElement>('button', { name: /Work mode/i });
    expect(picker.disabled).toBe(false);
    fireEvent.pointerDown(picker);
    fireEvent.click(picker);
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Plan' }));
    await settle();

    expect(selected).toHaveBeenCalledWith(
      fixtureSessionId,
      expect.objectContaining({ mode: 'read-only', providerModeId: 'plan' }),
    );
  });

  it('while the agent works, takes an instruction for the same attempt, then shows it Queued', async () => {
    let sent = false;
    const start = vi.fn<ManagedSessionsApi['start']>(() => {
      sent = true;

      return Promise.resolve({ turnId: 'turn-1', delivery: 'delivered' });
    });
    const text = 'Be careful: the write must be transactional.';
    const snapshot = vi.fn<ManagedSessionsApi['snapshot']>(() =>
      Promise.resolve(
        withRuntimeTitles(attemptSession(true, sent ? { messages: [queued(text)] } : {})),
      ),
    );
    renderSession(start, { snapshot }, attemptSession(true));
    await settle();

    const editor = await screen.findByLabelText<HTMLTextAreaElement>('Message');
    expect(editor.disabled).toBe(false);
    expect(editor.placeholder).toMatch(/^Add an instruction for /);
    expect(screen.queryByText(/would run outside/)).toBeNull();
    // Nothing typed: Stop stays; a typed message turns the same action into Send.
    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
    fireEvent.change(editor, { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await settle();

    const request = start.mock.calls[0]![1];
    // The attempt keeps its agent/model, while its queued Turn captures the saved Session mode.
    expect(Object.keys(request).sort()).toEqual(['agentAttempt', 'message', 'mode', 'requestId']);
    expect(request).toMatchObject({
      message: text,
      mode: 'read-only',
      agentAttempt: { attemptId: ATTEMPT },
    });
    expect(editor.value).toBe('');
    // Not delivered until the agent's conversation shows it: Queued, its meaning a tooltip.
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getByLabelText(/^Queued\. .* gets it at its next step\.$/)).toBeTruthy();
  });

  it('says Delivered on a message the agent was given, and Not delivered once the attempt ended', async () => {
    const served = attemptSession(false, {
      open: false,
      messages: [{ ...queued('Also add a rollback test.'), state: 'not-delivered' }],
    });
    renderSession(
      vi.fn<ManagedSessionsApi['start']>(),
      {},
      {
        ...served,
        entries: [{ ...served.entries[0]!, id: M1.replace('f1', 'e1'), delivery: 'delivered' }],
      },
    );
    await settle();

    expect(
      screen.getByLabelText(/^Delivered\. .*does not show whether it acted on it\.$/),
    ).toBeTruthy();
    expect(screen.getByText('Also add a rollback test.')).toBeTruthy();
    expect(screen.getByLabelText(/^Not delivered\. The attempt ended/)).toBeTruthy();
    // An ended attempt takes no message: the Composer is the Session's own.
    expect((await screen.findByLabelText<HTMLTextAreaElement>('Message')).placeholder).toMatch(
      /^Message /,
    );
  });

  it('says why the attempt did not continue, beside its queued message', async () => {
    renderSession(
      vi.fn<ManagedSessionsApi['start']>(),
      {},
      attemptSession(false, {
        messages: [queued('Check the index.')],
        continueRefusal: {
          reason: 'baseline-changed',
          message: 'Files changed since the agent stopped: a.ts. Commit or undo them.',
        },
      }),
    );
    await settle();

    expect(screen.getByText('Check the index.')).toBeTruthy();
    expect(
      screen.getByText(/did not continue: Files changed since the agent stopped/),
    ).toBeTruthy();
  });

  it('says a refused resume in its own words, not the Runtime message', async () => {
    renderSession(
      vi.fn<ManagedSessionsApi['start']>(),
      {},
      attemptSession(false, {
        messages: [queued('Check the index.')],
        continueRefusal: {
          reason: 'native-resume-refused',
          message: 'The provider refused to resume this conversation at the last attempt.',
        },
      }),
    );
    await settle();

    expect(
      screen.getByText(/did not continue: the provider refused to resume its conversation/),
    ).toBeTruthy();
    expect(screen.queryByText(/at the last attempt/)).toBeNull();
  });

  it.each([
    ['the agent is stopped and its provider cannot run a Turn', false, 'Resume with a message'],
    ['the outcome of its Turn is unknown', true, 'Send'],
  ] as const)('takes no message while the Runtime refuses one (%s)', async (_, running, action) => {
    const start = vi.fn<ManagedSessionsApi['start']>();
    const served = attemptSession(running);
    renderSession(
      start,
      {},
      {
        ...served,
        session: {
          ...served.session,
          readiness: running ? 'requiresAttention' : 'authenticationRequired',
          capabilities: { ...served.session.capabilities, start: false, message: false },
        },
        ...(served.activeTurn
          ? { activeTurn: { ...served.activeTurn, state: 'unknown' as const } }
          : {}),
      },
    );
    await settle();

    const editor = await screen.findByLabelText<HTMLTextAreaElement>('Message');
    fireEvent.change(editor, { target: { value: 'Go on.' } });
    const button = screen.getByRole<HTMLButtonElement>('button', { name: action });
    expect(button.disabled).toBe(true);
    fireEvent.keyDown(editor, { key: 'Enter' });
    await settle();
    expect(start).not.toHaveBeenCalled();
  });

  it('offers no message to the attempt of an archived Session', async () => {
    const served = attemptSession(false);
    renderSession(
      vi.fn<ManagedSessionsApi['start']>(),
      {},
      {
        ...served,
        session: {
          ...served.session,
          archivedAt: '2026-10-25T11:00:00Z',
          capabilities: { ...served.session.capabilities, start: false, message: false },
        },
      },
    );
    await settle();

    expect(screen.queryByLabelText('Message')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Resume with a message' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
  });

  it('keeps the draft and blocks Send while the Turn outcome is unknown, across a re-render', async () => {
    const start = vi
      .fn<ManagedSessionsApi['start']>()
      .mockResolvedValue({ turnId: 'turn-1', delivery: 'delivered' });
    const working = withRuntimeTitles(attemptSession(true));
    const live = liveFixtureApi(working);
    renderSession(start, { ...live.api, start }, working);
    await settle();
    await act(() => live.watched());
    const projection = (unknown: boolean) => ({
      session: {
        ...working.session,
        capabilities: { ...working.session.capabilities, message: !unknown, cancel: !unknown },
      },
      activeTurn: {
        ...working.activeTurn!,
        state: unknown ? ('unknown' as const) : ('active' as const),
      },
      currentActivity: null,
      interaction: null,
    });
    const send = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Send' });

    const editor = await screen.findByLabelText<HTMLTextAreaElement>('Message');
    fireEvent.change(editor, { target: { value: 'Half of an instruction' } });
    await act(async () => {
      live.pushChange({ kind: 'session', changes: { projection: projection(true) } });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // Unknown: the owner keeps typing, Send stays off and the notice says to check first.
    expect(screen.getByText(/Nothing can be sent until the outcome is checked/)).toBeTruthy();
    expect(editor.disabled).toBe(false);
    expect(editor.value).toBe('Half of an instruction');
    fireEvent.change(editor, { target: { value: 'Half of an instruction, finished' } });
    expect(send().disabled).toBe(true);
    fireEvent.submit(editor.closest('form')!);
    await settle();
    expect(start).not.toHaveBeenCalled();

    // Back to running: the same draft, and Send again.
    await act(async () => {
      live.pushChange({ kind: 'session', changes: { projection: projection(false) } });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.queryByText(/Nothing can be sent until the outcome is checked/)).toBeNull();
    expect(editor.value).toBe('Half of an instruction, finished');
    expect(send().disabled).toBe(false);

    // A re-render (the view opened again) still holds the draft, and sends it.
    cleanup();
    renderSession(start, { ...liveFixtureApi(working).api, start }, working);
    await settle();
    const reopened = await screen.findByLabelText<HTMLTextAreaElement>('Message');
    expect(reopened.value).toBe('Half of an instruction, finished');
    fireEvent.click(send());
    await settle();
    expect(start.mock.calls[0]![1]).toMatchObject({ message: 'Half of an instruction, finished' });
  });

  it('leaves an unknown outcome refusal to the unknown outcome alert alone', async () => {
    const start = vi
      .fn<ManagedSessionsApi['start']>()
      .mockRejectedValue(attemptRefusal('agent-outcome-unknown'));
    const working = withRuntimeTitles(attemptSession(true));
    const live = liveFixtureApi(working);
    renderSession(start, { ...live.api, start }, working);
    await settle();
    await act(() => live.watched());
    const editor = await screen.findByLabelText<HTMLTextAreaElement>('Message');
    fireEvent.change(editor, { target: { value: 'Raced the unknown outcome' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await settle();
    await act(async () => {
      live.pushChange({
        kind: 'session',
        changes: {
          projection: {
            session: {
              ...working.session,
              capabilities: { ...working.session.capabilities, message: false, cancel: false },
            },
            activeTurn: { ...working.activeTurn!, state: 'unknown' },
            currentActivity: null,
            interaction: null,
          },
        },
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(screen.getByText(/Nothing can be sent until the outcome is checked/)).toBeTruthy();
    expect(screen.queryByText(/cannot tell whether the agent's last Turn/)).toBeNull();
    expect(editor.value).toBe('Raced the unknown outcome');
  });

  it('with the agent stopped, the same action continues the attempt', async () => {
    const start = vi
      .fn<ManagedSessionsApi['start']>()
      .mockResolvedValue({ turnId: 'turn-2', delivery: 'continued' });
    renderSession(start, {}, attemptSession(false));
    await settle();

    const editor = await screen.findByLabelText<HTMLTextAreaElement>('Message');
    expect(editor.placeholder).toMatch(/^Message /);
    fireEvent.change(editor, { target: { value: 'Please continue with the tests.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Resume with a message' }));
    await settle();

    expect(start.mock.calls[0]![1]).toMatchObject({ agentAttempt: { attemptId: ATTEMPT } });
  });

  it.each([
    ['agent-attempt-closed', /attempt ended before your message reached it/],
    ['agent-attempt-refused', /cannot continue this attempt now/],
    // Only the agent's execution claim is unknown: this Session shows no unknown outcome alert.
    ['agent-outcome-unknown', /cannot tell whether the agent's last Turn is still running/],
  ])('keeps the message when the attempt refuses it (%s)', async (reason, copy) => {
    const start = vi.fn<ManagedSessionsApi['start']>().mockRejectedValue(attemptRefusal(reason));
    renderSession(start, {}, attemptSession(false));
    await settle();
    const editor = await screen.findByLabelText<HTMLTextAreaElement>('Message');
    fireEvent.change(editor, { target: { value: 'Too late?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Resume with a message' }));
    await settle();

    expect(screen.getByText(copy)).toBeTruthy();
    expect(editor.value).toBe('Too late?');
  });
});

describe('ManagedSession checkout write-lock notice', () => {
  it('shows a discreet read-only notice above the composer when checkoutWriteLock supports read-only fallback', async () => {
    const start = vi.fn<ManagedSessionsApi['start']>();
    const base = sessionFixture();
    const snap: SessionSnapshot = {
      ...base,
      session: { ...base.session, mode: 'workspace-write' },
      checkoutWriteLock: { active: true, readOnlyFallback: true },
    };
    renderSession(start, {}, snap);
    await settle();

    expect(await screen.findByText(/another agent is working on this checkout/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Work mode: Read only' })).toBeTruthy();
    expect(screen.getByLabelText('Message')).toBeTruthy();
  });

  it.each([
    [
      'answers read-only until the Git operation ends',
      true,
      /^Until it ends, the agent answers read-only\.$/,
    ],
    // Also with an open attempt: neither read-only is promised nor the provider blamed.
    [
      'does not promise read-only where there is none',
      false,
      /^Until it ends, the agent cannot answer\.$/,
    ],
  ])('%s', async (_name, readOnlyFallback, says) => {
    const base = sessionFixture();
    renderSession(
      vi.fn<ManagedSessionsApi['start']>(),
      {},
      {
        ...base,
        session: { ...base.session, mode: 'workspace-write' },
        checkoutWriteLock: {
          active: true,
          readOnlyFallback,
          gitOperation: { kind: 'rebase', startedBy: 'git' },
        },
      },
    );
    await settle();

    expect(await screen.findByText(/^Rebase in progress/)).toBeTruthy();
    expect(screen.getByText(says)).toBeTruthy();
    expect(screen.queryByText(/another agent/i)).toBeNull();
    expect(screen.queryByText(/does not support read-only/i)).toBeNull();
  });

  it('tracks checkoutWriteLock based on the selected composer mode rather than only session.mode', async () => {
    const base = sessionFixture();
    const lockedReadOnlySession: SessionSnapshot = {
      ...base,
      session: { ...base.session, mode: 'read-only', providerModeId: 'plan' },
      checkoutWriteLock: { active: true, readOnlyFallback: true },
    };
    const provider = {
      ...providerFixture(),
      modes: ['read-only', 'workspace-write'] as ('read-only' | 'workspace-write')[],
      defaultModeId: 'plan',
      providerModes: [
        {
          modeId: 'plan',
          nativeMode: 'plan',
          title: 'Plan',
          mode: 'read-only' as const,
          readiness: 'ready' as const,
        },
        {
          modeId: 'auto',
          nativeMode: 'auto',
          title: 'Auto',
          mode: 'workspace-write' as const,
          readiness: 'ready' as const,
        },
      ],
    };
    let served = lockedReadOnlySession;
    const snapshot = vi.fn<ManagedSessionsApi['snapshot']>(() =>
      Promise.resolve(withRuntimeTitles(served)),
    );
    renderSession(
      vi.fn<ManagedSessionsApi['start']>(),
      { snapshot, providers: () => Promise.resolve({ items: [provider] }) },
      lockedReadOnlySession,
    );
    await settle();

    // When the composer is in read-only (Plan), no write-lock notice is shown.
    expect(screen.queryByText(/another agent is working on this checkout/i)).toBeNull();

    // Switching the composer to workspace-write (Auto) surfaces the write-lock notice and enables lock polling.
    const modeTrigger = await screen.findByRole('button', { name: /Work mode/i });
    fireEvent.pointerDown(modeTrigger);
    fireEvent.click(modeTrigger);
    const autoItem = await screen.findByRole('menuitemradio', { name: 'Auto' });
    fireEvent.click(autoItem);
    await settle();

    expect(await screen.findByText(/another agent is working on this checkout/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Work mode: Read only' })).toBeTruthy();

    // The lock does not overwrite the user choice. Once it clears, that choice is shown again.
    const unlocked: SessionSnapshot = {
      ...lockedReadOnlySession,
      checkoutWriteLock: undefined,
    };
    served = unlocked;
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await settle();
    expect(screen.getByRole('button', { name: 'Work mode: Auto' })).toBeTruthy();
    expect(screen.queryByText(/another agent is working on this checkout/i)).toBeNull();

    // Switching back to Plan hides the notice again.
    fireEvent.pointerDown(modeTrigger);
    fireEvent.click(modeTrigger);
    const planItem = await screen.findByRole('menuitemradio', { name: 'Plan' });
    fireEvent.click(planItem);
    await settle();

    expect(screen.queryByText(/another agent is working on this checkout/i)).toBeNull();
  });

  it('updates the notice live when another writer acquires and releases the lock while the Session stays open', async () => {
    let locked = false;
    const raw = sessionFixture();
    const base: SessionSnapshot = {
      ...raw,
      session: { ...raw.session, mode: 'workspace-write' },
    };
    const start = vi.fn<ManagedSessionsApi['start']>();
    const snapshot = vi.fn<ManagedSessionsApi['snapshot']>(() =>
      Promise.resolve(
        withRuntimeTitles({
          ...base,
          ...(locked ? { checkoutWriteLock: { active: true, readOnlyFallback: true } } : {}),
        }),
      ),
    );
    renderSession(start, { snapshot }, base);
    await settle();

    expect(screen.queryByText(/another agent is working on this checkout/i)).toBeNull();

    locked = true;
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(await screen.findByText(/another agent is working on this checkout/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Work mode: Read only' })).toBeTruthy();

    locked = false;
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.queryByText(/another agent is working on this checkout/i)).toBeNull();
  });

  it('distinguishes active Turn mode from next-Turn lock status', async () => {
    const base = sessionFixture();
    const writeActive: SessionSnapshot = {
      ...base,
      session: { ...base.session, mode: 'workspace-write' },
      checkoutWriteLock: { active: true, readOnlyFallback: true },
      activeTurn: {
        turnId: 'turn-write',
        state: 'active',
        revision: 1,
        startedAt: '2026-12-09T20:00:00.000Z',
        mode: 'workspace-write',
      },
    };
    renderSession(vi.fn<ManagedSessionsApi['start']>(), {}, writeActive);
    await settle();
    expect(screen.queryByText(/read-only/i)).toBeNull();

    cleanup();

    const readOnlyActive: SessionSnapshot = {
      ...base,
      session: { ...base.session, mode: 'workspace-write' },
      activeTurn: {
        turnId: 'turn-ro',
        state: 'active',
        revision: 1,
        startedAt: '2026-12-09T20:00:00.000Z',
        mode: 'read-only',
      },
    };
    renderSession(vi.fn<ManagedSessionsApi['start']>(), {}, readOnlyActive);
    await settle();
    expect(await screen.findByText(/This turn is read-only/i)).toBeTruthy();
  });

  it('surfaces checkout-write-locked-no-readonly refusal from api.start() and keeps the draft (Antigravity)', async () => {
    const start = vi
      .fn<ManagedSessionsApi['start']>()
      .mockRejectedValue(attemptRefusal('checkout-write-locked-no-readonly'));
    renderSession(start);
    const editor = await typeAndSend('Explain this error');

    expect(
      await screen.findByText(
        /Another agent is writing to this checkout, and this provider does not support read-only mode/i,
      ),
    ).toBeTruthy();
    expect(editor.value).toBe('Explain this error');
  });

  it('shows the no-read-only warning on mobile width when provider does not support read-only fallback', async () => {
    installWorkspaceWidth(375);
    const start = vi.fn<ManagedSessionsApi['start']>();
    const base = sessionFixture();
    const snap: SessionSnapshot = {
      ...base,
      session: { ...base.session, mode: 'workspace-write' },
      checkoutWriteLock: { active: true, readOnlyFallback: false },
    };
    const api = { ...fixtureApi(withRuntimeTitles(snap)), start };
    render(
      <LocalizationProvider instance={createSpecFlowI18n('en')}>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <NotificationProvider>
            <AppShell navigation={<div>Navigation</div>}>
              <AppWorkspaceProvider>
                <ManagedSession sessionId={fixtureSessionId} owner="owner-1" api={api} />
              </AppWorkspaceProvider>
            </AppShell>
          </NotificationProvider>
        </QueryClientProvider>
      </LocalizationProvider>,
    );
    await settle();

    expect(await screen.findByText(/Writing is temporarily unavailable/i)).toBeTruthy();
  });

  it('does not display Read only when no authorized, ready read-only mode is available', async () => {
    const start = vi.fn<ManagedSessionsApi['start']>().mockResolvedValue({
      turnId: '00000000-0000-4000-8000-000000000099',
    });
    const base = sessionFixture();
    const snap: SessionSnapshot = {
      ...base,
      session: { ...base.session, mode: 'workspace-write', providerModeId: 'auto' },
      checkoutWriteLock: { active: true, readOnlyFallback: true },
    };
    const provider = {
      ...providerFixture(),
      modes: ['workspace-write'] as ('read-only' | 'workspace-write')[],
      defaultModeId: 'auto',
      providerModes: [
        {
          modeId: 'plan',
          nativeMode: 'plan',
          title: 'Plan',
          mode: 'read-only' as const,
          readiness: 'ready' as const,
          authorized: false,
        },
        {
          modeId: 'auto',
          nativeMode: 'auto',
          title: 'Auto',
          mode: 'workspace-write' as const,
          readiness: 'ready' as const,
        },
      ],
    };
    renderSession(start, { providers: () => Promise.resolve({ items: [provider] }) }, snap);
    await settle();

    expect(await screen.findByRole('button', { name: 'Work mode: Auto' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Work mode: Read only' })).toBeNull();

    await typeAndSend('Check status');
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(start.mock.calls[0]![1]).not.toMatchObject({ mode: 'read-only' });
  });

  it('dispatches read-only during checkout lock and restores the selected writing mode after release', async () => {
    const start = vi.fn<ManagedSessionsApi['start']>().mockResolvedValue({
      turnId: '00000000-0000-4000-8000-0000000000aa',
    });
    const base = sessionFixture();
    const lockedSnap: SessionSnapshot = {
      ...base,
      session: { ...base.session, mode: 'workspace-write', providerModeId: 'auto' },
      checkoutWriteLock: { active: true, readOnlyFallback: true },
    };
    const provider = {
      ...providerFixture(),
      modes: ['read-only', 'workspace-write'] as ('read-only' | 'workspace-write')[],
      defaultModeId: 'auto',
      providerModes: [
        {
          modeId: 'plan',
          nativeMode: 'plan',
          title: 'Plan',
          mode: 'read-only' as const,
          readiness: 'ready' as const,
        },
        {
          modeId: 'auto',
          nativeMode: 'auto',
          title: 'Auto',
          mode: 'workspace-write' as const,
          readiness: 'ready' as const,
        },
      ],
    };
    let served: SessionSnapshot = lockedSnap;
    const snapshot = vi.fn<ManagedSessionsApi['snapshot']>(() =>
      Promise.resolve(withRuntimeTitles(served)),
    );
    renderSession(
      start,
      { snapshot, providers: () => Promise.resolve({ items: [provider] }) },
      lockedSnap,
    );
    await settle();

    expect(await screen.findByRole('button', { name: 'Work mode: Read only' })).toBeTruthy();

    await typeAndSend('Inspect without writing');
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(start.mock.calls[0]![1]).toMatchObject({
      mode: 'read-only',
      providerModeId: 'plan',
    });

    // Lock clears: picker restores Auto and the next send does not dispatch read-only.
    served = {
      ...lockedSnap,
      checkoutWriteLock: undefined,
    };
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await settle();

    expect(await screen.findByRole('button', { name: 'Work mode: Auto' })).toBeTruthy();
    await typeAndSend('Now apply edits');
    await waitFor(() => expect(start).toHaveBeenCalledTimes(2));
    expect(start.mock.calls[1]![1]).not.toMatchObject({ mode: 'read-only' });
  });
});
