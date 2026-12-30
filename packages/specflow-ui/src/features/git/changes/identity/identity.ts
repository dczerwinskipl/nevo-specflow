import { useTranslation } from 'react-i18next';
import { message, translateMessage, translateNow, type Message } from '../../../../i18n/message';

/**
 * What the host knows about what it opens: the viewer reads nothing of the workflow
 * (changes-viewer.md). An agent attempt's commit, named by its attempt; a commit of the
 * Specification's branch, named by its subject; a range of the branch against its integration
 * branch, named by its direction and refs, or by the pull request it is; the uncommitted files; or
 * the files of a conflict.
 */
export type ChangesIdentity =
  | AttemptChangesIdentity
  | BranchCommitChangesIdentity
  | RangeChangesIdentity
  | PullRequestChangesIdentity
  | WorktreeChangesIdentity
  | ConflictChangesIdentity;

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
  /** Who made it and when, as the host's list says it ("Anna · 21:26"). */
  readonly detail?: string;
}

/**
 * A comparison of the branch with its integration branch from their merge base (#428 B4):
 * `branch`, the branch's own changes ("Branch changes"); `against`, the same named by the
 * integration branch ("Changes against main"); `incoming`, the integration branch's ("New changes in main"). The refs are only
 * words: the source's pinned commits decide what is read.
 */
export interface RangeChangesIdentity {
  readonly kind: 'range';
  readonly direction: 'branch' | 'against' | 'incoming';
  /** The ref the head was read from when the comparison was chosen (`feature/x`, `main`). */
  readonly headRef: string;
  /** The integration branch whose merge base is the base (`main`). */
  readonly integration: string;
}

/** A pull request's version of the branch, a range of it. */
export interface PullRequestChangesIdentity {
  readonly kind: 'pull-request';
  /** As its host writes it ("#80"). */
  readonly reference: string;
}

/** The uncommitted files, all of them or the ones changed outside a merge's conflicts. */
export interface WorktreeChangesIdentity {
  readonly kind: 'worktree';
  readonly view: 'uncommitted' | 'outside-conflict';
}

/** Files of a conflict: one that merging would make, or one of a merge that waits in the checkout. */
export interface ConflictChangesIdentity {
  readonly kind: 'conflict';
  /** What is merged into the branch, as the host names it ("main"). */
  readonly target: string;
  /**
   * `markers`: both versions are in the files, which the viewer reads as versions, not as added
   * lines, so it counts none; `choice`: Git left one version and asks which to keep; `resolved`.
   */
  readonly state: 'markers' | 'choice' | 'resolved';
  /** What happened to the file, for a screen that shows it without the list that says so. */
  readonly note?: Message | undefined;
}

/**
 * The viewer's title of what it shows: "Implementation · attempt 2" / "Implementation · próba 2"
 * for an attempt, the commit's subject for a branch commit, "Branch changes" / "New changes in main"
 * for a range, "Uncommitted files", "Conflict with main".
 */
export function changesTitle(identity: ChangesIdentity): string {
  const title = titleOf(identity);

  return typeof title === 'string' ? title : translateNow(title.key, title.values);
}

/** {@link changesTitle} in the reader's current language, followed as it changes. */
export function useChangesTitle(identity: ChangesIdentity): string {
  const { t } = useTranslation();

  return translateMessage(t, titleOf(identity));
}

function titleOf(identity: ChangesIdentity): Message | string {
  switch (identity.kind) {
    case 'attempt':
      return message('git.changes.attemptTitle', {
        step: identity.step,
        attempt: identity.attempt,
      });
    case 'commit':
      return identity.title;
    case 'range':
      return identity.direction === 'against'
        ? message('git.changes.againstTitle', { target: identity.integration })
        : identity.direction === 'branch'
          ? message('git.changes.branchChangesTitle')
          : message('git.changes.newChangesTitle', { target: identity.integration });
    case 'pull-request':
      return message('git.changes.pullRequestTitle', { reference: identity.reference });
    case 'worktree':
      return identity.view === 'uncommitted'
        ? message('git.changes.uncommittedTitle')
        : message('git.changes.outsideConflictTitle');
    case 'conflict':
      return identity.state === 'resolved'
        ? message('git.changes.conflictResolvedTitle')
        : message('git.changes.conflictTitle', { target: identity.target });
  }
}

/** The commit's short id as the viewer shows it. */
export const shortSha = (sha: string) => sha.slice(0, 7);
