import { useAppServices } from '../../../../app/useAppServices';
import { useAgentCatalogue } from '../../../sessions';
import { useSpecificationWorkspace } from '../../../specs/read-model';
import type { AgentTitles } from '../presentation';

/**
 * Where an agent is named from ({@link AgentTitles}): the Specification's Sessions (the titles the
 * Runtime resolved for what each ran, the same read as the Sessions list) and the provider
 * catalogue. Without a Specification only the catalogue.
 */
export function useAgentTitles(specId: string | undefined): AgentTitles {
  const { specificationApi } = useAppServices();
  const catalogue = useAgentCatalogue(specId);
  const sessions = useSpecificationWorkspace(specId ?? '', specificationApi).data?.sessions;

  return {
    catalogue,
    session: (sessionId) => sessions?.find((candidate) => candidate.id === sessionId),
  };
}
