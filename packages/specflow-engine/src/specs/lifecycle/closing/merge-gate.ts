import type { ClosingHost, ClosingRequest, MergeBlockerKind } from './host';
import type { CloseJournal, CloseStandingKind } from '../model';

/**
 * A host starts the checks of a commit within seconds. After this time nobody expects them any more, and
 * an archive that needs none is merged without them. One that nobody requires can still start later.
 */
const CI_STARTS_MS = 3 * 60_000;
/**
 * Until then a host may still work out whether an archive without checks can be merged: it starts again
 * whenever the integration branch moves. After it a person is asked.
 */
const HOST_SETTLES_MS = 2 * CI_STARTS_MS;

/**
 * A result is missing and nothing is known to run: no check has started, one waits for a person, or an
 * external CI reports only "pending", which it does also while it builds.
 */
export const isQuiet = (ci: ClosingRequest['ci']): ci is 'not-started' | 'waiting' =>
  ci === 'not-started' || ci === 'waiting';

/**
 * While the closing waits for a first check: the time after which it judges the change request without
 * one. It is in the past while the host still works out the merge. `undefined`: it waits for something
 * else, or a check exists.
 */
export function firstCheckUntil({ stage, request }: CloseJournal): string | undefined {
  const { quiet, standing } = request ?? {};

  return stage === 'request-waiting' &&
    standing?.kind === 'ci-running' &&
    quiet?.ci === 'not-started'
    ? new Date(Date.parse(quiet.since) + CI_STARTS_MS).toISOString()
    : undefined;
}

/**
 * What an open change request with nothing but the archive still waits for; `undefined`: it can be
 * merged. SpecFlow merges it by itself, so it wants more than the host does: checks that passed, a
 * repository that surely has none, or no check at all for a while where the host surely requires none.
 * This is for an archive only, and never for a change request with code. `update`: it needs what the
 * integration branch got since. `quietMs`: for how long `ci` is the same {@link isQuiet} one for this
 * commit.
 */
export function mergeWaitsFor(
  { ci, merge }: Pick<ClosingRequest, 'ci' | 'merge'>,
  { boundMerge }: Pick<ClosingHost['capabilities'], 'boundMerge'>,
  quietMs: number,
): CloseStandingKind | 'update' | undefined {
  const has = (...kinds: readonly MergeBlockerKind[]) =>
    merge?.blockers.some((blocker) => kinds.includes(blocker)) === true;
  const asked = boundMerge ? undefined : 'merge-by-hand';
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
    if (quietMs < CI_STARTS_MS) {
      return 'ci-running';
    }

    if (ci === 'not-started') {
      switch (merge?.state) {
        case 'unchecked':
          return asked;
        case 'underway':
          return 'ci-running';
        case 'checking':
          return quietMs < HOST_SETTLES_MS ? 'ci-running' : 'ci-silent';
      }
    }

    // A check that waits, a required one that is missing and a host that does not say need a person.
    return 'ci-silent';
  }

  if (ci === 'running') {
    return 'ci-running';
  }

  if (ci === undefined) {
    return 'ci-unknown';
  }

  switch (merge?.state) {
    case 'ready':
      return asked;
    case 'checking':
    case 'underway':
      return 'ci-running';
    default:
      return 'host-rules';
  }
}
