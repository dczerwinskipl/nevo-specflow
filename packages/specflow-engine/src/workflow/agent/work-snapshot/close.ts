import type { SpecFlowEngine } from '../../../application';
import { CloseOperationError, type ConfirmedWorkRef } from '../../../specs/lifecycle/model';
import { filesystemAgentAttemptJournal } from '../journal/store';
import { readRef, updateRefs } from './git';
import { listClosingWork, type DiscardedWorkSummary } from './operations';
import { workCheckoutRoot } from './runner';

/**
 * The agents' discarded work a Specification Close deletes (ADR 0037), the one rule of its preview,
 * its admission and its deletion:
 *
 * - the preview names it ({@link closingWorkOf}): the refs whose discard finished, each with its ref
 *   and sha, which the owner confirms;
 * - the admission, inside the Close's serialized section, reads it again and refuses
 *   (`CLOSE_DISCARDED_WORK_CHANGED`) unless it equals the confirmed set exactly
 *   ({@link assertConfirmedWork}), then records the set in the Close journal;
 * - Drop and Restore are refused while the Close is in progress, so the recorded set cannot change;
 * - the Close, or its recovery, deletes exactly the recorded set as its last step before `completed`
 *   ({@link deleteConfirmedWork}), idempotently, and fails loudly rather than delete less.
 *
 * A listing that cannot be read refuses (`CLOSE_DISCARDED_WORK_UNREADABLE`).
 */

/** Read the work in `root`; an unreadable listing refuses. */
export async function readClosingWork(
  engine: SpecFlowEngine,
  root: string,
  specId: string,
): Promise<readonly DiscardedWorkSummary[]> {
  try {
    return await listClosingWork(
      { journal: filesystemAgentAttemptJournal(engine.context) },
      root,
      specId,
    );
  } catch (error) {
    throw new CloseOperationError(
      'CLOSE_DISCARDED_WORK_UNREADABLE',
      "The agents' discarded work of this Specification cannot be read, so Close cannot name what " +
        `it would delete: ${error instanceof Error ? error.message : String(error)}. Nothing was changed.`,
    );
  }
}

/** The discarded work a Close of `specId` in `workspaceId` deletes, as its preview names it; none with Git off. */
export async function closingWorkOf(
  engine: SpecFlowEngine,
  workspaceId: string,
  specId: string,
): Promise<readonly DiscardedWorkSummary[]> {
  const root = await workCheckoutRoot(engine, workspaceId);

  return root === undefined ? [] : readClosingWork(engine, root, specId);
}

const refLabel = (ref: string) => ref.replace(/^refs\/nevo\//u, '');

/**
 * Refuses (`CLOSE_DISCARDED_WORK_CHANGED`) unless `current` equals `confirmed` exactly (same refs,
 * same shas), naming what changed. `undefined`: nothing was confirmed, which only an empty `current`
 * accepts. Returns the set to record.
 */
export function assertConfirmedWork(
  current: readonly DiscardedWorkSummary[],
  confirmed: readonly ConfirmedWorkRef[] | undefined,
): readonly ConfirmedWorkRef[] {
  const now = new Map(current.map((item) => [item.ref, item.sha]));
  if (confirmed === undefined) {
    if (now.size === 0) {
      return [];
    }

    throw new CloseOperationError(
      'CLOSE_DISCARDED_WORK_CHANGED',
      `This Specification has discarded work of ${String(now.size)} agent attempt${now.size === 1 ? '' : 's'} ` +
        'that Close would delete, and none was confirmed with the Close. Nothing was deleted: review ' +
        'the Close again and confirm the discarded work it names.',
    );
  }

  const seen = new Map(confirmed.map((item) => [item.ref, item.sha]));
  const changes = [
    ...[...now.keys()].filter((ref) => !seen.has(ref)).map((ref) => `added ${refLabel(ref)}`),
    ...[...seen.keys()].filter((ref) => !now.has(ref)).map((ref) => `gone ${refLabel(ref)}`),
    ...[...seen.entries()]
      .filter(([ref, sha]) => now.has(ref) && now.get(ref) !== sha)
      .map(([ref]) => `changed ${refLabel(ref)}`),
  ];
  if (changes.length > 0) {
    throw new CloseOperationError(
      'CLOSE_DISCARDED_WORK_CHANGED',
      `The agents' discarded work changed since the Close was reviewed (${changes.join(', ')}: ` +
        'discarded, dropped or asked to be restored meanwhile), so Close would not delete exactly ' +
        'what was confirmed. Nothing was deleted: review the Close again.',
    );
  }

  return current.map((item) => ({ ref: item.ref, sha: item.sha }));
}

/**
 * Deletes exactly `confirmed`, the Close's last step before its `completed` stage is published (so
 * the Close still holds the Specification: no Drop or Restore runs meanwhile). Idempotent for a
 * replay or a recovery: a recorded ref already gone counts as deleted; the ones still at their
 * recorded sha go in one `update-ref --stdin` transaction with each expected sha. A recorded ref
 * at another sha, or a deletion Git refuses, fails the step loudly
 * (`CLOSE_DISCARDED_WORK_DELETION_FAILED`): the Close stays in progress and is not reported completed.
 * Returns how many refs this call deleted.
 */
export async function deleteConfirmedWork(
  root: string,
  confirmed: readonly ConfirmedWorkRef[],
): Promise<number> {
  const remaining: ConfirmedWorkRef[] = [];
  for (const item of confirmed) {
    const sha = await readRef(root, item.ref);
    if (sha === undefined) {
      continue;
    }

    if (sha !== item.sha) {
      throw deletionFailed(
        `${refLabel(item.ref)} now points at ${sha}, not the ${item.sha} the Close recorded`,
      );
    }

    remaining.push(item);
  }

  if (remaining.length === 0) {
    return 0;
  }

  try {
    await updateRefs(
      root,
      remaining.map((item) => ({ kind: 'delete' as const, ref: item.ref, sha: item.sha })),
      'nevo: specification closed',
    );
  } catch (error) {
    throw deletionFailed(error instanceof Error ? error.message : String(error));
  }

  return remaining.length;
}

function deletionFailed(reason: string): CloseOperationError {
  return new CloseOperationError(
    'CLOSE_DISCARDED_WORK_DELETION_FAILED',
    `The Close could not delete the agents' discarded work it recorded (${reason}). The Close is ` +
      'still in progress and was not completed; nothing else was deleted. Run the same Close again ' +
      'once the cause is resolved.',
  );
}
