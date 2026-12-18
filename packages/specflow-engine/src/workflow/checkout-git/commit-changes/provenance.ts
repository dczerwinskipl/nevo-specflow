import { runReadRequest } from '../../../project/request-verification-memo';
import type { AgentAttemptDependencies } from '../../agent/dependencies';
import { attemptCommitOf } from '../../agent/context/attempt-commits';
import { agentAttemptBindingOf } from '../../state/model';

/**
 * Whether `sha` is the commit an agent attempt of the Specification `specId` or of one of its
 * Tasks made: the attempt commit its journal records (`attemptCommitOf`, the fact the history's
 * `work.commit.sha` comes from), whether the Engine or the owner made it. Nothing else of the
 * repository is readable through a Specification, so a viewer of one Specification cannot read
 * another's commits by id. Reads the workflow snapshot and the attempts' journals; lock-free. A read
 * request: the Specification lookup of the snapshot read verifies the checkout from disk and starts
 * no Git process, like every other read path.
 */
export function isAttemptCommitOf(
  dependencies: Pick<AgentAttemptDependencies, 'workflow' | 'journal'>,
  specId: string,
  sha: string,
): Promise<boolean> {
  return runReadRequest(() => searchAttemptCommits(dependencies, specId, sha));
}

async function searchAttemptCommits(
  dependencies: Pick<AgentAttemptDependencies, 'workflow' | 'journal'>,
  specId: string,
  sha: string,
): Promise<boolean> {
  const snapshot = await dependencies.workflow.store.read(specId);
  const runs = [
    ...(snapshot.specification ? [snapshot.specification.value.run] : []),
    ...snapshot.runs.map((entry) => entry.value.run),
  ];
  for (const run of runs) {
    // Newest first: the commits a viewer opens are mostly recent ones.
    for (const record of [...run.attempts].reverse()) {
      const binding = agentAttemptBindingOf(record);
      if (binding === undefined) {
        continue;
      }

      const journal = await dependencies.journal.read(binding.attemptId);
      if (journal?.subject.specId !== specId) {
        continue;
      }

      const commit = attemptCommitOf(journal, undefined);
      if (commit.state === 'committed' && commit.sha === sha) {
        return true;
      }
    }
  }

  return false;
}
