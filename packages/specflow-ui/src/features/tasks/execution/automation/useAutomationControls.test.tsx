// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
  facts.cannotStart = false;
});

function Page() {
  const controls = useAutomationControls({
    specId: 'spec-1',
    enabled: true,
    waiting: true,
    activeWorks: [],
    onOpenTask: vi.fn(),
  });

  return (
    <>
      <ul>
        {controls.row ? <AutomationRow automation={controls.row} primary stale={false} /> : null}
      </ul>
      {controls.open ? <button onClick={controls.open}>open</button> : null}
      {controls.panel}
    </>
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
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <LocalizationProvider instance={createSpecFlowI18n('en')}>
        <Page />
      </LocalizationProvider>
    </QueryClientProvider>,
  );

  return api;
}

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

  it('shows the state without any switch to who may not change it', async () => {
    renderPage('automationOn', {}, { mayChange: false });

    expect(await screen.findByText('Automation is on')).not.toBeNull();
    expect(screen.queryAllByRole('button')).toEqual([]);
  });

  it('shows nothing where the Runtime has no automation', async () => {
    const state = vi.fn(() => Promise.reject(new Error('503')));
    services.current = { automationApi: { state } };
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <Page />
        </LocalizationProvider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(state).toHaveBeenCalled());

    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(screen.queryAllByRole('listitem')).toEqual([]);
  });
});
