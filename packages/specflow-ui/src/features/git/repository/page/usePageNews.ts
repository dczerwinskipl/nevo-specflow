import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { targetName } from '../../branch-update/source';
import type { BranchUpdate } from '../../branch-update/useBranchUpdate';
import { isReadAfter, useLastAnswer } from '../../read-model';
import type { RemoteActions } from '../../remote/useRemoteActions';
import type { PageNews } from '../model/inOrder';
import { openPullOf, type BranchModel, type BranchReads } from '../model/model';
import { isOfOtherCommit } from '../model/pulls';
import type { PageReads } from '../reads/useRepositoryReads';

/** The host is asked for the pushed commit for as long; after that it did not say it. */
const HOST_ANSWERS_MS = 2 * 60_000;

/** A list of commits that is of before the page's last operation. */
export type Outdated = 'unpushed' | 'origin' | 'incoming';

export interface AfterOperation {
  readonly news: PageNews | undefined;
  /** Not shown as if they still waited. */
  readonly outdated: ReadonlySet<Outdated>;
  /** What the host says of the pull request is about the version before the push. */
  readonly pushed: 'reading' | 'failed' | undefined;
}

/** What the last operation of this page did, until the page reads it from Git and from the host. */
export function usePageNews(
  model: BranchModel,
  { afterRemote, afterUpdate }: Pick<PageReads<BranchReads>, 'afterRemote' | 'afterUpdate'>,
  remote: RemoteActions | undefined,
  /** Absent of a branch by its name, whose update is never open: it ends with its answer. */
  update?: BranchUpdate,
): AfterOperation {
  const { ref } = model;
  const now = useNow();
  const sent = remote?.sent;
  const isPushOutdated = afterRemote?.after.includes('push') === true;
  // On the page of the integration branch the pull of the local one is the pull of the branch.
  const pulls = [
    'pull',
    'pull-and-merge',
    ...(model.isIntegration ? (['pull-integration'] as const) : []),
  ] as const;
  const isPulled = pulls.some((one) => afterRemote?.after.includes(one));
  const isUpdated = afterUpdate?.after.includes('update') === true;
  const awaitsHost =
    sent !== undefined && (isPushOutdated || isOfOtherCommit(model, openPullOf(model)));
  // The line says the last operation: a push or a pull after an update takes its place.
  const updatedAt = useLastAnswer(ref, 'update');
  const isUpdateLast = useLastAnswer(ref, 'push', ...pulls) <= updatedAt;
  const how = isUpdateLast ? update?.ended : undefined;
  const ended = how?.kind === 'completed' ? how : undefined;
  const aborted = how?.kind === 'aborted' ? how.report : undefined;

  return {
    news: aborted
      ? {
          kind: 'aborted',
          target: targetName(aborted.operation.integration),
          sha: aborted.operation.head,
          isVerified: aborted.headRestored && aborted.mergeStateCleared,
        }
      : ended || (isUpdateLast && isReadAfter(afterUpdate, 'update'))
        ? { kind: 'updated', target: ended?.target ?? model.target ?? '' }
        : awaitsHost
          ? { kind: 'pushed', count: sent.count }
          : isReadAfter(afterRemote, ...pulls)
            ? { kind: 'pulled' }
            : undefined,
    outdated: new Set([
      ...(isPushOutdated ? (['unpushed'] as const) : []),
      ...(isPulled ? (['origin'] as const) : []),
      ...(isUpdated ? (['incoming'] as const) : []),
    ]),
    pushed: awaitsHost
      ? now - sent.at > HOST_ANSWERS_MS
        ? 'failed'
        : 'reading'
      : // The one that a new pull request needed.
        isPushOutdated
        ? afterRemote.state
        : undefined,
  };
}
