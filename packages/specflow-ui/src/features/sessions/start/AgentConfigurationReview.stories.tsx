import { useMemo, useState, type ReactNode } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { QueryClientProvider } from '@tanstack/react-query';
import {
  AppShell,
  AppWorkspaceProvider,
  Button,
  Dialog,
  DialogContent,
  DialogBody,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  Field,
  TextInput,
  TextArea,
  Typography,
  TooltipProvider,
  InlineNote,
} from '@nevo/ui';
import {
  SharedAgentConfiguration,
  type ConfigurationVariant,
} from './AgentConfigurationReview.stories-support';
import { withLocale } from '../../../i18n/StoryLocalization';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { createSpecFlowAppServices } from '../../../services';
import { CreateShell } from '../../specs/creation/CreateShell';
import { FlowBack } from '../../../app/navigation/ApplicationLocation';
import { ArchetypeSection } from '../../specs/creation/options/ArchetypeSection';
import { catalogue } from '../../specs/creation/options/creationCatalogue.stories-support';
import { initialArchetypeChoice } from '../../specs/creation/options/archetypeChoice';
import { WorkspacePlaceSection } from '../../specs/creation/workspace/WorkspacePlaceSection';
import { createOptionsFixture } from '../../specs/creation/options/creationOptions.stories-support';
import { initialWorkspaceChoice } from '../../specs/creation/workspace/model/workspaceChoice';
import {
  createFormColumns,
  createFormColumn,
  createFormWidth,
} from '../../specs/creation/createFormLayout';
import { productIcons } from '../../../shared/product-icons';

type Host = 'standalone' | 'create' | 'session' | 'run';
interface Props {
  variant: ConfigurationVariant;
  unavailable: boolean;
  host: Host;
  telemetry: 'typical' | 'uneven';
}
function Shell({ children }: { children: ReactNode }) {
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
              {children}
            </AppShell>
          </div>
        </AppWorkspaceProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
}

function CreateHost({ variant, unavailable, telemetry }: Props) {
  const [archetype, setArchetype] = useState(initialArchetypeChoice);
  const [workspace, setWorkspace] = useState(initialWorkspaceChoice);
  const [name, setName] = useState('Limity płatności');

  return (
    <Shell>
      <CreateShell
        columns
        footer={
          <div className="flex items-center justify-between gap-3">
            <span className="text-body-sm text-content-secondary">
              Otworzy sesję agenta, gdy ten wystartuje.
            </span>
            <Button>Utwórz i uruchom z agentem</Button>
          </div>
        }
      >
        <div className={`${createFormWidth} grid gap-6`}>
          <FlowBack label="Wróć do sposobów rozpoczęcia" onBack={() => undefined} />
          <Typography as="h1" variant="title-lg">
            Nowa specyfikacja
          </Typography>
          <div className={createFormColumns}>
            <div className={createFormColumn}>
              <Field>
                <Field.Label>Nazwa specyfikacji</Field.Label>
                <TextInput
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={200}
                />
              </Field>
              <Field>
                <Field.Label>Cel (opcjonalnie)</Field.Label>
                <TextArea
                  defaultValue="Właściciel konta określa limit płatności w różnych walutach."
                  maxLength={4000}
                />
              </Field>
              <ArchetypeSection
                state={{ status: 'ready', catalogue }}
                choice={archetype}
                locked={false}
                onChange={setArchetype}
              />
            </div>
            <div className={createFormColumn}>
              <section className="grid gap-3">
                <Typography as="h2" variant="title-md">
                  Pierwszy krok z agentem
                </Typography>
                <p className="text-body-sm text-content-secondary">
                  Zbieranie wymagań · nowa sesja
                </p>
                <SharedAgentConfiguration
                  variant={variant}
                  unavailable={unavailable}
                  telemetry={telemetry}
                  host="create"
                />
              </section>
              <TooltipProvider>
                <WorkspacePlaceSection
                  headingId="workspace-heading"
                  title={name}
                  state={{ status: 'ready', options: createOptionsFixture() }}
                  choice={workspace}
                  update={setWorkspace}
                  locked={false}
                  onRefresh={() => undefined}
                  onAnnounce={() => undefined}
                />
              </TooltipProvider>
            </div>
          </div>
        </div>
      </CreateShell>
    </Shell>
  );
}

function SessionHost({ variant, unavailable, telemetry }: Props) {
  const [modelId, setModelId] = useState('');

  return (
    <Shell>
      <CreateShell title="Nowa sesja">
        <div className="grid gap-6">
          <FlowBack label="Wróć do sesji specyfikacji" onBack={() => undefined} />
          <Typography as="h1" variant="title-lg">
            Nowa sesja
          </Typography>
          <p className="text-body-sm text-content-secondary">
            Nowa rozmowa w specyfikacji Limity płatności.
          </p>
          <SharedAgentConfiguration
            variant={variant}
            unavailable={unavailable}
            telemetry={telemetry}
            host="session"
            onModelChange={setModelId}
          />
          <Field>
            <Field.Label>Nazwa sesji (opcjonalnie)</Field.Label>
            <TextInput placeholder="np. Ustal limity płatności" />
          </Field>
          <div className="flex items-center justify-between gap-3">
            <p className="text-body-sm text-content-muted">
              {modelId ? 'Nowa sesja w tej specyfikacji.' : 'Wybierz model.'}
            </p>
            <Button aria-disabled={!modelId}>Rozpocznij sesję</Button>
          </div>
        </div>
      </CreateShell>
    </Shell>
  );
}

function RunHost({ variant, unavailable, telemetry }: Props) {
  return (
    <Shell>
      <CreateShell title="Zadanie">
        <Typography as="h1" variant="title-lg">
          Dodaj limity płatności
        </Typography>
      </CreateShell>
      <Dialog defaultOpen>
        <DialogContent closeLabel="Zamknij">
          <DialogHeader>
            <DialogTitle>Uruchom z agentem</DialogTitle>
            <DialogDescription>Agent wykona krok „Implementacja” zadania.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <div className="grid gap-6">
              <InlineNote tone="info" icon={productIcons.commit}>
                Praca i zatwierdzenia pozostaną na gałęzi feature/payment-limits.
              </InlineNote>
              <SharedAgentConfiguration
                variant={variant}
                unavailable={unavailable}
                telemetry={telemetry}
                host="run"
              />
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="secondary">Anuluj</Button>
            <Button>Uruchom z agentem</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Shell>
  );
}

function ConfigurationReview(props: Props) {
  if (props.host === 'create') {
    return <CreateHost {...props} />;
  }

  if (props.host === 'session') {
    return <SessionHost {...props} />;
  }

  if (props.host === 'run') {
    return <RunHost {...props} />;
  }

  return (
    <div className="min-h-dvh bg-surface-workspace p-6 text-content-primary">
      <div className="mx-auto grid max-w-240 gap-4">
        <h1 className="text-title-lg">Konfiguracja agenta</h1>
        <SharedAgentConfiguration
          variant={props.variant}
          unavailable={props.unavailable}
          telemetry={props.telemetry}
        />
      </div>
    </div>
  );
}

const meta = {
  title: 'SpecFlow/Review/Agent configuration',
  component: ConfigurationReview,
  decorators: [withLocale('pl')],
  parameters: { layout: 'fullscreen' },
  args: { variant: 'paired', unavailable: false, host: 'standalone', telemetry: 'typical' },
  argTypes: {
    variant: { control: 'radio', options: ['paired', 'combined'] },
    unavailable: { control: 'boolean' },
    telemetry: { control: 'radio', options: ['typical', 'uneven'] },
    host: { control: 'radio', options: ['standalone', 'create', 'session', 'run'] },
  },
} satisfies Meta<typeof ConfigurationReview>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Paired: Story = {};
export const Combined: Story = { args: { variant: 'combined' } };
export const CreatePaired: Story = { args: { host: 'create' } };
export const CreateCombined: Story = { args: { host: 'create', variant: 'combined' } };
export const SessionPaired: Story = { args: { host: 'session' } };
export const SessionCombined: Story = { args: { host: 'session', variant: 'combined' } };
export const RunPaired: Story = { args: { host: 'run' } };
export const RunCombined: Story = { args: { host: 'run', variant: 'combined' } };
