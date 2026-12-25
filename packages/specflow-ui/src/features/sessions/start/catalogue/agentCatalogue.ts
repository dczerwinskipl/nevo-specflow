import { useQuery } from '@tanstack/react-query';
import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import { useAppServices } from '../../../../app/useAppServices';
import type { AgentTitleCatalogue } from '../../../../shared/agents/agentDisplayName';
import { holdRefetchInterval } from './useHoldEnd';

/** The provider catalogue's title of a model; `undefined` when the catalogue does not list it. */
export function catalogueModelTitle(
  providers: readonly ProviderDescriptor[] | undefined,
  providerId: string | undefined,
  modelId: string | undefined,
): string | undefined {
  return providers
    ?.find((provider) => provider.providerId === providerId)
    ?.models.find((model) => model.modelId === modelId)?.title;
}

/**
 * The Runtime's provider catalogue as it reports it, for a Specification or (without one) for the
 * project. One cache entry per start; `fresh` reads it again when the reader comes back to the
 * window, and every minute while one is held, for a screen that shows the agents' state and not only
 * their names.
 */
export function useAgentProviders(
  specId: string | undefined,
  { enabled = true, fresh = false }: { enabled?: boolean; fresh?: boolean } = {},
) {
  const { managedSessionsApi } = useAppServices();

  return useQuery({
    queryKey: ['workflow', 'agent-providers', specId ?? null],
    queryFn: ({ signal }) =>
      managedSessionsApi.providers(specId === undefined ? {} : { specId }, signal),
    enabled,
    retry: false,
    staleTime: fresh ? 30_000 : 5 * 60_000,
    refetchOnWindowFocus: fresh,
    refetchInterval: ({ state }) => (fresh ? holdRefetchInterval(state.data?.items) : false),
  });
}

/**
 * The Runtime's provider catalogue as titles: the tool's ("Claude Code") and a recorded model's
 * (`claude-opus-5-5` is "Opus 5.5"); `undefined` for what it does not list or before it is read.
 * The same catalogue the Run with agent dialog reads for the Specification.
 */
export function useAgentCatalogue(specId: string | undefined): AgentTitleCatalogue {
  const catalogue = useAgentProviders(specId);
  const items = catalogue.data?.items;

  return {
    provider: (providerId) => items?.find((provider) => provider.providerId === providerId)?.title,
    model: (providerId, modelId) => catalogueModelTitle(items, providerId, modelId),
    providerOf: (modelId) => {
      const listing = items?.filter((provider) =>
        provider.models.some((model) => model.modelId === modelId),
      );

      return listing?.length === 1 ? listing[0]!.providerId : undefined;
    },
  };
}
