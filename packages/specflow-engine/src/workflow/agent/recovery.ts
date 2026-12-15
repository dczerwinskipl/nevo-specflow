import { recoverAgentPostActions, type AgentAttemptRecovery } from './finalize/post-actions';
import type { AgentAttemptDependencies } from './dependencies';
import { recoverHeldSuspension } from './suspension/decide';

/**
 * Startup and reconcile recovery of the agent attempts: the post actions a crash left pending
 * (`recoverAgentPostActions`), and the owner's Confirm of a held suspension a crash interrupted
 * (#328 S3a), completed once. Composed here so `finalize/` never depends on `suspension/`.
 */
export function recoverAgentAttempts(
  dependencies: AgentAttemptDependencies,
): Promise<AgentAttemptRecovery> {
  return recoverAgentPostActions(dependencies, (journal) =>
    journal.suspension?.state === 'confirming'
      ? recoverHeldSuspension(dependencies, journal).then((postActions) => postActions ?? [])
      : undefined,
  );
}
