// @vitest-environment jsdom
// A Session the owner picked by hand (never the default) through every refresh of the availability.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionChange } from '@nevo/specflow-contracts/sessions';
import type { AgentOption, SessionReuseOption } from '@nevo/specflow-contracts/workflow';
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
import { SPEC, TASK } from '../projections.stories-support';
import { refusal } from '../ProjectWorkflowExecution.stories-support';
import { AgentStartDialog } from './AgentStartDialog';
import { agentOptions, checkoutHeldBySession, reuseOption } from './agentStart.stories-support';
import { SESSION_WAIT_REFRESH_MS } from './useSessionWait';

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const never = () => new Promise<never>(() => undefined);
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

const entry = (sessionId: string) => reuseOption(sessionId, 'earlier');
/** The options with these Sessions, the first one the default unless told otherwise. */
const optionOf = (
  ids: readonly string[],
  preferred = ids[0]!,
  /** Older Sessions the Runtime left out. */
  omitted?: number,
): AgentOption => ({
  ...agentOptions.reuse,
  session: {
    preferred: { kind: 'reuse', sessionId: preferred },
    canStartFresh: true,
    canReuseCurrent: false,
    reuse: ids.map(entry),
    ...(omitted !== undefined ? { omitted } : {}),
  },
});

/** The dialog with `first` read, the Session `picked` chosen by hand. */
async function opened(first: AgentOption, picked: string) {
  stubLayoutApis();
  const stream = sessionStream();
  const checkOf = (agent: AgentOption) => ({ position: { step: 'implement' }, agent });
  const check = vi
    .fn<WorkflowExecutionApi['checkAgentExecution']>()
    .mockResolvedValue(checkOf(first));
  const start = vi.fn<WorkflowExecutionApi['startAgentExecution']>(never);
  const defaults = createSpecFlowAppServices();
  const services = createSpecFlowAppServices({
    taskAuthoringApi: fakeTaskAuthoringApi(),
    managedSessionsApi: {
      ...defaults.managedSessionsApi,
      providers: () => Promise.resolve({ items: managedProviders }),
      watch: stream.watch,
    },
    workflowExecutionApi: {
      ...defaults.workflowExecutionApi,
      checkAgentExecution: check,
      startAgentExecution: start,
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
            archetype="implementer"
            open
            onOpenChange={() => undefined}
          />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );
  const dialog = await screen.findByRole('dialog');
  const radio = await waitFor(() => {
    const found = sessionsOf(dialog).find(({ value }) => value === picked);
    expect(found).toBeTruthy();

    return found!;
  });
  expect(radio.checked).toBe(false);
  fireEvent.click(radio);

  const kept = async (startable: boolean) => {
    await waitFor(() => expect(submitOf(dialog).disabled).toBe(!startable));
    expect(
      sessionsOf(dialog)
        .filter(({ checked }) => checked)
        .map(({ value }) => value),
    ).toEqual([picked]);
  };

  const answers = (agent: AgentOption) => check.mockResolvedValue(checkOf(agent));
  const read = async (how: () => Promise<unknown>, agent: AgentOption) => {
    const before = check.mock.calls.length;
    answers(agent);
    await how();
    await waitFor(() => expect(check.mock.calls.length).toBeGreaterThan(before));
  };

  return {
    ...{ dialog, stream, check, start, kept, answers },
    /** The next read by polling answers `agent`. */
    polled: (agent: AgentOption) =>
      read(() => act(() => vi.advanceTimersByTimeAsync(SESSION_WAIT_REFRESH_MS)), agent),
    /** The followed Turn ended, and the read it causes answers `agent`. */
    turnEnded: (agent: AgentOption) => read(stream.end, agent),
    /** The start names exactly the picked Session. */
    async starts() {
      fireEvent.click(submitOf(dialog));
      await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
      expect(JSON.stringify(start.mock.calls[0])).toContain(
        `"session":{"kind":"reuse","sessionId":"${picked}"}`,
      );
    },
  };
}

describe('a Session picked by hand stays chosen', () => {
  const free = optionOf(['s-a', 's-b', 's-c']);

  it('while the checkout is busy, then free, by polling and by events', async () => {
    const held = checkoutHeldBySession(free, 0);
    const view = await opened(held, 's-c');
    await view.kept(false);
    await view.polled(held);
    await view.kept(false);
    await view.turnEnded(free);
    await view.kept(true);
    await view.starts();
  });

  it('when the checkout is taken again before the start, and freed again', async () => {
    const held = checkoutHeldBySession(free, 0);
    const view = await opened(held, 's-c');
    await view.turnEnded(free);
    await view.kept(true);
    view.start.mockRejectedValueOnce(
      refusal('WORKFLOW_AGENT_UNAVAILABLE', { details: { agent: held } }),
    );
    view.answers(held);
    await view.starts();
    await within(view.dialog).findByRole('alert');
    await view.kept(false);
    await view.polled(held);
    await view.kept(false);
    await view.turnEnded(free);
    await view.kept(true);
  });

  it('while it is unavailable, available and unavailable again', async () => {
    const busy = withUnavailable(free, { 2: 'session-busy' });
    const view = await opened(busy, 's-c');
    await view.kept(false);
    await view.polled(withUnavailable(free, { 2: 'provider-not-ready' }));
    await view.kept(false);
    await view.polled(busy);
    await view.kept(false);
    await view.turnEnded(withUnavailable(free, { 2: 'session-outcome-unknown' }));
    await view.kept(false);
    await view.polled(free);
    await view.kept(true);
    await view.starts();
  });

  it('when the list is reordered and another Session becomes the default', async () => {
    const view = await opened(checkoutHeldBySession(free, 0), 's-c');
    const moved = optionOf(['s-new', 's-c', 's-b', 's-a'], 's-new');
    await view.polled(checkoutHeldBySession(moved, 0));
    await view.kept(false);
    await view.polled(moved);
    await view.kept(true);
    await view.starts();
  });

  it('when the check withdraws it for good, never replaced by the default', async () => {
    const view = await opened(checkoutHeldBySession(free, 0), 's-c');
    await view.polled(withUnavailable(free, { 2: 'session-archived' }));
    await view.kept(false);
    expect(view.start).not.toHaveBeenCalled();
  });

  it('when it drops out of the list of 20 and comes back', async () => {
    const ids = Array.from({ length: 20 }, (_, index) => `s-${String(index)}`);
    const all = optionOf(ids, 's-0');
    // As the Engine lists it: the default moved to an older Session, which takes the last place.
    const without = optionOf([...ids.slice(0, 19), 's-old'], 's-old', 3);
    const view = await opened(checkoutHeldBySession(optionOf(ids.slice(-3), 's-17'), 0), 's-19');
    await view.polled(checkoutHeldBySession(without, 0));
    await view.kept(false);
    await view.polled(checkoutHeldBySession(all, 0));
    await view.kept(false);
    await view.polled(checkoutHeldBySession(without, 0));
    await view.polled(without);
    // Only left out of the list: the start judges it, so it is not blocked here.
    await view.kept(true);
    expect(within(view.dialog).queryByText(/can no longer continue this session/)).toBeNull();
  });
});
