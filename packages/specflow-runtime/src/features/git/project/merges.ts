import type { BranchMerge } from '@nevo/specflow-contracts/specs';
import type { Containment, ProjectBranchHeads } from '@nevo/specflow-engine';

import type { HostedMergedChange, HostedMerges } from '../hosting/port';
import type { ProjectRepositoryReads } from './reads';

/**
 * What became of the work of each local branch but the integration branch. A change request merged it
 * when two things hold: the merged head contains the commit the branch is at now, so a branch that went
 * on, or a new one with an old name, is not merged; and the integration branch has the merge commit,
 * which it does not after it was reset or made anew. Whatever cannot be compared is `unknown`, never
 * `not-merged`: also a merge at the host until the next fetch brings it, and a branch
 * with more merged change requests than were read.
 */
export async function mergesOf(
  { integration, branches }: ProjectBranchHeads,
  /** By the raw name of the branch; absent: the host said nothing. */
  merged: HostedMerges | undefined,
  reads: Pick<ProjectRepositoryReads, 'contain'>,
): Promise<BranchMerge[]> {
  const own = branches
    .filter(({ name }) => name !== integration?.branch)
    .map((branch) => {
      // Both names are raw: cleaned ones of two branches can be equal.
      const found = integration && merged?.get(branch.name);

      return {
        ...branch,
        candidates: found?.changes.filter(({ base }) => base === integration?.branch),
        more: found?.more,
      };
    });
  const into = integration?.head;
  const questions = own.flatMap(({ head: commit, candidates = [] }) =>
    candidates.flatMap(({ headCommit, mergeCommit }) => [
      { commit, head: headCommit },
      ...(mergeCommit !== undefined && into !== undefined
        ? [{ commit: mergeCommit, head: into }]
        : []),
    ]),
  );
  const answers = await reads.contain(questions, into);
  const known = new Map(
    questions.map(({ commit, head }, index) => [`${commit} ${head}`, answers[index]]),
  );

  function proofOf(commit: string, { headCommit, mergeCommit }: HostedMergedChange): Containment {
    const both = [`${commit} ${headCommit}`, `${mergeCommit} ${into}`].map(
      (question) => known.get(question) ?? 'unknown',
    );

    return (
      both.find((one) => one === 'not-contained') ??
      both.find((one) => one === 'unknown') ??
      'contained'
    );
  }

  return own.map(({ name, head, candidates, more }): BranchMerge => {
    if (!candidates) {
      return { name, head, state: 'unknown' };
    }

    const proofs = candidates.map((change) => proofOf(head, change));
    const by = candidates[proofs.indexOf('contained')];
    if (by) {
      const { number, reference, title, url } = by;

      return { name, head, state: 'merged', changeRequest: { number, reference, title, url } };
    }

    return { name, head, state: more || proofs.includes('unknown') ? 'unknown' : 'not-merged' };
  });
}
