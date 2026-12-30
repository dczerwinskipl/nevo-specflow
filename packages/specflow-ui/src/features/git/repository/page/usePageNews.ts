import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { targetName } from '../../branch-update/source';
import type { BranchUpdate } from '../../branch-update/useBranchUpdate';
import { isReadAfter } from '../../read-model';
import type { RemoteActions } from '../../remote/useRemoteActions';
import type { PageNews } from '../model/inOrder';
import type { RepositoryModel } from '../model/model';
import { isPushRead } from '../model/pulls';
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
  model: RepositoryModel,
  { afterRemote, afterUpdate }: Pick<PageReads, 'afterRemote' | 'afterUpdate'>,
  remote: RemoteActions | undefined,
  update: BranchUpdate,
): AfterOperation {
  const now = useNow();
  const sent = remote?.sent;
  const isPushOutdated = afterRemote?.after.includes('push') === true;
  const isPulled =
    afterRemote?.after.includes('pull') === true ||
    afterRemote?.after.includes('pull-and-merge') === true;
  const isUpdated = afterUpdate?.after.includes('update') === true;
  const awaitsHost = sent !== undefined && (isPushOutdated || !isPushRead(model));
  const ended = update.ended?.kind === 'completed' ? update.ended : undefined;
  const aborted = update.ended?.kind === 'aborted' ? update.ended.report : undefined;

  return {
    news: aborted
      ? {
          kind: 'aborted',
          target: targetName(aborted.operation.integration),
          sha: aborted.operation.head,
          isVerified: aborted.headRestored && aborted.mergeStateCleared,
        }
      : ended || isReadAfter(afterUpdate, 'update')
        ? { kind: 'updated', target: ended?.target ?? model.target ?? '' }
        : awaitsHost
          ? { kind: 'pushed', count: sent.count }
          : isReadAfter(afterRemote, 'pull', 'pull-and-merge')
            ? { kind: 'pulled' }
            : undefined,
    outdated: new Set([
      ...(isPushOutdated ? (['unpushed'] as const) : []),
      ...(isPulled ? (['origin'] as const) : []),
      ...(isUpdated ? (['incoming'] as const) : []),
    ]),
    pushed: awaitsHost ? (now - sent.at > HOST_ANSWERS_MS ? 'failed' : 'reading') : undefined,
  };
}
