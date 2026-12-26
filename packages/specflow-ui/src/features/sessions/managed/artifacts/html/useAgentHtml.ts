import { artifactAddress } from '@nevo/specflow-contracts/sessions';
import type { AgentHtml } from '../../../../../shared/agent-html/AgentHtmlFrame';
import type { ShownArtifact } from '../artifactsPanel';
import { useSessionArtifacts } from '../sessionArtifacts';

/** An HTML version as its frame takes it. */
export function useAgentHtml({ artifactId, version, title }: ShownArtifact): AgentHtml {
  const { api, sessionId } = useSessionArtifacts()!;

  return {
    src: api.contentUrl(sessionId, artifactId, version),
    address: artifactAddress(artifactId, version),
    title,
  };
}
