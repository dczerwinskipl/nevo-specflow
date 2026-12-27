import { isDeepStrictEqual } from 'node:util';

import { withJournalLock } from '../../durable';
import { documentChangeError } from '../changes/errors';
import { decideBatchReplay } from '../changes/inspection';
import {
  parseDocumentBatchRecord,
  type DocumentBatchRecord,
  type DocumentChangeJournal,
} from '../changes/journal';
import { isNonBlobState } from '../../../version-control/commits/document-change';
import {
  DOCUMENT_BATCH_KIND,
  publishDocumentBatch,
  readBatchPaths,
  readDocumentBatch,
} from './batch-store';
import { batchCommitRequest, type BatchCommitMember } from './commit-request';
import { landedBatchCommit, pathsRefusedWith } from './evidence';
import {
  NOT_TERMINATED,
  classifyCommitError,
  isBlockedBeforeCommit,
  type ClassifiedCommitFailure,
} from './failure';
import { inspectBatch } from './inspect';
import type { QueueRuntime } from './runtime';
import { QueueInterrupted } from './types';
import { planOfJournal } from './uncommitted';

/** How one attempt to commit a claimed batch ended. */
export type Attempt =
  | { readonly kind: 'committed'; readonly sha: string; readonly paths: readonly string[] }
  /** The effective set is empty: the members complete without a Git mutation. */
  | { readonly kind: 'nothing' }
  | { readonly kind: 'failed'; readonly failure: ClassifiedCommitFailure };

export interface AttemptResult {
  readonly attempt: Attempt;
  /** The batch record as it is now (the prepared commit may have been recorded). */
  readonly batch: DocumentBatchRecord;
}

const failed = (failure: ClassifiedCommitFailure): Attempt => ({ kind: 'failed', failure });

/** Rewrites the record of the batch this executor holds; any other state means somebody moved it. */
async function updateOwnRecord(
  rt: QueueRuntime,
  batch: DocumentBatchRecord,
  change: (current: DocumentBatchRecord) => Record<string, unknown>,
): Promise<DocumentBatchRecord> {
  const own = await rt.executor();

  return withJournalLock(rt.context, DOCUMENT_BATCH_KIND, async () => {
    const current = await readDocumentBatch(rt.context, batch.operationId);
    if (current?.state !== 'committing' || !isDeepStrictEqual(current.executor, own)) {
      throw documentChangeError('operation-state-invalid', 'The document batch moved.');
    }

    const next = parseDocumentBatchRecord(
      rt.context,
      { ...current, ...change(current), updatedAt: rt.nowIso() },
      current.operationId,
    );
    await publishDocumentBatch(rt.context, next);

    return next;
  });
}

/**
 * Executes one attempt of a claimed batch: the look-up of the commit an earlier attempt prepared, the
 * effective set, the guard against foreign edits and directories where documents belong, and the
 * commit of exactly the recorded contents. The commit port's errors become a classified failure;
 * anything else (the queue's own storage, a bug) propagates and leaves the claim for the caller to
 * give back.
 */
export async function attemptCommit(
  rt: QueueRuntime,
  start: DocumentBatchRecord,
  held: readonly DocumentChangeJournal[],
): Promise<AttemptResult> {
  const { commits, checkout } = rt;
  const root = checkout.root;
  let batch = start;
  const result = (attempt: Attempt): AttemptResult => ({ attempt, batch });
  try {
    const expectations = await readBatchPaths(rt.context, batch);
    const paths = expectations.map((entry) => entry.path);

    // An earlier attempt may have committed before it stopped: it is accepted, never repeated.
    const landed = await landedBatchCommit(rt, batch);
    if (landed !== undefined) {
      return result({ kind: 'committed', ...landed });
    }

    const split = await commits.effectivePaths(root, paths);
    const inspections = await inspectBatch(root, expectations, split.facts);
    // A path that is neither before nor after the batch is someone else's edit: never committed silently.
    const foreign = inspections.filter((entry) => entry.state === 'foreign').map((e) => e.path);
    if (foreign.length > 0) {
      return result(failed({ kind: 'permanent', reason: 'content-changed', paths: foreign }));
    }

    // A directory where a document belongs (or the reverse) cannot be committed as a document.
    const misplaced = split.facts
      .filter(
        (fact) =>
          split.effective.includes(fact.path) &&
          (isNonBlobState(fact.head) || isNonBlobState(fact.working)),
      )
      .map((fact) => fact.path);
    if (misplaced.length > 0) {
      return result(
        failed({
          kind: 'permanent',
          reason: 'commit-failed',
          blockedBy: 'path-kind-conflict',
          paths: misplaced,
        }),
      );
    }

    if (decideBatchReplay(inspections) === 'done' || split.effective.length === 0) {
      // A->B->A, or already in HEAD: nothing to commit and no Git mutation.
      return result({ kind: 'nothing' });
    }

    const members = await Promise.all(held.map((journal) => commitMember(rt, journal)));
    await rt.hooks.beforeCommit?.(batch);
    const committed = await commits.commit(
      batchCommitRequest(batch, root, members, split, {
        contents: new Map(expectations.map((entry) => [entry.path, entry.post?.sha256 ?? null])),
        // From here on the commit may exist.
        onPrepared: async (preparedCommit) => {
          batch = await updateOwnRecord(rt, batch, () => ({
            commitStartedAt: rt.nowIso(),
            preparedCommit,
          }));
        },
        ...(rt.options.commitDeadlineMs !== undefined
          ? { deadlineMs: rt.options.commitDeadlineMs }
          : {}),
      }),
    );
    await rt.hooks.afterCommit?.(batch, committed.sha);

    return result({ kind: 'committed', sha: committed.sha, paths: split.effective });
  } catch (error) {
    const classified = classifyCommitError(error);
    if (classified === undefined) {
      throw error;
    }

    return result(await refined(rt, batch, classified));
  }
}

/**
 * A member of the commit with its plan, which only words the message: a plan that cannot be read
 * (the claim already failed such an operation alone) leaves the member with its action.
 */
async function commitMember(
  rt: QueueRuntime,
  journal: DocumentChangeJournal,
): Promise<BatchCommitMember> {
  const member = { operationId: journal.operationId, action: journal.action };
  try {
    return { ...member, plan: await planOfJournal(rt.context, journal) };
  } catch (error) {
    if (error instanceof QueueInterrupted) {
      throw error;
    }

    return member;
  }
}

/**
 * Sharpens a classified failure with what the repository can still tell:
 * - an ignored path is found (by halving, within a budget), so the rest of the batch is committed;
 * - a failure that may come after a commit of this batch landed (anything but the port's own blockers,
 *   which prove the opposite) is checked against the branch FIRST: a prepared commit it holds
 *   completes the batch, whatever the failure was. Without one it is a retryable failure, unless a
 *   Git process may still run or the repository cannot be asked: that stays for the operator.
 */
async function refined(
  rt: QueueRuntime,
  batch: DocumentBatchRecord,
  failure: ClassifiedCommitFailure,
): Promise<Attempt> {
  const maybeLanded =
    batch.preparedCommit !== undefined &&
    (failure.kind === 'uncertain' ||
      (failure.kind === 'transient' && !isBlockedBeforeCommit(failure.reason)));
  try {
    const expectations = await readBatchPaths(rt.context, batch);
    const paths = expectations.map((entry) => entry.path);
    if (
      failure.kind === 'permanent' &&
      failure.blockedBy === undefined &&
      failure.reason === 'path-ignored'
    ) {
      const ignored = await pathsRefusedWith(rt, batch, paths, 'path-ignored');
      if (ignored === undefined) {
        return failed({ ...failure, blockedBy: 'bisection-limit' });
      }

      return failed(ignored.length > 0 ? { ...failure, paths: ignored } : failure);
    }

    if (maybeLanded) {
      const landed = await landedBatchCommit(rt, batch);
      if (landed !== undefined) {
        return { kind: 'committed', ...landed };
      }

      return failed(
        failure.kind === 'transient' || failure.blockedBy === NOT_TERMINATED
          ? failure
          : { kind: 'transient', reason: 'git-timeout', blockedBy: 'uncertain' },
      );
    }
  } catch (error) {
    if (classifyCommitError(error) === undefined) {
      throw error;
    }

    // The repository cannot be asked whether the commit landed.
    if (maybeLanded && failure.kind === 'transient') {
      return failed({ kind: 'uncertain', reason: 'uncertain', blockedBy: failure.reason });
    }
  }

  return failed(failure);
}
