// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActiveWork } from '@nevo/specflow-contracts/specs/workspace';
import { ApiError } from '../../../../api';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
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
      <LocalizationProvider instance={i18n}>
        <Page activeWorks={works} />
      </LocalizationProvider>
    </QueryClientProvider>
  );
}

type Scenario = Parameters<typeof automationApiOf>[0];

function renderPage(
  scenario: Scenario,
  fixture: AutomationFixture,
  more: Parameters<typeof automationApiOf>[2] = {},
) {
  const api = automationApiOf(scenario, fixture, more);
  services.current = { automationApi: api };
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
      'Automation was changed meanwhile. Saving again replaces that change with your choice.',
    );
    expect(box(panel, /^Remember the last/)).toBe('false');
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
      fireEvent.click(screen.getByRole('button', { name: 'Continue automation' }));
      await pass(10);

      return state;
    }

    it('shows neither the last standing nor starts until the Runtime looked', async () => {
      const state = await resume(1);
      expect(title()).toContain('Automation is on');
      expect(title()).not.toContain('Usage limit');
      expect(inNext()).toBe('T-03 T-05');

      // The first read is too early, the second finds the look.
      await pass(1000);
      expect(state).toHaveBeenCalledTimes(1);
      expect(inNext()).toBe('T-03 T-05');
      await pass(1000);
      expect(state).toHaveBeenCalledTimes(2);
      expect(title()).toContain('Automation is on');
      await pass(1900);
      expect(state).toHaveBeenCalledTimes(2);
    });

    it('waits for a slow look, also one that ends as the last one did', async () => {
      const state = await resume(9, true);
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
    expect(row()).toContain('finishing a start that is already under way');
    expect(screen.queryByRole('button', { name: 'Continue automation' })).not.toBeNull();

    // The start ends without Continue; the workspace is read only after that.
    const { starting: _, ...ended } = await api.state('spec-1');
    const state = vi.spyOn(api, 'state').mockResolvedValue({ ...ended, starts: 1 });
    await pass(4100);
    expect(row()).toContain('Automation is paused');
    expect(row()).toContain('no further steps start');
    expect(row()).not.toMatch(/agent|nothing/);

    act(() => readWorkspace([{ taskId: 'T-03', state: 'working' } as ActiveWork]));
    expect(row()).toContain('the current agent finishes its step, no further steps start');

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

  describe('a change of somebody else under the open panel', () => {
    async function openPanel() {
      const api = renderPage('automationOn', {});
      fireEvent.click(await button('open'));
      const panel = await screen.findByRole('dialog');
      await within(panel).findByRole('button', { name: 'Save' });

      return { api, panel, save: () => fireEvent.click(within(panel).getByText('Save')) };
    }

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
      // Seen now: the next save replaces it.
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
    services.current = { automationApi: { state } };
    render(<Providers />);
    await waitFor(() => expect(state).toHaveBeenCalled());

    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(screen.queryAllByRole('listitem')).toEqual([]);
  });
});
