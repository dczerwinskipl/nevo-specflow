import type { SpecFlowEngine } from '../../../application';
import { attemptCommitOf } from '../context/attempt-commits';
import type { AgentAttemptDependencies } from '../dependencies';
import { filesystemAgentAttemptJournal } from '../journal/store';

/**
 * The attempt commit of a committed agent attempt, as a recent result carries it: its sha, and
 * `workInProgress` when the attempt was suspended or interrupted and the commit holds its unfinished
 * work (`work: commit`; a commit of only SpecFlow's records is not work in progress).
 */
export interface RecentAttemptCommit {
  readonly sha: string;
  readonly workInProgress?: true;
}

/**
 * The attempt commits of the agent attempts `attemptIds` of the Specification `specId` (or of one
 * of its Tasks), read from their journals in parallel: only committed attempts are in the result. An
 * attempt whose journal is missing or cannot be read, names another Specification (the rule of
 * `isAttemptCommitOf`), or has no committed attempt commit is left out, so a presentation read
 * simply offers nothing for it. Read-only and lock-free; a committed attempt's commit never changes,
 * so a caller may keep it.
 */
export async function readAttemptCommits(
  dependencies: Pick<AgentAttemptDependencies, 'journal'>,
  specId: string,
  attemptIds: readonly string[],
): Promise<ReadonlyMap<string, RecentAttemptCommit>> {
  const read = await Promise.all(
    [...new Set(attemptIds)].map(async (attemptId) => {
      const journal = await dependencies.journal.read(attemptId).catch(() => undefined);
      if (journal?.subject.specId !== specId) {
        return [];
      }

      const commit = attemptCommitOf(journal, undefined);
      if (commit.state !== 'committed') {
        return [];
      }

      const action = journal.postActions?.find((entry) => entry.kind === 'attempt-commit');
      const unfinished = action?.suspended ?? action?.interrupted;

      return [
        [
          attemptId,
          {
            sha: commit.sha,
            ...(unfinished?.work === 'commit' ? { workInProgress: true as const } : {}),
          },
        ] as const,
      ];
    }),
  );

  return new Map(read.flat());
}

/**
 * {@link readAttemptCommits} over the Project Home's attempt journals: only the journal store, no
 * workflow catalogue or execution store is opened, so a workspace read stays a few file reads.
 */
export function engineAttemptCommits(
  engine: SpecFlowEngine,
): (
  specId: string,
  attemptIds: readonly string[],
) => Promise<ReadonlyMap<string, RecentAttemptCommit>> {
  return (specId, attemptIds) =>
    readAttemptCommits(
      { journal: filesystemAgentAttemptJournal(engine.context) },
      specId,
      attemptIds,
    );
}
