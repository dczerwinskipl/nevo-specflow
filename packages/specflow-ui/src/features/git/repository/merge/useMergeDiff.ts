import { useEffect, useEffectEvent } from 'react';
import type { ContinueReadiness } from '@nevo/specflow-contracts/specs';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAppServices } from '../../../../app/useAppServices';
import { readSourceManifest, type ChangesManifest } from '../../changes/api';
import { filesOfReadiness, isSameFiles } from '../../branch-update/reviewedFiles';
import { UNCOMMITTED } from '../../read-model';
import { commitChangesKeys, retryOnceOnServerFailure } from '../../changes/queries';
import type { ShownDiff } from '../model/merge';

/** The part of the readiness that says what the files hold. */
export type MergeFiles = Pick<ContinueReadiness, 'conflicts' | 'outsideChanges' | 'included'>;

/** A merge that waits, as the page has read it. */
export interface WaitingMerge {
  /** Of the status: its fingerprint tells one content from another also where none is named. */
  readonly ofStatus: ContinueReadiness;
  /** What the owner's review confirms: read apart from the status once something was chosen. */
  readonly confirmed: ContinueReadiness;
}

/**
 * Whether a file of the merge is known to hold something else than what the changes were read from.
 * A content that one of the two does not name is neither the same nor another one.
 */
export function isOtherContent(
  { conflicts, outsideChanges, included }: MergeFiles,
  manifest: Pick<ChangesManifest, 'files'>,
): boolean {
  const shown = new Map(manifest.files.map(({ path, content }) => [path, content]));

  return [...conflicts, ...outsideChanges, ...included].some(({ path, content }) => {
    const read = shown.get(path);

    return content !== undefined && read !== undefined && content !== read;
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
  /** Reads the merge again: it can be the older one of the two. */
  readMerge: () => void,
): { readonly shown: ShownDiff; readonly readAgain: () => void } {
  const { commitChangesApi } = useAppServices();
  const client = useQueryClient();
  const queryKey = commitChangesKeys.manifest(specId, UNCOMMITTED);
  const { data, dataUpdatedAt, isFetching, isStale } = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      readSourceManifest(commitChangesApi, { kind: 'worktree', specId }, signal),
    enabled: merge !== undefined,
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

  return { shown: shownDiff(), readAgain };

  function shownDiff(): ShownDiff {
    if (merge === undefined) {
      return 'current';
    }

    if (data === undefined) {
      return isFetching ? 'loading' : 'unread';
    }

    return !isOther && !isSplit && !isStale ? 'current' : isFetching ? 'reading' : 'behind';
  }
}
