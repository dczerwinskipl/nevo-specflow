// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { POLL_MS } from './usePolling';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import type { SessionChange } from '@nevo/specflow-contracts/sessions';
import type {
  AgentOption,
  AgentStepExecutionCheck,
  AgentStepExecutionResult,
  SessionReuseOption,
  WorkflowActionProjection,
} from '@nevo/specflow-contracts/workflow';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { createSpecFlowAppServices } from '../../../../services';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { stubLayoutApis } from '../../../../../test-support/app/stubLayoutApis';
import { pushedLocations } from '../../../../../test-support/app/pushedLocations';
import { managedProviders } from '../../../sessions/start/catalogue/providerDescriptors.stories-support';
import { fakeTaskAuthoringApi } from '../../authoring/authoring.test-support';
import type { ManagedSessionsApi } from '../../../sessions';
import type { WorkflowExecutionApi } from '../api';
import { SPEC, TASK, taskWorkflowProjection } from '../projections.stories-support';
import { INTERRUPTED_FAILED_GIT, refusal } from '../ProjectWorkflowExecution.stories-support';
import { checkoutGitKey, type CheckoutGitApi } from '../../../git/read-model';
import { ApiError } from '../../../../api';
import { SESSION_WAIT_REFRESH_MS } from './useSessionWait';
import {
  EARLIER_SESSION_ID,
  HOLDER_SESSION_ID,
  SESSION_ID,
  agentOptions,
  checkoutHeldBySession,
  ownerWorkOption,
  reuseOption,
} from './agentStart.stories-support';
import { WorkflowNow } from '../WorkflowNow';
import { AgentStartDialog } from './AgentStartDialog';
import { agentAttemptProjection } from './agentAttempt.stories-support';

afterEach(cleanup);

/** Anything that announces its content. */
const LIVE = '[role="status"], [role="alert"], [aria-live]';
const never = () => new Promise<never>(() => undefined);
const checkOf = (agent: AgentOption): AgentStepExecutionCheck => ({
  position: { step: 'implement' },
  agent,
});

function renderNow(
  projected: AgentOption,
  api: Pick<WorkflowExecutionApi, 'checkAgentExecution' | 'startAgentExecution'>,
  claudeReady = true,
  scenario: 'ready-agent' | 'hand-agent' = 'ready-agent',
  providersFail = false,
  git?: CheckoutGitApi['state'],
) {
  stubLayoutApis();
  const defaults = createSpecFlowAppServices();
  const services = createSpecFlowAppServices({
    taskAuthoringApi: fakeTaskAuthoringApi(),
    managedSessionsApi: {
      ...defaults.managedSessionsApi,
      providers: () =>
        providersFail
          ? Promise.reject(new Error('The agents could not be listed.'))
          : Promise.resolve({
              items: claudeReady
                ? managedProviders
                : managedProviders.map((provider) =>
                    provider.providerId === 'claude'
                      ? { ...provider, readiness: 'authenticationRequired' as const }
                      : provider,
                  ),
            }),
    },
    workflowExecutionApi: {
      start: vi.fn(never),
      finish: vi.fn(never),
      returnTo: vi.fn(never),
      reevaluateWait: vi.fn(never),
      abandon: vi.fn(never),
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
      history: vi.fn(never),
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
      cancelClose: vi.fn(never),
      ...api,
    },
    ...(git ? { checkoutGitApi: { ...INTERRUPTED_FAILED_GIT, state: git } } : {}),
  });

  // Where a start that went through takes the owner (the agent's Session).
  const { history, pushed: opened } = pushedLocations();

  const client = createSpecFlowQueryClient();
  const tree = (
    projection = taskWorkflowProjection(scenario, { agent: projected }),
    taskId = TASK,
  ) => (
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services} history={history}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <WorkflowNow
            subject={{ specId: SPEC, taskId }}
            projection={projection}
            headingId="now"
            links={{}}
            artifactOptions={[]}
          />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
  const rendered = render(tree());

  return {
    ...rendered,
    opened,
    /** Every start sent has settled, its own callbacks included (TanStack marks it last). */
    startsSettled: () =>
      waitFor(() =>
        expect(
          client
            .getMutationCache()
            .getAll()
            .map((mutation) => mutation.state.status),
        ).toEqual(['success']),
      ),
    /** The same screen with another projection (the workflow moved on) or another Task. */
    rerenderWith: (projection?: WorkflowActionProjection, taskId?: string) =>
      rendered.rerender(tree(projection, taskId)),
  };
}

/** A start that answers only when the test says so, with the started attempt's Session `s1`. */
function pendingStart() {
  let resolve: (result: AgentStepExecutionResult) => void = () => undefined;
  const startAgent = vi.fn<WorkflowExecutionApi['startAgentExecution']>(
    () => new Promise((next) => (resolve = next)),
  );

  return {
    startAgent,
    answer: () =>
      act(() =>
        resolve({
          kind: 'started',
          subject: { kind: 'task', specId: SPEC, taskId: TASK },
          attemptId: 'a1',
          step: 'implement',
          attempt: 2,
          sessionId: 's1',
          turnId: 't1',
          session: 'fresh',
        }),
      ),
  };
}

/** Opens Run with agent and sends the start with the preselected agent; the dialog stays open. */
async function sendStart(startAgent: ReturnType<typeof vi.fn>) {
  const dialog = await openDialog();
  await within(dialog).findByRole('radio', { name: /Claude/ });
  fireEvent.click(footerOf(dialog)[1]!);
  await waitFor(() => expect(startAgent).toHaveBeenCalledTimes(1));

  return dialog;
}

async function openDialog() {
  const trigger = screen.queryByRole('button', {
    name: /^(Run|Continue) with agent…$/,
  });
  if (trigger) {
    fireEvent.click(trigger);
  } else {
    const menuTrigger = screen.getByRole('button', { name: 'Other ways to run this step' });
    fireEvent.pointerDown(menuTrigger, { button: 0, ctrlKey: false });
    fireEvent.click(menuTrigger);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Run with agent…' }));
  }

  const dialog = await screen.findByRole('dialog');
  await waitFor(() => expect(within(dialog).queryByText(/Checking whether/)).toBeNull());

  return dialog;
}

const footerOf = (dialog: HTMLElement) =>
  within(within(dialog).getByRole('button', { name: 'Cancel' }).parentElement!).getAllByRole(
    'button',
  );

/** The Sessions the dialog lists. */
const sessionsOf = (dialog: HTMLElement) =>
  within(
    within(dialog).getByRole('radiogroup', { name: 'Existing session' }),
  ).getAllByRole<HTMLInputElement>('radio');
const submitOf = (dialog: HTMLElement) => footerOf(dialog)[1] as HTMLButtonElement;
const CHECKOUT_BUSY = 'An agent is working in this checkout. You can start once it finishes.';
const sessionKind = (dialog: HTMLElement) =>
  within(within(dialog).getByRole('radiogroup', { name: 'Session' }))
    .getAllByRole('radio')
    .find((radio) => radio.getAttribute('aria-checked') === 'true')?.textContent;
const chooseNewSession = (dialog: HTMLElement) =>
  fireEvent.click(within(dialog).getByRole('radio', { name: 'New session' }));

/** An option whose Sessions (by position) cannot be continued, and why. */
const withUnavailable = (
  option: AgentOption,
  reasons: Readonly<Record<number, SessionReuseOption['reason']>>,
): AgentOption => ({
  ...option,
  session: {
    ...option.session!,
    reuse: option.session!.reuse.map((entry, index) =>
      reasons[index] ? { ...entry, available: false, reason: reasons[index] } : entry,
    ),
  },
});

/** The Session's event stream, as the test drives it: `end()` says that no Turn runs any more. */
function sessionStream() {
  let push: ((event: SessionChange) => void) | undefined;
  let connect: (() => void) | undefined;
  const watch = vi.fn<ManagedSessionsApi['watch']>(
    async function* (_id, _after, signal, _again, connected) {
      connect = connected;
      while (!signal.aborted) {
        yield await new Promise<SessionChange>((resolve) => (push = resolve));
      }
    },
  );
  const event = (activeTurn: object | null) =>
    act(async () => {
      push?.({ kind: 'turn', changes: { projection: { activeTurn } } } as unknown as SessionChange);
      await Promise.resolve();
    });

  return {
    watch,
    connected: () => act(async () => Promise.resolve(connect?.())),
    goesOn: () => event({ turnId: 't' }),
    end: () => event(null),
  };
}

/** The start dialog as the Session's notice opens it: with the Session choice the click stands for. */
function renderNoticeDialog(
  initialSession: { kind: 'fresh' } | { kind: 'reuse'; sessionId: string } | undefined,
  api: Pick<WorkflowExecutionApi, 'checkAgentExecution' | 'startAgentExecution'>,
  shown?: AgentOption,
  watch: ManagedSessionsApi['watch'] = sessionStream().watch,
) {
  stubLayoutApis();
  const defaults = createSpecFlowAppServices();
  const services = createSpecFlowAppServices({
    taskAuthoringApi: fakeTaskAuthoringApi(),
    managedSessionsApi: {
      ...defaults.managedSessionsApi,
      providers: () => Promise.resolve({ items: managedProviders }),
      watch,
    },
    workflowExecutionApi: { ...defaults.workflowExecutionApi, ...api },
  });
  const { history } = pushedLocations();

  return render(
    <QueryClientProvider client={createSpecFlowQueryClient()}>
      <TestServicesRouterContext services={services} history={history}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <AgentStartDialog
            subject={{ specId: SPEC, taskId: TASK }}
            step={{ id: 'implement', title: 'Implementation' }}
            archetype="implementer"
            open
            onOpenChange={() => undefined}
            {...(initialSession ? { initialSession } : {})}
            shown={shown}
          />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );
}

describe('Run with agent entry', () => {
  it('offers Run with agent as the main action and Execute manually in the options menu', async () => {
    renderNow(agentOptions.fresh, { checkAgentExecution: never, startAgentExecution: never });

    const runButton = screen.getByRole('button', { name: 'Run with agent…' });
    expect(runButton.className).toContain('bg-action-primary');
    expect(screen.queryByRole('button', { name: 'Start Implementation' })).toBeNull();
    const menuTrigger = screen.getByRole('button', { name: 'Other ways to run this step' });
    fireEvent.pointerDown(menuTrigger, { button: 0, ctrlKey: false });
    fireEvent.click(menuTrigger);
    expect(await screen.findByRole('menuitem', { name: 'Execute manually' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Run with agent…' })).toBeNull();
  });

  it('keeps Execute manually as the main action while the agent cannot run now', () => {
    renderNow(agentOptions['no-agent'], {
      checkAgentExecution: never,
      startAgentExecution: never,
    });

    const manualButton = screen.getByRole('button', { name: 'Execute manually' });
    expect(manualButton.className).toContain('bg-action-primary');
    expect(screen.queryByRole('button', { name: 'Run with agent…' })).toBeNull();
  });

  it('stays offered in the options menu when the agent is unavailable, so its dialog can explain why', async () => {
    renderNow(agentOptions['no-agent'], {
      checkAgentExecution: never,
      startAgentExecution: never,
    });

    const menuTrigger = screen.getByRole('button', { name: 'Other ways to run this step' });
    fireEvent.pointerDown(menuTrigger, { button: 0, ctrlKey: false });
    fireEvent.click(menuTrigger);
    expect(await screen.findByRole('menuitem', { name: 'Run with agent…' })).toBeTruthy();
  });

  it('keeps Continue with agent as the main action while an agent holds the checkout', async () => {
    const held = checkoutHeldBySession(agentOptions.reuse, 0);
    renderNow(held, {
      checkAgentExecution: () => Promise.resolve(checkOf(held)),
      startAgentExecution: never,
    });

    expect(screen.queryByRole('button', { name: 'Execute manually' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Continue with agent…' }));
    expect(await within(await screen.findByRole('dialog')).findByText(CHECKOUT_BUSY)).toBeTruthy();
  });

  it('names the menu action after the Session it continues while the agent cannot run now', async () => {
    const { launch, session } = agentOptions.reuse;
    renderNow(
      { kind: 'unavailable', reason: 'agent-limit', launch: launch!, session: session! },
      { checkAgentExecution: never, startAgentExecution: never },
    );

    expect(screen.getByRole('button', { name: 'Execute manually' })).toBeTruthy();
    const menuTrigger = screen.getByRole('button', { name: 'Other ways to run this step' });
    fireEvent.pointerDown(menuTrigger, { button: 0, ctrlKey: false });
    fireEvent.click(menuTrigger);
    expect(await screen.findByRole('menuitem', { name: 'Continue with agent…' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Run with agent…' })).toBeNull();
  });

  it('is omitted when the step is not an agent step', () => {
    renderNow(
      { kind: 'unavailable', reason: 'not-an-executor' },
      { checkAgentExecution: never, startAgentExecution: never },
    );

    expect(screen.queryByRole('button', { name: 'Run with agent…' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Other ways to run this step' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Execute manually' })).toBeTruthy();
  });
});

describe('Run with agent dialog', () => {
  it('restores provider drafts including the role default through fresh and reused Session choices', async () => {
    const option = agentOptions['three-options'];
    const unchanged = JSON.stringify(option);
    const startAgent = vi.fn(never);
    renderNow(option, {
      checkAgentExecution: () => Promise.resolve(checkOf(option)),
      startAgentExecution: startAgent,
    });
    const dialog = await openDialog();
    const sessionChoice = within(dialog).getByRole('radiogroup', { name: 'Session' });
    const segments = within(sessionChoice).getAllByRole('radio');
    fireEvent.click(segments[0]!);
    await within(dialog).findByRole('button', { name: 'Effort: high' });
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Antigravity' }));
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Claude' }));
    expect(await within(dialog).findByRole('button', { name: 'Model: Sonnet 5.6' })).toBeDefined();
    expect(within(dialog).getByRole('button', { name: 'Effort: high' })).toBeDefined();
    fireEvent.keyDown(within(dialog).getByRole('button', { name: 'Effort: high' }), {
      key: 'Enter',
    });
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'medium' }));
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Antigravity' }));
    fireEvent.click(segments[1]!);
    expect(within(dialog).queryByRole('button', { name: /^Model:/ })).toBeNull();
    fireEvent.click(segments[0]!);
    fireEvent.click(await within(dialog).findByRole('radio', { name: 'Claude' }));
    expect(await within(dialog).findByRole('button', { name: 'Effort: medium' })).toBeDefined();
    expect(JSON.stringify(option)).toBe(unchanged);
    fireEvent.click(footerOf(dialog)[1]!);
    await waitFor(() =>
      expect(startAgent).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        expect.objectContaining({
          provider: 'claude',
          model: 'sonnet',
          effort: 'medium',
          session: { kind: 'fresh' },
        }),
      ),
    );
  });

  it('reads the check when it opens, starts a new Session with the chosen agent and opens it', async () => {
    const check = vi.fn(() => Promise.resolve(checkOf(agentOptions.fresh)));
    const startAgent = vi.fn(() =>
      Promise.resolve({
        kind: 'started' as const,
        subject: { kind: 'task' as const, specId: SPEC, taskId: TASK },
        attemptId: 'a1',
        step: 'implement',
        attempt: 2,
        sessionId: 's1',
        turnId: 't1',
        session: 'fresh' as const,
      }),
    );
    const { opened } = renderNow(agentOptions.fresh, {
      checkAgentExecution: check,
      startAgentExecution: startAgent,
    });
    expect(check).not.toHaveBeenCalled();

    const dialog = await openDialog();
    expect(check).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByText('Run with agent: Implementation')).toBeTruthy();
    expect(within(dialog).getByText('New session')).toBeTruthy();
    // Committing on the branch is how SpecFlow works: nothing to read before the choice.
    expect(within(dialog).queryByText(/commit/i)).toBeNull();
    const radio = await within(dialog).findByRole('radio', { name: /Claude/ });
    expect((radio as HTMLInputElement).checked).toBe(true);
    expect(footerOf(dialog).map((button) => button.textContent)).toEqual([
      'Cancel',
      'Run with agent',
    ]);

    fireEvent.click(footerOf(dialog)[1]!);
    await waitFor(() => expect(startAgent).toHaveBeenCalledTimes(1));
    const [subject, body] = startAgent.mock.calls[0] as unknown as [
      unknown,
      Record<string, unknown>,
    ];
    expect(subject).toEqual({ specId: SPEC, taskId: TASK });
    expect(body).toMatchObject({
      expected: { step: 'implement' },
      provider: 'claude',
      model: 'sonnet',
      effort: 'high',
    });
    expect(typeof body.requestId).toBe('string');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Its Session opens as a new entry: Back returns to the Task.
    await waitFor(() => expect(opened).toEqual(['/sessions/s1?collection=current']));
  });

  it('opens nothing for a start answered after the owner left the screen', async () => {
    const { startAgent, answer } = pendingStart();
    const { opened, unmount, startsSettled } = renderNow(agentOptions.fresh, {
      checkAgentExecution: () => Promise.resolve(checkOf(agentOptions.fresh)),
      startAgentExecution: startAgent,
    });

    await sendStart(startAgent);
    unmount();
    answer();

    await startsSettled();
    expect(opened).toEqual([]);
  });

  it('opens the Session when the start moved the workflow on and the dialog went with it', async () => {
    const { startAgent, answer } = pendingStart();
    const { opened, rerenderWith } = renderNow(agentOptions.fresh, {
      checkAgentExecution: () => Promise.resolve(checkOf(agentOptions.fresh)),
      startAgentExecution: startAgent,
    });

    await sendStart(startAgent);
    // The refreshed projection shows the agent working: Run with agent and its dialog are gone,
    // not because the owner closed them.
    rerenderWith(agentAttemptProjection('working'));
    expect(screen.queryByRole('dialog')).toBeNull();
    answer();

    await waitFor(() => expect(opened).toEqual(['/sessions/s1?collection=current']));
  });

  it('opens nothing when the owner closed the dialog while the start was sent', async () => {
    const { startAgent, answer } = pendingStart();
    const { opened, startsSettled } = renderNow(agentOptions.fresh, {
      checkAgentExecution: () => Promise.resolve(checkOf(agentOptions.fresh)),
      startAgentExecution: startAgent,
    });

    const dialog = await sendStart(startAgent);
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Close' })[0]!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    answer();

    await startsSettled();
    expect(opened).toEqual([]);
  });

  it('opens nothing when the owner switched to another Task while the start was sent', async () => {
    const { startAgent, answer } = pendingStart();
    const { opened, rerenderWith, startsSettled } = renderNow(agentOptions.fresh, {
      checkAgentExecution: () => Promise.resolve(checkOf(agentOptions.fresh)),
      startAgentExecution: startAgent,
    });

    await sendStart(startAgent);
    // The same screen, another Task (the Now block is not remounted).
    rerenderWith(undefined, 't-05');
    answer();

    await startsSettled();
    expect(opened).toEqual([]);
  });

  it('continues the preferred Session: no agent picker, nothing but the step is sent', async () => {
    const startAgent = vi.fn(never);
    const session = agentOptions.reuse.session!;
    expect(session.preferred).toEqual({ kind: 'reuse', sessionId: SESSION_ID });
    renderNow(agentOptions.reuse, {
      checkAgentExecution: () => Promise.resolve(checkOf(agentOptions.reuse)),
      startAgentExecution: startAgent,
    });

    const dialog = await openDialog();
    expect(within(dialog).queryByRole('radio', { name: /Claude/ })).toBeNull();
    fireEvent.click(footerOf(dialog)[1]!);
    await waitFor(() => expect(startAgent).toHaveBeenCalledTimes(1));
    const body = (startAgent.mock.calls[0] as unknown as [unknown, Record<string, unknown>])[1];
    expect(body.session).toEqual({ kind: 'reuse', sessionId: SESSION_ID });
    expect(body.provider).toBeUndefined();
    expect(body.model).toBeUndefined();
  });

  it("offers no Session choice when only a new Session can start (the author's is not the reviewer's)", async () => {
    const startAgent = vi.fn(never);
    renderNow(agentOptions.review, {
      checkAgentExecution: () => Promise.resolve(checkOf(agentOptions.review)),
      startAgentExecution: startAgent,
    });

    const dialog = await openDialog();
    await within(dialog).findByRole('radio', { name: /Claude/ });
    expect(within(dialog).queryByRole('radiogroup', { name: 'Session' })).toBeNull();
    await waitFor(() => expect((footerOf(dialog)[1] as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(footerOf(dialog)[1]!);
    await waitFor(() =>
      expect(startAgent).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        expect.objectContaining({ session: { kind: 'fresh' }, provider: 'claude' }),
      ),
    );
  });

  it('offers a new Session and both Sessions to continue, the preferred one selected', async () => {
    const startAgent = vi.fn(never);
    const three = agentOptions['three-options'];
    renderNow(three, {
      checkAgentExecution: () => Promise.resolve(checkOf(three)),
      startAgentExecution: startAgent,
    });

    const dialog = await openDialog();
    const [latest, preferred] = sessionsOf(dialog);
    expect(sessionsOf(dialog)).toHaveLength(2);
    expect(preferred!.checked).toBe(true);
    expect(preferred!.labels![0]!.textContent).toContain('Implementation · attempt 1');
    expect(latest!.labels![0]!.textContent).toContain('Review · attempt 1');

    // The owner's deliberate choice of a new Session: its agent can be chosen, and it is sent.
    chooseNewSession(dialog);
    expect(await within(dialog).findByText('Agent')).toBeTruthy();
    await waitFor(() => expect((footerOf(dialog)[1] as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(footerOf(dialog)[1]!);
    await waitFor(() =>
      expect(startAgent).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        expect.objectContaining({ session: { kind: 'fresh' }, provider: 'claude' }),
      ),
    );
  });

  it('keeps the preferred Session selected while it is busy, and starts nothing else instead', async () => {
    const busy = agentOptions['reuse-busy'];
    renderNow(busy, {
      checkAgentExecution: () => Promise.resolve(checkOf(busy)),
      startAgentExecution: never,
    });

    const dialog = await openDialog();
    expect(sessionsOf(dialog)[0]!.checked).toBe(true);
    expect(within(dialog).getByText(CHECKOUT_BUSY)).toBeTruthy();
    // Not a dead main action in the main action's colour.
    expect(submitOf(dialog).disabled).toBe(true);
    expect(submitOf(dialog).className).not.toContain('bg-action-primary');
    // Starting a new Session is the owner's own choice.
    chooseNewSession(dialog);
    expect(sessionKind(dialog)).toBe('New session');
  });

  it('shows the Session a refused start chose as it is now: busy since the dialog opened', async () => {
    const busy: AgentOption = {
      kind: 'unavailable',
      reason: 'session-unavailable',
      launch: agentOptions.reuse.launch,
      session: {
        ...agentOptions.reuse.session!,
        canReuseCurrent: false,
        reuse: [
          { ...agentOptions.reuse.session!.reuse[0]!, available: false, reason: 'session-busy' },
        ],
      },
    };
    const startAgent = vi.fn<WorkflowExecutionApi['startAgentExecution']>(() =>
      Promise.reject(refusal('WORKFLOW_AGENT_UNAVAILABLE', { details: { agent: busy } })),
    );
    const check = vi
      .fn<WorkflowExecutionApi['checkAgentExecution']>()
      .mockResolvedValueOnce(checkOf(agentOptions.reuse))
      .mockResolvedValue(checkOf(withUnavailable(agentOptions.reuse, { 0: 'session-busy' })));
    renderNow(agentOptions.reuse, {
      checkAgentExecution: check,
      startAgentExecution: startAgent,
    });

    const dialog = await openDialog();
    fireEvent.click(footerOf(dialog)[1]!);
    await waitFor(() =>
      expect(startAgent).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        expect.objectContaining({ session: { kind: 'reuse', sessionId: SESSION_ID } }),
      ),
    );
    // Said as a refusal, the check is read again for the whole list, and the choice stays.
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toContain('The agent did not start');
    await waitFor(() => expect(check).toHaveBeenCalledTimes(2));
    expect(await within(dialog).findByText(/An agent is working in this session\./)).toBeTruthy();
    expect(sessionsOf(dialog)[0]!.checked).toBe(true);
    expect(submitOf(dialog).disabled).toBe(true);
  });

  it('lists the changed files, with Check again under the announced text and a disabled primary', async () => {
    const check = vi
      .fn<WorkflowExecutionApi['checkAgentExecution']>()
      .mockResolvedValueOnce(checkOf(agentOptions.dirty))
      .mockResolvedValueOnce(checkOf(agentOptions.fresh));
    renderNow(agentOptions.fresh, { checkAgentExecution: check, startAgentExecution: never });

    const dialog = await openDialog();
    const announced = within(dialog)
      .getByText('Some files are not committed')
      .closest<HTMLElement>('[role=status]')!;
    // Only the status is announced: the files and the button are outside the live region.
    expect(announced.textContent).toBe(
      'Some files are not committedCommit or undo them, then check again.',
    );
    expect(within(dialog).getByText('scratch-notes.txt').closest(LIVE)).toBeNull();
    expect(within(dialog).getByText('src/auth/refresh.ts')).toBeTruthy();
    expect((footerOf(dialog)[1] as HTMLButtonElement).disabled).toBe(true);
    expect(footerOf(dialog)).toHaveLength(2);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(check).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(within(dialog).queryByText('Some files are not committed')).toBeNull(),
    );
    await waitFor(() => expect((footerOf(dialog)[1] as HTMLButtonElement).disabled).toBe(false));
  });

  it('says of files an unfinished step holds when they are committed, as Now does', async () => {
    let runWithAgent: 'attempt-open' | 'uncommitted-files' = 'attempt-open';
    const git = vi.fn<CheckoutGitApi['state']>(async (...args) => {
      const state = await INTERRUPTED_FAILED_GIT.state(...args);

      return { ...state, attempts: [], waits: { runWithAgent, close: runWithAgent } };
    });
    renderNow(
      agentOptions.fresh,
      {
        checkAgentExecution: () => Promise.resolve(checkOf(agentOptions.dirty)),
        startAgentExecution: never,
      },
      true,
      'ready-agent',
      false,
      git,
    );

    const dialog = await openDialog();
    expect(
      await within(dialog).findByText('SpecFlow commits them when the other agent’s step ends.'),
    ).toBeTruthy();

    // Check again reads whose the files are too.
    runWithAgent = 'uncommitted-files';
    fireEvent.click(within(dialog).getByRole('button', { name: 'Check again' }));
    expect(await within(dialog).findByText('Commit or undo them, then check again.')).toBeTruthy();
  });

  it('says the project names no agent, never a preselected picker', async () => {
    renderNow(agentOptions['no-agent'], {
      checkAgentExecution: () => Promise.resolve(checkOf(agentOptions['no-agent'])),
      startAgentExecution: never,
    });

    const dialog = await openDialog();
    expect(within(dialog).getByText('No agent is chosen for Implementation')).toBeTruthy();
    expect(within(dialog).getByText('Agent and model not chosen')).toBeTruthy();
    expect(within(dialog).queryByRole('radio')).toBeNull();
    expect((footerOf(dialog)[1] as HTMLButtonElement).disabled).toBe(true);
  });

  it('marks the agent that is not ready; a ready one may be picked for a new Session', async () => {
    renderNow(
      agentOptions.fresh,
      {
        checkAgentExecution: () => Promise.resolve(checkOf(agentOptions['provider-not-ready'])),
        startAgentExecution: never,
      },
      false,
    );

    const dialog = await openDialog();
    expect(within(dialog).getByText(/not signed in on this machine/)).toBeTruthy();
    expect((footerOf(dialog)[1] as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(await within(dialog).findByRole('radio', { name: /Codex/ }));
    await waitFor(() => expect((footerOf(dialog)[1] as HTMLButtonElement).disabled).toBe(false));
  });

  it('lists the five newest Sessions and the selected one, the rest on request', async () => {
    const reuse = Array.from({ length: 9 }, (_, index) =>
      reuseOption(`s-${String(index)}`, 'earlier', {
        origin: {
          step: 'implement',
          stepTitle: 'Implementation',
          attempt: 9 - index,
          at: '2026-12-23T10:00:00.000Z',
        },
      }),
    );
    const long: AgentOption = {
      ...agentOptions.reuse,
      session: {
        ...agentOptions.reuse.session!,
        preferred: { kind: 'reuse', sessionId: 's-7' },
        reuse,
        omitted: 2,
      },
    };
    renderNow(long, {
      checkAgentExecution: () => Promise.resolve(checkOf(long)),
      startAgentExecution: never,
    });

    const dialog = await openDialog();
    expect(sessionsOf(dialog).map((radio) => radio.value)).toEqual(['s-0', 's-1', 's-2', 's-7']);
    expect(within(dialog).queryByText(/Older sessions not listed/)).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Show 5 more' }));
    expect(sessionsOf(dialog)).toHaveLength(9);
    // The button is gone with its click: focus goes on to the first Session it revealed.
    expect(document.activeElement).toBe(sessionsOf(dialog)[3]);
    expect(within(dialog).getByText('Older sessions not listed: 2.')).toBeTruthy();
  });

  it('says how full a context is only when it is known, and names the provider without showing it twice', async () => {
    const three = agentOptions['three-options'];
    const [first, second] = three.session!.reuse;
    const known: AgentOption = {
      ...three,
      session: {
        ...three.session!,
        reuse: [
          { ...first!, context: { occupiedTokens: 84_000, capacityTokens: 200_000 } },
          second!,
        ],
      },
    };
    renderNow(known, {
      checkAgentExecution: () => Promise.resolve(checkOf(known)),
      startAgentExecution: never,
    });

    const dialog = await openDialog();
    const [withContext, without] = sessionsOf(dialog);
    const described = (radio: HTMLElement) =>
      document.getElementById(radio.getAttribute('aria-describedby')!)!.textContent;
    await waitFor(() => expect(described(withContext!)).toContain('Sonnet 5.6 · high'));
    expect(described(withContext!)).toContain('context 42%');
    expect(described(without!)).not.toContain('context');
    expect(described(without!)).toMatch(/^Claude · /);
    expect(within(without!.closest('label')!).getByText(/^Claude/).className).toContain('sr-only');
  });

  it('keeps focus in the list when none of the Sessions it reveals can be chosen', async () => {
    const reuse = Array.from({ length: 7 }, (_, index) =>
      reuseOption(`s-${String(index)}`, 'earlier', {
        ...(index >= 3 ? { available: false, reason: 'session-archived' as const } : {}),
      }),
    );
    const option: AgentOption = {
      ...agentOptions.reuse,
      session: {
        preferred: { kind: 'reuse', sessionId: 's-1' },
        canStartFresh: true,
        canReuseCurrent: false,
        reuse,
      },
    };
    renderNow(option, {
      checkAgentExecution: () => Promise.resolve(checkOf(option)),
      startAgentExecution: never,
    });
    const dialog = await openDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: /^Show 4 more/ }));
    expect(document.activeElement).toBe(sessionsOf(dialog)[1]);
  });

  it('does not let a Session that can never be continued be chosen, and says why', async () => {
    const option = withUnavailable(agentOptions['three-options'], { 0: 'session-archived' });
    renderNow(option, {
      checkAgentExecution: () => Promise.resolve(checkOf(option)),
      startAgentExecution: never,
    });

    const dialog = await openDialog();
    const [archived, preferred] = sessionsOf(dialog);
    expect(archived!.disabled).toBe(true);
    expect(
      within(dialog).getByText('This session is archived. Restore it to continue it.'),
    ).toBeTruthy();
    fireEvent.click(archived!);
    expect(preferred!.checked).toBe(true);
  });

  const preferredRefused = (reason: NonNullable<SessionReuseOption['reason']>): AgentOption => {
    const session = agentOptions.reuse.session!;

    return {
      ...agentOptions.reuse,
      session: {
        ...session,
        canReuseCurrent: false,
        reuse: [{ ...session.reuse[0]!, available: false, reason }],
      },
    };
  };

  it.each([
    ['its agent is not ready', 'provider-not-ready', /The agent of this session cannot run now/],
    [
      'nobody can tell whether its turn still runs',
      'session-outcome-unknown',
      /cannot tell whether the agent in this session is still working\. Open the session/,
    ],
  ] as const)(
    'keeps the preferred Session selected, with why, while it cannot be continued for now: %s',
    async (_, reason, why) => {
      const refused = preferredRefused(reason);
      renderNow(refused, {
        checkAgentExecution: () => Promise.resolve(checkOf(refused)),
        startAgentExecution: never,
      });

      const dialog = await openDialog();
      expect(sessionsOf(dialog)[0]!.checked).toBe(true);
      expect(within(dialog).getByText(why).textContent).not.toContain('Wait');
      expect(submitOf(dialog).disabled).toBe(true);
    },
  );

  it.each([
    ['it is no longer the role’s own', 'session-policy'],
    ['it is gone', 'session-missing'],
    ['it is archived', 'session-archived'],
  ] as const)(
    'offers no Session switch when the preferred Session can never be continued: %s',
    async (_, reason) => {
      const refused = preferredRefused(reason);
      renderNow(refused, {
        checkAgentExecution: () => Promise.resolve(checkOf(refused)),
        startAgentExecution: never,
      });

      const dialog = await openDialog();
      // Only a new Session can start: no switch, the new Session's agent, and the start.
      await waitFor(() => expect((footerOf(dialog)[1] as HTMLButtonElement).disabled).toBe(false));
      expect(within(dialog).queryByRole('radiogroup', { name: 'Session' })).toBeNull();
    },
  );

  it('explains a refusal on submit with the same blocker, as an alert', async () => {
    renderNow(agentOptions.fresh, {
      checkAgentExecution: () => Promise.resolve(checkOf(agentOptions.fresh)),
      startAgentExecution: () =>
        Promise.reject(
          refusal('WORKFLOW_AGENT_UNAVAILABLE', { details: { agent: agentOptions.dirty } }),
        ),
    });

    const dialog = await openDialog();
    fireEvent.click(footerOf(dialog)[1]!);
    const alert = await within(dialog).findByRole('alert');
    expect(within(alert).getByText('Some files are not committed')).toBeTruthy();
    expect(within(dialog).getByText('scratch-notes.txt').closest(LIVE)).toBeNull();
    expect((footerOf(dialog)[1] as HTMLButtonElement).disabled).toBe(true);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(dialog).getByRole('button', { name: 'Check again' }),
      ),
    );
  });

  it('treats a model the agent does not offer as not chosen, never naming its id', async () => {
    const startAgent = vi.fn(never);
    renderNow(agentOptions['model-not-offered'], {
      checkAgentExecution: () => Promise.resolve(checkOf(agentOptions['model-not-offered'])),
      startAgentExecution: startAgent,
    });

    const dialog = await openDialog();
    const trigger = await within(dialog).findByRole('button', { name: /Choose a model/ });
    expect(within(dialog).getByText(/No model Claude offers is set/)).toBeTruthy();
    expect(within(dialog).queryByText(/\bsonnet\b/)).toBeNull();
    expect((footerOf(dialog)[1] as HTMLButtonElement).disabled).toBe(true);
    fireEvent.pointerDown(trigger, { button: 0, pointerType: 'mouse' });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /Sonnet 5.6/ }));
    expect(screen.queryByRole('menu')).toBeNull();
    await waitFor(() => expect((footerOf(dialog)[1] as HTMLButtonElement).disabled).toBe(false));
    // The owner chose the model: nothing in the dialog calls it preselected from the settings.
    expect(within(dialog).queryByText(/Preselected from/)).toBeNull();
    fireEvent.click(footerOf(dialog)[1]!);
    await waitFor(() =>
      expect(startAgent).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        // The agent settings' effort stays for the picked model, never the list's first (low).
        expect.objectContaining({ provider: 'claude', model: 'sonnet', effort: 'high' }),
      ),
    );
  });

  // #317 (dogfood): a review whose role names its provider but no model offered Run with agent with
  // no agent to pick. The picker now asks for the model; nothing is preselected.
  it('lets the owner choose the model for a review whose role names none', async () => {
    const startAgent = vi.fn(never);
    const unassigned: AgentOption = {
      kind: 'available',
      launch: { ...agentOptions.review.launch!, model: '' },
      modelRequired: true,
      baseline: 'unchecked',
    };
    renderNow(unassigned, {
      checkAgentExecution: () => Promise.resolve(checkOf(unassigned)),
      startAgentExecution: startAgent,
    });

    const dialog = await openDialog();
    expect(within(dialog).queryByText(/No agent is chosen/)).toBeNull();
    const radio = await within(dialog).findByRole('radio', { name: /Claude/ });
    expect((radio as HTMLInputElement).checked).toBe(true);
    const trigger = within(dialog).getByRole('button', { name: /Choose a model/ });
    expect(within(dialog).getByText(/No model Claude offers is set for the Reviewer/)).toBeTruthy();
    expect((footerOf(dialog)[1] as HTMLButtonElement).disabled).toBe(true);
    fireEvent.pointerDown(trigger, { button: 0, pointerType: 'mouse' });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /Sonnet 5.6/ }));
    expect(screen.queryByRole('menu')).toBeNull();
    await waitFor(() => expect((footerOf(dialog)[1] as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(footerOf(dialog)[1]!);
    await waitFor(() =>
      expect(startAgent).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        expect.objectContaining({ provider: 'claude', model: 'sonnet' }),
      ),
    );
  });

  // #317: the agent settings are a suggestion; a role that names no agent lets the owner pick one.
  it('lets the owner choose the agent when the role names none, preselecting nothing', async () => {
    const startAgent = vi.fn(never);
    const noAgent: AgentOption = {
      kind: 'available',
      launch: { archetype: 'reviewer', provider: '', model: '' },
      providerRequired: true,
      modelRequired: true,
      baseline: 'unchecked',
    };
    renderNow(noAgent, {
      checkAgentExecution: () => Promise.resolve(checkOf(noAgent)),
      startAgentExecution: startAgent,
    });

    const dialog = await openDialog();
    expect(within(dialog).queryByText(/No agent is chosen/)).toBeNull();
    const radios = await within(dialog).findAllByRole('radio');
    expect(radios.some((radio) => (radio as HTMLInputElement).checked)).toBe(false);
    expect(within(dialog).getByText(/settings name no agent. Choose one/)).toBeTruthy();
    expect(within(dialog).queryByText(/Preselected from/)).toBeNull();
    expect((footerOf(dialog)[1] as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(within(dialog).getByRole('radio', { name: /Claude/ }));
    await waitFor(() => expect((footerOf(dialog)[1] as HTMLButtonElement).disabled).toBe(false));
    expect(within(dialog).queryByText(/settings name no agent/)).toBeNull();
    fireEvent.click(footerOf(dialog)[1]!);
    await waitFor(() =>
      expect(startAgent).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        expect.objectContaining({ provider: 'claude', model: expect.any(String) as string }),
      ),
    );
    const body = (startAgent.mock.calls[0] as unknown as [unknown, Record<string, unknown>])[1];
    expect(body.model).not.toBe('');
  });

  // #317 review: a blocker of the start now never makes the role's settings look complete.
  it('keeps a role without an agent unassigned while the checkout is busy', async () => {
    const busy: AgentOption = {
      kind: 'unavailable',
      reason: 'checkout-busy',
      detail: 'Another agent works in this checkout.',
      launch: { archetype: 'reviewer', provider: '', model: '' },
      providerRequired: true,
      modelRequired: true,
    };
    renderNow(busy, {
      checkAgentExecution: () => Promise.resolve(checkOf(busy)),
      startAgentExecution: never,
    });

    const dialog = await openDialog();
    expect(await within(dialog).findByText(/settings name no agent. Choose one/)).toBeTruthy();
    expect(within(dialog).queryByText(/Preselected from/)).toBeNull();
    const radios = await within(dialog).findAllByRole('radio');
    expect(radios.some((radio) => (radio as HTMLInputElement).checked)).toBe(false);
    expect((footerOf(dialog)[1] as HTMLButtonElement).disabled).toBe(true);
  });

  it('never starts without a model the settings do not name while the agents cannot be listed', async () => {
    const startAgent = vi.fn(never);
    const unassigned: AgentOption = {
      kind: 'available',
      launch: { archetype: 'reviewer', provider: 'claude', model: '' },
      modelRequired: true,
      baseline: 'unchecked',
    };
    renderNow(
      unassigned,
      {
        checkAgentExecution: () => Promise.resolve(checkOf(unassigned)),
        startAgentExecution: startAgent,
      },
      true,
      'ready-agent',
      true,
    );

    const dialog = await openDialog();
    expect(await within(dialog).findByText(/leave the choice to you/)).toBeTruthy();
    // Never "the attempt starts with … from the settings": they name no model.
    expect(within(dialog).queryByText(/starts with/)).toBeNull();
    expect((footerOf(dialog)[1] as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(footerOf(dialog)[1]!);
    expect(startAgent).not.toHaveBeenCalled();
  });

  it('says a refused start even when another agent could be picked', async () => {
    renderNow(agentOptions.fresh, {
      checkAgentExecution: () => Promise.resolve(checkOf(agentOptions.fresh)),
      startAgentExecution: () =>
        Promise.reject(
          refusal('WORKFLOW_AGENT_UNAVAILABLE', {
            details: {
              agent: {
                kind: 'unavailable',
                reason: 'provider-not-ready',
                launch: agentOptions.fresh.launch,
              },
            },
          }),
        ),
    });

    const dialog = await openDialog();
    await within(dialog).findByRole('radio', { name: /Claude/ });
    fireEvent.click(footerOf(dialog)[1]!);
    const alert = await within(dialog).findByRole('alert');
    expect(within(alert).getByText('The agent is not ready')).toBeTruthy();
    expect(within(alert).getByText(/SpecFlow did not start the agent/)).toBeTruthy();
    expect((footerOf(dialog)[1] as HTMLButtonElement).disabled).toBe(true);
    // Another choice is a new start: the refusal of the earlier one no longer blocks it.
    fireEvent.click(within(dialog).getByRole('radio', { name: /Codex/ }));
    await waitFor(() => expect(within(dialog).queryByRole('alert')).toBeNull());
    expect((footerOf(dialog)[1] as HTMLButtonElement).disabled).toBe(false);
  });

  it('checks again by itself after a start refused while the provider was being checked', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const check = vi.fn(() => Promise.resolve(checkOf(agentOptions.fresh)));
      renderNow(agentOptions.fresh, {
        checkAgentExecution: check,
        startAgentExecution: () =>
          Promise.reject(
            refusal('WORKFLOW_AGENT_UNAVAILABLE', {
              details: {
                agent: {
                  kind: 'unavailable',
                  reason: 'provider-not-ready',
                  checking: true,
                  launch: agentOptions.fresh.launch,
                },
              },
            }),
          ),
      });

      const dialog = await openDialog();
      await within(dialog).findByRole('radio', { name: /Claude/ });
      fireEvent.click(footerOf(dialog)[1]!);
      const alert = await within(dialog).findByRole('alert');
      expect(within(alert).getByText('SpecFlow is still checking the agent')).toBeTruthy();
      const reads = check.mock.calls.length;

      // The page keeps its word: it reads again, and the check now says the agent can start.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(POLL_MS);
      });
      expect(check.mock.calls.length).toBeGreaterThan(reads);
      await waitFor(() => expect(within(dialog).queryByRole('alert')).toBeNull());
      expect((footerOf(dialog)[1] as HTMLButtonElement).disabled).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('retries a lost answer with the same request, and resolves it before another choice', async () => {
    const lostAnswer = new ApiError({
      kind: 'network',
      operation: 'workflow.agent-execution',
      outcome: 'unknown',
      retryable: true,
    });
    let attemptStarted = false;
    const check = vi.fn(() =>
      Promise.resolve(
        attemptStarted
          ? { position: { step: 'implement', attempt: 2 }, agent: agentOptions.fresh }
          : checkOf(agentOptions.fresh),
      ),
    );
    const startAgent = vi.fn<WorkflowExecutionApi['startAgentExecution']>(() =>
      Promise.reject(lostAnswer),
    );
    const { opened } = renderNow(agentOptions.fresh, {
      checkAgentExecution: check,
      startAgentExecution: startAgent,
    });
    const bodies = () => startAgent.mock.calls.map(([, body]) => body);

    const dialog = await openDialog();
    await within(dialog).findByRole('radio', { name: /Claude/ });
    fireEvent.click(footerOf(dialog)[1]!);
    await within(dialog).findByText(/The answer was lost/);

    // The same choice resends exactly the first request.
    fireEvent.click(footerOf(dialog)[1]!);
    await waitFor(() => expect(startAgent).toHaveBeenCalledTimes(2));
    expect(bodies()[1]).toEqual(bodies()[0]);
    await within(dialog).findByText(/The answer was lost/);

    // Another model: the earlier request is resolved first; it started the attempt, so that one is
    // shown and nothing else is sent, never the old id with the new model.
    attemptStarted = true;
    fireEvent.click(within(dialog).getByRole('radio', { name: /Codex/ }));
    fireEvent.click(footerOf(dialog)[1]!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(startAgent).toHaveBeenCalledTimes(2);
    // No Session is named for that attempt: the owner stays on the Now block, which shows it.
    expect(opened).toEqual([]);
  });

  it('starts a new request for another choice when the lost one started nothing', async () => {
    const lostAnswer = new ApiError({
      kind: 'network',
      operation: 'workflow.agent-execution',
      outcome: 'unknown',
      retryable: true,
    });
    const startAgent = vi.fn<WorkflowExecutionApi['startAgentExecution']>(() =>
      Promise.reject(lostAnswer),
    );
    renderNow(agentOptions.fresh, {
      checkAgentExecution: () => Promise.resolve(checkOf(agentOptions.fresh)),
      startAgentExecution: startAgent,
    });

    const dialog = await openDialog();
    await within(dialog).findByRole('radio', { name: /Claude/ });
    fireEvent.click(footerOf(dialog)[1]!);
    await within(dialog).findByText(/The answer was lost/);
    fireEvent.click(within(dialog).getByRole('radio', { name: /Codex/ }));
    fireEvent.click(footerOf(dialog)[1]!);
    await waitFor(() => expect(startAgent).toHaveBeenCalledTimes(2));

    const [first, second] = startAgent.mock.calls.map(([, body]) => body);
    expect(second?.provider).toBe('codex');
    expect(second?.requestId).not.toBe(first?.requestId);
  });

  it('explains a check that failed, with Check again under the alert', async () => {
    renderNow(agentOptions.fresh, {
      checkAgentExecution: () => Promise.reject(new Error('offline')),
      startAgentExecution: never,
    });

    const dialog = await openDialog();
    const alert = within(dialog).getByRole('alert');
    expect(within(alert).getByText('SpecFlow could not check the agent')).toBeTruthy();
    // Outside the live region, so that "Checking…" does not repeat the refusal.
    expect(within(dialog).getByRole('button', { name: 'Check again' }).closest(LIVE)).toBeNull();
    expect((footerOf(dialog)[1] as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows the actionable server explanation alongside WORKFLOW_INPUT_INVALID', async () => {
    const startAgent = vi.fn<WorkflowExecutionApi['startAgentExecution']>(() =>
      Promise.reject(
        refusal('WORKFLOW_INPUT_INVALID', {
          message:
            'The agent context is over its budget: the context reference "tests/MyTests" (over 40000000 bytes across 120 files) exceeds the context hash budget.',
        }),
      ),
    );
    renderNow(agentOptions.fresh, {
      checkAgentExecution: () => Promise.resolve(checkOf(agentOptions.fresh)),
      startAgentExecution: startAgent,
    });

    const dialog = await openDialog();
    await within(dialog).findByRole('radio', { name: /Claude/ });
    fireEvent.click(footerOf(dialog)[1]!);

    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toContain('The workflow cannot accept this input.');
    expect(alert.textContent).toContain(
      'The agent context is over its budget: the context reference "tests/MyTests" (over 40000000 bytes across 120 files) exceeds the context hash budget.',
    );
  });
});

describe('Hand to agent', () => {
  const handCheck = (agent: AgentOption): AgentStepExecutionCheck => ({
    position: { step: 'implement', attempt: 2, handOver: true },
    agent,
  });
  const renderHand = (
    projected: AgentOption,
    api: Pick<WorkflowExecutionApi, 'checkAgentExecution' | 'startAgentExecution'>,
  ) => renderNow(projected, api, true, 'hand-agent');

  it("is the secondary beside Finish step on the owner's attempt, and the who-acts line says so", () => {
    renderHand(agentOptions.fresh, { checkAgentExecution: never, startAgentExecution: never });

    const actions = screen
      .getAllByRole('button')
      .map((button) => button.textContent)
      .filter((label) => label === 'Finish step' || label === 'Hand to agent');
    expect(actions).toEqual(['Finish step', 'Hand to agent']);
    expect(screen.getByText(/or hand it to the agent to go on/)).toBeTruthy();
  });

  it("ends the owner's attempt it was opened for and starts the agent's", async () => {
    const startAgent = vi.fn(never);
    renderHand(agentOptions.fresh, {
      checkAgentExecution: () => Promise.resolve(handCheck(agentOptions.fresh)),
      startAgentExecution: startAgent,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Hand to agent' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).queryByText(/Checking whether/)).toBeNull());
    expect(within(dialog).getByText('Hand to agent: Implementation')).toBeTruthy();
    expect(within(dialog).getByText(/Ends your attempt 2/)).toBeTruthy();
    expect(footerOf(dialog).map((button) => button.textContent)).toEqual([
      'Cancel',
      'Hand to agent',
    ]);
    await within(dialog).findByRole('radio', { name: /Claude/ });

    fireEvent.click(footerOf(dialog)[1]!);
    await waitFor(() => expect(startAgent).toHaveBeenCalledTimes(1));
    const body = (startAgent.mock.calls[0] as unknown as [unknown, Record<string, unknown>])[1];
    expect(body).toMatchObject({
      expected: { step: 'implement', attempt: 2, handOver: true },
      provider: 'claude',
    });
  });

  it("names the owner's uncommitted work before anything is sent", async () => {
    const startAgent = vi.fn(never);
    renderHand(agentOptions.fresh, {
      checkAgentExecution: () => Promise.resolve(handCheck(ownerWorkOption)),
      startAgentExecution: startAgent,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Hand to agent' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Some files are not committed')).toBeTruthy();
    expect(within(dialog).getByText('src/auth/refresh.ts')).toBeTruthy();
    expect((footerOf(dialog)[1] as HTMLButtonElement).disabled).toBe(true);
    expect(startAgent).not.toHaveBeenCalled();
  });
});

describe('an explicit Session choice is kept (ADR 0030)', () => {
  const chosen = { kind: 'reuse' as const, sessionId: SESSION_ID };
  const withoutChosen = (option: AgentOption): AgentOption => ({
    ...option,
    session: {
      ...option.session!,
      preferred: { kind: 'fresh' },
      canReuseCurrent: false,
      reuse: option.session!.reuse.filter((entry) => entry.sessionId !== SESSION_ID),
    },
  });

  const expectKeptBlocked = async (dialog: HTMLElement, why: RegExp, listed = true) => {
    expect(await within(dialog).findByText(why)).toBeTruthy();
    // Still the Session the owner chose, never a new Session in its place.
    expect(
      within(dialog).getByRole('radio', { name: 'Existing session' }).getAttribute('aria-checked'),
    ).toBe('true');
    if (listed) {
      expect(sessionsOf(dialog).find((radio) => radio.checked)?.value).toBe(SESSION_ID);
    }

    expect(submitOf(dialog).disabled).toBe(true);
    // Another choice is one click away, and a deliberate change makes the start possible.
    chooseNewSession(dialog);
    await waitFor(() => expect(submitOf(dialog).disabled).toBe(false));
  };

  it('keeps a Session the notice chose that the check no longer offers', async () => {
    renderNoticeDialog(chosen, {
      checkAgentExecution: () =>
        Promise.resolve(checkOf(withoutChosen(agentOptions['fresh-or-current']))),
      startAgentExecution: never,
    });

    const dialog = await screen.findByRole('dialog');
    // Nothing is known about it, so there is no card to show.
    await expectKeptBlocked(dialog, /can no longer continue this session/, false);
  });

  it('keeps a Session the notice chose that became busy before the check read it', async () => {
    const option = agentOptions['fresh-or-current'];
    const busy: AgentOption = {
      ...option,
      session: {
        ...option.session!,
        reuse: option.session!.reuse.map((entry) => ({
          ...entry,
          available: false,
          reason: 'session-busy' as const,
        })),
      },
    };
    renderNoticeDialog(chosen, {
      checkAgentExecution: () => Promise.resolve(checkOf(busy)),
      startAgentExecution: never,
    });

    const dialog = await screen.findByRole('dialog');
    await expectKeptBlocked(dialog, /An agent is working in this session/);
  });

  it('keeps a Session the notice chose that is gone by the time the check reads it', async () => {
    const option = agentOptions['fresh-or-current'];
    const gone: AgentOption = {
      ...option,
      session: {
        ...option.session!,
        canReuseCurrent: false,
        reuse: option.session!.reuse.map((entry) => ({
          ...entry,
          available: false,
          reason: 'session-missing' as const,
        })),
      },
    };
    renderNoticeDialog(chosen, {
      checkAgentExecution: () => Promise.resolve(checkOf(gone)),
      startAgentExecution: never,
    });

    const dialog = await screen.findByRole('dialog');
    await expectKeptBlocked(dialog, /This session no longer exists\./);
  });

  it('keeps the chosen Session when it is withdrawn after the dialog opened', async () => {
    const option = agentOptions['fresh-or-current'];
    const startAgent = vi.fn<WorkflowExecutionApi['startAgentExecution']>(() =>
      Promise.reject(
        refusal('WORKFLOW_AGENT_UNAVAILABLE', {
          details: {
            agent: { ...withoutChosen(option), kind: 'unavailable', reason: 'session-unavailable' },
          },
        }),
      ),
    );
    renderNoticeDialog(chosen, {
      checkAgentExecution: vi
        .fn<WorkflowExecutionApi['checkAgentExecution']>()
        .mockResolvedValueOnce(checkOf(option))
        .mockResolvedValue(checkOf(withoutChosen(option))),
      startAgentExecution: startAgent,
    });

    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect((footerOf(dialog)[1] as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(footerOf(dialog)[1]!);
    await waitFor(() => expect(startAgent).toHaveBeenCalledTimes(1));
    await expectKeptBlocked(dialog, /can no longer continue this session/);
  });

  it('shows a kept Codex Session with its own agent, as last seen, after the check withdraws it', async () => {
    const option = agentOptions['fresh-or-current'];
    const codex = reuseOption(SESSION_ID, 'current', {
      launch: { archetype: 'implementer', provider: 'codex', model: 'gpt-5-codex' },
    });
    renderNoticeDialog(
      chosen,
      {
        checkAgentExecution: () => Promise.resolve(checkOf(withoutChosen(option))),
        startAgentExecution: never,
      },
      { ...option, session: { ...option.session!, reuse: [codex] } },
    );

    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/can no longer continue this session/)).toBeTruthy();
    const kept = sessionsOf(dialog)[0]!.labels![0]!.textContent;
    expect(kept).toContain('Codex');
    expect(kept).toContain('gpt-5-codex');
    expect(kept).not.toContain('Claude');
    await expectKeptBlocked(dialog, /can no longer continue this session/);
  });
});

describe('a default that is another one when the dialog checks', () => {
  const shown = agentOptions['three-options'];
  const former = shown.session!.reuse[1]!;
  const gone: AgentOption = {
    ...shown,
    session: {
      ...shown.session!,
      preferred: { kind: 'fresh' },
      reuse: shown.session!.reuse.filter((entry) => entry !== former),
    },
  };
  const openedWith = async (
    now: AgentOption,
    initialSession?: Parameters<typeof renderNoticeDialog>[0],
    before: AgentOption = shown,
  ) => {
    const start = vi.fn<WorkflowExecutionApi['startAgentExecution']>(never);
    renderNoticeDialog(
      initialSession,
      { checkAgentExecution: () => Promise.resolve(checkOf(now)), startAgentExecution: start },
      before,
    );
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(submitOf(dialog).disabled).toBe(false));

    return { dialog, start, note: () => dialog.querySelector('[data-start-note]')?.textContent };
  };

  it('says that the Session the button stood for is no longer the default, and starts nothing', async () => {
    const { dialog, start, note } = await openedWith(gone);

    expect(note()).toMatch(/^The recommendation changed: earlier .* · attempt \d+, now /);
    expect(
      within(dialog).getByRole('radio', { name: 'New session' }).getAttribute('aria-checked'),
    ).toBe('true');
    expect(start).not.toHaveBeenCalled();

    // Why it cannot be continued is said at that Session.
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Existing session' }));
    const card = sessionsOf(dialog).find(({ value }) => value === former.sessionId)!;
    expect(card.disabled).toBe(true);
    expect(card.checked).toBe(false);
    expect(card.labels![0]!.textContent).toContain('can no longer continue this session');
  });

  it('says nothing while the default is the one the button stood for, or named no Session', async () => {
    expect((await openedWith(shown)).note()).toBeUndefined();
    cleanup();

    const fresh: AgentOption = {
      ...gone,
      launch: { ...shown.launch!, provider: 'codex', model: 'gpt-5-codex' },
    };
    expect((await openedWith(gone, undefined, fresh)).note()).toBeUndefined();
  });

  it('says nothing about the default to someone who chose a new Session in the menu', async () => {
    expect((await openedWith(gone, { kind: 'fresh' })).note()).toBeUndefined();
  });
});

describe('waiting for the selected Session', () => {
  const option = agentOptions['three-options'];
  const busy = withUnavailable(option, { 1: 'session-busy' });

  it('unlocks the start when the Turn of the Session ends, with the choice kept', async () => {
    const stream = sessionStream();
    const check = vi
      .fn<WorkflowExecutionApi['checkAgentExecution']>()
      .mockResolvedValue(checkOf(busy));
    renderNoticeDialog(
      undefined,
      { checkAgentExecution: check, startAgentExecution: never },
      undefined,
      stream.watch,
    );
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(sessionsOf(dialog)[1]!.checked).toBe(true));
    await waitFor(() => expect(stream.watch).toHaveBeenCalledTimes(1));
    // The selected Session's own stream, from now.
    expect(stream.watch.mock.calls[0]!.slice(0, 2)).toEqual([EARLIER_SESSION_ID, undefined]);

    await stream.goesOn();
    expect(check).toHaveBeenCalledTimes(1);

    check.mockResolvedValue(checkOf(option));
    await stream.end();
    await waitFor(() => expect(submitOf(dialog).disabled).toBe(false));
    expect(check).toHaveBeenCalledTimes(2);
    expect(submitOf(dialog).className).toContain('bg-action-primary');
    expect(sessionsOf(dialog)[1]!.checked).toBe(true);
    expect(dialog.querySelector('[data-session-availability]')?.textContent).toBe(
      'The selected session can be continued now.',
    );
    // Nothing is followed any more.
    expect(stream.watch.mock.calls[0]![2].aborted).toBe(true);
  });

  it('reads again on its own only while it waits, and follows no Turn of an agent that is not ready', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const stream = sessionStream();
      const check = vi
        .fn<WorkflowExecutionApi['checkAgentExecution']>()
        .mockResolvedValue(checkOf(withUnavailable(option, { 1: 'provider-not-ready' })));
      renderNoticeDialog(
        undefined,
        { checkAgentExecution: check, startAgentExecution: never },
        undefined,
        stream.watch,
      );
      const dialog = await screen.findByRole('dialog');
      await waitFor(() => expect(sessionsOf(dialog)[1]!.checked).toBe(true));
      expect(stream.watch).not.toHaveBeenCalled();

      check.mockResolvedValue(checkOf(option));
      await act(() => vi.advanceTimersByTimeAsync(SESSION_WAIT_REFRESH_MS));
      await waitFor(() => expect(submitOf(dialog).disabled).toBe(false));
      const reads = check.mock.calls.length;
      await act(() => vi.advanceTimersByTimeAsync(3 * SESSION_WAIT_REFRESH_MS));
      expect(check).toHaveBeenCalledTimes(reads);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('waiting for the checkout', () => {
  const option = agentOptions['three-options'];
  // The preferred Session (the second) works; the first is free but shares the checkout.
  const held = checkoutHeldBySession(option, 1);
  const noticesOf = (dialog: HTMLElement) =>
    within(dialog).queryAllByText(/An agent is working|cannot tell whether/);
  const opened = async (
    check: WorkflowExecutionApi['checkAgentExecution'],
    stream = sessionStream(),
    startAgentExecution: WorkflowExecutionApi['startAgentExecution'] = never,
  ) => {
    renderNoticeDialog(
      undefined,
      { checkAgentExecution: check, startAgentExecution },
      undefined,
      stream.watch,
    );
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(sessionsOf(dialog)[1]!.checked).toBe(true));

    return dialog;
  };

  const checking = (agent: AgentOption) =>
    vi.fn<WorkflowExecutionApi['checkAgentExecution']>().mockResolvedValue(checkOf(agent));
  const expectWaiting = (dialog: HTMLElement) => {
    expect(noticesOf(dialog)).toHaveLength(1);
    expect(submitOf(dialog).disabled).toBe(true);
    expect(submitOf(dialog).className).not.toContain('bg-action-primary');
    expect(within(dialog).queryByRole('button', { name: 'Check again' })).toBeNull();
  };

  it('says it once for the whole dialog, whatever is selected, and starts none of it', async () => {
    const dialog = await opened(checking(held));

    expect(noticesOf(dialog)[0]!.textContent).toBe(CHECKOUT_BUSY);
    expectWaiting(dialog);
    fireEvent.click(sessionsOf(dialog)[0]!);
    expect(sessionsOf(dialog)[0]!.checked).toBe(true);
    expectWaiting(dialog);
    chooseNewSession(dialog);
    const codex = await within(dialog).findByRole<HTMLInputElement>('radio', { name: /Codex/ });
    fireEvent.click(codex);
    expect(codex.checked).toBe(true);
    expectWaiting(dialog);
  });

  it.each([
    ['the other Session', (dialog: HTMLElement) => fireEvent.click(sessionsOf(dialog)[0]!)],
    ['a new Session', chooseNewSession],
  ])('follows the holder while %s is selected, and unlocks that', async (_name, choose) => {
    const stream = sessionStream();
    const check = checking(held);
    const dialog = await opened(check, stream);
    choose(dialog);
    const chosen = sessionKind(dialog);
    expect(stream.watch.mock.calls.map(([sessionId]) => sessionId)).toEqual([EARLIER_SESSION_ID]);

    check.mockResolvedValue(checkOf(option));
    await stream.end();
    await waitFor(() => expect(submitOf(dialog).disabled).toBe(false));
    expect(submitOf(dialog).className).toContain('bg-action-primary');
    expect(noticesOf(dialog)).toHaveLength(0);
    expect(sessionKind(dialog)).toBe(chosen);
    expect(dialog.querySelector('[data-session-availability]')?.textContent).not.toBe('');
  });

  it('waits for an unfinished Git operation and starts once it ended', async () => {
    const check = checking({
      kind: 'unavailable',
      reason: 'git-operation-in-progress',
      gitOperation: { kind: 'cherry-pick', startedBy: 'git' },
      detail: 'A cherry-pick is in progress.',
    });
    renderNoticeDialog(undefined, { checkAgentExecution: check, startAgentExecution: never });
    const dialog = await screen.findByRole('dialog');

    expect(await within(dialog).findByText(/^Cherry-pick in progress/)).toBeTruthy();
    expect(dialog.querySelectorAll('[data-checkout-wait]')).toHaveLength(1);
    expect(submitOf(dialog).disabled).toBe(true);

    // It ended in a terminal: the owner comes back to the window.
    check.mockResolvedValue(checkOf(option));
    act(() => {
      window.dispatchEvent(new Event('blur'));
      window.dispatchEvent(new Event('focus'));
    });
    await waitFor(() => expect(submitOf(dialog).disabled).toBe(false));
    expect(within(dialog).queryByText(/in progress/)).toBeNull();
  });

  it('reads once more when the stream opens: the Turn may have ended before it', async () => {
    const stream = sessionStream();
    const check = checking(held);
    const dialog = await opened(check, stream);
    check.mockResolvedValue(checkOf(option));
    await stream.connected();
    await waitFor(() => expect(submitOf(dialog).disabled).toBe(false));
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('follows the Session of the holder the Runtime names, although the list has none busy', async () => {
    const stream = sessionStream();
    const other: AgentOption = {
      ...(agentOptions['checkout-busy'] as Extract<AgentOption, { kind: 'unavailable' }>),
      session: option.session!,
    };
    const dialog = await opened(checking(other), stream);
    expectWaiting(dialog);
    await waitFor(() => expect(stream.watch.mock.calls[0]?.[0]).toBe(HOLDER_SESSION_ID));
  });

  it('points at Check outcome in the Session of the holder, also while another one is selected', async () => {
    const dialog = await opened(checking(checkoutHeldBySession(option, 1, 'unknown')));
    const expectWay = () => {
      expectWaiting(dialog);
      const notice = noticesOf(dialog)[0]!;
      expect(notice.textContent).toContain(
        'SpecFlow cannot tell whether the agent in this checkout is still working. Open its session and use Check outcome.',
      );
      const link = within(notice).getByRole('link');
      expect(link.getAttribute('href')).toContain(EARLIER_SESSION_ID);
      // Named as its card is.
      expect(
        within(dialog).getByRole('radio', { name: new RegExp(`^${link.textContent ?? ''}`) }),
      ).toBe(sessionsOf(dialog)[1]);
    };

    expectWay();
    fireEvent.click(sessionsOf(dialog)[0]!);
    expectWay();
  });

  it.each([
    ['with the options', held],
    // The Session's own admission refuses the Turn (`TURN_CONFLICT`): only the reason is known.
    ['with the reason alone', { kind: 'unavailable', reason: 'checkout-busy', detail: 'Busy.' }],
  ])(
    'waits after a start the checkout refused %s, and lets a later check replace it',
    async (_name, agent) => {
      const stream = sessionStream();
      const check = checking(option);
      const dialog = await opened(check, stream, () =>
        Promise.reject(refusal('WORKFLOW_AGENT_UNAVAILABLE', { details: { agent } })),
      );
      await waitFor(() => expect(submitOf(dialog).disabled).toBe(false));
      check.mockResolvedValue(checkOf(held));
      fireEvent.click(submitOf(dialog));
      const alert = await within(dialog).findByRole('alert');
      expect(alert.textContent).toContain('The agent did not start');
      expect(alert.textContent).toContain(CHECKOUT_BUSY);
      await waitFor(() => expect(check).toHaveBeenCalledTimes(2));
      expectWaiting(dialog);
      expect(sessionsOf(dialog)[1]!.checked).toBe(true);

      check.mockResolvedValue(checkOf(option));
      await stream.end();
      await waitFor(() => expect(submitOf(dialog).disabled).toBe(false));
      expect(within(dialog).getByRole('alert').textContent).toContain('It has finished');
    },
  );

  it('says only what blocks the start now when the checkout is free after a refusal but the start is not', async () => {
    const stream = sessionStream();
    const check = checking(option);
    const dialog = await opened(check, stream, () =>
      Promise.reject(refusal('WORKFLOW_AGENT_UNAVAILABLE', { details: { agent: held } })),
    );
    await waitFor(() => expect(submitOf(dialog).disabled).toBe(false));
    check.mockResolvedValue(checkOf(held));
    fireEvent.click(submitOf(dialog));
    await within(dialog).findByRole('alert');
    await waitFor(() => expect(check).toHaveBeenCalledTimes(2));

    // The Turn left files behind.
    check.mockResolvedValue(checkOf({ ...agentOptions.dirty, session: option.session! }));
    await stream.end();
    await within(dialog).findByText('Some files are not committed');
    expect(dialog.textContent).not.toContain('It has finished');
    expect(dialog.textContent).not.toContain('The agent did not start');
    expect(noticesOf(dialog)).toHaveLength(0);
    expect(submitOf(dialog).disabled).toBe(true);
  });
});

/** Switch agent… (ADR 0036): the dialog over a stopped attempt 2, its work of two files. */
function renderSwitchDialog(
  api: Pick<
    WorkflowExecutionApi,
    'checkAgentInterrupt' | 'interruptAgentExecution' | 'startAgentExecution'
  >,
  secure?: 'set-aside' | 'discard',
  git?: CheckoutGitApi['state'],
) {
  stubLayoutApis();
  const defaults = createSpecFlowAppServices();
  const services = createSpecFlowAppServices({
    taskAuthoringApi: fakeTaskAuthoringApi(),
    managedSessionsApi: {
      ...defaults.managedSessionsApi,
      providers: () => Promise.resolve({ items: managedProviders }),
    },
    workflowExecutionApi: {
      ...defaults.workflowExecutionApi,
      history: never,
      checkAgentExecution: never,
      ...api,
    },
    ...(git ? { checkoutGitApi: { ...INTERRUPTED_FAILED_GIT, state: git } } : {}),
  });
  const { history } = pushedLocations();

  return render(
    <QueryClientProvider client={createSpecFlowQueryClient()}>
      <TestServicesRouterContext services={services} history={history}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <AgentStartDialog
            subject={{ specId: SPEC, taskId: TASK }}
            step={{ id: 'implement', title: 'Implementation' }}
            archetype="implementer"
            open
            onOpenChange={() => undefined}
            switchFrom={{
              step: 'implement',
              attempt: 2,
              attemptId: 'a2',
              agent: 'Codex',
              provider: 'codex',
              ...(secure ? { secure } : {}),
            }}
          />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );
}

const interruptCheck = () =>
  vi.fn<WorkflowExecutionApi['checkAgentInterrupt']>(() =>
    Promise.resolve({
      interrupt: {
        kind: 'available',
        work: 'commit',
        paths: ['src/a.ts', 'src/b.ts'],
        count: 2,
        digest: 'd'.repeat(64),
      },
      successor: { step: 'implement', agent: agentOptions.fresh },
    }),
  );

type InterruptPostActions = Awaited<
  ReturnType<WorkflowExecutionApi['interruptAgentExecution']>
>['postActions'];

/** An interrupt that went through, its commit of the work answered by `postActions`. */
const interrupted = (
  postActions: InterruptPostActions = [{ action: 'attempt-commit', status: 'completed' }],
) =>
  vi.fn<WorkflowExecutionApi['interruptAgentExecution']>(() =>
    Promise.resolve({
      subject: { kind: 'task', specId: SPEC, taskId: TASK },
      interrupted: { attemptId: 'a2', step: 'implement', attempt: 2 },
      position: { kind: 'ready', next: { id: 'implement', title: 'Implementation' } },
      postActions,
    } as never),
  );

const switchButton = async (dialog: HTMLElement, name: string | RegExp = / & switch$/) => {
  const button = await within(dialog).findByRole<HTMLButtonElement>('button', { name });
  await waitFor(() => expect(button.disabled).toBe(false));

  return button;
};

describe('Switch agent…', () => {
  it('waits as a whole for an unfinished Git operation, whatever happens to the work', async () => {
    renderSwitchDialog(
      {
        // The check still offers every choice: only the Git state knows of the operation.
        checkAgentInterrupt: interruptCheck(),
        interruptAgentExecution: never,
        startAgentExecution: never,
      },
      undefined,
      async (...args) => ({
        ...((await INTERRUPTED_FAILED_GIT.state(...args)) as Extract<
          CheckoutGitState,
          { git: 'on' }
        >),
        operation: { kind: 'revert', startedBy: 'git' },
        waits: {
          runWithAgent: 'git-operation-in-progress',
          commit: 'git-operation-in-progress',
          close: 'git-operation-in-progress',
        },
      }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Switch agent' });

    expect(await within(dialog).findByText(/^Revert in progress/)).toBeTruthy();
    expect(within(dialog).getAllByRole('status')).toHaveLength(1);
    const commands = within(dialog)
      .getAllByRole<HTMLButtonElement>('button')
      .filter((button) => /switch$|only$/.test(button.textContent ?? ''));
    expect(commands.map((button) => button.disabled)).toEqual([true, true]);
  });

  it('discards the work it read instead of committing it, confirmed by the dialog', async () => {
    const check = vi.fn<WorkflowExecutionApi['checkAgentInterrupt']>(async () => {
      const read = await interruptCheck()({ specId: SPEC }, { step: 'implement', attempt: 2 });

      return {
        ...read,
        interrupt: { ...read.interrupt, secure: { kind: 'available', count: 2 } },
      } as never;
    });
    const interrupt = interrupted([
      { action: 'work-snapshot', status: 'completed' },
      { action: 'attempt-commit', status: 'completed' },
    ]);
    const start = vi.fn<WorkflowExecutionApi['startAgentExecution']>(never);
    renderSwitchDialog(
      {
        checkAgentInterrupt: check,
        interruptAgentExecution: interrupt,
        startAgentExecution: start,
      },
      'discard',
    );

    const dialog = await screen.findByRole('dialog', { name: 'Switch agent' });
    expect(await within(dialog).findByText('Discard 2 files')).toBeTruthy();
    fireEvent.click(await switchButton(dialog, 'Discard & switch'));

    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(interrupt).toHaveBeenCalledWith(
      { specId: SPEC, taskId: TASK },
      expect.objectContaining({ work: 'discard', confirmDestructive: true }),
    );
  });

  it('sets the work it read aside without a destructive confirmation, the primary naming it', async () => {
    const check = vi.fn<WorkflowExecutionApi['checkAgentInterrupt']>(async () => {
      const read = await interruptCheck()({ specId: SPEC }, { step: 'implement', attempt: 2 });

      return {
        ...read,
        interrupt: { ...read.interrupt, secure: { kind: 'available', count: 2 } },
      } as never;
    });
    const interrupt = interrupted([
      { action: 'work-snapshot', status: 'completed' },
      { action: 'attempt-commit', status: 'completed' },
    ]);
    const start = vi.fn<WorkflowExecutionApi['startAgentExecution']>(never);
    renderSwitchDialog(
      {
        checkAgentInterrupt: check,
        interruptAgentExecution: interrupt,
        startAgentExecution: start,
      },
      'set-aside',
    );

    const dialog = await screen.findByRole('dialog', { name: 'Switch agent' });
    expect(await within(dialog).findByText('Stash 2 files')).toBeTruthy();
    fireEvent.click(await switchButton(dialog, 'Stash & switch'));

    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(interrupt).toHaveBeenCalledWith(
      { specId: SPEC, taskId: TASK },
      expect.not.objectContaining({ confirmDestructive: true }),
    );
    expect(interrupt).toHaveBeenCalledWith(
      { specId: SPEC, taskId: TASK },
      expect.objectContaining({ work: 'set-aside' }),
    );
  });

  it('says why the work cannot be discarded and sends nothing', async () => {
    const check = vi.fn<WorkflowExecutionApi['checkAgentInterrupt']>(async () => {
      const read = await interruptCheck()({ specId: SPEC }, { step: 'implement', attempt: 2 });

      return {
        ...read,
        interrupt: {
          ...read.interrupt,
          secure: {
            kind: 'unavailable',
            code: 'WORKFLOW_WORK_UNSUPPORTED',
            message: 'display only',
            paths: ['assets/big.bin'],
          },
        },
      } as never;
    });
    const interrupt = interrupted();
    renderSwitchDialog(
      {
        checkAgentInterrupt: check,
        interruptAgentExecution: interrupt,
        startAgentExecution: never,
      },
      'discard',
    );

    const dialog = await screen.findByRole('dialog', { name: 'Switch agent' });
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toContain('The work cannot be discarded now.');
    expect(within(dialog).getByText('assets/big.bin').closest(LIVE)).toBeNull();
    const button = await within(dialog).findByRole<HTMLButtonElement>('button', {
      name: 'Discard & switch',
    });
    expect(button.disabled).toBe(true);
    expect(interrupt).not.toHaveBeenCalled();
  });

  it('announces why the attempt cannot be switched, not its files', async () => {
    const check = vi.fn<WorkflowExecutionApi['checkAgentInterrupt']>(async () => ({
      ...(await interruptCheck()({ specId: SPEC }, { step: 'implement', attempt: 2 })),
      interrupt: {
        kind: 'unavailable',
        code: 'WORKFLOW_INTERRUPT_WORK_CHANGED',
        message: 'display only',
        paths: ['src/auth/refresh.ts'],
      },
    }));
    renderSwitchDialog({
      checkAgentInterrupt: check,
      interruptAgentExecution: interrupted(),
      startAgentExecution: never,
    });

    const dialog = await screen.findByRole('dialog', { name: 'Switch agent' });
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toContain('Attempt 2 cannot be switched now.');
    expect(within(dialog).getByText('src/auth/refresh.ts').closest(LIVE)).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Check again' }).closest(LIVE)).toBeNull();
  });

  it('interrupts the attempt it read, then starts the next one in a new Session', async () => {
    const check = interruptCheck();
    const interrupt = interrupted();
    const start = vi.fn<WorkflowExecutionApi['startAgentExecution']>(never);
    renderSwitchDialog({
      checkAgentInterrupt: check,
      interruptAgentExecution: interrupt,
      startAgentExecution: start,
    });

    const dialog = await screen.findByRole('dialog', { name: 'Switch agent' });
    fireEvent.click(await switchButton(dialog));

    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(interrupt).toHaveBeenCalledWith(
      { specId: SPEC, taskId: TASK },
      expect.objectContaining({
        step: 'implement',
        attempt: 2,
        work: 'commit',
        interruptsDigest: 'd'.repeat(64),
      }),
    );
    expect(interrupt.mock.invocationCallOrder[0]!).toBeLessThan(start.mock.invocationCallOrder[0]!);
    expect(start.mock.calls[0]![1]).toMatchObject({ session: { kind: 'fresh' } });
  });

  it('after a refused start, keeps the committed work and tries the start again, never the interrupt', async () => {
    const interrupt = interrupted();
    const start = vi
      .fn<WorkflowExecutionApi['startAgentExecution']>()
      .mockRejectedValueOnce(refusal('WORKFLOW_SPECIFICATION_BUSY', { cause: 'agent-turn' }))
      .mockImplementation(never);
    renderSwitchDialog({
      checkAgentInterrupt: interruptCheck(),
      interruptAgentExecution: interrupt,
      startAgentExecution: start,
    });

    const dialog = await screen.findByRole('dialog', { name: 'Switch agent' });
    fireEvent.click(await switchButton(dialog));

    expect(
      await within(dialog).findByText(/Attempt 2 ended and its work is committed, but the next/),
    ).toBeTruthy();
    const retry = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Run with agent' });
    await waitFor(() => expect(retry.disabled).toBe(false));
    fireEvent.click(retry);

    await waitFor(() => expect(start).toHaveBeenCalledTimes(2));
    expect(interrupt).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'failed',
      [{ action: 'attempt-commit', status: 'failed', code: 'COMMIT_BLOCKED', message: 'No.' }],
      /committing its work in progress failed \(COMMIT_BLOCKED\).*Commit as owner…/,
    ],
    ['pending', [], /still committing its work in progress/],
  ] as const)(
    'starts no agent when the interrupt went through but its commit %s',
    async (_state, postActions, says) => {
      const interrupt = interrupted([...postActions] as InterruptPostActions);
      const start = vi.fn<WorkflowExecutionApi['startAgentExecution']>(never);
      renderSwitchDialog({
        checkAgentInterrupt: interruptCheck(),
        interruptAgentExecution: interrupt,
        startAgentExecution: start,
      });

      const dialog = await screen.findByRole('dialog', { name: 'Switch agent' });
      fireEvent.click(await switchButton(dialog));

      expect(await within(dialog).findByText(says)).toBeTruthy();
      expect(within(dialog).queryByText(/its work is committed/)).toBeNull();
      expect(
        within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Run with agent' }).disabled,
      ).toBe(true);
      expect(interrupt).toHaveBeenCalledTimes(1);
      expect(start).not.toHaveBeenCalled();
    },
  );

  it('says which work changed when the interrupt is refused, and reads it again, never re-sends', async () => {
    const check = interruptCheck();
    const interrupt = vi
      .fn<WorkflowExecutionApi['interruptAgentExecution']>()
      .mockRejectedValue(refusal('WORKFLOW_INTERRUPT_WORK_CHANGED'));
    const start = vi.fn<WorkflowExecutionApi['startAgentExecution']>(never);
    renderSwitchDialog({
      checkAgentInterrupt: check,
      interruptAgentExecution: interrupt,
      startAgentExecution: start,
    });

    const dialog = await screen.findByRole('dialog', { name: 'Switch agent' });
    fireEvent.click(await switchButton(dialog));

    expect(
      await within(dialog).findByText('Some files of attempt 2 cannot be committed as its work.'),
    ).toBeTruthy();
    expect(start).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Check again' }));

    await waitFor(() => expect(check).toHaveBeenCalledTimes(2));
    expect(interrupt).toHaveBeenCalledTimes(1);
  });
});

describe('Commit as owner…', () => {
  /** An interrupted attempt whose commit failed. */
  const renderInterrupted = (git: Partial<CheckoutGitApi>) => {
    stubLayoutApis();
    const defaults = createSpecFlowAppServices();
    const services = createSpecFlowAppServices({
      taskAuthoringApi: fakeTaskAuthoringApi(),
      checkoutGitApi: { ...INTERRUPTED_FAILED_GIT, ...git },
      workflowExecutionApi: { ...defaults.workflowExecutionApi, history: never },
    });
    const base = taskWorkflowProjection('ready-agent', { agent: agentOptions.fresh });
    const projection: WorkflowActionProjection = {
      ...base,
      attemptCommit: {
        reason: 'attempt-commit-failed',
        code: 'COMMIT_BLOCKED',
        attemptId: 'a2',
        subject: { specId: SPEC, taskId: TASK },
        step: 'implement',
        attempt: 2,
        stepTitle: 'Implementation',
      },
      interrupted: {
        attemptId: 'a2',
        step: 'implement',
        attempt: 2,
        provider: 'claude',
        at: '2026-12-15T11:40:00Z',
        work: 'commit',
        commit: { state: 'failed', code: 'COMMIT_BLOCKED' },
      },
    };
    const client = createSpecFlowQueryClient();
    const { history } = pushedLocations();
    render(
      <QueryClientProvider client={client}>
        <TestServicesRouterContext services={services} history={history}>
          <LocalizationProvider instance={createSpecFlowI18n('en')}>
            <WorkflowNow
              subject={{ specId: SPEC, taskId: TASK }}
              projection={projection}
              headingId="now"
              links={{}}
              artifactOptions={[]}
            />
          </LocalizationProvider>
        </TestServicesRouterContext>
      </QueryClientProvider>,
    );

    return client;
  };

  /** Finds the ⋯ beside its Retry commit. */
  const openMore = async (git: Partial<CheckoutGitApi>) => {
    renderInterrupted(git);
    const retry = await screen.findByRole('button', { name: 'Retry commit' });

    return () => retry.parentElement!.querySelector<HTMLElement>('button[aria-haspopup="menu"]');
  };

  it('gives way with Retry commit to the unfinished merge that refuses both, until it ends', async () => {
    let merging = true;
    const client = renderInterrupted({
      state: async (...args) => {
        const { operation: _none, ...state } = (await INTERRUPTED_FAILED_GIT.state(
          ...args,
        )) as Extract<CheckoutGitState, { git: 'on' }>;

        return merging
          ? {
              ...state,
              operation: { kind: 'merge', startedBy: 'git' },
              waits: { ...state.waits, commit: 'git-operation-in-progress' },
            }
          : state;
      },
    });

    expect(await screen.findByText(/Merge in progress/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open branch' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry commit' })).toBeNull();
    expect(screen.queryByText(/Commit as owner/)).toBeNull();

    // The merge ended; the next read of the checkout says so.
    merging = false;
    await act(() => client.invalidateQueries({ queryKey: checkoutGitKey(SPEC) }));
    expect(await screen.findByRole('button', { name: 'Retry commit' })).toBeTruthy();
    expect(screen.queryByText(/Merge in progress/)).toBeNull();
  });

  it('commits the interrupted attempt’s files through the owner’s commit after its own commit failed', async () => {
    const commit = vi.fn<CheckoutGitApi['commit']>(never);
    const more = await openMore({ commit });
    fireEvent.pointerDown(more()!, { button: 0, pointerType: 'mouse' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Commit as owner…' }));

    const submit = await screen.findByRole<HTMLButtonElement>('button', {
      name: /^Commit 5 files/,
    });
    await waitFor(() => expect(submit.disabled).toBe(false));
    fireEvent.click(submit);

    await waitFor(() => expect(commit).toHaveBeenCalledTimes(1));
    // The owner's commit of checkout files: the Engine records it as the owner's commit of the
    // failed attempt's work (ADR 0029) for every chosen path that attempt holds.
    const sent = commit.mock.calls[0]![1];
    expect(sent.revision).toBe('revision-interrupted');
    expect([...sent.paths].sort()).toEqual([
      'specs/active/single-sign-on/tasks/t-04/screens.md',
      'specs/active/single-sign-on/tasks/t-04/task.md',
      'src/auth/refresh.test.ts',
      'src/auth/refresh.ts',
      'src/auth/state.ts',
    ]);
  });
});

describe('Run with agent launch progress', () => {
  it('replaces the configuration form with reuse-aware progress feedback while launching', async () => {
    const startAgent = vi.fn(never);
    renderNow(agentOptions.reuse, {
      checkAgentExecution: () => Promise.resolve(checkOf(agentOptions.reuse)),
      startAgentExecution: startAgent,
    });

    const dialog = await openDialog();
    expect(within(dialog).getByRole('radiogroup', { name: 'Session' })).toBeTruthy();
    expect(within(dialog).getByText('Continue with agent: Implementation')).toBeTruthy();

    fireEvent.click(footerOf(dialog)[1]!);

    await waitFor(() =>
      expect(within(dialog).queryByRole('radiogroup', { name: 'Session' })).toBeNull(),
    );
    expect(within(dialog).getByRole('status').textContent).toContain(
      'Preparing the existing session',
    );
    expect(dialog.querySelector('[data-launch-target-summary]')?.textContent).toContain('Claude');
  });

  it('keeps Run with agent disabled when agentHeldBy is set even if manual execution is unavailable', () => {
    const base = taskWorkflowProjection('ready-agent', { agent: agentOptions.fresh });
    const heldProjection: WorkflowActionProjection = {
      ...base,
      actions: {
        ...base.actions,
        start: { ...base.actions.start!, unavailable: { reason: 'attempt-commit-pending' } },
      },
    };
    const defaults = createSpecFlowAppServices();
    const services = createSpecFlowAppServices({
      ...defaults,
      workflowExecutionApi: {
        ...defaults.workflowExecutionApi,
        checkAgentExecution: never,
        startAgentExecution: never,
      },
    });
    const { history } = pushedLocations();
    render(
      <QueryClientProvider client={createSpecFlowQueryClient()}>
        <TestServicesRouterContext services={services} history={history}>
          <LocalizationProvider instance={createSpecFlowI18n('en')}>
            <WorkflowNow
              subject={{ specId: SPEC }}
              projection={heldProjection}
              headingId="now"
              links={{}}
              artifactOptions={[]}
              specification={{ specId: SPEC, agentHeldBy: 'Task T-9' }}
            />
          </LocalizationProvider>
        </TestServicesRouterContext>
      </QueryClientProvider>,
    );

    const runButton = screen.getByRole<HTMLButtonElement>('button', { name: 'Run with agent…' });
    expect(runButton.disabled).toBe(true);
    expect(runButton.getAttribute('aria-describedby')).toBe('now-agent-held');
  });

  it('uses reuse-aware title and launch progress when an unseen reused session is selected', async () => {
    const defaults = createSpecFlowAppServices();
    const services = createSpecFlowAppServices({
      ...defaults,
      workflowExecutionApi: {
        ...defaults.workflowExecutionApi,
        checkAgentExecution: () => Promise.resolve(checkOf(agentOptions.fresh)),
        startAgentExecution: never,
      },
    });
    const { history } = pushedLocations();
    render(
      <QueryClientProvider client={createSpecFlowQueryClient()}>
        <TestServicesRouterContext services={services} history={history}>
          <LocalizationProvider instance={createSpecFlowI18n('en')}>
            <AgentStartDialog
              subject={{ specId: SPEC, taskId: TASK }}
              step={{ id: 'implement', title: 'Implementation' }}
              initialSession={{ kind: 'reuse', sessionId: 'unlisted-session' }}
              open
              onOpenChange={vi.fn()}
            />
          </LocalizationProvider>
        </TestServicesRouterContext>
      </QueryClientProvider>,
    );

    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).queryByText(/Checking whether/)).toBeNull());
    expect(within(dialog).getByText('Continue with agent: Implementation')).toBeTruthy();
  });
});
