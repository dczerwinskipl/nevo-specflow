import { targetName } from '../../branch-update/source';
import type { BranchUpdate } from '../../branch-update/useBranchUpdate';
import { isReadAfter, useLastAnswer } from '../../read-model';
import type { RemoteActions } from '../../remote/useRemoteActions';
import type { PageNews } from '../model/inOrder';
import { openPullOf, type BranchModel, type BranchReads } from '../model/model';
import type { AfterPush } from '../model/pulls';
import { isPushAwaited, useAfterPush } from '../reads/afterPush';
import type { PageReads } from '../reads/useRepositoryReads';

/** A list of commits that is of before the page's last operation. */
export type Outdated = 'unpushed' | 'origin' | 'incoming';

export interface AfterOperation extends AfterPush {
  readonly news: PageNews | undefined;
  /** Not shown as if they still waited. */
  readonly outdated: ReadonlySet<Outdated>;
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
  const sent = remote?.sent;
  const isPushOutdated = isPushAwaited(afterRemote);
  // On the page of the integration branch the pull of the local one is the pull of the branch.
  const pulls = [
    'pull',
    'pull-and-merge',
    ...(model.isIntegration ? (['pull-integration'] as const) : []),
  ] as const;
  const isPulled = pulls.some((one) => afterRemote?.after.includes(one));
  const isUpdated = afterUpdate?.after.includes('update') === true;
  const afterPush = useAfterPush(ref, { model, pull: openPullOf(model), afterRemote });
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
        : sent && afterPush.pushed
          ? { kind: 'pushed', count: sent.count }
          : isReadAfter(afterRemote, ...pulls)
            ? { kind: 'pulled' }
            : undefined,
    outdated: new Set([
      ...(isPushOutdated ? (['unpushed'] as const) : []),
      ...(isPulled ? (['origin'] as const) : []),
      ...(isUpdated ? (['incoming'] as const) : []),
    ]),
    ...afterPush,
  };
}
