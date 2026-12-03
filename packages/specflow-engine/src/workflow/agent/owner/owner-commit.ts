import { isoNow } from '../../operations/loaded-execution';
import type { AgentAttemptDependencies } from '../dependencies';
import { committedPathsOf } from '../finalize/post-actions';
import {
  attemptInvocations,
  selectAttemptLedgerEntries,
} from '../finalize/attempt-commit/selection';
import {
  isAttemptJournalSettled,
  type AgentAttemptJournal,
  type AgentOwnerCommit,
  type AgentPostActionRecord,
} from '../journal/model';

/**
 * The owner's commit of a failed agent attempt's work (ADR 0029), as the attempt records it: the
 * intent before the commit, its sha after, and the release of the attempt's hold once nothing of its
 * work is uncommitted. The commit itself is the owner's commit of checkout files
 * (`workflow/checkout-git/commit.ts`); this module only keeps the attempt's journal true to it.
 *
 * Crash safety: the intent is published before the commit runs, so a stop at any point leaves
 * either no commit (the manual commit journal says `failed` or does not exist: the intent is
 * dropped) or a commit the intent names (it is recorded, and the release judged again). The release
 * follows the real committed scope: the attempt commit becomes `done` only when none of the paths it
 * would commit (its ledger entries, its declared files) is still uncommitted, so a partial commit
 * keeps Confirm and Reject waiting.
 */

type Dependencies = Pick<
  AgentAttemptDependencies,
  'journal' | 'workflow' | 'ledger' | 'boundary' | 'ownerCommitOutcome'
>;

const ATTEMPT_COMMIT = 'attempt-commit';

function withAction(
  journal: AgentAttemptJournal,
  change: (action: AgentPostActionRecord) => AgentPostActionRecord,
): AgentAttemptJournal {
  return {
    ...journal,
    postActions: journal.postActions?.map((action) =>
      action.kind === ATTEMPT_COMMIT ? change(action) : action,
    ),
  };
}

/** Records that the owner's commit `operationId` takes `paths` of the failed attempt (before it runs). */
export async function recordOwnerCommitIntent(
  dependencies: Pick<Dependencies, 'journal' | 'workflow'>,
  attemptId: string,
  operationId: string,
  paths: readonly string[],
): Promise<void> {
  await dependencies.workflow.serialize(async () => {
    const journal = await dependencies.journal.read(attemptId);
    const action = journal?.postActions?.find((entry) => entry.kind === ATTEMPT_COMMIT);
    if (!journal || action?.state !== 'failed') {
      return;
    }

    if (action.ownerCommits?.some((entry) => entry.operationId === operationId)) {
      return;
    }

    const intent: AgentOwnerCommit = {
      operationId,
      at: isoNow(dependencies.workflow),
      state: 'pending',
      paths: committedPathsOf(paths).paths,
    };
    await dependencies.journal.publish(
      withAction(journal, (entry) => ({
        ...entry,
        // The oldest records give way: the newest commits are what the history shows.
        ownerCommits: [...(entry.ownerCommits ?? []), intent].slice(-20),
      })),
    );
  });
}

/** The attempt's paths that are still uncommitted: its ledger entries and its dirty declared files. */
async function remainingOf(
  dependencies: Pick<Dependencies, 'ledger' | 'boundary'>,
  journal: AgentAttemptJournal,
  action: AgentPostActionRecord,
): Promise<readonly string[] | undefined> {
  const facts = await dependencies.boundary.facts(journal.workspaceId);
  if (facts === undefined || facts.incomplete) {
    return undefined;
  }

  const ledger = selectAttemptLedgerEntries(
    await dependencies.ledger(journal.workspaceId, journal.subject.specId),
    attemptInvocations(journal),
  );
  const dirty = new Set(facts.paths.map((fact) => fact.path));
  const declared = (action.declared ?? []).map((entry) => entry.path).filter((p) => dirty.has(p));

  return [...new Set([...ledger.paths, ...ledger.mixed, ...declared])].sort();
}

/**
 * Resolves the owner's commits recorded on the attempt (`pending` ones by their manual commit
 * journal) and, when one of them committed and nothing of the attempt's work is uncommitted any
 * more, ends its failed attempt commit as `done` by the owner: its hold is released and Confirm and
 * Reject continue. Idempotent; a no-op for an attempt with nothing recorded. Returns whether the
 * hold was released by this call.
 */
export async function settleOwnerCommits(
  dependencies: Dependencies,
  attemptId: string,
): Promise<boolean> {
  const read = await dependencies.journal.read(attemptId);
  const before = read?.postActions?.find((entry) => entry.kind === ATTEMPT_COMMIT);
  if (!read || !before?.ownerCommits?.length || before.state !== 'failed') {
    return false;
  }

  // What each pending intent became, read before the section (no Git, no lock inside).
  const outcomes = new Map<
    string,
    Awaited<ReturnType<NonNullable<Dependencies['ownerCommitOutcome']>>>
  >();
  for (const entry of before.ownerCommits) {
    if (entry.state === 'pending' && dependencies.ownerCommitOutcome) {
      outcomes.set(entry.operationId, await dependencies.ownerCommitOutcome(entry.operationId));
    }
  }

  const remaining = await remainingOf(dependencies, read, before);

  return dependencies.workflow.serialize(async () => {
    const journal = await dependencies.journal.read(attemptId);
    const action = journal?.postActions?.find((entry) => entry.kind === ATTEMPT_COMMIT);
    if (!journal || action?.state !== 'failed') {
      return false;
    }

    const commits: AgentOwnerCommit[] = [];
    for (const entry of action.ownerCommits ?? []) {
      if (entry.state === 'committed') {
        commits.push(entry);
        continue;
      }

      const outcome = outcomes.get(entry.operationId);
      if (outcome?.stage === 'completed') {
        commits.push({
          ...entry,
          state: 'committed',
          ...(outcome.sha ? { sha: outcome.sha } : {}),
        });
      } else if (outcome?.stage === 'under-way') {
        commits.push(entry);
      } else if (!dependencies.ownerCommitOutcome) {
        commits.push(entry);
      }
      // `failed`, or never reserved: the commit took nothing; the intent goes.
    }

    const committed = commits.filter((entry) => entry.state === 'committed');
    const release =
      remaining?.length === 0 &&
      committed.length > 0 &&
      !commits.some((entry) => entry.state === 'pending');
    const last = committed.at(-1);
    const committedPaths = [...new Set(committed.flatMap((item) => item.paths))];
    const declared = new Set((action.declared ?? []).map((entry) => entry.path));
    const files = committedPaths.filter((path) => declared.has(path)).length;
    const next = withAction(journal, (entry) => ({
      ...entry,
      ...(commits.length > 0 ? { ownerCommits: commits } : { ownerCommits: undefined }),
      ...(release && last
        ? {
            state: 'done' as const,
            ranAt: isoNow(dependencies.workflow),
            outcomes: [
              {
                action: ATTEMPT_COMMIT,
                status: 'completed' as const,
                by: 'owner' as const,
                commit: {
                  ...(last.sha !== undefined ? { sha: last.sha } : {}),
                  documents: committedPaths.length - files,
                  files,
                  ...committedPathsOf(committedPaths),
                },
              },
            ],
          }
        : {}),
    }));
    const cleaned: AgentAttemptJournal = {
      ...next,
      postActions: next.postActions?.map((entry) => {
        if (entry.ownerCommits !== undefined) {
          return entry;
        }

        const { ownerCommits: _dropped, ...rest } = entry;

        return rest;
      }),
    };
    await dependencies.journal.publish(cleaned);
    if (release && isAttemptJournalSettled(cleaned)) {
      await dependencies.journal.settle(attemptId);
    }

    return release;
  });
}

/**
 * Startup and reconcile recovery of the owner's commits recorded on failed attempts: every active
 * journal with one is settled ({@link settleOwnerCommits}). One that fails is skipped; the next
 * recovery, the next owner's commit or the attempt's Retry commit judges it again.
 */
export async function recoverOwnerCommits(dependencies: Dependencies): Promise<readonly string[]> {
  const listing = await dependencies.journal.listActive();
  const released: string[] = [];
  for (const journal of listing.journals) {
    const action = journal.postActions?.find((entry) => entry.kind === ATTEMPT_COMMIT);
    if (action?.state !== 'failed' || !action.ownerCommits?.length) {
      continue;
    }

    try {
      if (await settleOwnerCommits(dependencies, journal.operationId)) {
        released.push(journal.operationId);
      }
    } catch {
      // Judged again later; a failed attempt stays held meanwhile (fail closed).
    }
  }

  return released;
}
