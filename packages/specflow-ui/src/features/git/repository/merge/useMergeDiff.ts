import { useEffect, useEffectEvent, useRef } from 'react';
import type { ContinueReadiness, ReviewedFile } from '@nevo/specflow-contracts/specs';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAppServices } from '../../../../app/useAppServices';
import { readSourceManifest, type ChangesManifest } from '../../changes/api';
import { filesOfReadiness, isSameFiles, shownOf } from '../../branch-update/reviewedFiles';
import { UNCOMMITTED } from '../../read-model';
import { commitChangesKeys, retryOnceOnServerFailure } from '../../changes/queries';
import { StaleFileError } from '../../changes/loading/patchReader';
import type { ShownDiff } from '../model/merge';
import type { KindOf } from '../model/review';

/** The part of the readiness that says what the files hold. */
export type MergeFiles = Pick<ContinueReadiness, 'conflicts' | 'outsideChanges' | 'included'>;

export interface MergeDiff {
  readonly shown: ShownDiff;
  /** What the page shows of a file, while that is what the merge has. */
  readonly shownOf: (path: string) => ReviewedFile['shown'] | undefined;
  /** As the changes list it; `undefined` for a file that they show without a change. */
  readonly kindOf: KindOf;
  readonly readAgain: () => void;
}

/** A merge that waits, as the page has read it. */
export interface WaitingMerge {
  /** Of the status: its fingerprint tells one content from another also where none is named. */
  readonly ofStatus: ContinueReadiness;
  /** What the owner's review confirms: read apart from the status once something was chosen. */
  readonly confirmed: ContinueReadiness;
}

/**
 * The merge deletes the file, and the list says that Git does not know the one on disk: it was taken out
 * of the index alone and is no part of the merge. A new file that is gone meanwhile (`untracked` in the
 * merge too) is another one.
 */
const isLeftOnDisk = (
  file: MergeFiles['conflicts'][number] | MergeFiles['included'][number],
  listed: ChangesManifest['files'][number],
) =>
  !file.present && listed.untracked === true && !('change' in file && file.change === 'untracked');

const contentsOf = ({ files }: Pick<ChangesManifest, 'files'>) =>
  new Map(files.map(({ path, content }) => [path, content]));

/**
 * Whether a file of the merge holds something else than what the changes were read from. A content
 * that the merge does not name is not known, and a file that is not listed has no changes.
 */
export function isOtherContent(
  { conflicts, outsideChanges, included }: MergeFiles,
  manifest: Pick<ChangesManifest, 'files'>,
): boolean {
  const listed = new Map(manifest.files.map((file) => [file.path, file]));

  return [...conflicts, ...outsideChanges, ...included].some((file) => {
    const shown = listed.get(file.path);

    return (
      shown !== undefined &&
      !isLeftOnDisk(file, shown) &&
      (file.content !== undefined || !file.present) &&
      file.content !== shown.content
    );
  });
}

/**
 * Whether the changes beside the page show the files of a merge as they are now, which is what the
 * owner confirms. The page reads the list they come from again whenever the merge has other content
 * than before, whoever wrote it, so an open diff does not stay old.
 */
export function useMergeDiff(
  specId: string,
  merge: WaitingMerge | undefined,
  {
    canRead,
    readMerge,
  }: {
    /**
     * Without the right to read the files there are no changes: they are reviewed in an editor.
     * `undefined`: it is not known yet.
     */
    readonly canRead: boolean | undefined;
    /** Reads the merge again: it can be the older one of the two. */
    readonly readMerge: () => void;
  },
): MergeDiff {
  const { commitChangesApi } = useAppServices();
  const client = useQueryClient();
  const queryKey = commitChangesKeys.manifest(specId, UNCOMMITTED);
  const { data, dataUpdatedAt, isFetching, isStale } = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      readSourceManifest(commitChangesApi, { kind: 'worktree', specId }, signal),
    enabled: canRead === true && merge !== undefined,
    staleTime: Infinity,
    retry: retryOnceOnServerFailure,
  });
  const confirmed = merge?.confirmed;
  const isOther = confirmed !== undefined && data !== undefined && isOtherContent(confirmed, data);
  // Somebody wrote a file between the read of the status and the one for the owner's choice.
  const isSplit =
    merge !== undefined &&
    !isSameFiles(filesOfReadiness(merge.ofStatus), filesOfReadiness(merge.confirmed));
  const readList = () => void client.invalidateQueries({ queryKey });
  const readAgain = () => {
    readMerge();
    readList();
  };

  const fingerprint = merge?.ofStatus.reviewFingerprint;
  const follow = useEffectEvent(() => {
    if (client.getQueryData(queryKey) !== undefined) {
      readList();
    }
  });
  useEffect(() => {
    if (fingerprint !== undefined) {
      follow();
    }
  }, [fingerprint]);

  // Once for each answer about the choice: files that keep changing are read again as they are read.
  const readBoth = useEffectEvent(readAgain);
  useEffect(() => {
    if (isSplit) {
      readBoth();
    }
  }, [isSplit, confirmed]);

  // Once for each read of the list, for the same reason.
  const isMergeOld = isOther && !isSplit && !isFetching && !isStale;
  const readOlder = useEffectEvent(() => {
    // An effect above has just asked for the list: then the list was the older one.
    if (client.getQueryState(queryKey)?.fetchStatus === 'idle') {
      readMerge();
    }
  });
  useEffect(() => {
    if (isMergeOld) {
      readOlder();
    }
  }, [isMergeOld, dataUpdatedAt]);

  // A diff beside the page found another file than its list names: the merge has another one too.
  // Once for each content of a file, however often its diff answers so.
  const stale = useRef(new Set<string>());
  const onStale = useEffectEvent((path: string) => {
    const one = JSON.stringify([path, data && contentsOf(data).get(path)]);
    if (!stale.current.has(one)) {
      stale.current.add(one);
      readAgain();
    }
  });
  const isWaiting = merge !== undefined && canRead === true;
  useEffect(
    () =>
      isWaiting
        ? client.getQueryCache().subscribe((event) => {
            if (
              event.type === 'updated' &&
              event.action.type === 'error' &&
              event.action.error instanceof StaleFileError
            ) {
              onStale(event.action.error.path);
            }
          })
        : undefined,
    [client, isWaiting],
  );

  const shown = shownDiff();
  const listed = canRead === false ? 'unreadable' : data && contentsOf(data);

  return {
    shown,
    kindOf: (path) => data?.files.find((file) => file.path === path)?.kind,
    shownOf: (path) => {
      const [now, ...others] = merge
        ? [merge.confirmed, merge.ofStatus].map((read) => filesOfReadiness(read).get(path))
        : [];
      if (!now || !listed) {
        return undefined;
      }

      const file = shownOf(path, now, listed);
      // A file with a content of its own does not wait for what the others are read again for.
      const isItself =
        file === now.content && others.every((other) => other?.content === now.content);

      return isItself || shown === 'current' ? file : undefined;
    },
    readAgain,
  };

  function shownDiff(): ShownDiff {
    if (merge === undefined || canRead === false) {
      return 'current';
    }

    if (data === undefined) {
      return isFetching || canRead === undefined ? 'loading' : 'unread';
    }

    return !isOther && !isSplit && !isStale ? 'current' : isFetching ? 'reading' : 'behind';
  }
}
