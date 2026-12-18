import { useTranslation } from 'react-i18next';
import { translateNow } from '../../../../i18n/message';

/**
 * What the host knows about what it opens: the viewer reads nothing of the workflow
 * (changes-viewer.md). An agent attempt's commit, named by its attempt; a commit of the
 * Specification's branch, named by its subject; or a range of the branch against its integration
 * branch, named by its direction and refs.
 */
export type ChangesIdentity =
  AttemptChangesIdentity | BranchCommitChangesIdentity | RangeChangesIdentity;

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
 * A comparison of the branch with its integration branch from their merge base (#428 B4):
 * `branch`, the branch's own changes; `incoming`, the integration branch's. The refs are only
 * words: the source's pinned commits decide what is read.
 */
export interface RangeChangesIdentity {
  readonly kind: 'range';
  readonly direction: 'branch' | 'incoming';
  /** The ref the head was read from when the comparison was chosen (`feature/x`, `main`). */
  readonly headRef: string;
  /** The integration branch whose merge base is the base (`main`). */
  readonly integration: string;
}

/**
 * The viewer's title of what it shows: "Implementation · attempt 2" / "Implementation · próba 2"
 * for an attempt, the commit's subject for a branch commit, "Branch changes" / "Incoming changes"
 * for a range.
 */
export function changesTitle(identity: ChangesIdentity): string {
  switch (identity.kind) {
    case 'attempt':
      return translateNow('git.changes.attemptTitle', {
        step: identity.step,
        attempt: identity.attempt,
      });
    case 'commit':
      return identity.title;
    case 'range':
      return identity.direction === 'branch'
        ? translateNow('git.changes.branchChangesTitle')
        : translateNow('git.changes.incomingChangesTitle');
  }
}

/** {@link changesTitle} in the reader's current language, followed as it changes. */
export function useChangesTitle(identity: ChangesIdentity): string {
  const { t } = useTranslation();
  switch (identity.kind) {
    case 'attempt':
      return t('git.changes.attemptTitle', { step: identity.step, attempt: identity.attempt });
    case 'commit':
      return identity.title;
    case 'range':
      return identity.direction === 'branch'
        ? t('git.changes.branchChangesTitle')
        : t('git.changes.incomingChangesTitle');
  }
}

/** The commit's short id as the viewer shows it. */
export const shortSha = (sha: string) => sha.slice(0, 7);
