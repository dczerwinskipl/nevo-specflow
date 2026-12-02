import type { SpecFlowEngine } from '../../../application';
import type { AgentStepContext } from '../../operations/agent-step-context';
import { engineAgentContextSource } from './engine-source';
import { gatherSessionContext } from './gather';

/**
 * What an ad-hoc write Turn of a Specification Session is briefed with: the registered documents
 * and the document types of the home Specification, in `AgentStepContext`'s shapes, with paths
 * relative to the Session's workspace. A read: no claim, no lock, nothing is written.
 */
export function readAgentSessionContext(
  engine: SpecFlowEngine,
  specId: string,
): Promise<Pick<AgentStepContext, 'documents' | 'documentTypes'>> {
  return gatherSessionContext(engineAgentContextSource(engine), specId);
}
