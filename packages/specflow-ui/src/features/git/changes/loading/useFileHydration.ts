import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CommitChanges, CommitChangedFile } from '@nevo/specflow-contracts/documents';
import { useAppServices } from '../../../../app/useAppServices';
import { commitChangesKeys, patchQueryOptions } from '../queries';
import type { ChangesSource } from '../source';
import { BackgroundPreload } from './backgroundPreload';
import { patchNeed, type PatchNeed } from './patchNeed';
import { createPatchReader, type PatchReader } from './patchReader';
import { ViewportWatcher } from './viewportWatcher';

export interface FileHydrationInput {
  readonly source: ChangesSource;
  readonly manifest: CommitChanges;
  /**
   * The cards of the list in display order; the files of a closed group are left out. Keep the
   * array, `expanded` and `loaded` stable between renders that do not change them: a new value is
   * a new set, scanned again from its start by the background preload.
   */
  readonly files: readonly CommitChangedFile[];
  readonly expanded: ReadonlySet<string>;
  /** Files whose Load diff the owner pressed. */
  readonly loaded: ReadonlySet<string>;
  /** The list's scroll container: the viewport of the "near" priority. */
  readonly root: Element | null;
}

/**
 * How a list reads its files' patches, in three priorities:
 * 1. `request`: an explicit ask (expand, Jump to file, Load diff, Retry) reads at once;
 * 2. an expanded card within the viewport or one viewport below it reads when it gets there
 *    ({@link useFilePatch});
 * 3. the remaining expanded cards are preloaded in the background, in list order.
 *
 * Reads within 20 ms join one request of up to 15 files; a file is read once whoever asks (its
 * query). Collapsed cards, the files of a closed group, large files before Load diff and files
 * without a text diff are never read.
 */
export interface FileHydration {
  readonly reader: PatchReader;
  readonly watcher: ViewportWatcher;
  /** Priority 1. `full`: Load diff (the file alone, past the size threshold). */
  readonly request: (file: CommitChangedFile, full?: boolean) => void;
}

export function useFileHydration(input: FileHydrationInput): FileHydration {
  const { source, manifest, files, expanded, loaded, root } = input;
  const { commitChangesApi } = useAppServices();
  const queryClient = useQueryClient();
  const reader = useMemo(
    () =>
      createPatchReader(commitChangesApi, source.specId, manifest, () => {
        void queryClient.invalidateQueries({
          queryKey: commitChangesKeys.manifest(source.specId, manifest.sha),
        });
      }),
    [commitChangesApi, queryClient, source.specId, manifest],
  );
  const [watcher] = useState(() => new ViewportWatcher());
  const preload = useMemo(
    () =>
      new BackgroundPreload({
        unread: (file) => {
          const state = queryClient.getQueryState(
            commitChangesKeys.patch(
              reader.repository,
              reader.readKey,
              reader.sha,
              file.path,
              false,
            ),
          );

          return (
            state === undefined || (state.status === 'pending' && state.fetchStatus === 'idle')
          );
        },
        read: (file) => queryClient.prefetchQuery(patchQueryOptions(reader, file, false)),
      }),
    [queryClient, reader],
  );

  // Work proportional to the list only when the set changes, never per read.
  const wanted = useMemo(
    () =>
      files.filter(
        (file) => expanded.has(file.path) && patchNeed(file, loaded.has(file.path)) === 'batch',
      ),
    [files, expanded, loaded],
  );

  useEffect(() => {
    if (!root) {
      return undefined;
    }

    watcher.connect(root);

    return () => watcher.disconnect();
  }, [watcher, root]);

  useEffect(() => {
    preload.start();

    return () => preload.stop();
  }, [preload]);

  useEffect(() => {
    preload.update(wanted);
  }, [preload, wanted]);

  const request = useCallback(
    (file: CommitChangedFile, full = false) => {
      const need = patchNeed(file, full);
      if (need === 'batch' || need === 'full') {
        void queryClient.prefetchQuery(patchQueryOptions(reader, file, need === 'full'));
      }
    },
    [queryClient, reader],
  );

  return useMemo(() => ({ reader, watcher, request }), [reader, watcher, request]);
}

/**
 * The patch of one expanded card. Mounted with the card's body (a collapsed card has none): it
 * reads once the body comes near the viewport, unless an explicit request or the background
 * preload read it first. `ref` goes on the body element.
 */
export function useFilePatch(hydration: FileHydration, file: CommitChangedFile, loaded: boolean) {
  const need: PatchNeed = patchNeed(file, loaded);
  const [near, setNear] = useState(false);
  const { watcher } = hydration;
  const ref = useCallback(
    (element: Element | null) =>
      element ? watcher.watch(element, () => setNear(true)) : undefined,
    [watcher],
  );
  const query = useQuery({
    ...patchQueryOptions(hydration.reader, file, need === 'full'),
    enabled: near && (need === 'batch' || need === 'full'),
  });

  return { need, query, ref, near };
}
