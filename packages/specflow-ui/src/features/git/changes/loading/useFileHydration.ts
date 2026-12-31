import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ChangedFile, ChangesManifest } from '../api';
import { useAppServices } from '../../../../app/useAppServices';
import {
  commitChangesKeys,
  patchKey,
  patchPath,
  patchQueryOptions,
  patchRevision,
} from '../queries';
import { refOf } from '../../read-model';
import { sourceRevision, type ChangesSource } from '../source';
import { useSameSource } from '../useSameSource';
import { BackgroundPreload } from './backgroundPreload';
import { patchNeed, type PatchNeed } from './patchNeed';
import { HeldPatches } from './heldPatches';
import { createPatchReader, isRefusedList, type PatchReader } from './patchReader';
import { RendererWindow, type RendererGeometry } from './rendererWindow';

export interface FileHydrationInput {
  readonly source: ChangesSource;
  readonly manifest: ChangesManifest;
  /**
   * The cards of the list in display order; the files of a closed group are left out. Keep the
   * array, `expanded` and `loaded` stable between renders that do not change them: a new value is
   * a new set, scanned again from its start by the background preload.
   */
  readonly files: readonly ChangedFile[];
  readonly expanded: ReadonlySet<string>;
  /** Files whose Load diff the owner pressed. */
  readonly loaded: ReadonlySet<string>;
  /** The list's scroll container: the viewport of the "near" priority and of the rendered diffs. */
  readonly root: Element | null;
  /** What an earlier window of this list measured (its tab shown again); read once. */
  readonly geometry?: RendererGeometry | undefined;
  /** A conflict's branches moved: the host reads its comparison again. Called once per source. */
  readonly onMovedBranch?: (() => void) | undefined;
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
 * without a text diff are never read. What the list read stays while it is open. The reads still on
 * their way when the list goes, or shows another source, are cancelled. A file whose read failed is
 * read again by a request, by a refresh and when a list opens, never because its card is mounted again.
 */
export interface FileHydration {
  readonly reader: PatchReader;
  /** Which expanded cards render their diff (near the viewport), with what far ones keep. */
  readonly window: RendererWindow;
  /** Priority 1. `full`: Load diff (the file alone, past the size threshold). */
  readonly request: (file: ChangedFile, full?: boolean) => void;
  /** The list reads this file's patch: it is kept until the list closes. */
  readonly hold: (file: ChangedFile, full: boolean) => void;
  /**
   * The owner asks for a file that changed after the list was read: the list is read again, or a
   * conflict's comparison by the host. When it answers the same, the file alone is read again.
   */
  readonly refresh: (file: ChangedFile) => void;
}

export function useFileHydration(input: FileHydrationInput): FileHydration {
  const { manifest, files, expanded, loaded, root, geometry } = input;
  const source = useSameSource(input.source);
  const { commitChangesApi } = useAppServices();
  const queryClient = useQueryClient();
  const { onMovedBranch } = input;
  const movedBranch = useRef(onMovedBranch);
  useLayoutEffect(() => {
    movedBranch.current = onMovedBranch;
  }, [onMovedBranch]);
  const reader = useMemo(
    () =>
      createPatchReader(commitChangesApi, source, manifest, () => {
        if (source.kind === 'conflict') {
          movedBranch.current?.();

          return;
        }

        void queryClient.invalidateQueries({
          queryKey: commitChangesKeys.manifest(refOf(source), sourceRevision(source)),
        });
      }),
    [commitChangesApi, queryClient, source, manifest],
  );
  useStoppedReads(reader);
  useFailedFilesReadAgain(reader, source);
  const held = useMemo(() => new HeldPatches(queryClient, reader), [queryClient, reader]);
  useEffect(() => () => held.release(), [held]);
  const [rendererWindow] = useState(() => new RendererWindow(geometry));
  const preload = useMemo(
    () =>
      new BackgroundPreload({
        unread: (file) => {
          const state = queryClient.getQueryState(patchKey(reader, file.path, false));

          return (
            state === undefined || (state.status === 'pending' && state.fetchStatus === 'idle')
          );
        },
        read: (file) => {
          held.hold(file, false);

          return queryClient.prefetchQuery(patchQueryOptions(reader, file, false));
        },
      }),
    [queryClient, reader, held],
  );

  // Work proportional to the list only when the set changes, never per read.
  const wanted = useMemo(
    () =>
      files.filter(
        (file) => expanded.has(file.path) && patchNeed(file, loaded.has(file.path)) === 'batch',
      ),
    [files, expanded, loaded],
  );

  // Read before this list opened, or before it was read again: the preload passes them by.
  useEffect(() => {
    for (const file of wanted) {
      if (queryClient.getQueryState(patchKey(reader, file.path, false))) {
        held.hold(file, false);
      }
    }
  }, [queryClient, reader, held, wanted]);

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
    (file: ChangedFile, full = false) => {
      const need = patchNeed(file, full);
      if (need === 'batch' || need === 'full') {
        held.hold(file, need === 'full');
        void queryClient.prefetchQuery(patchQueryOptions(reader, file, need === 'full'));
      }
    },
    [queryClient, reader, held],
  );

  const refresh = useCallback(
    (file: ChangedFile) => {
      if (source.kind === 'conflict') {
        movedBranch.current?.();
        // The comparison may answer the same: then only this file is read again.
        request(file);

        return;
      }

      const queryKey = commitChangesKeys.manifest(refOf(source), sourceRevision(source));
      const before = queryClient.getQueryData(queryKey);
      void queryClient.invalidateQueries({ queryKey }).then(() => {
        // The same list is no new one to try its failed files again: then this file is read again.
        if (queryClient.getQueryData(queryKey) === before) {
          readFailedAgain(queryClient, reader, source, file.path);
        }
      });
    },
    [queryClient, source, reader, request],
  );

  return useMemo(
    () => ({
      reader,
      window: rendererWindow,
      request,
      refresh,
      hold: (file: ChangedFile, full: boolean) => held.hold(file, full),
    }),
    [reader, rendererWindow, request, refresh, held],
  );
}

/**
 * The patch of one expanded card. Mounted with the card's body (a collapsed card has none): it
 * reads once the body first comes near the viewport, unless an explicit request or the background
 * preload read it first. `near`: the body is within the list's window of rendered diffs now (it
 * turns false again once the body went far); the patch stays in its query either way. `ref` goes
 * on the body element.
 */
export function useFilePatch(hydration: FileHydration, file: ChangedFile, loaded: boolean) {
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
  const reads = reached && (need === 'batch' || need === 'full');
  const query = useQuery({
    ...patchQueryOptions(hydration.reader, file, need === 'full'),
    // A card that scrolls back shows the failure it had: only an explicit read tries again.
    enabled: ({ state }) => reads && state.status !== 'error',
  });
  useEffect(() => {
    if (reads) {
      hydration.hold(file, need === 'full');
    }
  }, [hydration, file, reads, need]);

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

        reader.stop(
          (path, full) =>
            (queryClient
              .getQueryCache()
              .find({ queryKey: patchKey(reader, path, full), exact: true })
              ?.getObserversCount() ?? 0) > 0,
          // The query first: it goes back to unread, and keeps no failure.
          (path, full) =>
            void queryClient.cancelQueries({ queryKey: patchKey(reader, path, full), exact: true }),
        );
      });
    };
  }, [reader, queryClient]);
}

/**
 * A list that opens, or is read again, tries the files it could not read before: a failure, and an
 * uncommitted file that is back to the content it had. Not what was refused because the whole list
 * is out of date ({@link isRefusedList}), which only another list answers.
 */
function useFailedFilesReadAgain(reader: PatchReader, source: ChangesSource): void {
  const queryClient = useQueryClient();
  useEffect(() => readFailedAgain(queryClient, reader, source), [queryClient, reader, source]);
}

/** `path`: only this file; else every one of the list. */
function readFailedAgain(
  queryClient: QueryClient,
  reader: PatchReader,
  source: ChangesSource,
  path?: string,
): void {
  void queryClient.resetQueries({
    queryKey: commitChangesKeys.patches(reader.repository, reader.readKey),
    predicate: ({ queryKey, state }) =>
      state.status === 'error' &&
      !isRefusedList(state.error) &&
      patchRevision(queryKey).startsWith(sourceRevision(source)) &&
      (path === undefined || patchPath(queryKey) === path),
  });
}
