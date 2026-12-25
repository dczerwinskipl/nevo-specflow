// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  AppShell,
  AppWorkspaceProvider,
  defineSecondaryStack,
  useSecondaryNavigation,
} from '@nevo/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { installWorkspaceWidth } from '../../../../test-support/workspaceWidth.test-support';
import type { ManagedSessionsApi } from '../../managed/api';
import type { SessionAssociationsApi } from '../../associations/api';
import { forgetStartedSessions } from '../handoff/startedSession';
import { useManagedStartSource } from '../source/useManagedStartSource';
import { SessionStartScreen } from './SessionStartScreen';

beforeEach(() => {
  Element.prototype.scrollIntoView = () => undefined;
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => undefined;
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
  forgetStartedSessions();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const provider: ProviderDescriptor = {
  providerId: 'claude',
  title: 'Claude Code',
  readiness: 'ready',
  models: [],
  modes: ['read-only'],
  capabilities: {
    questions: true,
    permissions: false,
    resume: true,
    cancel: true,
    modelOverride: true,
    effortOverride: true,
  },
};

const runtimeStack = defineSecondaryStack<object, object, { page: object }>({
  id: 'runtime-tab',
  initial: 'page',
  useData: (params) => ({ status: 'ready', data: params }),
  screens: { page: { title: 'Runtime tab', component: () => <div>Runtime page</div> } },
});

/** The side panel's tabs, and a way to open one beside the pinned Context. */
function TabProbe() {
  const { tabs, isOpen, openTab } = useSecondaryNavigation();

  return (
    <>
      <output data-testid="tabs" data-visible={String(isOpen)} data-active={tabs.activeTabId ?? ''}>
        {tabs.tabs.map((tab) => tab.title).join('|')}
      </output>
      <button type="button" onClick={() => void openTab(runtimeStack, {})}>
        Open a tab
      </button>
    </>
  );
}

const associations = {} as SessionAssociationsApi;
const pinned = {
  specId: 'spec',
  fact: { status: 'ready', value: { id: 'spec', key: 'SPEC-1', title: 'Login' } },
} as const;

function Start({ api }: { api: ManagedSessionsApi }) {
  const source = useManagedStartSource('alice', api, associations, pinned);

  return <SessionStartScreen source={source} onOpenSession={vi.fn()} />;
}

function renderStart(providers: ManagedSessionsApi['providers'], initialWidth: number) {
  const width = installWorkspaceWidth(initialWidth);
  const api = { providers } as unknown as ManagedSessionsApi;
  render(
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <AppShell navigation={<div>Navigation</div>}>
          <AppWorkspaceProvider>
            <TabProbe />
            <Start api={api} />
          </AppWorkspaceProvider>
        </AppShell>
      </QueryClientProvider>
    </LocalizationProvider>,
  );

  return width;
}

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

describe('F15 the narrow Context of a new Session follows the choice', () => {
  it('a Context opened while the catalogue loads shows the executor once it is read', async () => {
    let resolve!: (value: { items: ProviderDescriptor[] }) => void;
    renderStart(() => new Promise((done) => (resolve = done)), 600);
    fireEvent.click(await screen.findByRole('button', { name: 'Context' }));
    await settle();
    // The Context flow's Agent section: a skeleton while the catalogue is read.
    const agentSection = () => screen.getByRole('region', { name: 'Agent' });
    expect(agentSection().getAttribute('aria-busy')).toBe('true');

    resolve({ items: [provider] });
    await waitFor(() => expect(agentSection().getAttribute('aria-busy')).not.toBe('true'));

    expect(agentSection().textContent).toContain('Claude Code');
  });
});

describe('N3 the side-panel toggle of the New Session screen hides the whole panel', () => {
  it('with a runtime tab active: one press hides it, the next shows it again', async () => {
    renderStart(() => Promise.resolve({ items: [provider] }), 1400);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Open a tab' }));
    await settle();
    const runtimeTab = screen.getByTestId('tabs').dataset.active;
    expect(screen.getByTestId('tabs').textContent).toContain('Context|');
    expect(runtimeTab).not.toBe('$workspace-pinned$');

    const toggle = screen.getByRole('button', { name: 'Side panel' });
    fireEvent.click(toggle);
    await settle();
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByTestId('tabs').dataset.visible).toBe('false');

    fireEvent.click(toggle);
    await settle();
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('tabs').dataset.active).toBe(runtimeTab);
  });

  it('with Context active and a runtime tab in the background it hides everything and brings Context back', async () => {
    renderStart(() => Promise.resolve({ items: [provider] }), 1400);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Open a tab' }));
    await settle();
    fireEvent.click(screen.getByRole('tab', { name: 'Context' }));
    await settle();
    expect(screen.getByTestId('tabs').dataset.active).toBe('$workspace-pinned$');

    const toggle = screen.getByRole('button', { name: 'Side panel' });
    fireEvent.click(toggle);
    await settle();
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByTestId('tabs').dataset.active).toBe('');

    fireEvent.click(toggle);
    await settle();
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('tabs').dataset.active).toBe('$workspace-pinned$');
  });
});
