import type { SpecFlowEngine } from '../../../application';
import { CloseOperationError, type ConfirmedWorkRef } from '../../../specs/lifecycle/model';
import { filesystemAgentAttemptJournal } from '../journal/store';
import { readRef, updateRefs } from './git';
import {
  listClosingWork,
  listSecuredRefsWithoutGit,
  type ClosingWork,
  type SecuredWorkSummary,
  type SetAsideBlocker,
} from './located';
import { workCheckoutRoot } from './runner';

/**
 * The agents' secured work a Specification Close meets (ADR 0037), the one rule of its preview,
 * its admission and its deletion:
 *
 * - discarded work is what the Close deletes. The preview names it ({@link closingWorkOf}): the
 *   refs whose discard finished, a restore requested included, each with its ref and sha, which the
 *   owner confirms;
 * - set-aside work is never deleted by a Close: while any exists (or a `set-aside` ref of the
 *   Specification cannot be read), the preview names it as a blocker and the admission refuses
 *   (`CLOSE_SET_ASIDE_WORK`, {@link assertNoSetAsideWork}) until the owner restores or drops it;
 * - the admission, inside the Close's serialized section, reads it again and refuses
 *   (`CLOSE_SECURED_WORK_CHANGED`) unless the discarded work equals the confirmed set exactly
 *   ({@link assertConfirmedWork}), then records the set in the Close journal;
 * - Drop and Restore are refused while the Close is in progress, so the recorded set cannot change;
 * - the Close, or its recovery, deletes exactly the recorded set as its last step before `completed`
 *   ({@link deleteConfirmedWork}), idempotently, and fails loudly rather than delete less. It never
 *   deletes a `set-aside` ref.
 *
 * A listing that cannot be read refuses (`CLOSE_SECURED_WORK_UNREADABLE`).
 */

/** Read the work in `root`; an unreadable listing refuses. */
export async function readClosingWork(
  engine: SpecFlowEngine,
  root: string,
  specId: string,
): Promise<ClosingWork> {
  try {
    return await listClosingWork(
      { journal: filesystemAgentAttemptJournal(engine.context) },
      root,
      specId,
    );
  } catch (error) {
    throw new CloseOperationError(
      'CLOSE_SECURED_WORK_UNREADABLE',
      "The agents' secured work of this Specification cannot be read, so Close cannot name what " +
        `it would delete: ${error instanceof Error ? error.message : String(error)}. Nothing was changed.`,
    );
  }
}

/**
 * The secured work a Close with Git integration off meets in `root`: nothing it deletes, and every
 * ref of the Specification left from when Git integration was on as a blocker. An unreadable
 * listing refuses.
 */
export async function readClosingWorkWithoutGit(
  root: string,
  specId: string,
): Promise<ClosingWork> {
  try {
    return { deleted: [], setAside: await listSecuredRefsWithoutGit(root, specId) };
  } catch (error) {
    throw new CloseOperationError(
      'CLOSE_SECURED_WORK_UNREADABLE',
      "The agents' secured work of this Specification cannot be read, so Close cannot tell whether " +
        `any is left: ${error instanceof Error ? error.message : String(error)}. Nothing was changed.`,
    );
  }
}

/** The secured work a Close of `specId` in `workspaceId` meets, as its preview names it; none with Git off. */
export async function closingWorkOf(
  engine: SpecFlowEngine,
  workspaceId: string,
  specId: string,
): Promise<ClosingWork> {
  const root = await workCheckoutRoot(engine, workspaceId);

  return root === undefined ? { deleted: [], setAside: [] } : readClosingWork(engine, root, specId);
}

const refLabel = (ref: string) => ref.replace(/^refs\/nevo\//u, '');

/** The refs a Close may delete: discarded work, a restore requested included. */
const DELETABLE_REF = /^refs\/nevo\/(?:discarded|restore-requested)\//u;

const SET_ASIDE_NAMED = 10;

function setAsideLine(blocker: SetAsideBlocker): string {
  if (blocker.kind === 'unreadable') {
    return `${refLabel(blocker.ref)} (cannot be read as set-aside work)`;
  }

  const { work } = blocker;
  const subject =
    work.subject.kind === 'task' ? `Task ${work.subject.taskId}` : 'the Specification';

  return (
    `${subject}, step ${work.stepTitle}, attempt ${String(work.attempt)}: ` +
    `${String(work.count)} file${work.count === 1 ? '' : 's'}`
  );
}

/**
 * Refuses (`CLOSE_SET_ASIDE_WORK`) while the Specification has set-aside work, or a `set-aside` ref
 * that cannot be read: Close never deletes set-aside work, the owner restores or drops it first.
 */
export function assertNoSetAsideWork(setAside: readonly SetAsideBlocker[]): void {
  if (setAside.length === 0) {
    return;
  }

  const named = setAside.slice(0, SET_ASIDE_NAMED).map(setAsideLine);
  const more = setAside.length - named.length;
  const unreadable = setAside.some((blocker) => blocker.kind === 'unreadable');

  throw new CloseOperationError(
    'CLOSE_SET_ASIDE_WORK',
    `This Specification has set-aside work: ${named.join('; ')}${more > 0 ? `; and ${String(more)} more` : ''}. ` +
      'Close never deletes set-aside work, so it must be restored or dropped first. Nothing was ' +
      'changed: Restore it (the next attempt of its step brings it back), or Drop it, from its Task ' +
      'or with "specflow workflow work list", "work restore" or "work drop"' +
      (unreadable
        ? '. A ref that cannot be read has no journal to restore it from: inspect it with ' +
          '"git log <ref>" and, once nothing in it is needed, delete it with "git update-ref -d <ref>"'
        : '') +
      '.',
    { setAside },
  );
}

/**
 * Refuses (`CLOSE_SECURED_WORK_CHANGED`) unless `current` equals `confirmed` exactly (same refs,
 * same shas), naming what changed. `undefined`: nothing was confirmed, which only an empty `current`
 * accepts. Returns the set to record.
 */
export function assertConfirmedWork(
  current: readonly SecuredWorkSummary[],
  confirmed: readonly ConfirmedWorkRef[] | undefined,
): readonly ConfirmedWorkRef[] {
  const now = new Map(current.map((item) => [item.ref, item.sha]));
  if (confirmed === undefined) {
    if (now.size === 0) {
      return [];
    }

    throw new CloseOperationError(
      'CLOSE_SECURED_WORK_CHANGED',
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
      'CLOSE_SECURED_WORK_CHANGED',
      `The agents' discarded work changed since the Close was reviewed (${changes.join(', ')}: ` +
        'discarded, dropped or asked to be restored meanwhile), so Close would not delete exactly ' +
        'the discarded work that was confirmed. Nothing was deleted: review the Close again.',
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
 * (`CLOSE_SECURED_WORK_DELETION_FAILED`): the Close stays in progress and is not reported completed.
 * Returns how many refs this call deleted.
 */
export async function deleteConfirmedWork(
  root: string,
  confirmed: readonly ConfirmedWorkRef[],
): Promise<number> {
  const remaining: ConfirmedWorkRef[] = [];
  for (const item of confirmed) {
    // Only discarded work is ever deleted: a Close never accepts set-aside work into its set.
    if (!DELETABLE_REF.test(item.ref)) {
      throw deletionFailed(`${refLabel(item.ref)} is not discarded work a Close may delete`);
    }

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
    'CLOSE_SECURED_WORK_DELETION_FAILED',
    `The Close could not delete the agents' secured work it recorded (${reason}). The Close is ` +
      'still in progress and was not completed; nothing else was deleted. Run the same Close again ' +
      'once the cause is resolved.',
  );
}
