import { activeAttempt } from '@nevo/workflow';

import { loadSubject } from '../operations/loaded-execution';
import { startSummary } from '../operations/start';
import { agentAttemptBindingOf } from '../state/model';
import { configurationSummary } from './attempt-configuration';
import {
  failedRecovery,
  recoverAgentPostActions,
  type AgentAttemptRecovery,
} from './finalize/post-actions';
import type { AgentAttemptDependencies } from './dependencies';
import { recoverInterruption } from './interruption/interrupt';
import { isAttemptResolved, type AgentAttemptJournal } from './journal/model';
import { recoverHeldSuspension } from './suspension/decide';

/**
 * Startup and reconcile recovery of the agent attempts: the change of a start a crash cut short
 * ({@link finishStartedChange}), the post actions a crash left pending
 * (`recoverAgentPostActions`), the owner's Confirm of a held suspension a crash interrupted
 * (#328 S3a), completed once, and the owner's interrupt (ADR 0036), completed and committed once its
 * last Turn is re-checked. Composed here so `finalize/` never depends on `suspension/` or
 * `interruption/`.
 */
export async function recoverAgentAttempts(
  dependencies: AgentAttemptDependencies,
): Promise<AgentAttemptRecovery> {
  const failed: AgentAttemptRecovery['failed'][number][] = [];
  for (const journal of (await dependencies.journal.listActive()).journals) {
    try {
      await finishStartedChange(dependencies, journal);
    } catch (error) {
      failed.push(failedRecovery(journal.operationId, error));
    }
  }

  const recovery = await recoverAgentPostActions(dependencies, (journal) => {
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

  return { ...recovery, failed: [...failed, ...recovery.failed] };
}

/**
 * Finishes the store change a stopped start of the attempt's last Turn left pending: its files may be
 * there already, but nothing recorded them as SpecFlow's, so they would refuse the Turn as changes
 * made outside. The store finishes it as any pending change (`WorkflowStore.apply`), attributed to
 * that Turn as its start would have. Only a change of this very start: any other one belongs to an
 * operation that finishes it itself. In the control lock, so a process that is still writing a change
 * is waited for and never taken for a stopped one.
 */
async function finishStartedChange(
  dependencies: AgentAttemptDependencies,
  journal: AgentAttemptJournal,
): Promise<void> {
  const { workflow } = dependencies;
  const { subject, step, attempt } = journal;
  const turn = journal.turns.at(-1);
  if (!turn || turn.finalizedAt !== undefined || isAttemptResolved(journal)) {
    return;
  }

  const own = [
    startSummary('start', step, subject, attempt),
    startSummary('hand', step, subject, attempt),
    configurationSummary(step, subject, attempt),
  ];
  const isOwn = async () => {
    const summary = await dependencies.pendingChange?.(subject.specId);

    return summary !== undefined && own.includes(summary);
  };

  if (!(await isOwn())) {
    return;
  }

  const operation = workflow.operation ?? ((work) => work());
  await operation(() =>
    workflow.serialize(async () => {
      if (!(await isOwn())) {
        return;
      }

      const { run } = loadSubject(
        workflow.catalogue,
        await workflow.store.read(subject.specId),
        subject,
      );
      if (agentAttemptBindingOf(activeAttempt(run))?.attemptId === journal.operationId) {
        await dependencies.attributedStore(turn.invocationId).apply(subject.specId, {});
      }
    }),
  );
}
