import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CommitChangedFile } from '@nevo/specflow-contracts/documents';
import type { ChangesManifest } from '../api';
import { useAppServices } from '../../../../app/useAppServices';
import { commitChangesKeys, patchQueryOptions } from '../queries';
import { sourceKey, sourceRevision, type ChangesSource } from '../source';
import { BackgroundPreload } from './backgroundPreload';
import { patchNeed, type PatchNeed } from './patchNeed';
import { createPatchReader, type PatchReader } from './patchReader';
import { RendererWindow, type RendererGeometry } from './rendererWindow';

export interface FileHydrationInput {
  readonly source: ChangesSource;
  readonly manifest: ChangesManifest;
  /**
   * The cards of the list in display order; the files of a closed group are left out. Keep the
   * array, `expanded` and `loaded` stable between renders that do not change them: a new value is
   * a new set, scanned again from its start by the background preload.
   */
  readonly files: readonly CommitChangedFile[];
  readonly expanded: ReadonlySet<string>;
  /** Files whose Load diff the owner pressed. */
  readonly loaded: ReadonlySet<string>;
  /** The list's scroll container: the viewport of the "near" priority and of the rendered diffs. */
  readonly root: Element | null;
  /** What an earlier window of this list measured (its tab shown again); read once. */
  readonly geometry?: RendererGeometry | undefined;
}

/**
 * How a list reads its files' patches, in three priorities:
 * 1. `request`: an explicit ask (expand, Jump to file, Load diff, Retry) reads at once;
 * 2. an expanded card within one viewport above or below the viewport reads when it gets there
 *    ({@link useFilePatch});
 * 3. the remaining expanded cards are preloaded in the background, in list order.
 *
 * Reads within 20 ms join one request of up to 15 files; a file is read once whoever asks (its
 * query). Collapsed cards, the files of a closed group, large files before Load diff and files
 * without a text diff are never read. The reads still on their way when the list goes, or shows
 * another source, are cancelled.
 */
export interface FileHydration {
  readonly reader: PatchReader;
  /** Which expanded cards render their diff (near the viewport), with what far ones keep. */
  readonly window: RendererWindow;
  /** Priority 1. `full`: Load diff (the file alone, past the size threshold). */
  readonly request: (file: CommitChangedFile, full?: boolean) => void;
}

export function useFileHydration(input: FileHydrationInput): FileHydration {
  const { manifest, files, expanded, loaded, root, geometry } = input;
  const source = useSameSource(input.source);
  const { commitChangesApi } = useAppServices();
  const queryClient = useQueryClient();
  const reader = useMemo(
    () =>
      createPatchReader(commitChangesApi, source, manifest, () => {
        void queryClient.invalidateQueries({
          queryKey: commitChangesKeys.manifest(source.specId, sourceRevision(source)),
        });
      }),
    [commitChangesApi, queryClient, source, manifest],
  );
  useStoppedReads(reader);
  const [rendererWindow] = useState(() => new RendererWindow(geometry));
  const preload = useMemo(
    () =>
      new BackgroundPreload({
        unread: (file) => {
          const state = queryClient.getQueryState(
            commitChangesKeys.patch(
              reader.repository,
              reader.readKey,
              reader.revision,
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

    rendererWindow.connect(root);

    return () => rendererWindow.disconnect();
  }, [rendererWindow, root]);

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

  return useMemo(
    () => ({ reader, window: rendererWindow, request }),
    [reader, rendererWindow, request],
  );
}

/**
 * The patch of one expanded card. Mounted with the card's body (a collapsed card has none): it
 * reads once the body first comes near the viewport, unless an explicit request or the background
 * preload read it first. `near`: the body is within the list's window of rendered diffs now (it
 * turns false again once the body went far); the patch stays in its query either way. `ref` goes
 * on the body element.
 */
export function useFilePatch(hydration: FileHydration, file: CommitChangedFile, loaded: boolean) {
  const need: PatchNeed = patchNeed(file, loaded);
  const [near, setNear] = useState(false);
  const [reached, setReached] = useState(false);
  const { window: rendererWindow } = hydration;
  const ref = useCallback(
    (element: Element | null) =>
      element
        ? rendererWindow.watch(element, (rendered) => {
            setNear(rendered);
            if (rendered) {
              setReached(true);
            }
          })
        : undefined,
    [rendererWindow],
  );
  const query = useQuery({
    ...patchQueryOptions(hydration.reader, file, need === 'full'),
    enabled: reached && (need === 'batch' || need === 'full'),
  });

  return { need, query, ref, near };
}

/**
 * Cancels the reads of a reader whose list is gone (another source or manifest, the viewer closed),
 * but not of a file that another list waits for: both read it with one query.
 */
function useStoppedReads(reader: PatchReader): void {
  const queryClient = useQueryClient();
  const shown = useRef<PatchReader | undefined>(undefined);
  useEffect(() => {
    shown.current = reader;

    return () => {
      shown.current = undefined;
      // Once the cards have let go of their queries too; not when the same list is mounted again.
      queueMicrotask(() => {
        if (shown.current === reader) {
          return;
        }

        const keyOf = (path: string, full: boolean) =>
          commitChangesKeys.patch(reader.repository, reader.readKey, reader.revision, path, full);
        reader.stop(
          (path, full) =>
            (queryClient
              .getQueryCache()
              .find({ queryKey: keyOf(path, full), exact: true })
              ?.getObserversCount() ?? 0) > 0,
          // The query first: it goes back to unread, and keeps no failure.
          (path, full) =>
            void queryClient.cancelQueries({ queryKey: keyOf(path, full), exact: true }),
        );
      });
    };
  }, [reader, queryClient]);
}

/** The first of equal sources a host passes: a new object naming the same changes keeps the reader. */
function useSameSource(source: ChangesSource): ChangesSource {
  const [held, setHeld] = useState(source);
  const same = held.specId === source.specId && sourceKey(held) === sourceKey(source);
  if (!same) {
    setHeld(source);
  }

  return same ? held : source;
}
