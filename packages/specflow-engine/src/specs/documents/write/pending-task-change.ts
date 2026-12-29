import type { ResolvedProjectHome } from '../../../project/home/home';
import { readPayload } from '../../durable';
import { DOCUMENT_CHANGE_JOURNAL_KIND } from '../changes/journal/kind';
import { DOCUMENT_CHANGE_STAGE_FACTS, type DocumentChangeStage } from '../changes/journal/stages';
import { decodePlanWithEvidence } from '../changes/plan/codec';
import { listDocumentChangeJournals } from './journal-store';

/** Where a change stands that is not final and that only the owner gets going again. */
export type OwnerClearedStage = Extract<DocumentChangeStage, 'commit-failed' | 'recovery-required'>;

const isOwnerCleared = (stage: DocumentChangeStage): stage is OwnerClearedStage =>
  DOCUMENT_CHANGE_STAGE_FACTS[stage].active && !DOCUMENT_CHANGE_STAGE_FACTS[stage].automatic;

/**
 * Whether a change of the Task's documents is pending: a document-change journal of that Task that
 * is not final yet (still being written, waiting for or in its commit, failed to commit, or needing
 * recovery). While one is, its files (and possibly the Task's `task.yaml`) are not settled, so the
 * Specification execution store must not write the Task's files (D03): a Task edit, removal or
 * status change refuses. A change that completed uncommitted (auto-commit off) is final and does
 * not count.
 *
 * Reads the local journals and the plan files of the Specification's active ones; takes no lock (call
 * it under the project control lock, the lock the reservation of a document change holds). A journal
 * or plan that cannot be read fails closed with a `DocumentError`.
 */
export async function hasPendingTaskDocumentChange(
  context: ResolvedProjectHome,
  specId: string,
  taskId: string,
): Promise<boolean> {
  return (await pendingTaskDocumentChanges(context, specId)).has(taskId);
}

/**
 * The Tasks of the Specification with a pending document change ({@link hasPendingTaskDocumentChange}),
 * read in one pass over the journals: a read of many Tasks asks this once, not once per Task. The value
 * is `true` while the Engine finishes the change, or the stage of one that waits for the owner.
 */
export async function pendingTaskDocumentChanges(
  context: ResolvedProjectHome,
  specId: string,
): Promise<ReadonlyMap<string, true | OwnerClearedStage>> {
  const journals = (await listDocumentChangeJournals(context)).filter(
    (journal) => journal.specId === specId && DOCUMENT_CHANGE_STAGE_FACTS[journal.stage].active,
  );
  const tasks = new Map<string, true | OwnerClearedStage>();
  for (const journal of journals) {
    const plan = decodePlanWithEvidence(
      await readPayload(context, DOCUMENT_CHANGE_JOURNAL_KIND, journal.operationId, journal.plan),
      journal.plan,
    );
    if (plan.taskId !== undefined) {
      const known = tasks.get(plan.taskId) ?? true;
      tasks.set(plan.taskId, isOwnerCleared(journal.stage) ? journal.stage : known);
    }
  }

  return tasks;
}
