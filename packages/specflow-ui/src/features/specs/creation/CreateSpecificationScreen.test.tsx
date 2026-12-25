// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { AppShell, AppWorkspaceProvider } from '@nevo/ui';
import type { CreatedSpec } from '@nevo/specflow-contracts/specs';
import type { ArchetypeCatalogue } from '@nevo/specflow-contracts/documents';
import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { VisitStateProvider } from '../../../app/VisitStateProvider';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { createSpecFlowAppServices } from '../../../services';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import type { OperationsApi } from '../../../shared/operations/operationsApi';
import { ApiError } from '../../../api';
import type { ManagedSessionsApi } from '../../sessions/managed/api';
import type { WorkspaceApi } from '../../workspaces/read-model';
import { createSessionOperationStorage } from './operation/createOperationStorage';
import type { CreateFailure } from './errors/createFailure';
import { initialWorkspaceChoice } from './workspace/model/workspaceChoice';
import { createOperationEventsUrl, type ProjectCreationApi } from './api/api.project';
import { CreateProjectForm } from './form/CreateProjectForm';
import { CreateSpecificationScreen } from './CreateSpecificationScreen';
import {
  createOptionsWireFixture,
  workspaceApiFixture,
} from './options/creationOptions.stories-support';
import { catalogue } from './options/creationCatalogue.stories-support';
import { archetypeSelectionFixture } from './workspace/model/createRequest.test-support';

const created: CreatedSpec = {
  operationId: '00000000-0000-4000-8000-000000000001',
  specId: '00000000-0000-4000-8000-0000000000aa',
  kind: 'specification-create',
  status: 'completed',
  slug: 'title',
  workspaceId: '00000000-0000-4000-8000-000000000002',
  relativeManifestPath: 'specs/active/title/specification.yaml',
  documentIds: ['overview'],
};

/** No live progress: the stream ends at once, as when a Runtime does not offer it. */
const silentOperations: OperationsApi = {
  list: () => Promise.resolve({ kind: 'unavailable' as const }),
  // eslint-disable-next-line require-yield
  async *watchProgress() {
    await Promise.resolve();
  },
};

function renderScreen(
  dataMode: 'project' | 'demo',
  projectCreationApi: Partial<ProjectCreationApi>,
  props: { restoreDraftOf?: string } = {},
  client = createSpecFlowQueryClient(),
  operationsApi: OperationsApi = silentOperations,
  workspaceApi: WorkspaceApi = workspaceApiFixture(),
) {
  const onProjectStarted = vi.fn();
  const services = createSpecFlowAppServices({
    runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode }) },
    projectCreationApi: {
      operationEventsUrl: createOperationEventsUrl,
      archetypes: () => Promise.resolve(catalogue),
      ...projectCreationApi,
    } as ProjectCreationApi,
    operationsApi,
    workspaceApi,
  });
  render(
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <VisitStateProvider>
            <AppWorkspaceProvider>
              <AppShell navigation={<div>Nav</div>}>
                <CreateSpecificationScreen
                  {...props}
                  onCreated={vi.fn()}
                  onProjectStarted={onProjectStarted}
                  onSession={vi.fn()}
                  onBack={vi.fn()}
                />
              </AppShell>
            </AppWorkspaceProvider>
          </VisitStateProvider>
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );

  return { onProjectStarted };
}

const storage = () => createSessionOperationStorage('unknown', sessionStorage);

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  // jsdom lacks the layout observers the application shell subscribes to.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    },
  );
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
  Element.prototype.scrollIntoView = () => undefined;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('CreateSpecificationScreen on a project Runtime', () => {
  it.each([false, true])(
    'explains unavailable archetypes by submit and recovers in place (invalid definitions: %s)',
    async (invalid) => {
      let served: ArchetypeCatalogue = {
        ...catalogue,
        archetypes: [],
        ...(invalid
          ? {
              problems: [
                {
                  source: 'specification-archetype/feature.yaml',
                  code: 'yaml-invalid' as const,
                  severity: 'error' as const,
                  message: 'Invalid YAML',
                },
              ],
            }
          : {}),
      };
      const create = vi.fn();
      const { onProjectStarted } = renderScreen('project', {
        archetypes: () => Promise.resolve(served),
        createOptions: () => Promise.resolve(createOptionsWireFixture('git-disabled')),
        create,
      });
      const footer = await screen.findByRole('group', { name: 'Specification creation' });
      const command = invalid ? /definitions validate/ : /definitions install --add-missing/;
      await screen.findByRole('textbox', { name: 'Specification type' });
      expect(
        screen.getByRole<HTMLInputElement>('textbox', { name: 'Specification type' }).disabled,
      ).toBe(true);
      expect(footer.textContent).not.toMatch(/specification types?|definitions/i);
      fireEvent.click(
        screen.getByRole('button', {
          name: invalid ? 'How to fix it?' : 'How to add a specification type?',
        }),
      );
      const help = await screen.findByRole('dialog');
      expect(within(help).getByText(command)).toBeTruthy();
      fireEvent.click(within(help).getByRole('button', { name: 'Close' }));
      expect(within(footer).queryByText(/Enter a name to create/)).toBeNull();
      expect(within(footer).queryByRole('button', { name: 'Go to the field' })).toBeNull();
      expect(screen.queryByRole('radiogroup', { name: 'Specification type' })).toBeNull();
      const submit = screen.getByRole('button', { name: 'Create specification' });
      fireEvent.click(submit);
      expect(create).not.toHaveBeenCalled();
      expect(onProjectStarted).not.toHaveBeenCalled();

      fireEvent.change(screen.getByLabelText('Specification name'), {
        target: { value: 'Retained title' },
      });
      served = catalogue;
      fireEvent.click(screen.getByRole('button', { name: 'Refresh specification types' }));
      await screen.findByRole('radio', { name: /Feature/ });
      await waitFor(() => expect(submit.getAttribute('aria-disabled')).toBeNull());
      expect(screen.getByLabelText<HTMLInputElement>('Specification name').value).toBe(
        'Retained title',
      );
      expect(within(footer).queryByText(command)).toBeNull();
      expect(onProjectStarted).not.toHaveBeenCalled();
    },
  );

  it('shows the real form (name, goal, workspace) without the demo workflow or agent', async () => {
    renderScreen('project', {
      createOptions: () => Promise.resolve(createOptionsWireFixture('default')),
    });
    expect(await screen.findByLabelText('Specification name')).toBeTruthy();
    expect(screen.getByLabelText('Goal (optional)')).toBeTruthy();
    expect(screen.queryByText('Workflow')).toBeNull();
    // The archetypes as choice tiles, the default selected, with the documents Create makes.
    expect(await screen.findByRole('radiogroup', { name: 'Specification type' })).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /Feature/ }).checked).toBe(true);
    const documents = within(screen.getByRole('group', { name: 'Documents to create' }));
    expect(documents.getByText('overview.md')).toBeTruthy();
    expect(documents.getByText('Required')).toBeTruthy();
    expect(screen.queryByText(/Creation is available in demo mode only/)).toBeNull();
  });

  it('keeps every entry through a momentary read-only state and can be used again after it', async () => {
    let allowed = true;
    renderScreen('project', {
      createOptions: () =>
        allowed
          ? Promise.resolve(createOptionsWireFixture('default'))
          : Promise.reject(
              new ApiError({
                kind: 'forbidden',
                operation: 'createOptions',
                outcome: 'not-applied',
                retryable: false,
              }),
            ),
    });
    const name = await screen.findByLabelText<HTMLInputElement>('Specification name');
    const goal = screen.getByLabelText<HTMLTextAreaElement>('Goal (optional)');
    const minimal = await screen.findByRole<HTMLInputElement>('radio', { name: /Minimal/ });
    const current = await screen.findByRole<HTMLInputElement>('radio', {
      name: 'Current folder',
    });
    fireEvent.change(name, { target: { value: 'Payment limits' } });
    fireEvent.change(goal, { target: { value: 'Limit refunds' } });
    fireEvent.click(minimal);
    fireEvent.click(current);

    allowed = false;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh workspace options' }));
    await waitFor(() => expect(name.disabled).toBe(true));
    expect([goal.disabled, minimal.disabled]).toEqual([true, true]);

    allowed = true;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh workspace options' }));
    await waitFor(() => expect(name.disabled).toBe(false));
    expect([goal.disabled, minimal.disabled]).toEqual([false, false]);
    expect([name.value, goal.value]).toEqual(['Payment limits', 'Limit refunds']);
    expect([minimal.checked, current.checked]).toEqual([true, true]);
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Create specification' }).getAttribute('aria-disabled'),
      ).toBeNull(),
    );
  });

  it('hands the request over to the progress page instead of sending it: nothing is sent by the form', async () => {
    const create = vi.fn().mockResolvedValue(created);
    const { onProjectStarted } = renderScreen('project', {
      createOptions: () => Promise.resolve(createOptionsWireFixture('default')),
      create,
    });
    fireEvent.change(await screen.findByLabelText('Specification name'), {
      target: { value: 'Payment limits' },
    });
    fireEvent.change(screen.getByLabelText('Goal (optional)'), {
      target: { value: 'Limit refunds' },
    });
    const submit = await screen.findByRole('button', { name: 'Create specification' });
    await waitFor(() => expect(submit.getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(submit);
    await waitFor(() => expect(onProjectStarted).toHaveBeenCalledOnce());
    const [operationId] = onProjectStarted.mock.calls[0] as [string];
    expect(operationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(create).not.toHaveBeenCalled();
    const stored = storage().load(operationId);
    expect(stored?.request).toMatchObject({
      operationId,
      title: 'Payment limits',
      goal: 'Limit refunds',
    });
    // The archetype of the catalogue's default with its preselected suggestion, from this revision.
    expect(stored?.request).toMatchObject({
      archetypeId: 'feature',
      archetypeVersion: 1,
      catalogueRevision: catalogue.revision,
      optionalDocumentIds: ['decisions'],
    });
    expect(storage().loadDraft(operationId)).toMatchObject({
      title: 'Payment limits',
      archetypeTitle: 'Feature',
      documentFiles: ['overview.md', 'decisions.md'],
    });
  });

  it('stores the new-worktree target of the chosen workspace in the request', async () => {
    const { onProjectStarted } = renderScreen('project', {
      createOptions: () => Promise.resolve(createOptionsWireFixture('default')),
    });
    fireEvent.change(await screen.findByLabelText('Specification name'), {
      target: { value: 'Payment limits' },
    });
    fireEvent.click(await screen.findByRole('radio', { name: /new workspace/i }));
    const submit = await screen.findByRole('button', { name: 'Create specification' });
    await waitFor(() => expect(submit.getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(submit);
    await waitFor(() => expect(onProjectStarted).toHaveBeenCalled());
    const [operationId] = onProjectStarted.mock.calls[0] as [string];
    expect(storage().load(operationId)?.request.target).toEqual({ kind: 'new-worktree' });
  });

  it('a plain entry shows an empty form even when an unfinished operation and its draft are stored', async () => {
    storage().save({
      request: {
        title: 'Payment limits',
        operationId: created.operationId,
        ...archetypeSelectionFixture,
      },
      startedAt: Date.now(),
    });
    storage().saveDraft({
      operationId: created.operationId,
      title: 'Payment limits',
      goal: 'Limit refunds',
      choice: { ...initialWorkspaceChoice, tile: 'main' },
    });
    const { onProjectStarted } = renderScreen('project', {
      createOptions: () => Promise.resolve(createOptionsWireFixture('default')),
    });
    const name = await screen.findByLabelText<HTMLInputElement>('Specification name');
    expect(name.value).toBe('');
    expect(name.disabled).toBe(false);
    expect(screen.getByLabelText<HTMLTextAreaElement>('Goal (optional)').value).toBe('');
    expect(onProjectStarted).not.toHaveBeenCalled();
    // The stored operation and its draft stay for its own page.
    expect(storage().load(created.operationId)).toBeDefined();
    expect(storage().loadDraft(created.operationId)).toBeDefined();
  });

  it('a new operation next to a running one gets its own id and leaves the first one resumable', async () => {
    const first = {
      title: 'First',
      operationId: created.operationId,
      ...archetypeSelectionFixture,
    };
    storage().save({ request: first, startedAt: Date.now() });
    const { onProjectStarted } = renderScreen('project', {
      createOptions: () => Promise.resolve(createOptionsWireFixture('default')),
    });
    fireEvent.change(await screen.findByLabelText('Specification name'), {
      target: { value: 'Second' },
    });
    const submit = await screen.findByRole('button', { name: 'Create specification' });
    await waitFor(() => expect(submit.getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(submit);
    await waitFor(() => expect(onProjectStarted).toHaveBeenCalledOnce());
    const [secondId] = onProjectStarted.mock.calls[0] as [string];
    expect(secondId).not.toBe(created.operationId);
    expect(storage().load(secondId)?.request.title).toBe('Second');
    expect(storage().load(created.operationId)?.request).toEqual(first);
  });

  it('Back to form: the fields and the workspace choice of the draft are restored once', async () => {
    storage().saveDraft({
      operationId: created.operationId,
      title: 'Payment limits',
      goal: 'Limit refunds',
      choice: { ...initialWorkspaceChoice, tile: 'main' },
    });
    renderScreen(
      'project',
      { createOptions: () => Promise.resolve(createOptionsWireFixture('default')) },
      { restoreDraftOf: created.operationId },
    );
    expect((await screen.findByLabelText<HTMLInputElement>('Specification name')).value).toBe(
      'Payment limits',
    );
    expect(screen.getByLabelText<HTMLTextAreaElement>('Goal (optional)').value).toBe(
      'Limit refunds',
    );
    expect((await screen.findByRole<HTMLInputElement>('radio', { name: /current/i })).checked).toBe(
      true,
    );
    // Consumed: a reload of the form starts clean.
    expect(storage().loadDraft(created.operationId)).toBeUndefined();
  });

  describe('Back to form after a refusal', () => {
    const refused = (failure: CreateFailure, branch: string) =>
      storage().saveDraft({
        operationId: created.operationId,
        title: 'Payment limits',
        goal: '',
        choice: {
          ...initialWorkspaceChoice,
          tile: 'new',
          branch: { on: true, name: branch, edited: true },
        },
        failure,
      });
    const options = { createOptions: () => Promise.resolve(createOptionsWireFixture('default')) };

    it('flags the refused branch name on its own field, opens it and puts focus there', async () => {
      refused({ kind: 'branch-exists', automatic: false }, 'taken');
      renderScreen('project', options, { restoreDraftOf: created.operationId });
      const branch = await screen.findByLabelText<HTMLInputElement>('New branch name');
      expect(branch.value).toBe('taken');
      await waitFor(() => expect(branch.getAttribute('aria-invalid')).toBe('true'));
      expect(
        screen.getByText('A branch with this name already exists. Enter a different name.'),
      ).toBeTruthy();
      await waitFor(() => expect(document.activeElement).toBe(branch));
    });

    it('lets the owner fix it: editing the name clears the remembered refusal', async () => {
      refused({ kind: 'branch-exists', automatic: false }, 'taken');
      renderScreen('project', options, { restoreDraftOf: created.operationId });
      const branch = await screen.findByLabelText<HTMLInputElement>('New branch name');
      await waitFor(() => expect(branch.getAttribute('aria-invalid')).toBe('true'));
      fireEvent.change(branch, { target: { value: 'feature/payment-limits' } });
      await waitFor(() => expect(branch.getAttribute('aria-invalid')).not.toBe('true'));
      expect(
        screen.queryByText('A branch with this name already exists. Enter a different name.'),
      ).toBeNull();
    });

    it('does not blame a field for a taken name the server generated', async () => {
      refused({ kind: 'branch-exists', automatic: true }, '');
      renderScreen('project', options, { restoreDraftOf: created.operationId });
      await screen.findByLabelText('Specification name');
      expect(
        screen.queryByText('A branch with this name already exists. Enter a different name.'),
      ).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
    });
  });

  it('draws no workspace tiles and blocks Create when the workspace list cannot be read', async () => {
    renderScreen(
      'project',
      { createOptions: () => Promise.resolve(createOptionsWireFixture('default')) },
      {},
      createSpecFlowQueryClient(),
      silentOperations,
      { list: () => Promise.reject(new Error('Workspaces unavailable')) },
    );
    expect(await screen.findByLabelText('Specification name')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Specification name'), { target: { value: 'Title' } });
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Create specification' }).getAttribute('aria-disabled'),
      ).toBe('true'),
    );
    expect(screen.queryByRole('radio', { name: /new workspace/i })).toBeNull();
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Unable to load the workspace options',
    );
  });

  it('shows the no-permission alert, without Retry, when the principal may not view workspaces', async () => {
    renderScreen(
      'project',
      { createOptions: () => Promise.resolve(createOptionsWireFixture('default')) },
      {},
      createSpecFlowQueryClient(),
      silentOperations,
      {
        list: () =>
          Promise.reject(
            new ApiError({
              kind: 'forbidden',
              operation: 'workspaces.read',
              outcome: 'not-applied',
              retryable: false,
              status: 403,
            }),
          ),
      },
    );
    expect((await screen.findByRole('alert')).textContent).toContain(
      'You do not have permission to create specifications',
    );
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('re-entering the screen never shows options cached from the previous visit as current', async () => {
    const client = createSpecFlowQueryClient();
    const first = renderScreen(
      'project',
      { createOptions: () => Promise.resolve(createOptionsWireFixture('no-linked')) },
      {},
      client,
    );
    expect(await screen.findByLabelText('Specification name')).toBeTruthy();
    await waitFor(() =>
      expect(screen.queryByRole('radio', { name: /new workspace/i })).toBeTruthy(),
    );
    cleanup();
    expect(first.onProjectStarted).not.toHaveBeenCalled();

    // The second visit: Git state changed, the answer is still in flight.
    let resolve!: (value: ReturnType<typeof createOptionsWireFixture>) => void;
    const pending = new Promise<ReturnType<typeof createOptionsWireFixture>>((r) => (resolve = r));
    renderScreen('project', { createOptions: () => pending }, {}, client);
    expect(await screen.findByLabelText('Specification name')).toBeTruthy();
    // No tile state from the cached answer while the fresh one is loading.
    expect(screen.queryByRole('radio', { name: /new workspace/i })).toBeNull();
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    const submit = screen.getByRole('button', { name: 'Create specification' });
    fireEvent.change(screen.getByLabelText('Specification name'), { target: { value: 'Title' } });
    expect(submit.getAttribute('aria-disabled')).toBe('true');

    resolve(createOptionsWireFixture('default'));
    expect(await screen.findByRole('radio', { name: /new workspace/i })).toBeTruthy();
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });
});

it('reports a failed archetype refresh with retained draft and a working Retry', async () => {
  const archetypes = vi
    .fn<ProjectCreationApi['archetypes']>()
    .mockResolvedValueOnce({ ...catalogue, archetypes: [] })
    .mockRejectedValueOnce(new Error('Controlled refresh failure'))
    .mockResolvedValue(catalogue);
  renderScreen('project', {
    archetypes,
    createOptions: () => Promise.resolve(createOptionsWireFixture('git-disabled')),
  });
  const name = await screen.findByLabelText<HTMLInputElement>('Specification name');
  fireEvent.change(name, { target: { value: 'Keep this draft' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Refresh specification types' }));
  const failure = await screen.findByRole('alert');
  expect(failure.textContent).toContain(
    'Could not refresh specification types. The previous list may be out of date.',
  );
  expect(name.value).toBe('Keep this draft');
  const footer = screen.getByRole('group', { name: 'Specification creation' });
  expect(footer.textContent).not.toContain('definitions install');
  expect(
    screen.getByRole('button', { name: 'Create specification' }).getAttribute('aria-disabled'),
  ).toBe('true');
  const retry = within(failure).getByRole('button', { name: 'Retry' });
  retry.focus();
  fireEvent.click(retry);
  const feature = await screen.findByRole('radio', { name: /Feature/ });
  await waitFor(() => expect(document.activeElement).toBe(feature));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(name.value).toBe('Keep this draft');
  expect(archetypes).toHaveBeenCalledTimes(3);
});

it('keeps independent agent and fields before archetype selection and across workspace changes', async () => {
  const provider = (
    providerId: string,
    title: string,
    sessionWorkspaces: boolean,
  ): ProviderDescriptor => ({
    providerId,
    title,
    readiness: 'ready',
    capabilities: {
      questions: true,
      permissions: true,
      cancel: true,
      resume: true,
      modelOverride: true,
      effortOverride: true,
      sessionWorkspaces,
    },
    models: [{ modelId: 'default', title: 'Default', efforts: ['low', 'high'] }],
    modes: ['workspace-write'],
    defaultModeId: 'default',
    providerModes: [
      {
        modeId: 'default',
        title: 'Agent',
        nativeMode: 'default',
        mode: 'workspace-write',
        readiness: 'ready',
      },
    ],
  });

  const agentCatalogue: ArchetypeCatalogue = {
    ...catalogue,
    defaultArchetypeId: undefined,
    archetypes: catalogue.archetypes.map((item, index) =>
      index === 0
        ? {
            ...item,
            firstStep: {
              id: 'gather',
              title: 'Gather requirements',
              agent: true,
              roleAgents: [
                { provider: 'checkout-only', effort: 'high' },
                { provider: 'claude', effort: 'high' },
              ],
            },
          }
        : item,
    ),
  };

  const client = createSpecFlowQueryClient();
  const availableProviders = [
    provider('claude', 'Claude Code', true),
    provider('checkout-only', 'Checkout Only', false),
  ];
  let servedProviders = availableProviders;
  const onStarted = vi.fn();
  const services = createSpecFlowAppServices({
    runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode: 'project' }) },
    projectCreationApi: {
      operationEventsUrl: createOperationEventsUrl,
      archetypes: () => Promise.resolve(agentCatalogue),
      createOptions: () => Promise.resolve(createOptionsWireFixture('default')),
      agentAdmission: () => Promise.resolve({}),
    } as Partial<ProjectCreationApi> as ProjectCreationApi,
    managedSessionsApi: {
      providers: () =>
        Promise.resolve({
          items: servedProviders,
        }),
      providerLimits: () => Promise.resolve({ items: [] }),
    } as Partial<ManagedSessionsApi> as ManagedSessionsApi,
    operationsApi: silentOperations,
    workspaceApi: workspaceApiFixture(),
  });

  render(
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <VisitStateProvider>
            <AppWorkspaceProvider>
              <AppShell navigation={<div>Nav</div>}>
                <CreateProjectForm onStarted={onStarted} />
              </AppShell>
            </AppWorkspaceProvider>
          </VisitStateProvider>
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );

  fireEvent.click(await screen.findByRole('radio', { name: 'With an agent' }));
  const name = await screen.findByLabelText('Specification name');
  fireEvent.change(name, { target: { value: 'Worktree guard test' } });

  const goal = screen.getByLabelText('Goal (optional)');
  fireEvent.change(goal, { target: { value: 'Keep first line\nKeep second line' } });
  expect(screen.queryByText('Gather requirements', { exact: true })).toBeNull();
  // Switch to Current folder so Checkout Only is selectable, then pick it.
  const currentFolder = await screen.findByRole('radio', { name: /Current folder/i });
  fireEvent.click(currentFolder);
  // The agent the first step's role prefers is preselected with its effort while the owner chose
  // none; it cannot work in a new workspace, so there the role's next one is.
  const picked = (agentName: RegExp) =>
    waitFor(() =>
      expect(screen.getByRole<HTMLInputElement>('radio', { name: agentName }).checked).toBe(true),
    );
  fireEvent.click(await screen.findByRole('radio', { name: /^Feature/ }));
  await picked(/Checkout Only/);
  // The preselected agent is held: the role's next one is. It stays when the first is free again.
  servedProviders = [availableProviders[0]!, { ...availableProviders[1]!, startHeld: {} }];
  await client.refetchQueries({ queryKey: ['create', 'agent-providers'] });
  await picked(/Claude Code/);
  servedProviders = availableProviders;
  await client.refetchQueries({ queryKey: ['create', 'agent-providers'] });
  await waitFor(() =>
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /Checkout Only/ }).disabled).toBe(
      false,
    ),
  );
  await picked(/Claude Code/);
  fireEvent.click(screen.getByRole('radio', { name: /New workspace/i }));
  await picked(/Claude Code/);
  expect(await screen.findByRole('button', { name: 'Effort: high' })).toBeDefined();
  fireEvent.click(currentFolder);
  fireEvent.click(screen.getByRole('radio', { name: /^Minimal/ }));
  await picked(/Claude Code/);
  expect(await screen.findByRole('button', { name: 'Effort: Default' })).toBeDefined();
  const checkoutOnly = await screen.findByRole('radio', { name: /Checkout Only/i });
  await waitFor(() => expect(checkoutOnly.getAttribute('aria-disabled')).not.toBe('true'));
  fireEvent.click(checkoutOnly);

  // Each provider keeps its own form draft; the untouched initial provider is remembered too.
  fireEvent.keyDown(screen.getByRole('button', { name: /^Effort:/ }), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitemradio', { name: 'high' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Claude Code' }));
  expect(screen.getByRole('button', { name: 'Effort: Default' })).toBeDefined();
  fireEvent.click(checkoutOnly);
  expect(screen.getByRole('button', { name: 'Effort: high' })).toBeDefined();

  expect(screen.getByRole<HTMLInputElement>('radio', { name: /Checkout Only/i }).checked).toBe(
    true,
  );
  fireEvent.click(screen.getByRole('radio', { name: /^Feature/ }));
  fireEvent.click(screen.getByRole('radio', { name: /^Minimal/ }));
  expect(screen.getByRole<HTMLInputElement>('radio', { name: /Checkout Only/i }).checked).toBe(
    true,
  );
  fireEvent.click(screen.getByRole('radio', { name: /^Feature/ }));
  expect(name).toHaveProperty('value', 'Worktree guard test');
  expect(goal).toHaveProperty('value', 'Keep first line\nKeep second line');
  fireEvent.keyDown(screen.getByRole('button', { name: /^Effort:/ }), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitemradio', { name: 'high' }));
  const footer = screen.getByRole('group', { name: 'Specification creation' });
  const submit = within(footer).getByRole('button', { name: /Create/i });
  await waitFor(() => expect(submit.getAttribute('aria-disabled')).not.toBe('true'));

  // Switch to New workspace: Checkout Only becomes unavailable and Create is blocked.
  fireEvent.click(screen.getByRole('radio', { name: /New workspace/i }));
  await waitFor(() => expect(submit.getAttribute('aria-disabled')).toBe('true'));
  fireEvent.click(submit);
  expect(onStarted).not.toHaveBeenCalled();

  // Switch back to Current folder: Checkout Only is usable again.
  fireEvent.click(screen.getByRole('radio', { name: /Current folder/i }));
  await waitFor(() => expect(submit.getAttribute('aria-disabled')).not.toBe('true'));
  // Refetch the actual catalogue: keep the owner's explicit draft, but never send removed choices.
  const chosen = availableProviders[1]!;
  servedProviders = [
    availableProviders[0]!,
    { ...chosen, models: [{ ...chosen.models[0]!, efforts: ['low'] }] },
  ];
  await client.refetchQueries({ queryKey: ['create', 'agent-providers'] });
  await waitFor(() => expect(submit.getAttribute('aria-disabled')).toBe('true'));
  expect(footer.textContent).toMatch(/effort/i);
  const effortTrigger = screen.getByRole('button', { name: /^Effort:/ });
  fireEvent.click(within(footer).getByRole('button', { name: /effort/i }));
  await waitFor(() => expect(document.activeElement).toBe(effortTrigger));
  fireEvent.click(submit);
  await waitFor(() => expect(document.activeElement).toBe(effortTrigger));
  expect(onStarted).not.toHaveBeenCalled();
  servedProviders = availableProviders;
  await client.refetchQueries({ queryKey: ['create', 'agent-providers'] });
  await waitFor(() => expect(submit.getAttribute('aria-disabled')).not.toBe('true'));
  servedProviders = [
    availableProviders[0]!,
    { ...chosen, models: [{ modelId: 'other', title: 'Other', efforts: ['high'] }] },
  ];
  await client.refetchQueries({ queryKey: ['create', 'agent-providers'] });
  await waitFor(() => expect(submit.getAttribute('aria-disabled')).toBe('true'));
  expect(footer.textContent).toMatch(/model/i);
  const modelTrigger = screen.getByRole('button', { name: /^Model:/ });
  fireEvent.click(within(footer).getByRole('button', { name: /model/i }));
  await waitFor(() => expect(document.activeElement).toBe(modelTrigger));
  fireEvent.click(submit);
  await waitFor(() => expect(document.activeElement).toBe(modelTrigger));
  expect(onStarted).not.toHaveBeenCalled();
  servedProviders = availableProviders;
  await client.refetchQueries({ queryKey: ['create', 'agent-providers'] });
  await waitFor(() => expect(submit.getAttribute('aria-disabled')).not.toBe('true'));
  fireEvent.click(submit);
  expect(onStarted).toHaveBeenCalledTimes(1);
  const saved = storage().load(onStarted.mock.calls[0]![0] as string);
  expect(saved?.request).toMatchObject({
    title: 'Worktree guard test',
    goal: 'Keep first line\nKeep second line',
    firstStep: { run: 'agent', provider: 'checkout-only', model: 'default', effort: 'high' },
  });
});
