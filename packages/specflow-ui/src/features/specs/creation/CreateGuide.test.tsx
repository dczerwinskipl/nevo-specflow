// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { AppShell, AppWorkspaceProvider } from '@nevo/ui';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { VisitStateProvider } from '../../../app/VisitStateProvider';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { createSpecFlowAppServices } from '../../../services';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import type { OperationsApi } from '../../../shared/operations/operationsApi';
import { createOperationEventsUrl, type ProjectCreationApi } from './api/api.project';
import { demoCreationKeys, type DemoCreationApi } from './api/api.demo';
import { CreateSpecificationScreen } from './CreateSpecificationScreen';
import {
  createOptionsWireFixture,
  workspaceApiFixture,
  type OptionsVariant,
} from './options/creationOptions.stories-support';
import { catalogue } from './options/creationCatalogue.stories-support';
import { managedProviders } from '../../sessions/start/catalogue/providerDescriptors.stories-support';
import { createSessionOperationStorage } from './operation/createOperationStorage';

/**
 * A Create blocked by the form's values: the button stays focusable (`aria-disabled`), and
 * activating it, Enter in a field or the footer's "Go to the field" sends nothing and leads to the
 * first faulty field in the form's order.
 */

const operations: OperationsApi = {
  list: () => Promise.resolve({ kind: 'unavailable' as const }),
  // eslint-disable-next-line require-yield
  async *watchProgress() {
    await Promise.resolve();
  },
};

function renderProject(
  variant: OptionsVariant = 'default',
  { catalogueFails = false, noDefinitions = false } = {},
) {
  const create = vi.fn();
  const onProjectStarted = vi.fn();
  const services = createSpecFlowAppServices({
    runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode: 'project' }) },
    projectCreationApi: {
      operationEventsUrl: createOperationEventsUrl,
      archetypes: () =>
        catalogueFails
          ? Promise.reject(new Error('unavailable'))
          : Promise.resolve(noDefinitions ? { ...catalogue, archetypes: [] } : catalogue),
      createOptions: () => Promise.resolve(createOptionsWireFixture(variant)),
      create,
    } as unknown as ProjectCreationApi,
    workspaceApi: workspaceApiFixture(variant),
    operationsApi: operations,
  });
  mount(services, onProjectStarted);

  return { create, onProjectStarted };
}

function renderDemo() {
  let servedCatalogue = catalogue;
  const defaults = createSpecFlowAppServices();
  const create = vi.fn<DemoCreationApi['create']>();
  const services = createSpecFlowAppServices({
    runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode: 'demo' }) },
    demoCreationApi: {
      ...defaults.demoCreationApi,
      catalogue: () => Promise.resolve(servedCatalogue),
      createOptions: () => Promise.resolve(createOptionsWireFixture('default')),
      create,
    },
    workspaceApi: workspaceApiFixture(),
    operationsApi: operations,
  });
  const { client } = mount(services, vi.fn());

  return {
    create,
    refreshCatalogue: (next: typeof catalogue) => {
      servedCatalogue = next;

      return client.refetchQueries({ queryKey: demoCreationKeys.catalogue() });
    },
  };
}

function mount(
  services: ReturnType<typeof createSpecFlowAppServices>,
  onProjectStarted: () => void,
) {
  const client = createSpecFlowQueryClient();
  render(
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <VisitStateProvider>
            <AppWorkspaceProvider>
              <AppShell navigation={<div>Nav</div>}>
                <CreateSpecificationScreen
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

  return { client };
}

const createButton = (name = 'Create specification') => screen.getByRole('button', { name });
const nameField = () => screen.getByLabelText<HTMLInputElement>('Specification name');
const liveRegion = () =>
  [...document.querySelectorAll('form p[role="status"].sr-only')].map((node) => node.textContent);

/** Waits for the options and the archetypes, so only the form's own values can block Create. */
async function formReady() {
  await screen.findByRole('radio', { name: /new workspace/i });
  await screen.findByRole('radio', { name: /Feature/ });
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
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

it('keeps Demo provider drafts through the other way to start and revalidates a model removed while away', async () => {
  const { create, refreshCatalogue } = renderDemo();
  fireEvent.click(await screen.findByRole('radio', { name: /With an agent/ }));
  await formReady();
  fireEvent.change(nameField(), { target: { value: 'Provider memory' } });
  fireEvent.keyDown(screen.getByRole('button', { name: /^Effort:/ }), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitemradio', { name: 'high' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Claude' }));
  fireEvent.keyDown(screen.getByRole('button', { name: /^Model:/ }), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitemradio', { name: 'claude model B' }));
  fireEvent.click(await screen.findByRole('radio', { name: /Manually/ }));
  fireEvent.click(await screen.findByRole('radio', { name: /With an agent/ }));
  expect(await screen.findByRole('button', { name: 'Model: claude model B' })).toBeDefined();
  fireEvent.click(screen.getByRole('radio', { name: 'Codex' }));
  expect(screen.getByRole('button', { name: 'Effort: high' })).toBeDefined();
  fireEvent.click(screen.getByRole('radio', { name: 'Claude' }));
  const codex = catalogue.providers[0]!;
  await refreshCatalogue({
    ...catalogue,
    providers: [
      { ...codex, models: codex.models.filter((model) => model.id !== 'model-a') },
      ...catalogue.providers.slice(1),
    ],
  });
  fireEvent.click(screen.getByRole('radio', { name: 'Codex' }));
  const model = screen.getByRole('button', { name: /^Model:/ });
  expect(model.textContent).not.toContain('codex model B');
  const submit = createButton('Create and open session');
  await waitFor(() => expect(submit.getAttribute('aria-disabled')).toBe('true'));
  fireEvent.click(submit);
  await waitFor(() => expect(document.activeElement).toBe(model));
  expect(create).not.toHaveBeenCalled();
});

it('keeps Project provider history while the way to start changes', async () => {
  const defaults = createSpecFlowAppServices();
  mount(
    createSpecFlowAppServices({
      runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode: 'project' }) },
      projectCreationApi: {
        ...defaults.projectCreationApi,
        archetypes: () => Promise.resolve(catalogue),
        createOptions: () => Promise.resolve(createOptionsWireFixture('default')),
        agentAdmission: () => Promise.resolve({}),
      },
      managedSessionsApi: {
        ...defaults.managedSessionsApi,
        providers: () => Promise.resolve({ items: managedProviders }),
        providerLimits: () => Promise.resolve({ items: [] }),
      },
      workspaceApi: workspaceApiFixture(),
      operationsApi: operations,
    }),
    vi.fn(),
  );
  fireEvent.click(await screen.findByRole('radio', { name: /With an agent/ }));
  await formReady();
  fireEvent.click(await screen.findByRole('radio', { name: 'Antigravity' }));
  fireEvent.click(await screen.findByRole('radio', { name: /Manually/ }));
  expect(screen.queryByRole('heading', { name: 'Agent' })).toBeNull();
  fireEvent.click(await screen.findByRole('radio', { name: /With an agent/ }));
  expect(await screen.findByRole('button', { name: 'Model: Gemini Neon (High)' })).toBeDefined();
  fireEvent.click(screen.getByRole('radio', { name: 'Claude' }));
  expect(screen.getByRole('button', { name: 'Model: Default (recommended)' })).toBeDefined();
  fireEvent.keyDown(screen.getByRole('button', { name: /^Effort:/ }), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitemradio', { name: 'high' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Antigravity' }));
  fireEvent.click(await screen.findByRole('radio', { name: /Manually/ }));
  fireEvent.click(await screen.findByRole('radio', { name: /With an agent/ }));
  fireEvent.click(await screen.findByRole('radio', { name: 'Claude' }));
  expect(screen.getByRole('button', { name: 'Effort: high' })).toBeDefined();
});
it('moves focus to the way to start when a check finds an agent and its explanation goes away', async () => {
  const defaults = createSpecFlowAppServices();
  let items: typeof managedProviders = managedProviders.map((provider) => ({
    ...provider,
    readiness: 'authenticationRequired' as const,
  }));
  mount(
    createSpecFlowAppServices({
      runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode: 'project' }) },
      projectCreationApi: {
        ...defaults.projectCreationApi,
        archetypes: () => Promise.resolve(catalogue),
        createOptions: () => Promise.resolve(createOptionsWireFixture('default')),
        agentAdmission: () => Promise.resolve({}),
      },
      managedSessionsApi: {
        ...defaults.managedSessionsApi,
        providers: () => Promise.resolve({ items }),
        providerLimits: () => Promise.resolve({ items: [] }),
      },
      workspaceApi: workspaceApiFixture(),
      operationsApi: operations,
    }),
    vi.fn(),
  );
  const agentWay = await screen.findByRole('radio', { name: /With an agent/ });
  fireEvent.click(agentWay);
  await screen.findByText(/^No agent can start:/);
  const again = screen.getByRole('button', { name: 'Check again' });
  again.focus();
  items = managedProviders;
  fireEvent.click(again);
  await waitFor(() => expect(screen.queryByText(/^No agent can start:/)).toBeNull());
  expect(document.activeElement).toBe(agentWay);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('a blocked Create on a project Runtime', () => {
  it('stays focusable, says nothing before the owner acts, then leads to the empty name', async () => {
    const { create, onProjectStarted } = renderProject();
    await formReady();
    const submit = createButton();
    expect(submit.getAttribute('type')).toBe('submit');
    expect(submit.getAttribute('aria-disabled')).toBe('true');
    expect((submit as HTMLButtonElement).disabled).toBe(false);
    // No error before the owner interacted.
    expect(nameField().getAttribute('aria-invalid')).toBeNull();
    // Passing through the empty field is not an interaction worth an error either.
    fireEvent.focus(nameField());
    fireEvent.blur(nameField());
    expect(nameField().getAttribute('aria-invalid')).toBeNull();
    // Nor is a phone keyboard's input event that leaves the field blank.
    fireEvent.focus(nameField());
    fireEvent.change(nameField(), { target: { value: ' ' } });
    fireEvent.blur(nameField());
    expect(nameField().getAttribute('aria-invalid')).toBeNull();
    fireEvent.change(nameField(), { target: { value: '' } });

    fireEvent.click(submit);

    await waitFor(() => expect(document.activeElement).toBe(nameField()));
    expect(nameField().getAttribute('aria-invalid')).toBe('true');
    const errorId = nameField().getAttribute('aria-describedby')!;
    expect(document.getElementById(errorId.split(' ').at(-1)!)?.textContent).toBe(
      'Enter a name to create the specification.',
    );
    expect(liveRegion()).toContain('Enter a name to create the specification.');
    // Nothing was prepared, stored or sent.
    expect(create).not.toHaveBeenCalled();
    expect(onProjectStarted).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
  });

  it('several problems at once: always the first in the form order, then the next one', async () => {
    // An empty name and a generated branch the project protects.
    const { create } = renderProject('new-branch-protected');
    await formReady();

    fireEvent.click(createButton());
    await waitFor(() => expect(document.activeElement).toBe(nameField()));
    // Again: the same field, not the next one.
    fireEvent.click(createButton());
    await waitFor(() => expect(document.activeElement).toBe(nameField()));

    fireEvent.change(nameField(), { target: { value: 'Payment limits' } });
    fireEvent.click(createButton());
    // The protected branch opens the Branch name row and focuses its branch field.
    const branch = await screen.findByLabelText<HTMLInputElement>('New branch name');
    await waitFor(() => expect(document.activeElement).toBe(branch));
    expect(branch.getAttribute('aria-invalid')).toBe('true');
    expect(create).not.toHaveBeenCalled();
  });

  it('Enter in a field never submits: it leads to the field instead', async () => {
    const { create, onProjectStarted } = renderProject('new-branch-protected');
    await formReady();
    fireEvent.change(nameField(), { target: { value: 'Payment limits' } });
    // Enter in a text field is the form's implicit submission.
    fireEvent.submit(nameField().form!);
    const branch = await screen.findByLabelText<HTMLInputElement>('New branch name');
    await waitFor(() => expect(document.activeElement).toBe(branch));
    expect(create).not.toHaveBeenCalled();
    expect(onProjectStarted).not.toHaveBeenCalled();
  });

  it('the footer has one actionable reason that leads to the name', async () => {
    renderProject();
    await formReady();
    const footer = document.querySelector('footer')!;
    expect(within(footer).getByText('Enter a name to create the specification.')).toBeTruthy();
    fireEvent.click(
      within(footer).getByRole('button', { name: 'Enter a name to create the specification.' }),
    );
    await waitFor(() => expect(document.activeElement).toBe(nameField()));
  });

  it('a catalogue that failed to load offers its Retry, not "Go to the field"', async () => {
    const { create } = renderProject('default', { catalogueFails: true });
    await screen.findByRole('radio', { name: /new workspace/i });
    fireEvent.change(nameField(), { target: { value: 'Payment limits' } });
    const footer = document.querySelector('footer')!;
    await waitFor(() =>
      expect(
        within(footer).getByText(
          'The specification types could not be loaded. Retry loading them.',
        ),
      ).toBeTruthy(),
    );
    expect(within(footer).queryByRole('button', { name: 'Go to the field' })).toBeNull();
    // Activating the blocked Create announces the reason and moves nothing.
    nameField().focus();
    fireEvent.click(createButton());
    await waitFor(() =>
      expect(liveRegion()).toContain(
        'The specification types could not be loaded. Retry loading them.',
      ),
    );
    expect(document.activeElement).toBe(nameField());
    expect(create).not.toHaveBeenCalled();
  });

  it('a valid form still hands the request over (the guard only applies while blocked)', async () => {
    const { onProjectStarted } = renderProject();
    await formReady();
    fireEvent.change(nameField(), { target: { value: 'Payment limits' } });
    await waitFor(() => expect(createButton().getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(createButton());
    await waitFor(() => expect(onProjectStarted).toHaveBeenCalledOnce());
    expect(
      createSessionOperationStorage('unknown', sessionStorage).load(
        onProjectStarted.mock.calls[0]![0] as string,
      ),
    ).toBeDefined();
  });
});

describe('a blocked Create in the demo', () => {
  it('sends no request: the create endpoint is never called for an invalid form', async () => {
    const { create } = renderDemo();
    fireEvent.click(await screen.findByRole('radio', { name: /^Manually/ }));
    await formReady();
    const submit = createButton();
    expect(submit.getAttribute('aria-disabled')).toBe('true');

    fireEvent.click(submit);
    await waitFor(() => expect(document.activeElement).toBe(nameField()));
    // Each later activation is awaited until it has led to the field again.
    submit.focus();
    fireEvent.submit(nameField().form!);
    await waitFor(() => expect(document.activeElement).toBe(nameField()));
    submit.focus();
    fireEvent.click(
      screen.getByRole('button', { name: 'Enter a name to create the specification.' }),
    );
    await waitFor(() => expect(document.activeElement).toBe(nameField()));

    expect(create).not.toHaveBeenCalled();
  });

  it('with an agent, the first agent that can start and its model are chosen (the Run with agent picker)', async () => {
    const { create } = renderDemo();
    fireEvent.click(await screen.findByRole('radio', { name: /With an agent/ }));
    await formReady();
    expect(document.querySelector('[data-agent-setting-fact]')?.textContent).toMatch(
      /^Work mode: \S/,
    );
    fireEvent.click(createButton('Create and open session'));
    // Only the name is missing: the agent never blocks Create.
    await waitFor(() => expect(document.activeElement).toBe(nameField()));
    expect(create).not.toHaveBeenCalled();
  });
});

it('explains missing definitions only at the Specification type and associates the unavailable submit', async () => {
  const { create, onProjectStarted } = renderProject('git-disabled', { noDefinitions: true });
  const footer = await screen.findByRole('group', { name: 'Specification creation' });
  await waitFor(() =>
    expect(screen.getByText('This project has no available specification types.')).toBeTruthy(),
  );
  expect(footer.textContent).not.toContain('Enter a name to create');
  expect(within(footer).queryByRole('button', { name: 'Go to the field' })).toBeNull();
  fireEvent.click(createButton());
  expect(create).not.toHaveBeenCalled();
  expect(onProjectStarted).not.toHaveBeenCalled();
  expect(screen.getByText(/A project maintainer can set git.enabled: true/)).toBeTruthy();
});

it('Demo guidance focuses the invalid effort after catalogue refresh and the model after model removal', async () => {
  const { create, refreshCatalogue } = renderDemo();
  fireEvent.click(await screen.findByRole('radio', { name: /With an agent/ }));
  await formReady();
  fireEvent.change(nameField(), { target: { value: 'Demo focus' } });
  fireEvent.keyDown(screen.getByRole('button', { name: /^Effort:/ }), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitemradio', { name: 'high' }));
  const footer = screen.getByRole('group', { name: 'Specification creation' });
  const submit = createButton('Create and open session');
  const codex = catalogue.providers[0]!;
  await refreshCatalogue({
    ...catalogue,
    providers: [
      { ...codex, models: codex.models.map((model) => ({ ...model, efforts: ['low'] })) },
      ...catalogue.providers.slice(1),
    ],
  });
  await waitFor(() => expect(submit.getAttribute('aria-disabled')).toBe('true'));
  const effort = screen.getByRole('button', { name: /^Effort:/ });
  fireEvent.click(within(footer).getByRole('button', { name: /effort/i }));
  await waitFor(() => expect(document.activeElement).toBe(effort));
  fireEvent.click(submit);
  await waitFor(() => expect(document.activeElement).toBe(effort));
  expect(create).not.toHaveBeenCalled();
  await refreshCatalogue({
    ...catalogue,
    providers: [
      { ...codex, models: codex.models.filter((model) => model.id !== 'model-a') },
      ...catalogue.providers.slice(1),
    ],
  });
  const model = await screen.findByRole('button', { name: /^Model:/ });
  fireEvent.click(within(footer).getByRole('button', { name: /model/i }));
  await waitFor(() => expect(document.activeElement).toBe(model));
  fireEvent.click(submit);
  await waitFor(() => expect(document.activeElement).toBe(model));
  expect(create).not.toHaveBeenCalled();
});
