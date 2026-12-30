import type { ClosingHost, ClosingRequest, MergeBlockerKind } from './host';
import type { CloseStandingKind } from '../model';

/**
 * What an open change request with nothing but the archive still waits for; `undefined`: it can be
 * merged. SpecFlow merges it by itself, so it wants more than the host does: checks that passed, or a
 * repository that surely has none. `update`: it needs what the integration branch got since.
 */
export function mergeWaitsFor(
  { ci, merge }: Pick<ClosingRequest, 'ci' | 'merge'>,
  { boundMerge }: Pick<ClosingHost['capabilities'], 'boundMerge'>,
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

  if (ci === 'running' || ci === 'not-started' || ci === 'waiting') {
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
