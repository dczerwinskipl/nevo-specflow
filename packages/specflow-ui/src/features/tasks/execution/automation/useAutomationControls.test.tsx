// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import type { ActiveWork } from '@nevo/specflow-contracts/specs/workspace';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { ApiError } from '../../../../api';
import { createSpecFlowAppServices } from '../../../../services';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import type { CheckoutGitApi } from '../../../git/read-model';
import { gitDuringOperation } from '../ProjectWorkflowExecution.stories-support';
import { AutomationRow } from './AutomationRow';
import { automationApiOf, type AutomationFixture } from './automation.stories-support';
import { useAutomationControls } from './useAutomationControls';

const services = vi.hoisted((): { current: unknown } => ({ current: undefined }));
vi.mock('../../../../app/useAppServices', () => ({ useAppServices: () => services.current }));
const facts = vi.hoisted(() => ({ cannotStart: false }));
vi.mock('./useAutomationTaskFacts', () => ({
  useAutomationTaskFacts: () => () => ({ agentWorks: false, ...facts }),
}));

// jsdom has no layout: the panel's body measures itself.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
  },
);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  focusManager.setFocused(undefined);
  facts.cannotStart = false;
});

function Page({ activeWorks }: { readonly activeWorks: readonly ActiveWork[] }) {
  const controls = useAutomationControls({
    specId: 'spec-1',
    enabled: true,
    waiting: true,
    activeWorks,
    onOpenTask: vi.fn(),
  });

  return (
    <>
      <ul>
        {controls.row ? <AutomationRow automation={controls.row} primary stale={false} /> : null}
      </ul>
      {controls.open ? <button onClick={controls.open}>open</button> : null}
      <output>{[...controls.queued].join(' ')}</output>
      {controls.panel}
    </>
  );
}

/** What the workspace read says; `readWorkspace` ends a later read of it. */
let readWorkspace: (works: readonly ActiveWork[]) => void = () => undefined;
function Providers() {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  const [i18n] = useState(() => createSpecFlowI18n('en'));
  const [works, setWorks] = useState<readonly ActiveWork[]>([]);
  readWorkspace = setWorks;

  return (
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={ROUTER_SERVICES}>
        <LocalizationProvider instance={i18n}>
          <Page activeWorks={works} />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
}

type Scenario = Parameters<typeof automationApiOf>[0];
const ROUTER_SERVICES = createSpecFlowAppServices({});
const GIT_OFF: Pick<CheckoutGitApi, 'state'> = { state: () => Promise.resolve({ git: 'off' }) };

function renderPage(
  scenario: Scenario,
  fixture: AutomationFixture,
  more: Parameters<typeof automationApiOf>[2] = {},
  git: Pick<CheckoutGitApi, 'state'> = GIT_OFF,
) {
  const api = automationApiOf(scenario, fixture, more);
  services.current = { automationApi: api, checkoutGitApi: git };
  render(<Providers />);

  return api;
}

/** The person comes back to the tab: the state is read again. */
const refocus = () =>
  act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await Promise.resolve();
  });

const namesOf = async (api: ReturnType<typeof automationApiOf>, title: RegExp) =>
  (await api.options('spec-1')).tasks.flatMap((task) =>
    title.test(task.title ?? '') ? [task.taskId] : [],
  );

const button = (name: string) => screen.findByRole('button', { name });
const box = (panel: HTMLElement, name: RegExp) =>
  within(panel).getByRole('checkbox', { name }).getAttribute('aria-checked');

const STUCK: AutomationFixture = {
  tasks: ['T-04', 'T-06', 'T-07', 'T-08', 'T-09', 'T-10'],
  standing: { kind: 'cannot-go-on' },
  missing: ['T-03', 'T-05'],
};

describe('automation on a page', () => {
  it('ticks and marks several missing Tasks and sends nothing before Save', async () => {
    const api = renderPage('automationStuckSeveral', STUCK);
    fireEvent.click(await button('Choose tasks…'));
    const panel = await screen.findByRole('dialog');
    await within(panel).findByRole('button', { name: 'Save' });

    expect(box(panel, /^Sign-in button/)).toBe('true');
    expect(within(panel).getAllByText(/^Needed by the chosen tasks/)).toHaveLength(2);
    expect(api.sent).toEqual([]);

    fireEvent.click(within(panel).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.sent).toHaveLength(1);
    expect(api.sent[0]).toMatchObject({ state: 'on', expectedRevision: 4 });
    expect([...api.sent[0]!.tasks].sort()).toEqual([
      'T-03',
      'T-04',
      'T-05',
      'T-06',
      'T-07',
      'T-08',
      'T-09',
      'T-10',
    ]);
  });

  it('says what an unticked dependency means and adds it only on request', async () => {
    renderPage('automationOffIdle', { state: 'off', tasks: [] });
    fireEvent.click(await button('open'));
    const panel = await screen.findByRole('dialog');
    fireEvent.click(await within(panel).findByRole('checkbox', { name: /^Single logout/ }));

    expect(box(panel, /^Sign-in button/)).toBe('false');
    expect(
      within(panel).getByText(
        'Will not start: it needs Sign-in button and provider redirect, which you did not choose.',
      ),
    ).not.toBeNull();
    fireEvent.click(within(panel).getByRole('button', { name: 'Choose it too' }));
    expect(box(panel, /^Sign-in button/)).toBe('true');
  });

  it('asks for a Task instead of disabling the button', async () => {
    const api = renderPage('automationOffIdle', { state: 'off', tasks: [] });
    fireEvent.click(await button('open'));
    fireEvent.click(await button('Switch automation on'));

    expect(screen.getByRole('alert').textContent).toBe('Choose at least one task.');
    expect(api.sent).toEqual([]);
  });

  it('keeps the choice when the change is refused, and says why', async () => {
    renderPage('automationOn', {}, { refuse: 'WORKFLOW_STATE_CONFLICT' });
    fireEvent.click(await button('open'));
    const panel = await screen.findByRole('dialog');
    fireEvent.click(await within(panel).findByRole('checkbox', { name: /^Remember the last/ }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Save' }));

    expect((await within(panel).findByRole('alert')).textContent).toBe(
      'The choice was changed meanwhile. The list combines that change with yours; check it and save again.',
    );
    expect(box(panel, /^Remember the last/)).toBe('false');
  });

  it('switches automation on again over settings that could not be read', async () => {
    const api = renderPage('automationOffIdle', {
      state: 'unreadable',
      unreadable: 'damaged',
      tasks: [],
    });
    fireEvent.click(await button('Choose tasks…'));
    const panel = await screen.findByRole('dialog');
    fireEvent.click(await within(panel).findByRole('checkbox', { name: /^Sign-in button/ }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Switch automation on' }));

    await screen.findByText('Automation is on');
    expect(api.sent).toEqual([{ state: 'on', tasks: ['T-03'], expectedRevision: 0 }]);
  });

  it('offers no change of settings that may be good, and reads them again by itself', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const api = renderPage('automationOn', { state: 'unreadable', unreadable: 'read-failed' });
    const title = 'Automation is not running: its settings could not be read';
    await screen.findByText(title);
    expect(screen.queryAllByRole('button')).toEqual([]);

    const on = await automationApiOf('automationOn', {}).state('spec-1');
    vi.spyOn(api, 'state').mockResolvedValue(on);
    await act(() => vi.advanceTimersByTimeAsync(5000));
    await screen.findByText('Automation is on');
  });

  it('leads to a chosen Task that cannot start, which stays chosen', async () => {
    facts.cannotStart = true;
    renderPage('automationOffIdle', { state: 'off', tasks: [] });
    fireEvent.click(await button('open'));
    const panel = await screen.findByRole('dialog');
    fireEvent.click(await within(panel).findByRole('checkbox', { name: /^Sign-in button/ }));

    const line = within(panel).getByText('Will not start until you fix it').parentElement!;
    expect(within(line).getByRole('button', { name: 'Open task' })).not.toBeNull();
    expect(box(panel, /^Sign-in button/)).toBe('true');
  });

  it('saves on top of its own pause', async () => {
    const api = renderPage('automationOn', {});
    fireEvent.click(await button('open'));
    const panel = await screen.findByRole('dialog');
    fireEvent.click(await within(panel).findByRole('button', { name: 'Pause automation' }));
    await within(panel).findByRole('button', { name: 'Continue automation' });
    fireEvent.click(await within(panel).findByRole('button', { name: 'Save' }));

    await waitFor(() => expect(api.sent).toHaveLength(2));
    expect(api.sent[1]).toMatchObject({ state: 'paused', expectedRevision: 5 });
  });

  describe('after it was switched on', () => {
    const LIMIT: AutomationFixture = {
      tasks: ['T-03', 'T-05'],
      standing: { kind: 'stopped', cause: 'provider-limit' },
    };
    const title = () => screen.getByRole('listitem').textContent;
    const inNext = () => screen.getByRole('status').textContent;
    // In steps: React applies what a timer changed only at the end of an `act`.
    const pass = async (ms: number) => {
      for (let left = ms; left >= 0; left -= 100) {
        await act(() => vi.advanceTimersByTimeAsync(Math.min(left, 100)));
      }
    };

    async function resume(readsBeforeLook: number, findsTheSame = false) {
      vi.useFakeTimers();
      const api = renderPage('automationOn', LIMIT, { readsBeforeLook, findsTheSame });
      const state = vi.spyOn(api, 'state');
      await pass(0);
      expect(title()).toContain('Usage limit');
      expect(inNext()).toBe('');
      fireEvent.click(screen.getByRole('button', { name: 'Check now' }));
      await pass(10);

      return state;
    }

    it('shows neither the last standing nor starts until the Runtime looked', async () => {
      const state = await resume(2);
      expect(title()).toContain('Automation is on');
      expect(title()).not.toContain('Usage limit');
      expect(inNext()).toBe('T-03 T-05');

      // The read after the answer and the next one are too early, the third finds the look.
      await pass(1000);
      expect(state).toHaveBeenCalledTimes(2);
      expect(inNext()).toBe('T-03 T-05');
      await pass(1000);
      expect(state).toHaveBeenCalledTimes(3);
      expect(title()).toContain('Automation is on');
      await pass(1900);
      expect(state).toHaveBeenCalledTimes(3);
    });

    it('waits for a slow look, also one that ends as the last one did', async () => {
      const state = await resume(10, true);
      await pass(9000);
      expect(title()).toContain('Automation is on');
      expect(inNext()).toBe('T-03 T-05');
      await pass(1100);
      expect(title()).toContain('Usage limit');
      expect(inNext()).toBe('');

      // Only the ordinary poll is left.
      const reads = state.mock.calls.length;
      await pass(3500);
      expect(state).toHaveBeenCalledTimes(reads);
    });
  });

  it('follows a pause during a start to its end, and never says that no agent works', async () => {
    vi.useFakeTimers();
    const pass = async (ms: number) => {
      for (let left = ms; left > 0; left -= 100) {
        await act(() => vi.advanceTimersByTimeAsync(100));
      }
    };

    const api = renderPage('automationOn', { starting: true });
    await pass(100);
    fireEvent.click(screen.getByRole('button', { name: 'Pause automation' }));
    await pass(100);
    const row = () => screen.getByRole('listitem').textContent;
    expect(row()).toContain('Pausing automation');
    expect(row()).toContain('one agent may still start, no further steps will');
    expect(screen.queryByRole('button', { name: 'Continue automation' })).not.toBeNull();

    // The start ends without Continue; the workspace is read only after that.
    const { starting: _, ...ended } = await api.state('spec-1');
    const state = vi.spyOn(api, 'state').mockResolvedValue({ ...ended, starts: 1 });
    await pass(4100);
    expect(row()).toContain('Automation is paused');
    expect(row()).toContain('automation starts no further steps');
    expect(row()).not.toMatch(/agent|nothing/);

    act(() => readWorkspace([{ taskId: 'T-03', state: 'working' } as ActiveWork]));
    expect(row()).toContain(
      'the current agent finishes its step, automation starts no further ones',
    );

    // Nothing is left to follow.
    const reads = state.mock.calls.length;
    await pass(9000);
    expect(state).toHaveBeenCalledTimes(reads);
  });

  it('says no number of the Tasks left from a read before the last one was completed', async () => {
    const api = renderPage('automationOn', {});
    fireEvent.click(await button('open'));
    const panel = await screen.findByRole('dialog');
    await within(panel).findByRole('button', { name: 'Save' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const done = automationApiOf('automationDone', {
      state: 'off',
      standing: { kind: 'finished' },
    });
    let answer: () => void = () => undefined;
    vi.spyOn(api, 'options').mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = () => void done.options('spec-1').then(resolve);
        }),
    );
    vi.spyOn(api, 'state').mockImplementation(() => done.state('spec-1'));
    await refocus();
    const row = await screen.findByText('Automation has finished');
    const facts = () => row.closest('li')!.textContent;
    expect(facts()).toContain('6 of 6 chosen tasks done');
    expect(facts()).not.toContain('left');
    await act(async () => {
      answer();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(facts()).toContain('3 other tasks are left');
  });

  it('keeps the answer to a change when an older read ends after it', async () => {
    const api = renderPage('automationOn', {});
    await button('Pause automation');
    const old = await api.state('spec-1');
    let end: () => void = () => undefined;
    const state = vi.spyOn(api, 'state');
    state.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          end = () => resolve(old);
        }),
    );
    await refocus();
    await waitFor(() => expect(state).toHaveBeenCalled());
    fireEvent.click(await button('Pause automation'));
    await button('Continue automation');
    await act(async () => {
      end();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(screen.queryByRole('button', { name: 'Continue automation' })).not.toBeNull();
  });

  it('keeps a later change that was read before the answer to an own one', async () => {
    const api = renderPage('automationOn', {});
    await button('Pause automation');
    const read = await api.state('spec-1');
    const later = { ...read, revision: 6, state: 'off' as const, tasks: [] };
    let answer: () => void = () => undefined;
    vi.spyOn(api, 'set').mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = () => resolve({ ...read, revision: 5, state: 'paused', pausedBy: 'owner' });
        }),
    );
    const state = vi.spyOn(api, 'state').mockResolvedValueOnce(later);
    fireEvent.click(await button('Pause automation'));
    await refocus();
    await waitFor(() => expect(screen.queryByRole('listitem')).toBeNull());

    // The read after the answer takes its time: until then the cache decides.
    state.mockImplementation(() => new Promise(() => undefined));
    await act(async () => {
      answer();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.queryByRole('listitem')).toBeNull();
  });

  it('reads the state once more after the answer: what the Runtime found keeps the revision', async () => {
    const api = renderPage('automationOn', { starting: true });
    await button('Pause automation');
    const state = vi.spyOn(api, 'state');
    const { starting: _, ...read } = await api.state('spec-1');
    state.mockResolvedValue({ ...read, revision: 5, state: 'paused', pausedBy: 'owner' });
    fireEvent.click(await button('Pause automation'));

    // At once, before the next poll.
    expect(await screen.findByText('Automation is paused')).not.toBeNull();
    expect(state).toHaveBeenCalledTimes(2);
  });

  describe('a change of somebody else under the open panel', () => {
    // T-03 and T-05 were chosen when it opened.
    async function edited(own: readonly RegExp[]) {
      const api = renderPage('automationOn', { tasks: ['T-03', 'T-05'] });
      fireEvent.click(await button('open'));
      const panel = await screen.findByRole('dialog');
      await within(panel).findByRole('button', { name: 'Save' });
      own.forEach((name) => fireEvent.click(within(panel).getByRole('checkbox', { name })));
      const save = async (name = 'Save') => {
        const sent = api.sent.length;
        fireEvent.click(await within(panel).findByRole('button', { name }));
        await waitFor(() => expect(api.sent).toHaveLength(sent + 1));
      };

      const refused = async () => {
        await within(panel).findByText(/The list combines that change with yours/);
        await waitFor(() =>
          expect(
            within(panel)
              .getByRole('button', { name: /^(Save|Switch automation on)$/ })
              .getAttribute('aria-busy'),
          ).toBe('false'),
        );
      };

      return { api, panel, save, refused, sent: () => [...api.sent.at(-1)!.tasks].sort() };
    }

    const SIGN_IN = /^Sign-in button/;
    const LAST_TENANT = /^Remember the last/;
    const LOGOUT = /^Single logout/;

    it('keeps the Tasks both added', async () => {
      const { api, save, refused, sent } = await edited([LOGOUT]);
      expect(await namesOf(api, LOGOUT)).toEqual(['T-06']);
      api.changeMeanwhile(['T-03', 'T-05', 'T-07']);
      await save();
      await refused();
      expect(api.sent).toHaveLength(1);
      await save();
      expect(sent()).toEqual(['T-03', 'T-05', 'T-06', 'T-07']);
      expect(api.sent[1]).toMatchObject({ expectedRevision: 5, state: 'on' });
    });

    it('keeps out what either of them took out', async () => {
      const { api, save, refused, sent } = await edited([SIGN_IN, LAST_TENANT]);
      const [removed] = await namesOf(api, SIGN_IN);
      const [added] = await namesOf(api, LAST_TENANT);
      // The other one took T-05 out and added T-07.
      api.changeMeanwhile(['T-03', 'T-07']);
      await save();
      await refused();
      await save();
      expect(removed).toBe('T-03');
      expect(added).toBe('T-08');
      expect(sent()).toEqual(['T-07', 'T-08']);
    });

    it('puts the own changes on a second change too', async () => {
      const { api, save, refused, sent } = await edited([SIGN_IN]);
      api.changeMeanwhile(['T-03', 'T-05', 'T-07']);
      await save();
      await refused();
      // What the other one added first is no change of the owner's.
      api.changeMeanwhile(['T-03', 'T-05', 'T-08']);
      await save();
      await refused();
      await save();
      expect(sent()).toEqual(['T-05', 'T-08']);
      expect(api.sent[2]).toMatchObject({ expectedRevision: 6 });
    });

    it('stays paused when the other one paused it', async () => {
      const { api, save, refused } = await edited([SIGN_IN]);
      api.changeMeanwhile(['T-03', 'T-05'], 'paused');
      await save();
      await refused();
      await save();
      expect(api.sent[1]).toMatchObject({ state: 'paused', tasks: ['T-05'] });
    });

    it('says that saving switches it on when the other one switched it off', async () => {
      const { api, panel, save, refused } = await edited([SIGN_IN]);
      api.changeMeanwhile(['T-03', 'T-05'], 'off');
      await save();
      await refused();
      expect(within(panel).queryByRole('button', { name: 'Save' })).toBeNull();
      await save('Switch automation on');
      expect(api.sent[1]).toMatchObject({ state: 'on', tasks: ['T-05'] });
    });

    async function openPanel() {
      const api = renderPage('automationOn', {});
      fireEvent.click(await button('open'));
      const panel = await screen.findByRole('dialog');
      await within(panel).findByRole('button', { name: 'Save' });

      return { api, panel, save: () => fireEvent.click(within(panel).getByText('Save')) };
    }

    describe('that added a Task the list does not have', () => {
      /** T-06 is new, or gone when `gone`: only a list read after the change says which. */
      async function conflict(gone = false) {
        const api = renderPage('automationOn', {});
        const listed = await api.options('spec-1');
        const old = { ...listed, tasks: listed.tasks.filter(({ taskId }) => taskId !== 'T-06') };
        const options = vi.spyOn(api, 'options').mockResolvedValue(old);
        fireEvent.click(await button('open'));
        const opened = await screen.findByRole('dialog');
        const saveButton = () => within(opened).findByRole('button', { name: 'Save' });
        await saveButton();
        api.changeMeanwhile(['T-03', 'T-05', 'T-06']);
        options.mockRejectedValue(new Error('503'));
        fireEvent.click(await saveButton());
        await within(opened).findByRole('button', { name: 'Retry' });

        return {
          api,
          panel: opened,
          saveButton,
          retry: async () => {
            options.mockResolvedValue(gone ? old : listed);
            fireEvent.click(await within(opened).findByRole('button', { name: 'Retry' }));
          },
        };
      }

      const held = async (get: () => Promise<HTMLElement>) =>
        (await get()).hasAttribute('disabled');
      /** The DS Button's primary look, from its recipe's fill. */
      const leads = async (get: () => Promise<HTMLElement>) =>
        (await get()).classList.contains('bg-action-primary');

      it('holds Save until the list was read again, then keeps that Task', async () => {
        const { api, panel, saveButton, retry } = await conflict();
        expect(within(panel).getByRole('alert').textContent).toContain(
          'the list could not be read again',
        );
        expect(await held(saveButton)).toBe(true);
        expect(await leads(saveButton)).toBe(false);

        // A pause in the panel ends the conflict, not what the list lacks.
        fireEvent.click(within(panel).getByRole('button', { name: 'Pause automation' }));
        await within(panel).findByRole('button', { name: 'Continue automation' });
        expect(await held(saveButton)).toBe(true);
        expect(api.sent).toHaveLength(2);

        await retry();
        await waitFor(async () => expect(await held(saveButton)).toBe(false));
        expect(await leads(saveButton)).toBe(true);
        fireEvent.click(await saveButton());
        await waitFor(() => expect(api.sent).toHaveLength(3));
        expect([...api.sent[2]!.tasks].sort()).toEqual(['T-03', 'T-05', 'T-06']);
      });

      it('does not hold Save for a Task that a newer list does not have either', async () => {
        const { api, saveButton, retry } = await conflict(true);
        await retry();
        await waitFor(async () => expect(await held(saveButton)).toBe(false));
        fireEvent.click(await saveButton());
        await waitFor(() => expect(api.sent).toHaveLength(2));
        expect([...api.sent[1]!.tasks].sort()).toEqual(['T-03', 'T-05']);
      });

      it('does not hold Save for a completed Task of the choice, which the list names', async () => {
        const { api, panel, save } = await openPanel();
        const { tasks } = await api.options('spec-1');
        const done = tasks.find(({ unavailable }) => unavailable === 'closed')!.taskId;
        api.changeMeanwhile([done, 'T-03', 'T-05']);
        const options = vi.spyOn(api, 'options').mockRejectedValue(new Error('503'));
        save();
        await within(panel).findByText(/The list combines that change with yours/);
        await waitFor(() => expect(options).toHaveBeenCalled());
        await act(() => new Promise((resolve) => setTimeout(resolve, 20)));

        expect(within(panel).queryByRole('button', { name: 'Retry' })).toBeNull();
        save();
        await waitFor(() => expect(api.sent).toHaveLength(2));
        expect([...api.sent[1]!.tasks].sort()).toEqual([done, 'T-03', 'T-05'].sort());
      });
    });

    it('is still refused after a pause in the panel', async () => {
      const { api, panel, save } = await openPanel();
      api.changeMeanwhile(['T-03']);
      const read = vi.spyOn(api, 'state');
      await refocus();
      await waitFor(() => expect(read).toHaveBeenCalled());
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
      fireEvent.click(within(panel).getByRole('button', { name: 'Pause automation' }));
      await within(panel).findByRole('button', { name: 'Continue automation' });
      save();

      expect((await within(panel).findByRole('alert')).textContent).toContain('changed meanwhile');
      expect(api.sent.map(({ expectedRevision }) => expectedRevision)).toEqual([5, 4]);
      // Seen now: the next save goes on top of it.
      save();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(api.sent[2]).toMatchObject({ expectedRevision: 6 });
    });

    it('is not taken as seen because of another failure', async () => {
      const { api, panel, save } = await openPanel();
      api.changeMeanwhile(['T-03']);
      const set = vi.spyOn(api, 'set').mockRejectedValueOnce(
        new ApiError({
          kind: 'server',
          operation: 'automation.set',
          outcome: 'not-applied',
          retryable: true,
          status: 503,
        }),
      );
      save();
      await within(panel).findByRole('alert');
      save();

      await waitFor(() =>
        expect(within(panel).getByRole('alert').textContent).toContain('changed meanwhile'),
      );
      expect(set.mock.calls.map(([, { expectedRevision }]) => expectedRevision)).toEqual([4, 4]);
    });

    it('is refused again when it came after the conflict was shown', async () => {
      const { api, panel, save } = await openPanel();
      api.changeMeanwhile(['T-03']);
      save();
      await within(panel).findByRole('alert');
      api.changeMeanwhile(['T-04']);
      await refocus();
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
      save();

      await waitFor(() => expect(api.sent).toHaveLength(2));
      expect(api.sent[1]).toMatchObject({ expectedRevision: 5 });
      expect((await within(panel).findByRole('alert')).textContent).toContain('changed meanwhile');
    });
  });

  it('shows the state without any switch to who may not change it', async () => {
    renderPage('automationOn', {}, { mayChange: false });

    expect(await screen.findByText('Automation is on')).not.toBeNull();
    expect(screen.queryAllByRole('button')).toEqual([]);
  });

  it('shows nothing where the Runtime has no automation', async () => {
    const state = vi.fn(() => Promise.reject(new Error('503')));
    services.current = { automationApi: { state }, checkoutGitApi: GIT_OFF };
    render(<Providers />);
    await waitFor(() => expect(state).toHaveBeenCalled());

    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(screen.queryAllByRole('listitem')).toEqual([]);
  });
});

describe('automation during a Git operation', () => {
  const during = () => gitDuringOperation('merge').state('spec-1');
  const after = async (): Promise<CheckoutGitState> => {
    const state = await during();

    return state.git === 'on' ? { ...state, operation: undefined, waits: {} } : state;
  };

  const PAUSED: AutomationFixture = { state: 'paused', pausedBy: 'owner' };
  const REFUSED = 'WORKFLOW_GIT_OPERATION_IN_PROGRESS';
  const named = (name: string, within_ = within(document.body)) =>
    within_.queryByRole('button', { name });

  it('offers no Continue in a paused row and no Save in its panel until the operation ends', async () => {
    const state = vi.fn(during);
    renderPage('automationOn', PAUSED, {}, { state });
    expect(await screen.findByText('Automation is paused')).not.toBeNull();
    await waitFor(() => expect(named('Continue automation')).toBeNull());

    fireEvent.click(await button('open'));
    const panel = within(await screen.findByRole('dialog'));
    // The list stays readable, and the operation stands where Save stood.
    expect(await panel.findByRole('checkbox', { name: /^Remember the last/ })).not.toBeNull();
    expect(panel.getByText(/Merge in progress/)).not.toBeNull();
    expect(named('Open repository', panel)).not.toBeNull();
    expect(named('Save', panel)).toBeNull();
    expect(named('Continue automation', panel)).toBeNull();

    state.mockImplementation(after);
    await refocus();
    expect(await panel.findByRole('button', { name: 'Save' })).not.toBeNull();
    expect(named('Continue automation', panel)).not.toBeNull();
    expect(panel.queryByText(/Merge in progress/)).toBeNull();
    fireEvent.click(named('Cancel', panel)!);
    expect(await button('Continue automation')).not.toBeNull();
  });

  it('still pauses from the panel, and then offers no Continue', async () => {
    const api = renderPage('automationOn', {}, {}, { state: during });
    fireEvent.click(await button('open'));
    const panel = within(await screen.findByRole('dialog'));
    await panel.findByText(/Merge in progress/);
    fireEvent.click(named('Pause automation', panel)!);

    await waitFor(() => expect(api.sent).toMatchObject([{ state: 'paused' }]));
    await waitFor(() => expect(named('Pause automation', panel)).toBeNull());
    expect(named('Continue automation', panel)).toBeNull();
  });

  it.each(['row', 'panel'])(
    'says in the %s nothing red when the operation began after it was read, and offers the action again after it',
    async (place) => {
      const state = vi.fn(after);
      const api = renderPage('automationOn', PAUSED, { refuse: REFUSED }, { state });
      if (place === 'panel') {
        fireEvent.click(await button('open'));
        fireEvent.click(await button('Save'));
      } else {
        fireEvent.click(await button('Continue automation'));
      }

      state.mockImplementation(during);
      await waitFor(() => expect(api.sent).toHaveLength(1));
      const action = place === 'panel' ? 'Save' : 'Continue automation';
      await waitFor(() => expect(named(action)).toBeNull());
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.queryAllByText(/Merge in progress/)).toHaveLength(place === 'panel' ? 1 : 0);

      state.mockImplementation(after);
      await refocus();
      expect(await button(action)).not.toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
    },
  );

  it('says the refusal itself while the operation cannot be read', async () => {
    const state = vi.fn(after);
    renderPage('automationOn', PAUSED, { refuse: REFUSED }, { state });
    const resume = await button('Continue automation');
    await waitFor(() => expect(state).toHaveBeenCalled());
    state.mockRejectedValue(new Error('offline'));
    fireEvent.click(resume);
    expect((await screen.findByRole('alert')).textContent).toBe('Git operation in progress');

    state.mockImplementation(during);
    await refocus();
    await waitFor(() => expect(named('Continue automation')).toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
