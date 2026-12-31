import type { ChangeRequest } from '@nevo/specflow-contracts/specs';
import { useLastAnswer, type AwaitedRead, type BranchRef } from '../../read-model';
import type { BranchModel } from '../model/model';
import { isOfOtherCommit } from '../model/pulls';

/** The host is asked for the pushed commit for as long; after that it did not say it. */
const HOST_ANSWERS_MS = 2 * 60_000;

/** The commits that the remote lacks are the ones of before the push that ended last. */
export const isPushAwaited = (afterRemote: AwaitedRead | undefined): boolean =>
  afterRemote?.after.includes('push') === true;

/**
 * How what the host says of the pull request stands to a push of this window, on every page that
 * says it: `reading`, it is still of the version before; `failed`, it stays so; `undefined`, it is of
 * what was pushed, or nothing was.
 */
export function hostAfterPush({
  model,
  pull,
  sentAt,
  afterRemote,
  now,
}: {
  readonly model: Pick<BranchModel, 'published'>;
  readonly pull: Pick<ChangeRequest, 'headCommit'> | undefined;
  /** When the push ended. */
  readonly sentAt: number | undefined;
  readonly afterRemote: AwaitedRead | undefined;
  readonly now: number;
}): AwaitedRead['state'] | undefined {
  const isAwaited = isPushAwaited(afterRemote);
  if (sentAt !== undefined && (isAwaited || isOfOtherCommit(model, pull))) {
    return now - sentAt > HOST_ANSWERS_MS ? 'failed' : 'reading';
  }

  // The one that a new pull request needed.
  return isAwaited ? afterRemote?.state : undefined;
}

/** When this window pushed the commit that the remote has now; `undefined`: somebody else did, or nobody. */
export function usePushedHere(
  ref: BranchRef,
  { head, published }: Pick<BranchModel, 'head' | 'published'>,
): number | undefined {
  const at = useLastAnswer(ref, 'push');

  return at > 0 && published !== undefined && published === head ? at : undefined;
}
