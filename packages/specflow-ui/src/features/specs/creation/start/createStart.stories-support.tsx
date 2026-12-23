import { useMemo, type ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { AppShell, AppWorkspaceProvider } from '@nevo/ui';
import type { DemoCatalogue } from '@nevo/specflow-contracts/demo';
import type { ProviderDescriptor, ProviderLimits } from '@nevo/specflow-contracts/sessions';
import type { AgentAdmissionCheck } from '@nevo/specflow-contracts/workflow';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { VisitStateProvider } from '../../../../app/VisitStateProvider';
import { createSpecFlowAppServices } from '../../../../services';
import { managedProviders } from '../../../sessions/start/catalogue/providerDescriptors.stories-support';
import { CreateSpecificationScreen } from '../CreateSpecificationScreen';
import { catalogue as storyCatalogue } from '../options/creationCatalogue.stories-support';
import {
  createOptionsWireFixture,
  workspaceApiFixture,
} from '../options/creationOptions.stories-support';

/** The project catalogue with each archetype's first step: Feature's is an agent's, Minimal's the owner's. */
export const catalogue: DemoCatalogue = {
  ...storyCatalogue,
  archetypes: storyCatalogue.archetypes.map((archetype, index) => ({
    ...archetype,
    firstStep:
      index === 0
        ? { id: 'requirements', title: 'Zbieranie wymagań', agent: true }
        : { id: 'overview', title: 'Napisz przegląd', agent: false },
  })),
};

export function CreateStartFixture({
  providers = managedProviders,
  admission = {},
  admissionFails = false,
  limits = { items: [] },
  readProviderLimits,
  onProjectStarted = () => undefined,
  children,
}: {
  providers?: ProviderDescriptor[];
  /** The providers' account limits the agent tiles read (none by default). */
  limits?: ProviderLimits;
  readProviderLimits?: () => Promise<ProviderLimits>;
  /** What the project says about starting a new agent now (its limit of agents at once). */
  admission?: AgentAdmissionCheck;
  /** The project's limit cannot be checked (the Runtime does not answer). */
  admissionFails?: boolean;
  onProjectStarted?: (operationId: string) => void;
  /** Another screen over the same services (a prototype); default: the Create screen. */
  children?: ReactNode;
}) {
  const client = useMemo(createSpecFlowQueryClient, []);
  useMemo(() => sessionStorage.clear(), []);
  const services = useMemo(() => {
    const defaults = createSpecFlowAppServices();

    return createSpecFlowAppServices({
      runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode: 'project' }) },
      workspaceApi: workspaceApiFixture('default'),
      projectCreationApi: {
        ...defaults.projectCreationApi,
        archetypes: () => Promise.resolve(catalogue),
        createOptions: () => Promise.resolve(createOptionsWireFixture('default')),
        agentAdmission: () =>
          admissionFails ? Promise.reject(new Error('unavailable')) : Promise.resolve(admission),
      },
      managedSessionsApi: {
        ...defaults.managedSessionsApi,
        providers: () => Promise.resolve({ items: providers }),
        providerLimits: readProviderLimits ?? (() => Promise.resolve(limits)),
      },
    });
  }, [providers, admission, admissionFails, limits, readProviderLimits]);

  return (
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services}>
        <VisitStateProvider>
          <div style={{ width: '100%', height: '100vh' }}>
            <AppWorkspaceProvider>
              <AppShell navigation={<div />} style={{ height: '100%', width: '100%' }}>
                {children ?? (
                  <CreateSpecificationScreen
                    onProjectStarted={onProjectStarted}
                    onCreated={() => undefined}
                    onSession={() => undefined}
                    onBack={() => undefined}
                  />
                )}
              </AppShell>
            </AppWorkspaceProvider>
          </div>
        </VisitStateProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
}
