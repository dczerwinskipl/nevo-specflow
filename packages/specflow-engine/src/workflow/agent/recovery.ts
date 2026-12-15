import { recoverAgentPostActions, type AgentAttemptRecovery } from './finalize/post-actions';
import type { AgentAttemptDependencies } from './dependencies';
import { recoverInterruption } from './interruption/interrupt';
import { recoverHeldSuspension } from './suspension/decide';

/**
 * Startup and reconcile recovery of the agent attempts: the post actions a crash left pending
 * (`recoverAgentPostActions`), the owner's Confirm of a held suspension a crash interrupted
 * (#328 S3a), completed once, and the owner's interrupt (ADR 0036), completed and committed once its
 * last Turn is re-checked. Composed here so `finalize/` never depends on `suspension/` or
 * `interruption/`.
 */
export function recoverAgentAttempts(
  dependencies: AgentAttemptDependencies,
): Promise<AgentAttemptRecovery> {
  return recoverAgentPostActions(dependencies, (journal) => {
    if (journal.suspension?.state === 'confirming') {
      return recoverHeldSuspension(dependencies, journal).then((postActions) => postActions ?? []);
    }

    // A finished interrupt with nothing pending is settled like any ended attempt.
    if (
      journal.interruption?.state === 'interrupting' ||
      (journal.interruption !== undefined &&
        (journal.postActions ?? []).some((action) => action.state === 'pending'))
    ) {
      return recoverInterruption(dependencies, journal).then((postActions) => postActions ?? []);
    }

    return undefined;
  });
}
