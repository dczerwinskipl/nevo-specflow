import { translateNow } from '../../../../i18n/message';

/**
 * What the host knows about the commit it opens: the viewer reads nothing of the workflow
 * (changes-viewer.md). An agent attempt's commit, named by its attempt, or a commit of the
 * Specification's branch, named by its subject.
 */
export type ChangesIdentity = AttemptChangesIdentity | BranchCommitChangesIdentity;

/**
 * Facts of the attempt's history: its step, its number, whether its commit holds work in
 * progress, and the Task where the host does not already name it.
 */
export interface AttemptChangesIdentity {
  readonly kind: 'attempt';
  /** The step's title ("Implementation"). */
  readonly step: string;
  readonly attempt: number;
  /** The attempt was suspended or interrupted and committed its work in progress. */
  readonly workInProgress?: boolean;
  /** The Task's title, where the host does not name it (a Task's result in the Specification's Now). */
  readonly subject?: string;
}

/** A commit of the branch's history (the Repository's commit history): its own words. */
export interface BranchCommitChangesIdentity {
  readonly kind: 'commit';
  /** The commit's subject line. */
  readonly title: string;
  /** The Task the commit's SpecFlow record names, by its title. */
  readonly subject?: string;
}

/**
 * The viewer's title of what it shows: "Implementation · attempt 2" / "Implementation · próba 2"
 * for an attempt, the commit's subject for a branch commit.
 */
export function changesTitle(identity: ChangesIdentity): string {
  return identity.kind === 'attempt'
    ? translateNow('git.changes.attemptTitle', {
        step: identity.step,
        attempt: identity.attempt,
      })
    : identity.title;
}

/** The commit's short id as the viewer shows it. */
export const shortSha = (sha: string) => sha.slice(0, 7);
