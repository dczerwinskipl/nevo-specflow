import { useMemo } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppShell, AppWorkspaceProvider } from '@nevo/ui';
import type { OperationProgressEvent } from '@nevo/specflow-contracts/operations';
import type {
  CreateOperationAccepted,
  CreateOperationInspection,
  CreatedSpec,
} from '@nevo/specflow-contracts/specs';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, waitFor, within } from 'storybook/test';

import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { settleViewport } from '../../../../test-support/viewportSettle.stories-support';
import { ApiError } from '../../../../api';
import { VisitStateProvider } from '../../../../app/VisitStateProvider';
import { withLocale } from '../../../../i18n/StoryLocalization';
import { createSpecFlowAppServices } from '../../../../services';
import type { OperationsApi } from '../../../../shared/operations/operationsApi';
import { createOperationEventsUrl } from '../api/api.project';
import { CreateOperationScreen } from '../CreateOperationScreen';
import { createSessionOperationStorage } from '../operation/createOperationStorage';
import type { ProjectCreateRequest } from '../api/api.project';
import type { CreateSettingsFacts } from '../workspace/model/createFacts';
import { initialWorkspaceChoice } from '../workspace/model/workspaceChoice';
import { archetypeSelectionFixture } from '../workspace/model/createRequest.test-support';

const operationId = '3f0a6d4e-8f2a-4b6e-9d0a-1c2b3d4e5f60';
const base = { operationId, kind: 'specification-create' as const };
const accepted: CreateOperationAccepted = { ...base, status: 'in-progress' };
const createdSpec: CreatedSpec = {
  ...base,
  specId: '00000000-0000-4000-8000-0000000000aa',
  status: 'completed',
  slug: 'limity-platnosci',
  workspaceId: '00000000-0000-4000-8000-000000000002',
  relativeManifestPath: 'specs/active/limity-platnosci/specification.yaml',
  documentIds: ['overview'],
};
const event = { ...base, at: '2026-10-20T14:32:08Z' };

type Server =
  | 'running'
  | 'completed'
  | 'unknown'
  | 'failed-branch'
  | 'refuses-branch'
  | 'lost'
  | 'busy'
  | 'vanished'
  | 'refuses-protected'
  | 'refuses-blocked'
  | 'refuses-path'
  | 'commit-failed'
  | 'agent-started'
  | 'agent-started-uncommitted'
  | 'agent-not-started';
type Stream =
  'steps' | 'unavailable' | 'commit-steps' | 'commit-steps-existing' | 'agent-steps' | 'restarted';

const firstStepRef = { id: 'requirements', title: 'Zbieranie wymagań' };

const apiError = (init: Partial<ConstructorParameters<typeof ApiError>[0]>) =>
  new ApiError({
    kind: 'server',
    operation: 'specs.create',
    outcome: 'unknown',
    retryable: false,
    ...init,
  });

/** Plays the Runtime's stream with short delays; the run keeps going so the steps stay visible. */
function operationsFor(behavior: Stream): OperationsApi {
  // Git enabled: the Runtime lists `committing-specification` (and an existing workspace has no
  // workspace step).
  const committing = behavior === 'commit-steps' || behavior === 'commit-steps-existing';
  const existing = behavior === 'commit-steps-existing';
  const agentSteps: readonly OperationProgressEvent[] = [
    {
      ...event,
      type: 'snapshot',
      status: 'running',
      steps: [
        { id: 'reserving', status: 'running' },
        { id: 'preparing-workspace', status: 'pending' },
        { id: 'writing-specification', status: 'pending' },
        { id: 'registering', status: 'pending' },
        { id: 'starting-agent', status: 'pending' },
      ],
    },
    { ...event, type: 'step', step: 'reserving', status: 'done' },
    { ...event, type: 'step', step: 'preparing-workspace', status: 'running' },
  ];
  const events: readonly OperationProgressEvent[] =
    behavior === 'agent-steps'
      ? agentSteps
      : committing
        ? [
            {
              ...event,
              type: 'snapshot',
              status: 'running',
              steps: [
                { id: 'reserving', status: 'running' },
                ...(existing ? [] : [{ id: 'preparing-workspace', status: 'pending' as const }]),
                { id: 'writing-specification', status: 'pending' },
                { id: 'committing-specification', status: 'pending' },
                { id: 'registering', status: 'pending' },
              ],
            },
            { ...event, type: 'step', step: 'reserving', status: 'done' },
            ...(existing
              ? []
              : [
                  {
                    ...event,
                    type: 'step' as const,
                    step: 'preparing-workspace',
                    status: 'done' as const,
                  },
                ]),
            { ...event, type: 'step', step: 'writing-specification', status: 'done' },
            { ...event, type: 'step', step: 'committing-specification', status: 'running' },
          ]
        : [
            {
              ...event,
              type: 'snapshot',
              status: 'running',
              steps: [
                { id: 'reserving', status: 'running' },
                { id: 'preparing-workspace', status: 'pending' },
                { id: 'writing-specification', status: 'pending' },
                { id: 'registering', status: 'pending' },
              ],
            },
            { ...event, type: 'step', step: 'reserving', status: 'done' },
            { ...event, type: 'step', step: 'preparing-workspace', status: 'running' },
          ];

  return {
    // After a Runtime restart the stream is gone; the operation list still records the Create.
    list: () =>
      Promise.resolve(
        behavior === 'restarted'
          ? {
              kind: 'list' as const,
              list: {
                items: [
                  {
                    operationId,
                    kind: 'specification-create',
                    status: 'in-progress',
                    title: 'Limity płatności',
                    subject: { specId: createdSpec.specId, slug: 'limity-platnosci' },
                    target: {
                      workspaceKind: 'new-worktree' as const,
                      workspaceId: createdSpec.workspaceId,
                      branch: 'feature/k7f2-limity-platnosci',
                    },
                    currentStep: 'starting-agent',
                    steps: [
                      { id: 'reserving', status: 'done' as const },
                      { id: 'preparing-workspace', status: 'done' as const },
                      { id: 'writing-specification', status: 'done' as const },
                      { id: 'committing-specification', status: 'done' as const },
                      { id: 'registering', status: 'done' as const },
                      { id: 'starting-agent', status: 'running' as const },
                    ],
                    startedAt: '2026-10-20T14:32:08Z',
                    updatedAt: '2026-10-20T14:34:12Z',
                  },
                ],
                counts: { inProgress: 1, recoveryRequired: 0, failed: 0, completed: 0 },
                truncated: false,
                generatedAt: '2026-10-20T14:34:12Z',
              },
            }
          : { kind: 'unavailable' as const },
      ),
    async *watchProgress(_streamUrl, signal) {
      if (behavior === 'unavailable' || behavior === 'restarted') {
        throw new Error('Stream unavailable');
      }

      for (const next of events) {
        await new Promise((resolve) => setTimeout(resolve, 60));
        if (signal?.aborted) {
          return;
        }

        yield next;
      }

      await new Promise<void>((resolve) =>
        signal?.addEventListener('abort', () => resolve(), { once: true }),
      );
    },
  };
}

/** What the server answers for the operation: the story picks the situation, not the wiring. */
function inspect(server: Server): Promise<CreateOperationInspection> {
  switch (server) {
    case 'running':
      return Promise.resolve(accepted);
    case 'completed':
      return Promise.resolve(createdSpec);
    case 'agent-started':
    case 'agent-started-uncommitted':
      return Promise.resolve({
        ...createdSpec,
        ...(server === 'agent-started-uncommitted' ? { uncommitted: true } : {}),
        firstStep: {
          status: 'started',
          step: firstStepRef,
          sessionId: 'session-1',
          attemptId: 'attempt-1',
        },
      });
    case 'agent-not-started':
      return Promise.resolve({
        ...createdSpec,
        firstStep: {
          status: 'not-started',
          step: firstStepRef,
          code: 'WORKFLOW_AGENT_UNAVAILABLE',
          agent: {
            kind: 'unavailable',
            reason: 'checkout-busy',
            detail: 'An agent is working in this checkout; wait until it stops.',
          },
        },
      });
    case 'failed-branch':
      return Promise.resolve({ ...accepted, status: 'failed', code: 'BRANCH_ALREADY_EXISTS' });
    case 'unknown':
    case 'busy':
    case 'vanished':
    case 'refuses-branch':
    case 'refuses-protected':
    case 'refuses-blocked':
    case 'refuses-path':
    case 'commit-failed':
      return Promise.reject(apiError({ kind: 'not-found', outcome: 'not-applied', status: 404 }));
    case 'lost':
      return Promise.reject(apiError({ kind: 'network' }));
  }
}

interface FixtureProps {
  /** The request this browser stored when the form handed over; none is a direct link. */
  request?: Omit<ProjectCreateRequest, keyof typeof archetypeSelectionFixture> & {
    operationId?: string;
  };
  /** What the form saved with the draft about this Create (workspace names, folder, merge target). */
  facts?: CreateSettingsFacts;
  server?: Server;
  stream?: Stream;
  onOpen?: (created: CreatedSpec) => void;
  onBackToForm?: () => void;
  onBackToSpecifications?: () => void;
  /** Create with an agent: the request carries the first-step intent and the draft names the agent. */
  agent?: boolean;
  onOpenSession?: (sessionId: string) => void;
}

function Fixture({
  request,
  facts,
  server = 'running',
  stream = 'steps',
  onOpen = () => undefined,
  onBackToForm = () => undefined,
  onBackToSpecifications = () => undefined,
  agent = false,
  onOpenSession = () => undefined,
}: FixtureProps) {
  const client = useMemo(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
    [],
  );
  // The page reads sessionStorage when it mounts, so it is prepared before the first render.
  useMemo(() => {
    sessionStorage.clear();
    const storage = createSessionOperationStorage('unknown', sessionStorage);
    if (request) {
      storage.save({
        request: {
          ...archetypeSelectionFixture,
          ...request,
          ...(agent
            ? { firstStep: { run: 'agent' as const, provider: 'claude', model: 'sonnet' } }
            : {}),
          operationId,
        },
        startedAt: Date.now(),
      });
    }

    storage.saveDraft({
      operationId,
      title: request?.title ?? '',
      goal: request?.goal ?? '',
      choice: initialWorkspaceChoice,
      // What the form showed about the archetype: the page lists it with the files it makes.
      archetypeTitle: 'Feature',
      documentFiles: ['overview.md', 'behaviour.md', 'ux.md'],
      ...(facts ? { facts } : {}),
      ...(agent
        ? {
            agent: {
              providerId: 'claude',
              modelId: 'sonnet',
              label: 'Claude · Sonnet 5.6',
              firstStepTitle: firstStepRef.title,
            },
          }
        : {}),
    });
  }, [request, facts, agent]);
  const services = useMemo(
    () =>
      createSpecFlowAppServices({
        runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode: 'project' }) },
        projectCreationApi: {
          createOptions: () => Promise.reject(new Error('not used by the page')),
          archetypes: () => Promise.reject(new Error('not used by the page')),
          // The Runtime that has not seen the request: the page sends it, the answer follows `server`.
          create: () =>
            server === 'refuses-protected'
              ? Promise.reject(
                  apiError({
                    kind: 'precondition',
                    outcome: 'not-applied',
                    status: 422,
                    code: 'BRANCH_PROTECTED',
                  }),
                )
              : server === 'refuses-path'
                ? Promise.reject(
                    apiError({
                      kind: 'validation',
                      outcome: 'not-applied',
                      status: 400,
                      code: 'DOCUMENT_PATH_INVALID',
                    }),
                  )
                : server === 'refuses-blocked'
                  ? Promise.reject(
                      apiError({
                        kind: 'conflict',
                        outcome: 'not-applied',
                        status: 409,
                        code: 'COMMIT_BLOCKED',
                      }),
                    )
                  : server === 'commit-failed'
                    ? Promise.reject(
                        apiError({
                          kind: 'recovery-required',
                          outcome: 'unknown',
                          status: 503,
                          code: 'COMMIT_FAILED',
                        }),
                      )
                    : server === 'refuses-branch'
                      ? Promise.reject(
                          apiError({
                            kind: 'conflict',
                            outcome: 'not-applied',
                            status: 409,
                            code: 'BRANCH_ALREADY_EXISTS',
                          }),
                        )
                      : server === 'unknown'
                        ? Promise.reject(apiError({ kind: 'network' }))
                        : server === 'busy'
                          ? Promise.reject(
                              apiError({
                                kind: 'unavailable',
                                outcome: 'unknown',
                                status: 503,
                                code: 'CONTROL_LOCK_BUSY',
                              }),
                            )
                          : Promise.resolve(accepted),
          inspectOperation: () => inspect(server),
          operationEventsUrl: createOperationEventsUrl,
        },
        operationsApi: operationsFor(stream),
      }),
    [server, stream],
  );

  return (
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services}>
        <VisitStateProvider>
          <div style={{ width: '100%', height: '100vh' }}>
            <AppWorkspaceProvider>
              <AppShell navigation={<div>Projekt</div>} style={{ height: '100%', width: '100%' }}>
                <CreateOperationScreen
                  operationId={operationId}
                  onOpen={onOpen}
                  onBackToForm={onBackToForm}
                  onBackToSpecifications={onBackToSpecifications}
                  onOpenSession={onOpenSession}
                />
              </AppShell>
            </AppWorkspaceProvider>
          </div>
        </VisitStateProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
}

const meta = {
  decorators: [withLocale('pl')],
  title: 'SpecFlow/Screens/Create Specification Progress',
  component: Fixture,
  tags: ['contract'],
  parameters: { layout: 'fullscreen' },
  beforeEach: () => sessionStorage.clear(),
} satisfies Meta<typeof Fixture>;
export default meta;
type Story = StoryObj<typeof meta>;

const progress = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole('group', { name: 'Postęp tworzenia specyfikacji' });

/** Every step, behind the closed "Pokaż" (the breadcrumbs are list items too). */
const openSteps = async (canvasElement: HTMLElement) => {
  const show = await within(canvasElement).findByRole('button', { name: 'Pokaż' });
  if (show.getAttribute('aria-expanded') === 'false') {
    show.click();
  }

  const group = within(progress(canvasElement));
  await group.findAllByRole('listitem');

  return group;
};

/** The page subtitle, not the screen-reader announcer that repeats it (`sr-only`). */
const visibleText = { selector: 'p:not(.sr-only)' } as const;

const newWorkspace = { title: 'Limity płatności', target: { kind: 'new-worktree' as const } };

/** What the form saved for a new workspace: where it goes, the branch, the folder and the merge target. */
const newWorkspaceFacts: CreateSettingsFacts = {
  place: 'new',
  base: 'develop',
  branch: 'feature/limity-platnosci',
  folder: '/work/acme-app-worktrees',
  mergeInto: { name: 'acme-app', branch: 'develop' },
};

/** The heading names the state and the specification in one line; the settings follow in plain facts. */
const settingsList = (canvas: { getByLabelText: (label: string) => HTMLElement }) =>
  within(canvas.getByLabelText('Ustawienia tworzenia'));

export const Default: Story = {
  tags: ['!contract'],
  args: { request: newWorkspace, facts: newWorkspaceFacts, server: 'running', stream: 'steps' },
  // The services are built per server/stream, so a new choice remounts the page.
  render: (args) => <Fixture key={`${args.server}-${args.stream}`} {...args} />,
  argTypes: {
    server: {
      control: 'select',
      options: [
        'running',
        'completed',
        'unknown',
        'failed-branch',
        'refuses-branch',
        'lost',
        'refuses-protected',
        'refuses-blocked',
        'refuses-path',
        'commit-failed',
      ],
    },
    stream: {
      control: 'select',
      options: ['steps', 'unavailable', 'commit-steps', 'commit-steps-existing'],
    },
  },
};

/**
 * Right after Create: the progress is the primary content. A static status icon (the running step
 * carries the only spinner), ONE heading that names the specification, the bar with the step it is
 * at (every step in plain language behind "Pokaż"), then the compact configuration, closed technical
 * details, a quiet note about leaving and the way back to the list.
 */
export const InProgressWithSteps: Story = {
  args: { request: newWorkspace, facts: newWorkspaceFacts },
  play: async ({ canvas, canvasElement }) => {
    const heading = await canvas.findByRole('heading', {
      level: 1,
      name: 'Tworzenie: Limity płatności',
    });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    // No tooltip: the full name is the first row of the configuration list.
    await expect(heading).not.toHaveAttribute('title');
    await expect(settingsList(canvas).getByText('Limity płatności')).toBeInTheDocument();
    // The bar names the step once: the subtitle does not repeat it.
    await expect(
      await canvas.findByRole('img', { name: 'Krok 2 z 4: Przygotowanie środowiska pracy' }),
    ).toBeVisible();
    await expect(
      canvas.queryByText('Przygotowanie środowiska pracy', visibleText),
    ).not.toBeInTheDocument();
    await expect(canvas.queryByText('Tworzymy środowisko pracy')).not.toBeInTheDocument();
    const steps = await openSteps(canvasElement);
    await expect(await canvas.findByText('Tworzymy środowisko pracy')).toBeVisible();
    await expect(
      steps.getByText('Przygotowanie środowiska pracy', { selector: 'li *' }).closest('li'),
    ).toHaveAttribute('aria-current', 'step');
    await expect(canvas.getByText('Rezerwowanie nazwy').closest('li')).toHaveTextContent(/gotowe/);
    await expect(canvas.getByText('Nazwa i gałąź zarezerwowane')).toBeVisible();
    // Pending steps are muted titles only: no repeated "waiting" line.
    await expect(canvas.queryByText('Czeka na poprzedni krok')).not.toBeInTheDocument();
    // The configuration is a compact secondary summary below the steps.
    await expect(canvas.getByRole('heading', { level: 2, name: 'Konfiguracja' })).toBeVisible();
    const settings = settingsList(canvas);
    await expect(settings.getByText('W nowym środowisku pracy')).toBeInTheDocument();
    await expect(settings.getByText('feature/limity-platnosci')).toBeInTheDocument();
    await expect(settings.getByText('Zacznij od')).toBeInTheDocument();
    await expect(settings.getByText('Scal do')).toBeInTheDocument();
    // Technical values are behind a closed disclosure, not in the summary.
    await expect(settings.queryByText('/work/acme-app-worktrees')).not.toBeInTheDocument();
    await expect(canvas.getByRole('button', { name: 'Szczegóły techniczne' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await expect(canvas.getByText(/Możesz opuścić tę stronę/)).toBeInTheDocument();
    await expect(
      canvas.queryByText(/Otwórz Nowa specyfikacja|Wróć do niego przez/),
    ).not.toBeInTheDocument();
    await expect(canvas.getByRole('button', { name: 'Wróć do specyfikacji' })).toBeEnabled();
    await expect(canvas.queryByRole('alert')).not.toBeInTheDocument();
  },
};

/**
 * Added to a workspace that already exists: the page names it with its branch and does not invent
 * a folder, a base or a merge target the owner never chose here.
 */
export const InProgressExistingWorkspace: Story = {
  args: {
    request: {
      title: 'Limity płatności',
      target: { kind: 'existing', workspaceId: '00000000-0000-4000-8000-0000000000bb' },
    },
    facts: { place: 'existing', workspace: { name: 'platform', branch: 'feature/platform' } },
  },
  play: async ({ canvas }) => {
    await canvas.findByRole('heading', {
      level: 1,
      name: 'Tworzenie: Limity płatności',
    });
    const settings = settingsList(canvas);
    await expect(settings.getByText(/Dodana do środowiska pracy/)).toBeInTheDocument();
    await expect(settings.getByText('platform')).toBeInTheDocument();
    await expect(settings.getByText('feature/platform')).toBeInTheDocument();
    await expect(settings.queryByText('Katalog worktree')).not.toBeInTheDocument();
    await expect(settings.queryByText('Scal do')).not.toBeInTheDocument();
    await expect(canvas.getByText('Przygotowujemy specyfikację.', visibleText)).toBeVisible();
  },
};

/**
 * The merge target has uncommitted changes: that caveat stays in the form next to the choice; the
 * progress page does not repeat it. The folder and the slug are in the technical details.
 */
export const MergeTargetWarningStaysInTheForm: Story = {
  args: {
    request: { ...newWorkspace, slug: 'limity', goal: 'Ograniczyć limity płatności cyklicznych.' },
    facts: { ...newWorkspaceFacts, mergeReason: 'dirty', slug: 'limity' },
  },
  play: async ({ canvas, userEvent }) => {
    await canvas.findByLabelText('Ustawienia tworzenia');
    await expect(canvas.queryByText(/niezapisane zmiany/)).not.toBeInTheDocument();
    const settings = settingsList(canvas);
    await expect(
      settings.getByText('Ograniczyć limity płatności cyklicznych.'),
    ).toBeInTheDocument();
    await userEvent.click(canvas.getByRole('button', { name: 'Szczegóły techniczne' }));
    await expect(await canvas.findByText('/work/acme-app-worktrees')).toBeVisible();
    await expect(canvas.getByText('limity')).toBeVisible();
    await expect(canvas.queryByRole('alert')).not.toBeInTheDocument();
  },
};

/**
 * A long name, a long branch and no spaces to break at: the single heading wraps inside 320 px
 * (clamped to three lines, the full name is a row of the configuration list), nothing scrolls sideways.
 */
export const LongTitleAt320: Story = {
  args: {
    request: {
      title:
        'Ograniczenia płatności cyklicznych dla klientów korporacyjnych w kanałach zdalnych oraz integracji z zewnętrznymi dostawcami rozliczeń',
      target: {
        kind: 'new-worktree',
        branch:
          'feature/ograniczenia-platnosci-cyklicznych-dla-klientow-korporacyjnych-w-kanalach-zdalnych',
      },
    },
    facts: {
      ...newWorkspaceFacts,
      branch:
        'feature/ograniczenia-platnosci-cyklicznych-dla-klientow-korporacyjnych-w-kanalach-zdalnych',
    },
  },
  play: async ({ canvas, canvasElement }) => {
    await settleViewport(320, 740);
    const steps = await openSteps(canvasElement);
    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
    const heading = canvas.getByRole('heading', { level: 1, name: /^Tworzenie: Ogr/ });
    await expect(heading.getBoundingClientRect().right).toBeLessThanOrEqual(320);
    // No tooltip: the full name is a row of the configuration list.
    await expect(heading).not.toHaveAttribute('title');
    await expect(
      within(canvas.getByLabelText('Ustawienia tworzenia')).getByText(/dostawcami rozliczeń$/),
    ).toBeInTheDocument();
    for (const row of steps.getAllByRole('listitem')) {
      await expect(row.getBoundingClientRect().right).toBeLessThanOrEqual(320);
    }
  },
};

/** No live stream (older Runtime, proxy without SSE): one neutral "Creating specification" row, no error, nothing simulated. */
export const NoLiveSteps: Story = {
  args: { request: newWorkspace, stream: 'unavailable' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText(/Kroki na żywo są niedostępne/)).toBeInTheDocument();
    // ONE neutral state; no steps are simulated.
    await expect(canvas.queryAllByRole('listitem')).toHaveLength(0);
    await expect(canvas.queryByRole('alert')).not.toBeInTheDocument();
  },
};

/** Done: every segment is green, the page says so and the specification opens by itself (or on the button). */
export const Success: Story = {
  args: { request: newWorkspace, facts: newWorkspaceFacts, server: 'completed', onOpen: fn() },
  play: async ({ canvas, canvasElement, args }) => {
    await expect(
      await canvas.findByRole('heading', {
        level: 1,
        name: 'Specyfikacja utworzona: Limity płatności',
      }),
    ).toBeInTheDocument();
    await expect(canvas.getByRole('button', { name: 'Otwórz specyfikację' })).toBeInTheDocument();
    await expect(
      within(progress(canvasElement)).getByRole('img', { name: 'Gotowe, 4 z 4' }),
    ).toBeVisible();

    await waitFor(() => expect(args.onOpen).toHaveBeenCalledWith(createdSpec), { timeout: 4000 });
  },
};

/** The server refused the request before doing anything: what happened, and the way back with the values kept. */
export const Refused: Story = {
  args: {
    request: { ...newWorkspace, target: { kind: 'new-worktree', branch: 'feature/limity' } },
    server: 'refuses-branch',
    onBackToForm: fn(),
  },
  play: async ({ canvas, userEvent, args }) => {
    await expect(
      await canvas.findByRole('heading', {
        level: 1,
        name: 'Nie utworzono specyfikacji: Limity płatności',
      }),
    ).toBeInTheDocument();
    await expect(await canvas.findByRole('alert')).toBeInTheDocument();
    // What was NOT created, and the safe repair action.
    await expect(canvas.getByText(/^Nic nie zostało utworzone./, visibleText)).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Wróć do specyfikacji' })).toBeEnabled();
    await userEvent.click(canvas.getByRole('button', { name: 'Wróć do formularza' }));
    await expect(args.onBackToForm).toHaveBeenCalledOnce();
  },
};

/**
 * The progress page and the form share one content width (`content-form`, 880 px) in the shared
 * Focused frame, left-aligned within it: the layout does not jump on submit, running or refused
 * alike. Narrower screens fill the workspace.
 */
async function expectFormWidth() {
  const standard =
    parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue('--spacing-content-form'),
    ) * parseFloat(getComputedStyle(document.documentElement).fontSize);
  const heading = await within(document.body).findByRole('heading', { level: 1 });
  // The form column inside the full-width scroll area (`CreateShell`).
  const content = heading.closest<HTMLElement>('.w-content-form')!;
  const surface =
    content.closest<HTMLElement>('[data-workspace-surface]') ?? content.parentElement!;
  // The scroll viewport the column sits in: its client width excludes a classic scrollbar's gutter.
  const viewport = content.closest<HTMLElement>('.scroll-area-viewport') ?? surface;
  for (const width of [1440, 1920, 2560, 900, 390]) {
    await settleViewport(width, 900);
    const box = content.getBoundingClientRect(),
      host = surface.getBoundingClientRect();
    // One width everywhere: the form width, or the whole scrollable width when it is narrower; it
    // starts at the surface's leading edge (its own padding is inside), never centred in a wider frame.
    await expect(Math.abs(box.width - Math.min(standard, viewport.clientWidth))).toBeLessThan(2);
    await expect(Math.abs(box.left - host.left)).toBeLessThan(2);
  }

  await settleViewport();
}

export const SharesTheFormWidth: Story = {
  args: { request: newWorkspace, facts: newWorkspaceFacts },
  play: () => expectFormWidth(),
};
export const RefusedSharesTheFormWidth: Story = {
  args: Refused.args,
  play: async ({ canvas }) => {
    await canvas.findByRole('alert');
    await expectFormWidth();
  },
};

/** The answer was lost: the outcome is not assumed, only the same operation can be checked. */
export const UnknownOutcome: Story = {
  args: { request: newWorkspace, server: 'unknown' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', {
        level: 1,
        name: 'Wynik jeszcze niepotwierdzony: Limity płatności',
      }),
    ).toBeInTheDocument();
    await expect(await canvas.findByRole('button', { name: 'Sprawdź wynik' })).toBeEnabled();
    await expect(canvas.queryByRole('button', { name: 'Wróć do formularza' })).toBeNull();
  },
};

/**
 * The Runtime was busy (a held or stale project control lock, dogfood 4): the page says why the
 * result is not confirmed, in one line, and offers the check of the same operation.
 */
export const UnknownOutcomeBusy: Story = {
  args: { request: newWorkspace, server: 'busy' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(
        'SpecFlow był zajęty albo wznawiał pracę po zatrzymaniu i nie potwierdził wyniku.',
        visibleText,
      ),
    ).toBeVisible();
    await expect(await canvas.findByRole('button', { name: 'Sprawdź wynik' })).toBeEnabled();
  },
};

/**
 * The Runtime accepted the operation and then lost it (it stopped before starting it): Retry sends
 * the same request again under the same id; it cannot create a second specification.
 */
export const UnknownOutcomeLost: Story = {
  args: { request: newWorkspace, server: 'vanished' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(
        'SpecFlow nie ma śladu tej operacji: mógł się zatrzymać, zanim ją rozpoczął.',
        visibleText,
      ),
    ).toBeVisible();
    await expect(await canvas.findByRole('button', { name: 'Spróbuj ponownie' })).toBeEnabled();
    await expect(canvas.queryByRole('button', { name: 'Sprawdź wynik' })).toBeNull();
  },
};

/** A link to an operation the server does not know: calm, nothing is created, a way back to Create. */
export const OperationNotFound: Story = {
  args: { server: 'unknown' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { level: 1, name: 'Nie znaleziono operacji' }),
    ).toBeInTheDocument();
    await expect(canvas.getByText('Ta operacja nie istnieje')).toBeInTheDocument();
    await expect(canvas.getByRole('button', { name: 'Wróć do tworzenia' })).toBeInTheDocument();
    await expect(canvas.queryByRole('alert')).not.toBeInTheDocument();
    // Nothing here can be sent again, so no text (hidden or not) asks for a retry.
    await expect(canvas.queryByText(/Ponów tę samą operację|ponownie tę samą operację/)).toBeNull();
  },
};

/** A direct link to a running operation (storage cleared): the page shows what the server knows. */
export const DirectLinkInProgress: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { level: 1, name: 'Tworzenie specyfikacji' }),
    ).toBeInTheDocument();
    await canvas.findAllByText('Przygotowanie środowiska pracy');
    // Nothing is known about this Create: no name in the heading and no settings are guessed.
    await expect(canvas.queryByText(/Limity płatności/)).not.toBeInTheDocument();
    await expect(canvas.queryByLabelText('Ustawienia tworzenia')).not.toBeInTheDocument();
  },
};

/**
 * Git enabled: the checklist has its own step "Zapisywanie specyfikacji w commicie" between writing the
 * files and registering, and the configuration says on which branch the files are committed.
 */
export const InProgressWithTheCommitStep: Story = {
  args: {
    request: newWorkspace,
    facts: { ...newWorkspaceFacts, commit: true },
    stream: 'commit-steps',
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await canvas.findByRole('img', { name: /^Krok \d z 5: Zapisywanie specyfikacji w commicie$/ });
    const steps = await openSteps(canvasElement);
    await expect(await canvas.findByText('Zapisujemy pliki specyfikacji w commicie')).toBeVisible();
    await expect(steps.getAllByRole('listitem')).toHaveLength(5);
    await expect(canvas.getByText('Pliki specyfikacji zapisane')).toBeVisible();
    // The commit is system behaviour, not a choice: it lives in the technical details.
    await expect(settingsList(canvas).queryByText('Commit')).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole('button', { name: 'Szczegóły techniczne' }));
    await expect(canvas.getByText('Commit')).toBeVisible();
  },
};

export const InProgressWithTheCommitStepInAnExistingWorkspace: Story = {
  args: {
    request: {
      title: 'Limity płatności',
      target: { kind: 'existing', workspaceId: '00000000-0000-4000-8000-0000000000bb' },
    },
    facts: {
      place: 'existing',
      workspace: { name: 'platform', branch: 'feature/platform' },
      commit: true,
    },
    stream: 'commit-steps-existing',
  },
  play: async ({ canvas, canvasElement }) => {
    // No workspace step for an existing workspace: four segments.
    await expect(
      await within(canvasElement).findByRole('img', {
        name: /^Krok \d z 4: Zapisywanie specyfikacji w commicie$/,
      }),
    ).toBeVisible();
    await expect(
      settingsList(canvas).getAllByText('feature/platform').length,
    ).toBeGreaterThanOrEqual(1);
  },
};

/** A protected branch: nothing was created, the page says so and the form keeps the values. */
export const RefusedBecauseTheBranchIsProtected: Story = {
  args: {
    request: {
      title: 'Limity płatności',
      target: { kind: 'existing', workspaceId: '00000000-0000-4000-8000-0000000000bb' },
    },
    facts: { place: 'existing', workspace: { name: 'platform', branch: 'main' }, commit: true },
    server: 'refuses-protected',
    onBackToForm: fn(),
  },
  play: async ({ canvas, userEvent, args }) => {
    await canvas.findByRole('heading', {
      level: 1,
      name: 'Nie utworzono specyfikacji: Limity płatności',
    });
    await expect(await canvas.findByRole('alert')).toHaveTextContent('Gałąź jest chroniona');
    await expect(canvas.getByText(/^Nic nie zostało utworzone./, visibleText)).toBeVisible();
    await expect(canvas.getByText(/Gałąź wybranego środowiska pracy jest chroniona/)).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'Odśwież opcje' }));
    await expect(args.onBackToForm).toHaveBeenCalledOnce();
  },
};

/**
 * A long name makes a path the Engine refuses (`DOCUMENT_PATH_INVALID`): the name is the problem,
 * so the page says to shorten it and offers the form, never Refresh options.
 */
export const RefusedBecauseTheNameMakesAnInvalidPath: Story = {
  args: {
    request: {
      ...newWorkspace,
      title: 'Przegląd projektu z bardzo długą nazwą specyfikacji do sprawdzenia zawijania',
    },
    facts: newWorkspaceFacts,
    server: 'refuses-path',
    onBackToForm: fn(),
  },
  play: async ({ canvas, userEvent, args }) => {
    await expect(await canvas.findByRole('alert')).toHaveTextContent(
      'Nazwa daje specyfikacji nieprawidłową lub zbyt długą ścieżkę',
    );
    await expect(canvas.getByText(/Skróć nazwę lub użyj prostszych znaków/)).toBeVisible();
    await expect(canvas.queryByRole('button', { name: 'Odśwież opcje' })).toBeNull();
    await userEvent.click(canvas.getByRole('button', { name: 'Wróć do formularza' }));
    await expect(args.onBackToForm).toHaveBeenCalledOnce();
  },
};

/** Git is busy in the checkout: nothing was created; finish the merge or rebase and try again. */
export const RefusedBecauseGitCannotCommitNow: Story = {
  args: {
    request: newWorkspace,
    facts: { ...newWorkspaceFacts, commit: true },
    server: 'refuses-blocked',
  },
  play: async ({ canvas }) => {
    await canvas.findByRole('heading', {
      level: 1,
      name: 'Nie utworzono specyfikacji: Limity płatności',
    });
    await expect(await canvas.findByRole('alert')).toHaveTextContent(
      'Git nie może teraz przyjąć commita',
    );
    await expect(canvas.getByText(/^Nic nie zostało utworzone./, visibleText)).toBeVisible();
    await expect(canvas.getByText(/trwa scalanie lub rebase/)).toBeVisible();
  },
};

/**
 * The files were written but the commit failed: calm recovery, the truth that the files exist, no
 * "nothing was created" line and no way to create again, only a check of the same operation.
 */
export const CreatedButNotCommitted: Story = {
  args: {
    request: newWorkspace,
    facts: { ...newWorkspaceFacts, commit: true },
    server: 'commit-failed',
  },
  play: async ({ canvas }) => {
    await canvas.findByRole('heading', {
      level: 1,
      name: 'Wynik jeszcze niepotwierdzony: Limity płatności',
    });
    await expect(await canvas.findByRole('alert')).toHaveTextContent(
      'Pliki specyfikacji powstały, ale nie udało się zapisać ich w commicie',
    );
    await expect(
      canvas.getByText(
        'Pliki specyfikacji powstały, ale nie udało się zapisać ich w commicie.',
        visibleText,
      ),
    ).toBeVisible();
    await expect(canvas.queryByText(/Nic nie zostało utworzone/)).toBeNull();
    await expect(canvas.getByRole('button', { name: 'Sprawdź stan operacji' })).toBeEnabled();
    await expect(canvas.queryByRole('button', { name: 'Wróć do formularza' })).toBeNull();
  },
};

/** Create with an agent, running: the agent row waits for the Specification; leaving is safe. */
export const AgentPathCreating: Story = {
  args: { request: newWorkspace, facts: newWorkspaceFacts, agent: true, stream: 'agent-steps' },
  play: async ({ canvas, canvasElement }) => {
    const last = (await openSteps(canvasElement)).getAllByRole('listitem').at(-1)!;
    await expect(last).toHaveTextContent('Uruchamianie agenta: Zbieranie wymagań');
    await expect(last).toHaveTextContent('Gdy specyfikacja będzie gotowa');
    await expect(
      canvas.getByText(/SpecFlow dokończy tworzenie i uruchomi agenta/),
    ).toBeInTheDocument();
    const settings = settingsList(canvas);
    await expect(settings.getByText('Claude · Sonnet 5.6')).toBeInTheDocument();
    await expect(settings.getByText('Zbieranie wymagań')).toBeInTheDocument();
  },
};

/**
 * The Runtime restarted while the agent was starting: the live stream is gone, the operation list
 * still records every step and the branch the reservation made (the form only previewed it).
 */
export const AgentPathAfterRestart: Story = {
  args: {
    request: newWorkspace,
    facts: { ...newWorkspaceFacts, branch: 'feature/…-limity-platnosci' },
    agent: true,
    stream: 'restarted',
  },
  play: async ({ canvas, canvasElement }) => {
    const rows = (await openSteps(canvasElement)).getAllByRole('listitem');
    await expect(rows).toHaveLength(6);
    await expect(rows.at(-1)).toHaveTextContent('Uruchamianie agenta: Zbieranie wymagań');
    const settings = settingsList(canvas);
    await expect(settings.getByText('feature/k7f2-limity-platnosci')).toBeInTheDocument();
    await expect(settings.queryByText('feature/…-limity-platnosci')).toBeNull();
    // The technical details name what the Create can be found by, not only the operation id.
    canvas.getByRole('button', { name: 'Szczegóły techniczne' }).click();
    await expect(await canvas.findByText('Identyfikator specyfikacji')).toBeVisible();
    await expect(canvas.getByText(createdSpec.specId)).toBeVisible();
    await expect(canvas.getByText('Rozpoczęto')).toBeVisible();
  },
};

/** The agent started: the bar ends with it and the agent's Session opens. */
export const AgentPathStarted: Story = {
  args: {
    request: newWorkspace,
    facts: newWorkspaceFacts,
    agent: true,
    server: 'agent-started',
    onOpen: fn(),
    onOpenSession: fn(),
  },
  play: async ({ canvas, canvasElement, args }) => {
    await expect(
      await canvas.findByText(
        'Agent zaczął krok Zbieranie wymagań. Otwieranie jego sesji…',
        visibleText,
      ),
    ).toBeInTheDocument();
    await expect(progress(canvasElement)).toHaveTextContent('Gotowe');
    await waitFor(() => expect(args.onOpenSession).toHaveBeenCalledWith('session-1'), {
      timeout: 4000,
    });
    await expect(args.onOpen).not.toHaveBeenCalled();
  },
};

/**
 * The agent started, but Git is disabled and the files stay uncommitted: the page stays so the owner
 * reads what to do about them, and offers the agent's Session beside the Specification.
 */
export const AgentPathStartedUncommitted: Story = {
  args: {
    request: newWorkspace,
    facts: newWorkspaceFacts,
    agent: true,
    server: 'agent-started-uncommitted',
    onOpen: fn(),
    onOpenSession: fn(),
  },
  play: async ({ canvas, args }) => {
    await expect(
      await canvas.findByText('Pliki specyfikacji nie mają commita'),
    ).toBeInTheDocument();
    canvas.getByRole('button', { name: 'Otwórz sesję' }).click();
    await expect(args.onOpenSession).toHaveBeenCalledWith('session-1');
    await expect(args.onOpen).not.toHaveBeenCalled();
  },
};

/**
 * Create succeeded, the agent did not start: the page stays, says the Specification exists, why the
 * agent did not start and how to go on (Run with agent…, a new request; or the Overview).
 */
export const AgentPathNotStarted: Story = {
  args: {
    request: newWorkspace,
    facts: newWorkspaceFacts,
    agent: true,
    server: 'agent-not-started',
    onOpen: fn(),
    onOpenSession: fn(),
  },
  play: async ({ canvas, canvasElement, args }) => {
    await expect(
      await canvas.findByText('Specyfikacja istnieje. Agent nie pracuje.', visibleText),
    ).toBeInTheDocument();
    await expect(
      within(progress(canvasElement)).getByRole('img', {
        name: /: Agent nie wystartował$/,
      }),
    ).toBeVisible();
    const last = (await openSteps(canvasElement)).getAllByRole('listitem').at(-1)!;
    await expect(last).toHaveTextContent('Agent nie zaczął kroku Zbieranie wymagań');
    await expect(last).toHaveTextContent('nie wykonano');
    // An agent works in this checkout (an execution claims its checkout, not the project).
    await expect(canvas.getByText('W tym checkoucie pracuje już inny agent')).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Uruchom agenta…' })).toBeInTheDocument();
    // The finished page says so in the top bar, and the alert's Check again opens Run with agent.
    await expect(canvas.getAllByText('Specyfikacja utworzona').length).toBeGreaterThan(0);
    await expect(canvas.getByRole('button', { name: 'Sprawdź ponownie' })).toBeInTheDocument();
    canvas.getByRole('button', { name: 'Otwórz specyfikację' }).click();
    await expect(args.onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ specId: createdSpec.specId }),
    );
    await new Promise((resolve) => setTimeout(resolve, 1800));
    await expect(args.onOpenSession).not.toHaveBeenCalled();
  },
};
