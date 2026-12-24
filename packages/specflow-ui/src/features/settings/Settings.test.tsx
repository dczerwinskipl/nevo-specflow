// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthSessionResponse } from '@nevo/specflow-contracts/authentication';
import type { Settings } from '@nevo/specflow-contracts/settings';
import { createWorkspaceIntegrationApi } from '../../../test-support/specs/workspace/api';
import { ApiError } from '../../api';
import { openSpecificationStore } from '../../app/navigation/specification-context/openSpecificationStore';
import { createSpecFlowQueryClient } from '../../app/queryClient';
import { createSpecFlowRouter } from '../../app/router';
import { createAuthStore } from '../../auth/store';
import { createSpecFlowAppServices } from '../../services';
import { installWorkspaceWidth } from '../../test-support/workspaceWidth.test-support';
import type { SettingsApi } from './read-model';
import { repositorySettings, settingsSetups } from './settings.stories-support';

beforeEach(() => {
  installWorkspaceWidth(1400);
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
  openSpecificationStore.set(undefined);
  vi.unstubAllGlobals();
});

const local: AuthSessionResponse = {
  authenticationRequired: false,
  authenticated: false,
  user: { id: 'local', name: 'Local' },
  loginMethods: { password: { enabled: false }, oidc: [] },
};

const forbidden = () =>
  new ApiError({
    kind: 'forbidden',
    operation: 'settings.read',
    outcome: 'not-applied',
    retryable: false,
    status: 403,
  });

async function renderAt(
  address: string,
  {
    view = true,
    read = () => Promise.resolve(repositorySettings),
  }: { view?: boolean; read?: SettingsApi['read'] } = {},
) {
  const defaults = createSpecFlowAppServices();
  const history = createMemoryHistory({ initialEntries: [address] });
  const router = createSpecFlowRouter(
    history,
    createSpecFlowAppServices({
      authStore: createAuthStore(
        {
          getSession: () => Promise.resolve(local),
          loginWithPassword: () => Promise.reject(new Error('unused')),
          startOidc: () => Promise.reject(new Error('unused')),
          logout: () => Promise.resolve(),
        },
        local,
      ),
      specificationApi: createWorkspaceIntegrationApi(),
      settingsApi: { access: () => Promise.resolve({ view, manage: false }), read },
      managedSessionsApi: {
        ...defaults.managedSessionsApi,
        providers: () => Promise.reject(new Error('The programs do not answer')),
      },
    }),
  );
  const client = createSpecFlowQueryClient();
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

  return { router, client };
}

const title = (name: string) => screen.findByRole('heading', { level: 1, name });
/** One setting, found by its name. */
const row = (name: string) =>
  within(screen.getByText(name, { selector: 'dt' }).closest<HTMLElement>('.relative')!);
/** The tab is hidden and shown again. */
function returnToApplication() {
  const visibility = vi.spyOn(document, 'visibilityState', 'get');
  for (const state of ['hidden', 'visible'] as const) {
    visibility.mockReturnValue(state);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
    });
  }

  visibility.mockRestore();
}

const settingsEntry = () => screen.queryByRole('button', { name: /Settings$/ });

describe('Settings', () => {
  it('is offered in the navigation only to who may view it', async () => {
    await renderAt('/settings', { view: true });
    await title('General');
    expect(settingsEntry()).not.toBeNull();
    cleanup();

    await renderAt('/settings/git', { view: false, read: () => Promise.reject(forbidden()) });
    await screen.findByText('Settings are for administrators');
    expect(settingsEntry()).toBeNull();
  });

  it('opens General at its address, the first entry of a list, and no page that is not there', async () => {
    const { router } = await renderAt('/settings');
    await title('General');
    expect(router.state.location.pathname).toBe('/settings/general');

    await act(() =>
      router.navigate({ to: '/settings/$page', params: { page: 'specification-types' } }),
    );
    await title('Architecture');

    await act(() => router.navigate({ to: '/settings/$page', params: { page: 'billing' } }));
    expect(screen.queryByRole('heading', { level: 1, name: 'Architecture' })).toBeNull();
  });

  it('leads on a phone from a step to its role and Back to the workflow, then to the list', async () => {
    installWorkspaceWidth(390);
    const { router } = await renderAt('/settings/workflows/task-standard');
    await title('Standard Task');
    fireEvent.click(screen.getByRole('link', { name: 'Implementer or a person' }));

    await title('Implementer');
    expect(router.state.location.pathname).toBe('/settings/agent-roles/implementer');
    fireEvent.click(screen.getByRole('button', { name: 'Back to Standard Task' }));
    await title('Standard Task');
    fireEvent.click(screen.getByRole('button', { name: 'Back to Workflows' }));
    await title('Workflows');
  });

  it('has a title at an address that names no entry, and nothing under a page without a list', async () => {
    const { router } = await renderAt('/settings/workflows/nope');
    await title('There is no “nope” here');

    await act(() =>
      router.navigate({ to: '/settings/$page/$item', params: { page: 'general', item: 'foo' } }),
    );
    await title('Page not found');
    expect(screen.queryByText('Specifications list')).toBeNull();
  });

  it('reads the files again when the reader comes back to the application', async () => {
    const read = vi.fn<SettingsApi['read']>().mockResolvedValue(repositorySettings);
    await renderAt('/settings/git', { read });
    await title('Git');
    expect(read).toHaveBeenCalledTimes(1);

    returnToApplication();
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  });

  it('does not ask again on return when the user was refused', async () => {
    const read = vi.fn<SettingsApi['read']>().mockRejectedValue(forbidden());
    await renderAt('/settings/git', { view: false, read });
    await screen.findByText('Settings are for administrators');
    returnToApplication();
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

    expect(read).toHaveBeenCalledTimes(1);
  });

  it('shows the settings of an agent although its state cannot be read', async () => {
    await renderAt('/settings/agents/codex');
    await title('Codex');
    await screen.findByText('The state of the agents could not be checked.');
    expect(row('Work mode').getByText('The default mode of Codex')).toBeTruthy();
    expect(row('Program path').getByText('Default')).toBeTruthy();
  });

  it('keeps the values of the last answer when a refresh fails', async () => {
    const read = vi.fn<SettingsApi['read']>().mockResolvedValueOnce(repositorySettings);
    read.mockRejectedValue(new Error('offline'));
    const { client } = await renderAt('/settings/git', { read });
    await title('Git');

    await act(() => client.refetchQueries());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('You see the values of the last successful read.');
    expect(screen.getByText('Merge target')).toBeTruthy();
  });

  it('tells a value of the host from the one of the project and from a default', async () => {
    const settings: Settings = {
      ...repositorySettings,
      execution: {
        ...repositorySettings.execution,
        sessionsEnabled: { value: false, source: 'local', projectValue: true },
      },
    };
    await renderAt('/settings/execution-rules', { read: () => Promise.resolve(settings) });
    await title('Execution rules');
    expect(row('Agent sessions').getByText('SpecFlow host')).toBeTruthy();
    expect(row('Agent sessions').getByText(/In the project:/).textContent).toContain('On');
    expect(row('Working at once').getByText('Default')).toBeTruthy();
  });

  it('says that an address is hidden instead of showing what is left of it', async () => {
    await renderAt('/settings/server', {
      read: () => Promise.resolve(settingsSetups['hidden-addresses']),
    });
    await title('Server');

    expect(row('Public address').getByText('Hidden')).toBeTruthy();
    expect(row('Address').getByText(/hidden, because it may hold secret data/)).toBeTruthy();
    expect(screen.queryByText(/<hidden>/, { ignore: 'pre' })).toBeNull();
  });

  it('says who chooses the effort of a model, and never of a model not chosen yet', async () => {
    const { definitions } = repositorySettings;
    const settings: Settings = {
      ...repositorySettings,
      definitions:
        definitions.status === 'available'
          ? {
              ...definitions,
              agentRoles: definitions.agentRoles.map((role) => ({
                ...role,
                providers: [
                  { provider: 'claude', model: 'claude-opus-5-5' },
                  { provider: 'codex', effort: 'high' },
                  { provider: 'antigravity' },
                ],
              })),
            }
          : definitions,
    };
    await renderAt('/settings/agent-roles/reviewer', { read: () => Promise.resolve(settings) });
    await title('Reviewer');
    const cells = (name: RegExp) =>
      within(screen.getByRole('row', { name }))
        .getAllByRole('cell')
        .map((cell) => cell.textContent);

    expect(cells(/^Claude Code/)[2]).toContain('Chosen by Claude Code');
    expect(cells(/^Codex/)[2]).toContain('high');
    expect(cells(/^Antigravity/)[2]).toBe('–');
  });

  it('marks the entries to correct, and lists the files that are no entry', async () => {
    await renderAt('/settings/workflows/task-standard', {
      read: () => Promise.resolve(settingsSetups.faulty),
    });
    await title('Standard Task');

    // Every workflow names the role whose file has an error; one of them also has a note.
    expect(screen.getAllByRole('img', { name: 'Needs attention' })).toHaveLength(3);
    expect(screen.getByText('The file of the role “reviewer” has an error')).toBeTruthy();
    const list = screen
      .getByText('Workflow files with errors are not used')
      .closest('div[class*="@container"]');
    expect(list?.textContent).toContain('specification-small.yaml');
    expect(list?.textContent).not.toContain('Step "review"');
    expect(screen.getByText(/Step "review"/)).toBeTruthy();
  });
});

describe('the open Specification in Settings and Documentation', () => {
  it('stays in the navigation and leads back to the screen that was open', async () => {
    const { router } = await renderAt('/specs/api-integration/tasks');
    await act(() => router.navigate({ to: '/settings/$page', params: { page: 'git' } }));
    await title('Git');

    const back = await screen.findByRole('link', { name: 'Back to Tasks' });
    expect(back.getAttribute('href')).toMatch(/^\/specs\/api-integration\/tasks/);
    await act(async () => {
      fireEvent.click(back);
      await Promise.resolve();
    });
    await vi.waitFor(() =>
      expect(router.state.location.pathname).toBe('/specs/api-integration/tasks'),
    );
  });

  it('stays in Documentation too, where the Documentation row is the active one', async () => {
    const { router } = await renderAt('/specs/api-integration/documents');
    await act(() => router.navigate({ to: '/docs' }));

    const back = await screen.findByRole('link', { name: 'Back to Documents' });
    expect(back.getAttribute('href')).toMatch(/^\/specs\/api-integration\/documents/);
  });
});
