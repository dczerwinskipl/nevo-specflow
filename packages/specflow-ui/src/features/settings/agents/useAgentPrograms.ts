import type { Settings } from '@nevo/specflow-contracts/settings';
import { useAgentProviders, useHoldEnd } from '../../sessions';
import { agentPrograms, type AgentPrograms } from './agentPrograms';

/**
 * The agents of the settings with their live state. The catalogue is a read of its own, because it
 * asks the programs and can take a while: the settings never wait for it.
 */
export function useAgentPrograms(settings: Settings, needed: boolean): AgentPrograms {
  const sessions = settings.execution.sessionsEnabled.value === true;
  const catalogue = useAgentProviders(undefined, { enabled: needed && sessions, fresh: true });
  useHoldEnd(catalogue.data?.items, catalogue.refetch);

  return agentPrograms(
    settings.agents,
    catalogue.data?.items,
    !sessions
      ? 'sessions-off'
      : catalogue.data
        ? 'ready'
        : catalogue.isError && !catalogue.isFetching
          ? 'failed'
          : 'pending',
    () => void catalogue.refetch(),
  );
}
