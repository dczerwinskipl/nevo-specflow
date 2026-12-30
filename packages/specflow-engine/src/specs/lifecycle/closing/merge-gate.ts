import type { ClosingHost, ClosingRequest, MergeBlockerKind } from './host';
import type { CloseStandingKind } from '../model';

/** A host starts the checks of a commit within seconds. After this time nobody expects them any more. */
const CI_STARTS_MS = 3 * 60_000;

/**
 * A result is missing and nothing is known to run: no check has started, one waits for a person, or an
 * external CI reports only "pending", which it does also while it builds.
 */
export const isQuiet = (ci: ClosingRequest['ci']): boolean =>
  ci === 'not-started' || ci === 'waiting';

/**
 * What an open change request with nothing but the archive still waits for; `undefined`: it can be
 * merged. SpecFlow merges it by itself, so it wants more than the host does: checks that passed, or a
 * repository that surely has none. `update`: it needs what the integration branch got since. `quietMs`:
 * for how long {@link isQuiet} is true of this commit.
 */
export function mergeWaitsFor(
  { ci, merge }: Pick<ClosingRequest, 'ci' | 'merge'>,
  { boundMerge }: Pick<ClosingHost['capabilities'], 'boundMerge'>,
  quietMs: number,
): CloseStandingKind | 'update' | undefined {
  const has = (...kinds: readonly MergeBlockerKind[]) =>
    merge?.blockers.some((blocker) => kinds.includes(blocker)) === true;
  const needsReview = has('changes-requested', 'review', 'conversations');
  // An update costs a run of the checks and can take a review back, so it waits for a missing one.
  if (has('conflict') || (has('behind') && !needsReview)) {
    return 'update';
  }

  if (ci === 'failed') {
    return 'ci-failed';
  }

  if (needsReview) {
    return 'review';
  }

  if (isQuiet(ci)) {
    return quietMs >= CI_STARTS_MS ? 'ci-silent' : 'ci-running';
  }

  if (ci === 'running') {
    return 'ci-running';
  }

  if (ci === undefined) {
    return 'ci-unknown';
  }

  switch (merge?.state) {
    case 'ready':
      return boundMerge ? undefined : 'merge-by-hand';
    case 'checking':
    case 'underway':
      return 'ci-running';
    default:
      return 'host-rules';
  }
}
