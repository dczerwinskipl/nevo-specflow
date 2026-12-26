import { executeGit } from '../../git/process';
import type { CloseJournal } from './model';

/** `done`: the target has the changes, also when they were there before this Close. */
export type CloseMergeState = 'pending' | 'done';

/**
 * Read-only: whether what a Close merges is on its target; undefined for a Close that merges nothing
 * (archive-only, a primary checkout, Git off).
 */
export async function readCloseMergeState(
  journal: CloseJournal,
): Promise<CloseMergeState | undefined> {
  const { plan, integration, scratch } = journal;
  if (
    !plan.target ||
    (plan.kind === 'specification-close' && plan.integrateToTargetBranch !== true)
  ) {
    return undefined;
  }

  if (integration?.publishedCommit !== undefined) {
    return 'done';
  }

  // Here the journal cannot tell: Git may have merged before the process ended.
  if (journal.stage !== 'integration-publish-initiated' || !integration) {
    return 'pending';
  }

  const commit =
    integration.relationship === 'divergent' ? scratch?.candidateCommit : integration.sourceCommit;
  if (commit === undefined) {
    return 'pending';
  }

  const merged = await executeGit(plan.target.root, [
    'merge-base',
    '--is-ancestor',
    commit,
    'refs/heads/' + plan.target.branch,
  ]);

  return merged.exitCode === 0 ? 'done' : 'pending';
}
