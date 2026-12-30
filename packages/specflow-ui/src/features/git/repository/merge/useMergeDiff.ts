import { useEffect, useEffectEvent } from 'react';
import type { ContinueReadiness } from '@nevo/specflow-contracts/specs';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAppServices } from '../../../../app/useAppServices';
import { readSourceManifest, type ChangesManifest } from '../../changes/api';
import { UNCOMMITTED } from '../../read-model';
import { commitChangesKeys, retryOnceOnServerFailure } from '../../changes/queries';
import type { ShownDiff } from '../model/merge';

/** The part of the readiness that says what the files hold. */
export type MergeFiles = Pick<ContinueReadiness, 'conflicts' | 'outsideChanges'>;

/**
 * Whether a file of the merge is known to hold something else than what the changes were read from.
 * A content that one of the two does not name is neither the same nor another one.
 */
export function isOtherContent(
  { conflicts, outsideChanges }: MergeFiles,
  manifest: Pick<ChangesManifest, 'files'>,
): boolean {
  const shown = new Map(manifest.files.map(({ path, content }) => [path, content]));

  return [...conflicts, ...outsideChanges].some(({ path, content }) => {
    const read = shown.get(path);

    return content !== undefined && read !== undefined && content !== read;
  });
}

/**
 * Whether the changes beside the page show the files of a merge as they are now. The page reads the
 * list they come from again whenever the merge has other content than before, whoever wrote it, so an
 * open diff does not stay old. `files`: as the status of the merge has them; its fingerprint tells
 * one content from another also where the content itself is not named.
 */
export function useMergeDiff(
  specId: string,
  files: (MergeFiles & Pick<ContinueReadiness, 'reviewFingerprint'>) | undefined,
  /** The status can be the older one of the two. */
  readStatus: () => void,
): { readonly shown: ShownDiff; readonly readAgain: () => void } {
  const { commitChangesApi } = useAppServices();
  const client = useQueryClient();
  const queryKey = commitChangesKeys.manifest(specId, UNCOMMITTED);
  const isWaiting = files !== undefined;
  const { data, dataUpdatedAt, isFetching, isStale } = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      readSourceManifest(commitChangesApi, { kind: 'worktree', specId }, signal),
    enabled: isWaiting,
    staleTime: Infinity,
    retry: retryOnceOnServerFailure,
  });
  const isOther = files !== undefined && data !== undefined && isOtherContent(files, data);
  const readAgain = () => void client.invalidateQueries({ queryKey });

  const fingerprint = files?.reviewFingerprint;
  const follow = useEffectEvent(() => {
    if (client.getQueryData(queryKey) !== undefined) {
      readAgain();
    }
  });
  useEffect(() => {
    if (fingerprint !== undefined) {
      follow();
    }
  }, [fingerprint]);

  // Once for each read of the list: files that keep changing are read again as they are read.
  const isStatusOld = isOther && !isFetching && !isStale;
  const readOlder = useEffectEvent(() => {
    // The effect above has just asked for the list: then the list was the older one.
    if (client.getQueryState(queryKey)?.fetchStatus === 'idle') {
      readStatus();
    }
  });
  useEffect(() => {
    if (isStatusOld) {
      readOlder();
    }
  }, [isStatusOld, dataUpdatedAt]);

  return {
    // Without any list there is no old one to read: the pane says itself that it has no changes.
    shown:
      data !== undefined && (isOther || isStale) ? (isFetching ? 'reading' : 'behind') : 'current',
    readAgain: () => {
      readStatus();
      readAgain();
    },
  };
}
