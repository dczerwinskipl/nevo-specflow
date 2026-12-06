import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { QueryClientProvider } from '@tanstack/react-query';
import {
  AppShell,
  AppWorkspaceProvider,
  Button,
  CheckboxField,
  InlineNote,
  Field,
  RadioGroup,
  RadioGroupOption,
  TextInput,
  TextArea,
  Typography,
  TooltipProvider,
} from '@nevo/ui';
import { workModeFor, type ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { FlowBack } from '../../../app/navigation/ApplicationLocation';
import { withLocale } from '../../../i18n/StoryLocalization';
import { createSpecFlowAppServices } from '../../../services';
import { ProposedModelPicker } from './CreateFlowModelPicker.stories-support';
import { EffortField } from '../../sessions/start/fields/EffortField';
import { startCatalogueFromProviders } from '../../sessions/start/catalogue/fromProviderDescriptors';
import {
  antigravityDescriptor,
  claudeDescriptor,
  codexDescriptor,
} from '../../sessions/start/catalogue/providerDescriptors.stories-support';
import { NewSummary, MainSummary, ExistingSummary } from './workspace/WorkspaceTileSummaries';
import { BranchRef } from './workspace/BranchRef';
import { initialWorkspaceChoice, type WorkspaceChoice } from './workspace/model/workspaceChoice';
import {
  createOptionsFixture,
  workspaceIds,
  workspaceApiFixture,
  createOptionsWireFixture,
} from './options/creationOptions.stories-support';
import { CreateShell } from './CreateShell';
import { CreateSpecificationScreen } from './CreateSpecificationScreen';
import { VisitStateProvider } from '../../../app/VisitStateProvider';
import { catalogue as demoCatalogue } from './options/creationCatalogue.stories-support';
import { proposalArchetypes } from './CreateFlowCatalogue.stories-support';
import { proposalDocumentTypes } from './CreateFlowDocumentTypes.stories-support';
import { AgentTileLimits } from '../../sessions/limits/AgentTileLimits';
import { selectLimitWindows } from '../../sessions/limits/limitWindows';
import { providerLimitsScenario } from '../../sessions/limits/providerLimits.stories-support';

// UNACCEPTED design evidence only. No production module imports this prototype.
type Variant = 'A' | 'B';
type Method = 'manual' | 'agent';
interface ProposalProps {
  variant: Variant;
  initialMethod: 'choice' | Method;
  initialArchetype: string;
  unavailable: boolean;
  narrowContainer: boolean;
}
function fixtureProviders(unavailable: boolean): ProviderDescriptor[] {
  return [
    claudeDescriptor,
    codexDescriptor,
    {
      ...antigravityDescriptor,
      ...(unavailable
        ? { readiness: 'unavailable' as const, reason: 'Antigravity jest wyłączony na tej stacji.' }
        : {}),
    },
  ];
}

function Section({ title, children, id }: { title: string; children: ReactNode; id: string }) {
  return (
    <section aria-labelledby={id} className="grid min-w-0 gap-4">
      <Typography as="h2" variant="title-md" id={id}>
        {title}
      </Typography>
      {children}
    </section>
  );
}

function Proposal(props: ProposalProps) {
  const client = useMemo(createSpecFlowQueryClient, []);
  const services = useMemo(
    () =>
      createSpecFlowAppServices({
        runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode: 'project' }) },
      }),
    [],
  );

  return (
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services}>
        <AppWorkspaceProvider>
          <div
            style={{ width: props.narrowContainer ? 'min(100%, 700px)' : '100%', height: '100dvh' }}
          >
            <AppShell
              navigation={
                <nav
                  aria-label="Nawigacja projektu"
                  className="grid content-start gap-4 p-4 text-body-md"
                >
                  <strong>Nevo SpecFlow</strong>
                  <span>Projekt · Payments</span>
                  <a href="#specs">Specyfikacje</a>
                  <a href="#sessions">Sesje</a>
                  <a href="#docs">Dokumentacja</a>
                  <a href="#settings">Ustawienia</a>
                </nav>
              }
              style={{ height: '100%', width: '100%' }}
            >
              <ProposalForm {...props} />
            </AppShell>
          </div>
        </AppWorkspaceProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
}

function ProposalForm({ variant, initialMethod, initialArchetype, unavailable }: ProposalProps) {
  const [method, setMethod] = useState<Method | null>(
    initialMethod === 'choice' ? null : initialMethod,
  );
  const [name, setName] = useState('');
  const [goal, setGoal] = useState('');
  const [archetype, setArchetype] = useState(initialArchetype);
  const [optional, setOptional] = useState<Record<string, boolean>>({});
  const [workspaceChoice, setWorkspaceChoice] = useState<WorkspaceChoice>({
    ...initialWorkspaceChoice,
    tile: 'new',
    existingWorkspaceId: workspaceIds.platform,
  });
  const [options] = useState(() => {
    const fixture = createOptionsFixture('long-names');

    return {
      ...fixture,
      workspaces: fixture.workspaces.map((workspace) =>
        workspace.kind === 'primary' ? { ...workspace, state: 'dirty' as const } : workspace,
      ),
    };
  });
  const controls = {
    base: useRef<HTMLElement>(null),
    target: useRef<HTMLElement>(null),
    branch: useRef<HTMLInputElement>(null),
    slug: useRef<HTMLInputElement>(null),
  };
  const existingRef = useRef<HTMLElement>(null);
  const [providerId, setProviderId] = useState('claude');
  const [choices, setChoices] = useState<Record<string, { modelId: string; effort?: string }>>({
    claude: { modelId: 'claude-sonnet' },
    codex: { modelId: '' },
    antigravity: { modelId: 'agy-1' },
  });
  const [limits] = useState(() => providerLimitsScenario('nearAndAtLimit'));
  const [now] = useState(Date.now);
  const heading = useRef<HTMLHeadingElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const archetypeRef = useRef<HTMLDivElement>(null);
  const scrollMemory = useRef<Record<string, number>>({});
  const providers = useMemo(() => fixtureProviders(unavailable), [unavailable]);
  const start = useMemo(() => startCatalogueFromProviders(providers), [providers]);
  const descriptor = providers.find((p) => p.providerId === providerId)!;
  const provider = start.providers.find((p) => p.id === providerId)!;
  const choice = choices[providerId]!;
  const model = provider.models.find((m) => m.id === choice.modelId);
  const selected = proposalArchetypes.find((a) => a.id === archetype);
  const setChoice = (modelId: string, effort?: string) =>
    setChoices((previous) => ({
      ...previous,
      [providerId]: { modelId, ...(effort ? { effort } : {}) },
    }));
  const changeModel = (modelId: string) => {
    const efforts = provider.models.find((m) => m.id === modelId)?.efforts ?? [];
    setChoice(
      modelId,
      choice.effort && efforts.includes(choice.effort) ? choice.effort : undefined,
    );
  };

  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
    const scroller = heading.current?.closest('.scroll-area-viewport');
    if (scroller) {
      scroller.scrollTop = scrollMemory.current[method ?? 'choice'] ?? 0;
    }
  }, [method]);
  const changeMethod = (next: Method | null) => {
    const scroller = heading.current?.closest('.scroll-area-viewport');
    if (scroller) {
      scrollMemory.current[method ?? 'choice'] = scroller.scrollTop;
    }

    setMethod(next);
  };

  const reason = !name.trim() ? 'Wpisz nazwę specyfikacji.' : !selected ? 'Wybierz archetyp.' : '';
  const leadToProblem = () => {
    if (!name.trim()) {
      nameRef.current?.focus();
    } else {
      archetypeRef.current?.querySelector<HTMLButtonElement>('[role=radio]')?.focus();
    }
  };

  const archetypeSection = (
    <Section title="Archetyp i dokumenty" id="archetype-heading">
      <div
        className={
          variant === 'A'
            ? 'grid min-w-0 items-start gap-4 @min-[38rem]:grid-cols-2 @min-[38rem]:gap-6'
            : 'grid min-w-0 gap-4'
        }
      >
        <div ref={archetypeRef}>
          <RadioGroup
            aria-label="Archetyp"
            value={archetype}
            onValueChange={setArchetype}
            className={variant === 'B' ? '[&>div]:@min-[38rem]:grid-cols-3' : ''}
          >
            {proposalArchetypes.map((a) => (
              <RadioGroupOption key={a.id} value={a.id} label={a.title} description={a.useWhen} />
            ))}
          </RadioGroup>
          {selected && (
            <details className="mt-3 text-body-sm text-content-secondary">
              <summary>Jak pracować z {selected.title}</summary>
              <p className="mt-2">{selected.instructions}</p>
            </details>
          )}
        </div>
        <div
          className={
            variant === 'B'
              ? 'grid min-w-0 content-start gap-2 @min-[26rem]:grid-cols-2 @min-[52rem]:grid-cols-3'
              : 'grid min-w-0 content-start gap-2'
          }
        >
          <Typography as="h3" variant="label-sm" className="col-span-full">
            Dokumenty do utworzenia
          </Typography>
          {selected ? (
            selected.documents.map((d) =>
              d.include === 'always' ? (
                <InlineNote key={d.id} tone="info">
                  {proposalDocumentTypes[d.type]?.title} ({d.filename}) · zawsze tworzony
                </InlineNote>
              ) : (
                <CheckboxField
                  key={d.id}
                  checked={optional[`${archetype}:${d.id}`] ?? d.preselected ?? false}
                  onCheckedChange={(value) =>
                    setOptional((previous) => ({
                      ...previous,
                      [`${archetype}:${d.id}`]: value === true,
                    }))
                  }
                  label={proposalDocumentTypes[d.type]?.title ?? d.title}
                  description={
                    <>
                      <span className="font-mono">{d.filename}</span> ·{' '}
                      {proposalDocumentTypes[d.type]?.useWhen}
                    </>
                  }
                />
              ),
            )
          ) : (
            <p className="text-body-sm text-content-secondary">
              Wybierz archetyp, aby zobaczyć wymagane i opcjonalne dokumenty.
            </p>
          )}
        </div>
      </div>
      {method === 'agent' && (
        <p className="text-body-sm text-content-secondary" aria-live="polite">
          {selected
            ? `Pierwszy krok: ${selected.firstStep?.title} · nowa sesja wybranego agenta`
            : 'Pierwszy krok zostanie określony po wyborze archetypu.'}
        </p>
      )}
    </Section>
  );
  const agentSection = (
    <Section title="Agent" id="agent-heading">
      <RadioGroup
        value={providerId}
        onValueChange={setProviderId}
        aria-label="Dostawca agenta"
        className="[&>div]:gap-4 [&>div]:@min-[38rem]:grid-cols-3"
      >
        {start.providers.map((p) => (
          <div key={p.id} className="grid min-w-0 content-start gap-2">
            <RadioGroupOption
              value={p.id}
              label={p.title}
              aria-describedby={p.available ? `limits-${p.id}` : undefined}
              disabled={!p.available}
              description={!p.available ? 'Wyłączony na tej stacji' : 'Dostępny'}
            />
            {p.available ? (
              (() => {
                const reading = limits.items.find((item) => item.providerId === p.id)?.limits;
                const selection = reading ? selectLimitWindows(reading, now) : undefined;

                return selection ? (
                  <div className="pl-6">
                    <AgentTileLimits
                      selection={selection}
                      now={now}
                      descriptionId={`limits-${p.id}`}
                    />
                  </div>
                ) : null;
              })()
            ) : (
              <p className="pl-6 text-body-sm text-content-secondary">
                Antigravity jest wyłączony w konfiguracji stacji. Włącz go i uruchom ponownie
                Runtime.
              </p>
            )}
          </div>
        ))}
      </RadioGroup>
      <div className="grid min-w-0 gap-3">
        <div className="grid min-w-0 gap-4 @min-[26rem]:grid-cols-2">
          {provider.models.length ? (
            <ProposedModelPicker
              provider={provider}
              value={choice.modelId}
              onChange={changeModel}
            />
          ) : (
            <div className="grid gap-1.5">
              <span className="text-label-md text-content-secondary">Model</span>
              <p className="flex min-h-control-height-default items-center text-body-md">
                Domyślny dostawcy
              </p>
            </div>
          )}
          {provider.models.some((candidate) => candidate.efforts.length > 0) ? (
            <EffortField
              efforts={model?.efforts ?? []}
              value={choice.effort ?? 'provider-default'}
              disabled={!model}
              onChange={(effort) =>
                setChoice(choice.modelId, effort === 'provider-default' ? undefined : effort)
              }
            />
          ) : (
            <div className="grid gap-1.5">
              <span className="text-label-md text-content-secondary">Effort</span>
              <p className="flex min-h-control-height-default items-center text-body-md">
                Domyślny dostawcy · bez wyboru
              </p>
            </div>
          )}
        </div>
        <p className="text-body-sm text-content-secondary">
          Tryb pracy:{' '}
          <span className="text-content-primary">
            {workModeFor(descriptor, choice.modelId)?.title ?? 'Domyślny dostawcy'}
          </span>{' '}
          · ustalany przez Runtime
        </p>
      </div>
    </Section>
  );
  const workspaceSection = (
    <Section title="Miejsce pracy" id="workspace-heading">
      <TooltipProvider>
        <div
          className={
            variant === 'A'
              ? 'grid min-w-0 items-start gap-4 @min-[38rem]:grid-cols-2 @min-[38rem]:gap-6'
              : 'grid min-w-0 gap-4'
          }
        >
          <RadioGroup
            aria-label="Miejsce pracy"
            value={workspaceChoice.tile ?? 'new'}
            onValueChange={(tile) =>
              setWorkspaceChoice((previous) => ({
                ...previous,
                tile: tile as WorkspaceChoice['tile'],
              }))
            }
            className={variant === 'B' ? '[&>div]:@min-[38rem]:grid-cols-3' : ''}
          >
            <RadioGroupOption
              value="new"
              label="Nowe środowisko pracy"
              description="Oddzielny worktree"
            />
            <RadioGroupOption
              value="main"
              label="Bieżący katalog"
              description="Wspólne zmiany i historia"
            />
            <RadioGroupOption
              value="existing"
              label="Istniejące środowisko pracy"
              description="Dołącz do trwającej pracy"
            />
          </RadioGroup>
          <div className="grid min-w-0 content-start gap-3">
            {workspaceChoice.tile === 'new' ? (
              <NewSummary
                options={options}
                choice={workspaceChoice}
                update={setWorkspaceChoice}
                errors={{}}
                title={name || 'Limity płatności'}
                onAnnounce={() => undefined}
                controls={controls}
                onRequestFocus={(field) =>
                  requestAnimationFrame(() => controls[field].current?.focus())
                }
              />
            ) : workspaceChoice.tile === 'main' ? (
              <>
                <p className="text-body-sm">
                  Gałąź:{' '}
                  <BranchRef
                    name={
                      options.workspaces.find((workspace) => workspace.kind === 'primary')
                        ?.branch ?? ''
                    }
                  />
                </p>
                <MainSummary options={options} />
              </>
            ) : (
              <ExistingSummary
                options={options}
                choice={workspaceChoice}
                update={setWorkspaceChoice}
                errors={{}}
                controlRef={existingRef}
              />
            )}
          </div>
        </div>
      </TooltipProvider>
    </Section>
  );

  return (
    <CreateShell
      columns
      containerClassName="@container"
      footer={
        method ? (
          <div
            role="group"
            aria-label="Utworzenie specyfikacji"
            className="flex min-w-0 items-center justify-between gap-3 [&>button]:max-w-1/2 [&>button]:shrink-0"
          >
            <div className="min-w-0">
              {reason ? (
                <button
                  className="text-content-link text-body-sm text-left underline-offset-2 hover:underline"
                  onClick={leadToProblem}
                >
                  {reason}
                </button>
              ) : (
                <span className="text-body-sm text-content-secondary">
                  {method === 'agent'
                    ? 'Utworzy specyfikację i otworzy sesję.'
                    : 'Utworzy specyfikację i otworzy dokumenty.'}
                </span>
              )}
            </div>
            <Button
              aria-disabled={Boolean(reason)}
              onClick={reason ? leadToProblem : () => undefined}
            >
              {method === 'agent' ? 'Utwórz i uruchom z agentem' : 'Utwórz specyfikację'}
            </Button>
          </div>
        ) : undefined
      }
    >
      <div className="grid min-w-0 max-w-280 gap-6" data-variant={variant}>
        {method ? (
          <>
            <FlowBack label="Wróć do sposobów rozpoczęcia" onBack={() => changeMethod(null)} />
            <h1 ref={heading} tabIndex={-1} className="sr-only">
              Nowa specyfikacja
            </h1>
            <div className="grid min-w-0 items-start gap-4 @min-[38rem]:grid-cols-2 @min-[38rem]:gap-6">
              <Field>
                <Field.Label>Nazwa specyfikacji</Field.Label>
                <TextInput
                  ref={nameRef}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={200}
                  placeholder="np. Limity płatności"
                />
              </Field>
              <Field>
                <Field.Label>Cel (opcjonalnie)</Field.Label>
                <TextArea
                  autoGrow
                  minRows={2}
                  maxRows={6}
                  maxLength={4000}
                  value={goal}
                  onChange={(e) => setGoal(e.target.value)}
                  placeholder="Co ma się zmienić?"
                />
              </Field>
            </div>
            {variant === 'B' && method === 'agent' && agentSection}
            {archetypeSection}
            {variant === 'A' && method === 'agent' && agentSection}
            {workspaceSection}
          </>
        ) : (
          <>
            <Typography as="h1" ref={heading} tabIndex={-1} variant="title-lg">
              Jak chcesz zacząć?
            </Typography>
            <div className="grid min-w-0 max-w-content-form grid-cols-2 items-stretch gap-4 [&>button]:h-full [&>button]:min-h-36 [&>button]:justify-start [&>button]:p-4 [&>button]:text-left">
              <Button
                variant="secondary"
                labelOverflow="wrap"
                onClick={() => changeMethod('manual')}
              >
                <span className="grid min-w-0 gap-2 whitespace-normal">
                  <strong>Ręcznie</strong>
                  <span className="text-body-md font-normal text-content-secondary">
                    Utwórz specyfikację i samodzielnie przygotuj dokumenty.
                  </span>
                </span>
              </Button>
              <Button
                variant="secondary"
                labelOverflow="wrap"
                onClick={() => changeMethod('agent')}
              >
                <span className="grid min-w-0 gap-2 whitespace-normal">
                  <strong>Z agentem</strong>
                  <span className="text-body-md font-normal text-content-secondary">
                    Wybierz agenta, który rozpocznie pierwszy krok pracy.
                  </span>
                </span>
              </Button>
            </div>
          </>
        )}
      </div>
    </CreateShell>
  );
}

const meta = {
  title: 'SpecFlow/Screens/Create flow proposals',
  component: Proposal,
  decorators: [withLocale('pl')],
  parameters: { layout: 'fullscreen' },
  args: {
    variant: 'A',
    initialMethod: 'choice',
    initialArchetype: '',
    unavailable: true,
    narrowContainer: false,
  },
  argTypes: {
    variant: { control: 'radio', options: ['A', 'B'] },
    initialMethod: { control: 'radio', options: ['choice', 'manual', 'agent'] },
    initialArchetype: { control: 'radio', options: ['', 'feature', 'minimal'] },
    unavailable: { control: 'boolean' },
    narrowContainer: { control: 'boolean' },
  },
} satisfies Meta<typeof Proposal>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {};
export const Sequential: Story = { tags: ['capture'], args: { variant: 'A' } };
export const Compact: Story = { tags: ['capture'], args: { variant: 'B' } };

/** The unchanged production composition at the #297 base, with comparable fixtures. */
function CurrentCompositionFixture() {
  const client = useMemo(createSpecFlowQueryClient, []);
  const services = useMemo(() => {
    const defaults = createSpecFlowAppServices();
    const { defaultArchetypeId: _default, ...withoutDefault } = demoCatalogue;

    return createSpecFlowAppServices({
      runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode: 'project' }) },
      workspaceApi: workspaceApiFixture('long-names'),
      projectCreationApi: {
        ...defaults.projectCreationApi,
        archetypes: () => Promise.resolve({ ...withoutDefault, archetypes: proposalArchetypes }),
        createOptions: () => Promise.resolve(createOptionsWireFixture('long-names')),
        agentAdmission: () => Promise.resolve({}),
      },
      managedSessionsApi: {
        ...defaults.managedSessionsApi,
        providers: () => Promise.resolve({ items: fixtureProviders(true) }),
        providerLimits: () => Promise.resolve(providerLimitsScenario('nearAndAtLimit')),
      },
    });
  }, []);

  return (
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services}>
        <VisitStateProvider>
          <AppWorkspaceProvider>
            <div className="h-dvh w-full">
              <AppShell
                navigation={
                  <div className="p-4 text-body-md">
                    Nevo SpecFlow
                    <br />
                    Projekt · Payments
                  </div>
                }
                style={{ height: '100%', width: '100%' }}
              >
                <CreateSpecificationScreen
                  onProjectStarted={() => undefined}
                  onCreated={() => undefined}
                  onSession={() => undefined}
                  onBack={() => undefined}
                />
              </AppShell>
            </div>
          </AppWorkspaceProvider>
        </VisitStateProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
}

export const CurrentComposition: Story = { render: () => <CurrentCompositionFixture /> };
