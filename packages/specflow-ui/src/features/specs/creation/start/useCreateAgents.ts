import { useQuery } from '@tanstack/react-query';
import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import { useAppServices } from '../../../../app/useAppServices';
import { holdRefetchInterval, startCatalogueFromProviders, useHoldEnd } from '../../../sessions';
import type { AgentCatalogue } from '../../../sessions';

export const createAgentsKey = ['create', 'agent-providers'] as const;

/**
 * Projects the standalone provider catalogue onto the workspace the Create form will create or
 * reuse: when the Specification will run in a separate worktree, providers bound to the Runtime's
 * own checkout (`capabilities.sessionWorkspaces === false`) are marked unavailable with
 * `SPECIFICATION_WORKTREE_UNSUPPORTED` before the Specification is created.
 */
export function providersForCreateWorkspace(
  providers: readonly ProviderDescriptor[],
  separateWorktree: boolean,
): ProviderDescriptor[] {
  if (!separateWorktree) {
    return [...providers];
  }

  return providers.map((provider) =>
    provider.capabilities.sessionWorkspaces === false &&
    (provider.readiness === 'ready' || provider.readiness === 'unknown')
      ? {
          ...provider,
          readiness: 'unavailable',
          reasonCode: 'SPECIFICATION_WORKTREE_UNSUPPORTED',
          reason:
            "This provider runs only in the Runtime's own checkout and cannot work in this Specification's worktree.",
        }
      : provider,
  );
}

/**
 * The agents a Create with an agent can start: the project's provider catalogue for a standalone start
 * (`GET /api/session-providers`), the same data Run with agent reads for a Specification.
 */
export function useCreateAgents(
  enabled = true,
  separateWorktree = false,
): {
  readonly agents: AgentCatalogue;
  readonly refreshing: boolean;
  readonly refresh: () => void;
} {
  const { managedSessionsApi } = useAppServices();
  const providers = useQuery({
    queryKey: createAgentsKey,
    queryFn: ({ signal }) => managedSessionsApi.providers({}, signal),
    enabled,
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: ({ state }) => holdRefetchInterval(state.data?.items),
  });
  useHoldEnd(providers.data?.items, providers.refetch);
  const effectiveProviders = providers.data
    ? providersForCreateWorkspace(providers.data.items, separateWorktree)
    : undefined;
  const agents: AgentCatalogue = effectiveProviders
    ? {
        status: 'ready',
        catalogue: startCatalogueFromProviders(effectiveProviders),
        providers: effectiveProviders,
        // A standalone start's limits (no Specification yet), read while the picker is shown.
        limits: {
          queryKey: [{}],
          read: (signal) => managedSessionsApi.providerLimits({}, signal),
        },
      }
    : providers.isError
      ? { status: 'error' }
      : { status: 'loading' };

  return {
    agents,
    refreshing: providers.isFetching,
    refresh: () => void providers.refetch(),
  };
}
