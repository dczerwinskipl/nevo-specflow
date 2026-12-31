import type { BranchMerge } from '@nevo/specflow-contracts/specs';
import type { ProjectBranchHeads } from '@nevo/specflow-engine';

import type { HostedMerges } from '../hosting/port';
import type { ProjectRepositoryReads } from './reads';

/**
 * What the host says of the work of each local branch but the integration branch. It is merged when a
 * change request brought it into the integration branch at a commit that contains the one the branch is
 * at now: a branch that went on, or a new one with an old name, is not. Whatever cannot be compared is
 * `unknown`, never `not-merged`.
 */
export async function mergesOf(
  { integration, branches }: ProjectBranchHeads,
  /** By the raw name of the branch; absent: the host said nothing. */
  merged: HostedMerges | undefined,
  reads: Pick<ProjectRepositoryReads, 'contain'>,
): Promise<BranchMerge[]> {
  const own = branches
    .filter(({ name }) => name !== integration?.branch)
    .map((branch) => ({
      ...branch,
      // Both names are raw: cleaned ones of two branches can be equal.
      candidates: integration
        ? merged?.get(branch.name)?.filter(({ base }) => base === integration.branch)
        : undefined,
    }));
  const answers = await reads.contain(
    own.flatMap(({ head: commit, candidates = [] }) =>
      candidates.map(({ headCommit: head }) => ({ commit, head })),
    ),
    integration?.head,
  );
  let next = 0;

  return own.map(({ name, head, candidates }): BranchMerge => {
    if (!candidates) {
      return { name, head, state: 'unknown' };
    }

    const found = answers.slice(next, (next += candidates.length));
    const by = candidates[found.indexOf('contained')];
    if (by) {
      const { number, reference, title, url } = by;

      return { name, head, state: 'merged', changeRequest: { number, reference, title, url } };
    }

    return { name, head, state: found.includes('unknown') ? 'unknown' : 'not-merged' };
  });
}
