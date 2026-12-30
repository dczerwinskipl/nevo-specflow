// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import {
  createBrowserHistory,
  createMemoryHistory,
  RouterProvider,
  type RouterHistory,
} from '@tanstack/react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthSessionResponse } from '@nevo/specflow-contracts/authentication';
import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import type { Settings } from '@nevo/specflow-contracts/settings';
import { createWorkspaceIntegrationApi } from '../../../test-support/specs/workspace/api';
import { ApiError } from '../../api';
import { openSpecificationStore } from '../../app/navigation/specification-context/openSpecificationStore';
import { createSpecFlowQueryClient } from '../../app/queryClient';
import { createSpecFlowRouter } from '../../app/router';
import { createAuthStore } from '../../auth/store';
import { createSpecFlowAppServices } from '../../services';
import { installWorkspaceWidth } from '../../test-support/workspaceWidth.test-support';
import type { ManagedSessionsApi } from '../sessions';
import { claudeDescriptor } from '../sessions/start/catalogue/providerDescriptors.stories-support';
import {
  projectFile,
  roleInstructionsOf,
  withReviewerSkill,
  type ReviewerSkill,
} from './agentInstructions.stories-support';
import type { SettingsApi } from './read-model';
import { settingsMenu } from './pages/settingsPages';
import { faultySettings, repositorySettings, settingsSetups } from './settings.stories-support';
import { brokenDefinitions } from './settingsDefinitions.stories-support';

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
  vi.useRealTimers();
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
    roleInstructions = (roleId) => Promise.resolve(roleInstructionsOf(roleId, 'current')),
    file = projectFile,
    providers = () => Promise.reject(new Error('The programs do not answer')),
    providerLimits = () => Promise.resolve({ items: [] }),
    history = createMemoryHistory({ initialEntries: [address] }),
  }: {
    view?: boolean;
    read?: SettingsApi['read'];
    roleInstructions?: SettingsApi['roleInstructions'];
    file?: SettingsApi['file'];
    providers?: ManagedSessionsApi['providers'];
    providerLimits?: ManagedSessionsApi['providerLimits'];
    history?: RouterHistory;
  } = {},
) {
  const defaults = createSpecFlowAppServices();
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
      settingsApi: {
        access: () => Promise.resolve({ view, manage: false }),
        read,
        roleInstructions,
        file,
      },
      managedSessionsApi: {
        ...defaults.managedSessionsApi,
        providers,
        providerLimits,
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
    await screen.findByText('No access to settings');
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
    fireEvent.click(screen.getByRole('link', { name: 'Implementer' }));

    await title('Implementer');
    expect(router.state.location.pathname).toBe('/settings/agent-roles/implementer');
    fireEvent.click(screen.getByRole('button', { name: 'Back to Standard Task' }));
    await title('Standard Task');
    fireEvent.click(screen.getByRole('button', { name: 'Back to Workflows' }));
    await title('Workflows');
  });

  it('has a title at an address that names no entry, and nothing under a page without a list', async () => {
    const { router } = await renderAt('/settings/workflows/nope');
    await title('“nope” not found');

    await act(() =>
      router.navigate({ to: '/settings/$page/$item', params: { page: 'general', item: 'foo' } }),
    );
    await screen.findByText('Page not found');
    expect(screen.queryByText('Specifications list')).toBeNull();
    // Still inside the application, with its navigation.
    expect(settingsEntry()).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Go to general settings' }));
    await title('General');
  });

  it('says why the Git settings are refused and what does not work', async () => {
    await renderAt('/settings/git', { read: () => Promise.resolve(faultySettings) });
    await title('Git');
    expect(
      screen.getByText('git.commits.protectedBranches contains a duplicate pattern.'),
    ).toBeTruthy();
    expect(screen.getByText(/You cannot create a specification or save a document/)).toBeTruthy();
  });

  it('says that a pull request needs a remote', async () => {
    const { git } = repositorySettings;
    if (git.status !== 'available') {
      throw new Error('The project has Git settings.');
    }

    const integration = {
      value: 'pull-request',
      source: 'project',
      defaultValue: 'local',
    } as const;
    await renderAt('/settings/git', {
      read: () => Promise.resolve({ ...repositorySettings, git: { ...git, integration } }),
    });
    await title('Git');
    expect(row('Closing a specification').getByText('Through a pull request')).toBeTruthy();
    expect(row('Closing a specification').getByText(/The project has no remote/)).toBeTruthy();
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
    await screen.findByText('No access to settings');
    returnToApplication();
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

    expect(read).toHaveBeenCalledTimes(1);
  });

  it('shows the settings of an agent although its state cannot be read', async () => {
    await renderAt('/settings/agents/codex');
    await title('Codex');
    await screen.findByText('The state of the agents could not be checked.');
    expect(row('Work mode').getByText('The default mode for Codex')).toBeTruthy();
    expect(
      row('Program path').getByRole('button', { name: 'Program path, source: SpecFlow' }),
    ).toBeTruthy();
  });

  it('asks every minute whether a held agent may start again, until it may', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const answer = (...items: ProviderDescriptor[]) => ({ items });
    // Without the permission to view the limits the end of the hold is not told.
    const providers = vi
      .fn<ManagedSessionsApi['providers']>()
      .mockResolvedValueOnce(answer({ ...claudeDescriptor, startHeld: {} }))
      .mockResolvedValue(answer(claudeDescriptor));
    await renderAt('/settings/agents/claude', { providers });
    expect(await screen.findAllByText('Unavailable now')).not.toHaveLength(0);

    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(await screen.findAllByText('Ready to work')).not.toHaveLength(0);
    await act(() => vi.advanceTimersByTimeAsync(180_000));
    expect(providers).toHaveBeenCalledTimes(2);
  });

  it('calls a missing documentation folder an error only when somebody set it', async () => {
    const read = (source: 'default' | 'project'): Settings => ({
      ...repositorySettings,
      documentation: {
        ...repositorySettings.documentation,
        root: { value: 'docs', source },
        content: { status: 'unavailable', reason: 'folder' },
      },
    });
    const alertOf = async (source: 'default' | 'project') => {
      await renderAt('/settings/documentation', { read: () => Promise.resolve(read(source)) });
      const text = await screen.findByText('No documentation folder “docs”');
      const { className } = text.closest<HTMLElement>('.rounded-composite')!;
      cleanup();

      return className;
    };

    expect(await alertOf('project')).toContain('danger');
    expect(await alertOf('default')).not.toContain('danger');
  });

  it('keeps the values of the last answer when a refresh fails', async () => {
    const read = vi.fn<SettingsApi['read']>().mockResolvedValueOnce(repositorySettings);
    read.mockRejectedValue(new Error('offline'));
    const { client } = await renderAt('/settings/git', { read });
    await title('Git');

    await act(() => client.refetchQueries());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('The values below are from the last successful read.');
    expect(screen.getByText('Merge target')).toBeTruthy();
  });

  it('names the source of every value, and opens the values of all three levels', async () => {
    const settings: Settings = {
      ...repositorySettings,
      execution: {
        ...repositorySettings.execution,
        sessionsEnabled: { value: false, source: 'local', projectValue: true, defaultValue: false },
      },
    };
    await renderAt('/settings/execution-rules', { read: () => Promise.resolve(settings) });
    await title('Shared settings');
    const open = async (setting: string, source: string) => {
      const trigger = screen.getByRole('button', { name: `${setting}, source: ${source}` });
      fireEvent.click(trigger);
      const levels = await screen.findByRole('dialog', { name: setting });
      const texts = within(levels)
        .getAllByRole('listitem')
        .map((level) => level.textContent);
      fireEvent.keyDown(levels, { key: 'Escape' });
      await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
      expect(screen.queryByRole('dialog')).toBeNull();

      return texts;
    };

    const [local, project, builtIn] = await open('Agent sessions', 'Local');
    expect(local).toMatch(/^LocalIn useOff.*\.nevo\/local\/config\.yaml$/);
    expect(project).toMatch(/^ProjectOverriddenOn.*\.nevo\/config\.yaml$/);
    expect(builtIn).toMatch(/^SpecFlowOverriddenOff/);

    // A value SpecFlow supplies opens too, and says that the files have none.
    const levels = await open('Working at once', 'SpecFlow');
    expect(levels[0]).toMatch(/^LocalNo value/);
    expect(levels[1]).toMatch(/^ProjectNo value/);
    expect(levels[2]).toMatch(/^SpecFlowIn useUp to 3 agents/);
  });

  it('names SpecFlow as the source of the default work mode, and no source of what is not set', async () => {
    const { router } = await renderAt('/settings/agents/codex');
    await title('Codex');
    expect(
      row('Work mode').getByRole('button', { name: 'Work mode, source: SpecFlow' }),
    ).toBeTruthy();

    await act(() => router.navigate({ to: '/settings/$page', params: { page: 'documentation' } }));
    await title('Documentation');
    expect(row('Server address').getByText('Not set')).toBeTruthy();
    expect(row('Server address').queryByRole('button')).toBeNull();
  });

  it('says what SpecFlow does without a value, where that is defined', async () => {
    const settings: Settings = {
      ...settingsSetups['mixed-sources'],
      execution: { ...repositorySettings.execution, agentInstructions: { source: 'unset' } },
      signIn: { ...repositorySettings.signIn, localUserId: undefined },
    };
    const { router } = await renderAt('/settings/documentation', {
      read: () => Promise.resolve(settings),
    });
    const builtIn = async (setting: string) => {
      fireEvent.click(
        row(setting).getByRole('button', { name: new RegExp(`^${setting}, source:`) }),
      );
      const levels = await screen.findByRole('dialog', { name: setting });
      const text = within(levels).getAllByRole('listitem')[2]?.textContent;
      fireEvent.keyDown(levels, { key: 'Escape' });
      await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

      return text;
    };

    const open = async (page: string, heading: string) => {
      await act(() => router.navigate({ to: '/settings/$page', params: { page } }));
      await title(heading);
    };

    await title('Documentation');
    expect(await builtIn('Similarity threshold')).toMatch(/^SpecFlowOverriddenNo threshold/);
    expect(await builtIn('Instruction for the model')).toMatch(/^SpecFlowOverriddenNo instruction/);
    // The local file replaced the address, so a key of the project may have been dropped: the levels
    // would say that the project has none.
    expect(row('API key').getByText('No key')).toBeTruthy();
    expect(row('API key').getByText(/^A key set in the project is not sent/)).toBeTruthy();
    expect(row('API key').queryByRole('button')).toBeNull();

    await open('execution-rules', 'Shared settings');
    expect(await builtIn('Shared instructions')).toMatch(/^SpecFlowIn useNo shared instructions/);
    await open('sign-in', 'Sign-in');
    expect(await builtIn('You work as')).toMatch(/^SpecFlowIn useNobody is named/);
  });

  it('says what the project sets of an address when only the host sets the rest', async () => {
    await renderAt('/settings/server', {
      read: () =>
        Promise.resolve({
          ...repositorySettings,
          server: {
            ...repositorySettings.server,
            address: 'http://127.0.0.1:4500',
            host: { value: '127.0.0.1', source: 'project' },
            port: { value: 4500, source: 'local' },
            tlsEnabled: { value: false, source: 'project' },
          },
        }),
    });
    await title('Server');
    fireEvent.click(screen.getByRole('button', { name: 'Address, source: Local' }));
    const levels = await screen.findByRole('dialog', { name: 'Address' });
    expect(within(levels).getByText('http://127.0.0.1:4500')).toBeTruthy();
    expect(within(levels).getByText('http://127.0.0.1')).toBeTruthy();
  });

  it('shows the address of the project with its own HTTPS setting, not with the one in use', async () => {
    await renderAt('/settings/server', {
      read: () =>
        Promise.resolve({
          ...repositorySettings,
          server: {
            ...repositorySettings.server,
            address: 'https://127.0.0.1:4318',
            host: { value: '127.0.0.1', source: 'project' },
            port: { value: 4318, source: 'project' },
            tlsEnabled: { value: true, source: 'local', projectValue: false },
          },
        }),
    });
    await title('Server');
    // The local file changed the address, although it sets neither the host nor the port.
    fireEvent.click(screen.getByRole('button', { name: 'Address, source: Local' }));
    const levels = within(await screen.findByRole('dialog', { name: 'Address' }));
    expect(levels.getAllByRole('listitem').map((level) => level.textContent)).toEqual([
      expect.stringMatching(/^LocalIn usehttps:\/\/127\.0\.0\.1:4318/),
      expect.stringMatching(/^ProjectOverriddenhttp:\/\/127\.0\.0\.1:4318/),
      expect.stringMatching(/^SpecFlowNo value/),
    ]);
  });

  it('says that the project sets a value SpecFlow refuses', async () => {
    await renderAt('/settings/server', {
      read: () =>
        Promise.resolve({
          ...repositorySettings,
          server: {
            ...repositorySettings.server,
            port: { value: 5000, source: 'local', projectRefused: true },
            address: 'http://127.0.0.1:5000',
          },
        }),
    });
    await title('Server');
    fireEvent.click(screen.getByRole('button', { name: 'Address, source: Local' }));
    const levels = within(await screen.findByRole('dialog', { name: 'Address' }));
    expect(levels.getAllByRole('listitem')[1]!.textContent).toBe('ProjectInvalid.nevo/config.yaml');
  });

  it('says that an address is hidden instead of showing what is left of it', async () => {
    await renderAt('/settings/server', {
      read: () => Promise.resolve(settingsSetups['hidden-addresses']),
    });
    await title('Server');

    expect(row('Public address').getByText('Hidden')).toBeTruthy();
    fireEvent.click(row('Address').getByRole('button'));
    const [, project] = within(await screen.findByRole('dialog')).getAllByRole('listitem');
    expect(project?.textContent).toContain('Hidden');
    expect(screen.queryByText(/<hidden>/, { ignore: 'pre' })).toBeNull();
  });

  it('calls an effort nobody sets the default, and says nothing of one without a model', async () => {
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

    expect(cells(/^Claude Code/)[2]).toContain('Default');
    expect(cells(/^Codex/)[2]).toContain('high');
    expect(cells(/^Antigravity/)[2]).toBe('–');
  });

  it('leads from a role to the workflows that use it, and names its steps there', async () => {
    const { router } = await renderAt('/settings/agent-roles/spec-writer');
    await title('Spec writer');
    expect(row('Workflows').getByText('Gather requirements, Write the Specification')).toBeTruthy();

    fireEvent.click(row('Workflows').getByRole('link', { name: 'Standard Specification' }));
    await title('Standard Specification');
    expect(router.state.location.pathname).toBe('/settings/workflows/specification-standard');
  });

  it('links an agent to each role that prefers it, not to their list', async () => {
    await renderAt('/settings/agents/claude');
    await title('Claude Code');
    const links = row('Preferred in roles').getAllByRole('link');

    expect(links.map((link) => link.getAttribute('href'))).toContain(
      '/settings/agent-roles/implementer',
    );
    expect(links).toHaveLength(6);
  });

  it('marks the entries to correct, and lists the files that are no entry', async () => {
    await renderAt('/settings/workflows/task-standard', {
      read: () => Promise.resolve(settingsSetups.faulty),
    });
    await title('Standard Task');

    // Every workflow names the role whose file has an error, and the open one says so in its step;
    // its own note is no error and does not lower it.
    expect(screen.getAllByRole('img', { name: 'Error' })).toHaveLength(4);
    expect(screen.queryByRole('img', { name: 'Needs attention' })).toBeNull();
    expect(screen.getByText('The file of the role “reviewer” has an error')).toBeTruthy();
    const list = screen
      .getByText('Workflow files with errors are not used')
      .closest('div[class*="@container"]');
    expect(list?.textContent).toContain('specification-small.yaml');
    expect(list?.textContent).not.toContain('Step "review"');
    expect(screen.getByText(/Step "review"/)).toBeTruthy();
  });

  it('marks a file that works in spite of a note as a warning', async () => {
    const { definitions } = repositorySettings;
    const settings: Settings = {
      ...repositorySettings,
      definitions:
        definitions.status === 'available'
          ? { ...definitions, problems: brokenDefinitions.problems.slice(-1) }
          : definitions,
    };
    await renderAt('/settings/workflows/task-standard', { read: () => Promise.resolve(settings) });
    await title('Standard Task');
    expect(screen.getAllByRole('img', { name: 'Needs attention' })).toHaveLength(1);
    expect(screen.queryByRole('img', { name: 'Error' })).toBeNull();
  });

  it('says in its place that a role, a workflow or a task type is missing', async () => {
    const read = () =>
      Promise.resolve<Settings>({
        ...repositorySettings,
        definitions: { ...brokenDefinitions, problems: [] },
      });
    const { router } = await renderAt('/settings/workflows/task-standard', { read });
    await title('Standard Task');
    expect(screen.getByText('The role “reviewer” is missing')).toBeTruthy();

    const open = (item: string) =>
      act(() =>
        router.navigate({
          to: '/settings/$page/$item',
          params: { page: 'specification-types', item },
        }),
      );
    await open('minimal');
    await title('Minimal');
    expect(row('Workflow').getByText('The workflow “specification-small” is missing')).toBeTruthy();
    expect(row('Workflow').getByRole('img', { name: 'Error' })).toBeTruthy();

    await open('architecture');
    await title('Architecture');
    expect(row('Tasks').getByText('Implementation')).toBeTruthy();
    expect(row('Task type').getByText('The task type “ui-implementation” is missing')).toBeTruthy();
    expect(row('Task type').getByRole('img', { name: 'Error' })).toBeTruthy();
  });

  it('says that a restart is needed only where the values wait for it', async () => {
    const { router } = await renderAt('/settings/general', {
      read: () => Promise.resolve({ ...repositorySettings, restartRequired: true }),
    });
    const notice = 'The configuration files have changed';
    const waits: Record<string, boolean> = {};
    for (const page of settingsMenu.flatMap((group) => group.pages)) {
      await act(() => router.navigate({ to: '/settings/$page', params: { page } }));
      await vi.waitFor(() => expect(router.state.location.pathname).toBe(`/settings/${page}`));
      waits[page] = screen.queryByText(notice) !== null;
    }

    expect(Object.keys(waits).filter((page) => !waits[page])).toEqual([
      'git',
      'workflows',
      'specification-types',
      'task-types',
      'document-types',
      'agent-roles',
      'roles',
    ]);
  });
});

describe('the instructions of an agent role', () => {
  const reviewer = '/settings/agent-roles/reviewer';
  const readAs =
    (skill: ReviewerSkill): SettingsApi['roleInstructions'] =>
    (roleId) =>
      Promise.resolve(roleInstructionsOf(roleId, skill));
  const openedAs = (skill: ReviewerSkill) => ({
    read: () => Promise.resolve(withReviewerSkill(repositorySettings, skill)),
    roleInstructions: readAs(skill),
  });
  const part = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name}`) });
  const skillPath = '.agents/skills/nevo-agents-reviewer/SKILL.md';
  const opened = (name: string) => screen.findByText(name, { selector: '[aria-current="page"]' });
  const menuPage = (name: string) =>
    within(screen.getByRole('navigation', { name: 'Product navigation' }))
      .getByRole('link', { name })
      .getAttribute('aria-current');
  const back = (name: string) => screen.findByRole('button', { name: `Back to ${name}` });

  it('lists those that always apply first, and opens all of them at once', async () => {
    await renderAt(reviewer);
    const first = await part('Reviewer role');
    const parts = screen
      .getAllByRole('button', { expanded: false })
      .filter((button) => /(Always|reviewing|evaluating|adding)/.test(button.textContent ?? ''));
    expect(parts.map(({ textContent }) => textContent?.includes('Always'))).toEqual([
      true,
      true,
      true,
      false,
      false,
      false,
      false,
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    expect(first.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
    expect(first.getAttribute('aria-expanded')).toBe('false');
  });

  it('returns from a file to the role as it was left, also through a second file', async () => {
    const { router } = await renderAt(reviewer);
    fireEvent.click(await part('Testing'));
    fireEvent.click(screen.getByRole('link', { name: '.nevo/agents/instructions/testing.md' }));
    await opened('testing.md');
    fireEvent.click(await screen.findByRole('link', { name: 'Git workflow' }));
    await opened('git.md');
    expect(await screen.findByText(/^Before performing Git work/)).toBeTruthy();
    expect(router.state.location.href).toBe(
      '/settings/files/.nevo/agents/instructions/git.md?from=agent-roles%2Freviewer',
    );
    // The page the file belongs to stays selected in the menu.
    expect(menuPage('Agent roles')).toBe('page');

    fireEvent.click(screen.getByRole('link', { name: 'Reviewer' }));
    await title('Reviewer');
    expect((await part('Testing')).getAttribute('aria-expanded')).toBe('true');
    expect((await part('Git workflow')).getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(
      screen.getByRole('link', { name: '.nevo/agents/instructions/testing.md' }),
    );
  });

  it('keeps the links of an open instruction, and the focus on one, when it is shown again', async () => {
    await renderAt(reviewer);
    fireEvent.click(await part('Testing'));
    const link = screen.getByRole('link', { name: 'Git workflow' });
    link.focus();
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    expect((await part('Git workflow')).getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(link);
  });

  it('moves the focus to the title of an opened file', async () => {
    await renderAt(reviewer);
    await part('Testing');
    fireEvent.click(row('Skill').getByRole('link', { name: skillPath }));
    await opened('SKILL.md');
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { level: 1, name: 'SKILL.md' }),
    );
  });

  it('reads a file that was missing again when it is opened again', async () => {
    const file = vi
      .fn<SettingsApi['file']>()
      .mockRejectedValueOnce(
        new ApiError({
          kind: 'not-found',
          operation: 'settings.file',
          outcome: 'not-applied',
          retryable: false,
          status: 404,
          code: 'WORKSPACE_FILE_NOT_FOUND',
        }),
      )
      .mockImplementation(projectFile);
    await renderAt(reviewer, { file });
    await part('Testing');
    fireEvent.click(row('Skill').getByRole('link', { name: skillPath }));
    await screen.findByText('There is no such file in the project folder.');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();

    fireEvent.click(screen.getByRole('link', { name: 'Reviewer' }));
    await title('Reviewer');
    fireEvent.click(row('Skill').getByRole('link', { name: skillPath }));
    await opened('SKILL.md');
    await vi.waitFor(() =>
      expect(screen.queryByText('There is no such file in the project folder.')).toBeNull(),
    );
    expect(file).toHaveBeenCalledTimes(2);
  });

  it('reads a file again on the return from another file', async () => {
    const file = vi.fn<SettingsApi['file']>(projectFile);
    const { router } = await renderAt(reviewer, { file });
    fireEvent.click(await part('Testing'));
    fireEvent.click(screen.getByRole('link', { name: '.nevo/agents/instructions/testing.md' }));
    await opened('testing.md');
    fireEvent.click(await screen.findByRole('link', { name: 'Git workflow' }));
    await opened('git.md');
    act(() => router.history.back());
    await opened('testing.md');
    await vi.waitFor(() =>
      expect(file.mock.calls.map(([path]) => path.slice(path.lastIndexOf('/') + 1))).toEqual([
        'testing.md',
        'git.md',
        'testing.md',
      ]),
    );
  });

  it('gives the focus to the title when the followed link is gone on the return', async () => {
    const { definitions } = repositorySettings;
    const unused = { ...repositorySettings, definitions: { ...definitions, workflows: [] } };
    const read = vi
      .fn<SettingsApi['read']>()
      .mockResolvedValueOnce(repositorySettings)
      .mockResolvedValue(unused);
    const { router } = await renderAt(reviewer, { read });
    await part('Testing');
    fireEvent.click(row('Workflows').getByRole('link', { name: 'Standard Specification' }));
    await title('Standard Specification');
    returnToApplication();
    await vi.waitFor(() => expect(screen.queryByText('Standard Specification')).toBeNull());
    act(() => router.history.back());
    await title('Reviewer');
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { level: 1, name: 'Reviewer' }),
    );
  });

  it('offers to read a file again after a failure that can pass', async () => {
    const file = vi
      .fn<SettingsApi['file']>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementation(projectFile);
    await renderAt('/settings/files/.nevo/agents/instructions/git.md', { file });
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByText(/^Before performing Git work/)).toBeTruthy();
  });

  it('reads the instructions of a role again on the return from a file', async () => {
    const roleInstructions = vi
      .fn<SettingsApi['roleInstructions']>()
      .mockImplementationOnce(readAs('current'))
      .mockImplementation(readAs('outdated'));
    await renderAt(reviewer, { roleInstructions });
    await part('Testing');
    fireEvent.click(row('Skill').getByRole('link', { name: skillPath }));
    await opened('SKILL.md');
    fireEvent.click(screen.getByRole('link', { name: 'Reviewer' }));
    expect(await screen.findByText('The skill is older than its instructions')).toBeTruthy();
  });

  it('gives only the command that works for a skill changed by hand', async () => {
    await renderAt(reviewer, openedAs('edited'));
    await part('Testing');
    expect(screen.getByText('nevo-specflow agents build --force')).toBeTruthy();
    expect(screen.queryByText('nevo-specflow agents build')).toBeNull();
    expect(screen.queryByText(/reads all of them/)).toBeNull();
  });

  it('leads Back on a phone through the files to the role', async () => {
    installWorkspaceWidth(390);
    await renderAt('/settings/execution-rules', {
      read: () => Promise.resolve(settingsSetups['agents-file']),
    });
    await title('Shared settings');
    fireEvent.click(screen.getByRole('link', { name: 'AGENTS.md' }));
    await back('Shared settings');
    fireEvent.click(await screen.findByRole('link', { name: '.nevo/agent-instructions.md' }));

    fireEvent.click(await back('AGENTS.md'));
    fireEvent.click(await back('Shared settings'));
    await title('Shared settings');
  });

  it('says why a file is not shown, and has no way back at an address opened directly', async () => {
    await renderAt('/settings/files/docs/removed.md');
    expect(await screen.findByText('There is no such file in the project folder.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Back to/ })).toBeNull();
  });

  it('marks a role no agent can work in, in the list and at the path, which is no link', async () => {
    await renderAt(reviewer, openedAs('missing'));
    expect(await screen.findByText(/^There is no such file\. Without it/)).toBeTruthy();
    expect(row('Skill').getByRole('img', { name: 'Error' })).toBeTruthy();
    expect(row('Skill').queryByRole('link')).toBeNull();
    expect(screen.getAllByRole('img', { name: 'Error' })).toHaveLength(2);
  });

  it('shows the chapters of a skill of SpecFlow, and does not call it the project’s own', async () => {
    await renderAt(reviewer, openedAs('built-in'));
    fireEvent.click(await part('Documents'));
    expect(screen.getByText(/^Read the documents of a Specification/)).toBeTruthy();
    expect(screen.getByText('SpecFlow supplies this skill.')).toBeTruthy();
    expect(screen.queryByText(/written by hand/)).toBeNull();
  });

  it('gives the reason in place of the instructions, without a link to a folder', async () => {
    await renderAt(reviewer, openedAs('unreadable-definitions'));
    expect(await screen.findByText(/links are not followed$/)).toBeTruthy();
    expect(screen.getByText(/links are not followed$/).closest('a')).toBeNull();
    expect(row('Skill').getByRole('link', { name: skillPath })).toBeTruthy();
  });

  it('keeps the rest of the role when its skill cannot be read, and reads it again', async () => {
    const roleInstructions = vi
      .fn<SettingsApi['roleInstructions']>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementation(readAs('current'));
    await renderAt(reviewer, { roleInstructions });
    await screen.findByText('The instructions and documents could not be loaded');
    expect(row('Skill').getByRole('link', { name: skillPath })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await part('Reviewer role')).toBeTruthy();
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

  it('steps back in the history to its visit, past Settings and Documentation', async () => {
    window.history.replaceState(null, '', '/specs/api-integration/tasks?collection=current');
    const { router } = await renderAt('', { history: createBrowserHistory() });
    await vi.waitFor(() =>
      expect(router.state.location.pathname).toBe('/specs/api-integration/tasks'),
    );
    const { key, index } = {
      key: router.state.location.state.__TSR_key,
      index: router.state.location.state.__TSR_index,
    };
    await act(() => router.navigate({ to: '/settings/$page', params: { page: 'git' } }));
    await title('Git');
    await act(() => router.navigate({ to: '/docs' }));

    fireEvent.click(await screen.findByRole('link', { name: 'Back to Tasks' }));
    await vi.waitFor(() =>
      expect(router.state.location.pathname).toBe('/specs/api-integration/tasks'),
    );
    // The entry itself, not a new visit of the same address.
    expect(router.state.location.state).toMatchObject({ __TSR_key: key, __TSR_index: index });
    router.history.destroy();
  });

  it('stays in Documentation too, where the Documentation row is the active one', async () => {
    const { router } = await renderAt('/specs/api-integration/documents');
    await act(() => router.navigate({ to: '/docs' }));

    const back = await screen.findByRole('link', { name: 'Back to Documents' });
    expect(back.getAttribute('href')).toMatch(/^\/specs\/api-integration\/documents/);
  });
});
