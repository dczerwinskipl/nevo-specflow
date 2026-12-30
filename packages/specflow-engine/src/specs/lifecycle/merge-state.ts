import { executeGit } from '../../git/process';
import { isCleanupPending, isCloseEffective, type CloseJournal } from './model';

/** `done`: the target has the commit, also when it was merged outside this Close. */
export type CloseMergeState = 'pending' | 'done';

/**
 * Read-only: whether the target branch has the commit a Close merges. Undefined for a Close that merges
 * nothing (archive-only, a primary checkout, Git off), and when Git does not tell.
 */
export async function readCloseMergeState(
  journal: CloseJournal,
): Promise<CloseMergeState | undefined> {
  const { plan, stage } = journal;
  if (plan.via !== undefined) {
    return isCloseEffective(stage) ? 'done' : 'pending';
  }

  if (
    !plan.target ||
    (plan.kind === 'specification-close' && plan.integrateToTargetBranch !== true)
  ) {
    return undefined;
  }

  if (stage === 'completed' || isCleanupPending(stage)) {
    return 'done';
  }

  const commit = commitToMerge(journal);
  if (commit === undefined) {
    return 'pending';
  }

  const asked = await executeGit(plan.target.root, [
    'merge-base',
    '--is-ancestor',
    commit,
    'refs/heads/' + plan.target.branch,
  ]).catch(() => undefined);

  return asked?.exitCode === 0 ? 'done' : asked?.exitCode === 1 ? 'pending' : undefined;
}

/** Undefined before the archive commit of a Specification Close: what it merges does not exist yet. */
function commitToMerge({ plan, integration, scratch, archive }: CloseJournal): string | undefined {
  return (
    integration?.publishedCommit ??
    scratch?.candidateCommit ??
    integration?.sourceCommit ??
    archive?.committedHead ??
    (plan.kind === 'specification-close' ? undefined : plan.source.head)
  );
}
