import type { ChangeRequest } from '@nevo/specflow-contracts/specs';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { useLastPush, type AwaitedRead, type BranchRef } from '../../read-model';
import type { BranchModel } from '../model/model';
import { isOfOtherCommit, type AfterPush } from '../model/pulls';

/** The host is asked for the pushed commit and its checks for as long; after that it says what it says. */
const HOST_ANSWERS_MS = 2 * 60_000;

/** The commits that the remote lacks are the ones of before the push that ended last. */
export const isPushAwaited = (afterRemote: AwaitedRead | undefined): boolean =>
  afterRemote?.after.includes('push') === true;

/** How the open pull request stands to the last push of this window, on every page that says it. */
export function useAfterPush(
  ref: BranchRef,
  {
    model,
    pull,
    afterRemote,
  }: {
    readonly model: Pick<BranchModel, 'published'>;
    readonly pull: Pick<ChangeRequest, 'headCommit'> | undefined;
    readonly afterRemote: AwaitedRead | undefined;
  },
): AfterPush {
  const now = useNow();
  const push = useLastPush(ref);
  const isAwaited = isPushAwaited(afterRemote);
  // The remote has something newer once somebody else pushed. A commit made here since changes nothing.
  if (!push || (!isAwaited && push.commit !== model.published)) {
    return { pushed: undefined, hasPushed: false };
  }

  const isRecent = now - push.at <= HOST_ANSWERS_MS;
  const isFailed = !isRecent || (isAwaited && afterRemote?.state === 'failed');

  return {
    pushed:
      isAwaited || isOfOtherCommit(model, pull) ? (isFailed ? 'failed' : 'reading') : undefined,
    hasPushed: isRecent,
  };
}
