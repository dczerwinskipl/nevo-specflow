import { translateNow } from '../../../../i18n/message';

/**
 * What the host knows about the commit it opens: the viewer reads nothing of the workflow
 * (changes-viewer.md). Facts of the attempt's history: its step, its number, whether its commit holds
 * work in progress, and the subject where the host does not already name it.
 */
export interface ChangesIdentity {
  /** The step's title ("Implementation"). */
  readonly step: string;
  readonly attempt: number;
  /** The attempt was suspended or interrupted and committed its work in progress. */
  readonly workInProgress?: boolean;
  /** The Task's title, where the host does not name it (a Task's result in the Specification's Now). */
  readonly subject?: string;
}

/** "Implementation · attempt 2" / "Implementation · próba 2". */
export function attemptTitle(identity: Pick<ChangesIdentity, 'step' | 'attempt'>): string {
  return translateNow('git.changes.attemptTitle', {
    step: identity.step,
    attempt: identity.attempt,
  });
}

/** The commit's short id as the viewer shows it. */
export const shortSha = (sha: string) => sha.slice(0, 7);
