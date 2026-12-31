import type { RepositoryWorktree } from '@nevo/specflow-contracts/specs';
import { message, type Message } from '../../../../i18n/message';
import type { BranchEntry, BranchWork } from './branchWork';

/** Nothing of a branch that the remote has whole: that is the usual state. */
function workFact(work: BranchWork, remote: string): Message | undefined {
  switch (work.kind) {
    case 'merged':
      return message('git.project.fact.merged', { reference: work.changeRequest.reference });
    case 'unknown':
      return message('git.project.fact.unknown');
    case 'unpushed':
    case 'not-on-remote': {
      const { count, partial } = work;
      const text =
        work.kind === 'unpushed'
          ? message('git.project.fact.unpushed', { count })
          : message('git.project.fact.notOnRemote', { count, remote });

      return partial ? message('git.project.fact.atLeast', { text }) : text;
    }

    case 'pushed':
    case 'no-remote':
      return undefined;
  }
}

/** Where it is checked out, never by a path. */
export const worktreeFact = ({ kind, missing, rebasing }: RepositoryWorktree): Message =>
  message(
    rebasing
      ? 'git.project.fact.rebasing'
      : missing
        ? 'git.project.fact.worktreeMissing'
        : kind === 'home'
          ? 'git.project.fact.home'
          : 'git.project.fact.worktree',
  );

/** Its own branch on the remote was deleted, and what it has was not merged, which would explain it. */
export function isDeletedOnRemote(
  { branch: { name, upstream }, work }: BranchEntry,
  remote: string,
): boolean {
  // Git may pull from another branch, the one this was made from; that one tells nothing of this.
  return upstream?.gone === true && upstream.ref === `${remote}/${name}` && work.kind !== 'merged';
}

/** What a row says of a branch beside its name, the commits first. */
export function branchFacts(entry: BranchEntry, remote: string): readonly Message[] {
  const {
    branch: { worktree },
    work,
  } = entry;

  return [
    workFact(work, remote),
    isDeletedOnRemote(entry, remote) ? message('git.project.fact.deleted', { remote }) : undefined,
    worktree && worktreeFact(worktree),
  ].filter((fact) => fact !== undefined);
}
