import type { Settings } from '@nevo/specflow-contracts/settings';
import { useAppServices } from '../../../app/useAppServices';
import { useNow } from '../../../shared/operations/panel/relativeTime';
import {
  useAgentProviders,
  useHoldEnd,
  providerLimitsSource,
  useProviderLimitsState,
} from '../../sessions';
import { agentPrograms, type AgentPrograms } from './agentPrograms';

/**
 * The agents of the settings with their live state. The catalogue and the account limits are reads
 * of their own, because they ask the programs and can take a while: the settings never wait for them.
 */
export function useAgentPrograms(settings: Settings, needed: boolean): AgentPrograms {
  const { managedSessionsApi } = useAppServices();
  const sessions = settings.execution.sessionsEnabled.value === true;
  const catalogue = useAgentProviders(undefined, { enabled: needed && sessions, fresh: true });
  useHoldEnd(catalogue.data?.items, catalogue.refetch);
  // Only an agent that is signed in has limits. The limits of a start without a Specification: the
  // entry the Create screen reads.
  const signedIn = catalogue.data?.items.some(({ readiness }) => readiness === 'ready');
  const limitsSource =
    needed && sessions && signedIn ? providerLimitsSource(managedSessionsApi) : undefined;
  const limits = useProviderLimitsState(limitsSource);

  return agentPrograms({
    agents: settings.agents,
    providers: catalogue.data?.items,
    status: !sessions
      ? 'sessions-off'
      : catalogue.data
        ? 'ready'
        : catalogue.isError && !catalogue.isFetching
          ? 'failed'
          : 'pending',
    limits,
    limitsSource,
    now: useNow(),
    retry: () => void catalogue.refetch(),
  });
}
