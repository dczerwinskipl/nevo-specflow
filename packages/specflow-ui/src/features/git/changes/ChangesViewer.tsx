import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AppContent,
  cn,
  useAppContentScrollOwner,
  useSecondaryPresentation,
  useWorkspaceCapabilities,
  useWorkspaceLayout,
  useWorkspaceScrollMemory,
} from '@nevo/ui';
import { useCoarsePointer } from '../../../shared/pointer/useCoarsePointer';
import { filteredManifest, namedFile, type ChangedFile, type ChangesManifest } from './api';
import { IdentityFacts } from './identity/IdentityFacts';
import type { ChangesIdentity } from './identity/identity';
import { LoadedList } from './list/LoadedList';
import { LoadingList } from './list/LoadingList';
import { useChangesManifest } from './queries';
import { isOfMerge, sourceKey, type ChangesSource } from './source';
import { CommitState, commitStateOf } from './states/CommitState';
import { ChangesHead } from './toolbar/ChangesHead';
import type { ChangesFreshness } from './toolbar/Freshness';
import type { ChangesChrome } from './toolbar/stackedChrome';
import { CHANGES_TOOLBAR_HEIGHT_CLASS } from './toolbar/toolbarFrame';
import {
  updateChangesViewerPreferences,
  useChangesViewerPreferences,
} from './toolbar/viewerPreferences';
import { useElementSize } from './useElementSize';
import { useSameSource } from './useSameSource';
import { CODE_LINE_HEIGHT, type FileFooter, type ViewerFrame } from './viewerFrame';

/** Viewer widths (changes-viewer.md, "Diff presentation"): Split is offered from 1 100 px, one-line headers from 640 px. */
const SPLIT_FROM = 1100;
const WIDE_FROM = 640;

export interface ChangesViewerProps {
  readonly source: ChangesSource;
  /** What the host knows about the commit: the viewer reads nothing of the workflow. */
  readonly identity: ChangesIdentity;
  /**
   * The host can open a file's current version (a Session's file viewer): offered in each file's
   * ⋯ menu, except for a deleted file.
   */
  readonly onOpenCurrentVersion?: ((path: string) => void) | undefined;
  /**
   * Opens the viewer at this file once its manifest is read, as Jump to file does (changes-viewer.md,
   * "Where the viewer opens"): its card expanded and read first, its header under the toolbar with
   * focus. A path the commit does not change is ignored: the viewer opens at its top.
   */
  readonly initialPath?: string | undefined;
  /**
   * The open `initialPath` belongs to (a stack entry's params): the viewer goes to the file once per
   * open, not again when the same entry mounts again (its tab shown again, Back to it) or its
   * manifest is read again. Without it, once per mount.
   */
  readonly openKey?: object | undefined;
  /** The list the file was chosen from stays beside the viewer: the focus stays there too. */
  readonly keepsFocus?: boolean | undefined;
  /**
   * The screen's header and floating row on a stacked layout (`changesStack`): the files pill and
   * the diff actions are shown there instead of a toolbar in the list.
   */
  readonly chrome?: ChangesChrome | undefined;
  /**
   * The host is a page whose pane header names what is open (`useChangesTitle`): the toolbar leaves
   * the title out. A phone's header has the controls, so there the list names it as everywhere.
   */
  readonly namedByHost?: boolean | undefined;
  /** The branches of a `conflict` source moved, or the owner asks again: read the comparison again. */
  readonly onMovedBranch?: (() => void) | undefined;
  /** What the host has to do with each file once it was read. */
  readonly fileFooter?: FileFooter | undefined;
}

const NOTHING_COVERED = () => 0;

/**
 * The files of the source the viewer shows. A merge has all files of the host's list, also the ones it
 * left as they were, without counts while they hold both versions: to Git these are added lines,
 * which are not the reader's.
 */
function shownManifest(
  manifest: ChangesManifest,
  source: ChangesSource,
  conflict: { readonly withMarkers: string | undefined } | undefined,
): ChangesManifest {
  if (source.kind === 'conflict') {
    return manifest;
  }

  if (!isOfMerge(source)) {
    return filteredManifest(manifest, source.paths);
  }

  const listed = new Map(manifest.files.map((file) => [file.path, file]));
  const withMarkers = new Set(conflict && (conflict.withMarkers?.split('\n') ?? source.paths));
  const files = source.paths.map((path): ChangedFile => {
    const file = listed.get(path);
    if (!file) {
      return { ...namedFile(path), unchanged: true };
    }

    // One the same as in the last commit keeps its zero lines: there is no patch to read.
    return withMarkers.has(path) && file.additions + file.deletions > 0
      ? { ...file, uncounted: true }
      : file;
  });
  const counted = files.filter(({ uncounted }) => !uncounted);

  return {
    ...manifest,
    totals: {
      files: files.length,
      additions: counted.reduce((sum, { additions }) => sum + additions, 0),
      deletions: counted.reduce((sum, { deletions }) => sum + deletions, 0),
    },
    files,
  };
}

/**
 * The Changes viewer (docs/product/specflow/ui/changes-viewer.md): the commit's identity, its
 * controls and the scrolling list of collapsible file diffs, then the SpecFlow records group. In a
 * pane the controls are one sticky toolbar; on a phone they are in the screen's header and
 * floating navigation row. It takes a source and the host's identity of it and reads only the
 * source's manifest and patches; it adapts to its own width.
 */
export function ChangesViewer({
  source: givenSource,
  identity,
  onOpenCurrentVersion,
  initialPath,
  openKey,
  keepsFocus = false,
  chrome,
  namedByHost = false,
  onMovedBranch,
  fileFooter,
}: ChangesViewerProps) {
  const source = useSameSource(givenSource);
  const [viewer, setViewer] = useState<HTMLDivElement | null>(null);
  // A stacked workspace scrolls its whole page (its header collapses into the floating navigation
  // row): there the viewer is part of that page. Elsewhere it fills its pane and scrolls itself.
  const owner = useAppContentScrollOwner();
  const scroller = owner ? owner.element : viewer;
  // The floating row renders the chrome's element only where a stacked layout's page scrolls.
  const stacked = owner && chrome?.floating ? chrome : null;
  const ownSize = useElementSize(viewer);
  const pageSize = useElementSize(owner ? owner.element : null);
  const size = { width: ownSize.width, height: owner ? pageSize.height : ownSize.height };
  const layout = useWorkspaceLayout();
  const { supportsSplit } = useWorkspaceCapabilities();
  const preferences = useChangesViewerPreferences();
  const coarse = useCoarsePointer();
  // Full width belongs to the shown viewer: leaving it (another tab, Back, Close) restores the split.
  const [fullWidth, setFullWidth] = useState(false);
  const beside = layout.mode === 'split';
  useSecondaryPresentation({ primaryHidden: beside && fullWidth });
  const manifest = useChangesManifest(source);
  const isConflict = identity.kind === 'conflict';
  // One value while the host passes equal lists: the diffs are read for one manifest.
  const withMarkers = isConflict ? identity.withMarkers?.join('\n') : undefined;
  const list = useMemo(
    () =>
      manifest.data
        ? shownManifest(manifest.data, source, isConflict ? { withMarkers } : undefined)
        : undefined,
    [manifest.data, source, isConflict, withMarkers],
  );
  // Another source in the same viewer starts at its top; the page around a phone's list is the host's.
  const key = sourceKey(source);
  const shownKey = useRef(key);
  useLayoutEffect(() => {
    if (shownKey.current !== key) {
      shownKey.current = key;
      if (viewer) {
        viewer.scrollTop = 0;
      }
    }
  }, [viewer, key]);
  // Where the viewer scrolls itself, the workspace remembers it (a tab shown again, Back from a
  // file). The list's height is known once the manifest answers and the viewer's width is measured
  // (the layout its diffs' heights were kept in): every card is laid out from then (a skeleton
  // sized as its diff), and `ScrollAnchoring` keeps the reader in place as cards fill.
  useWorkspaceScrollMemory(owner ? null : viewer, 'changes', {
    ready: ownSize.width > 0 && (manifest.data !== undefined || manifest.isError),
  });

  const width = size.width;
  const narrow = width > 0 && width < WIDE_FROM;
  // Two versions stand one after the other in their file: there is no side beside a side.
  const isAnyCounted = !isConflict || list?.files.some(({ uncounted }) => !uncounted) === true;
  const splitOffered = width >= SPLIT_FROM && isAnyCounted;
  const split = preferences.split ?? false;
  const wrap = supportsSplit ? preferences.wrapWide : preferences.wrapNarrow;
  const readAt = manifest.data?.readAt;
  // The files of a merge that waits are read again by the page, which follows that merge.
  const freshness: ChangesFreshness | undefined =
    readAt && identity.kind !== 'conflict'
      ? {
          readAt,
          refreshing: manifest.isFetching,
          failed: manifest.isError,
          onRefresh: () => void manifest.refetch(),
        }
      : undefined;
  const frame: ViewerFrame = {
    viewer,
    scroller,
    covered: owner ? owner.coveredTop : NOTHING_COVERED,
    width,
    viewportLines: Math.max(1, Math.floor((size.height || 800) / CODE_LINE_HEIGHT)),
    narrow,
    sheet: narrow || coarse,
    stacked,
    identity,
    source,
    showSha: chrome?.headerWithoutCommit ?? false,
    namedByHost,
    freshness,
    toolbar: {
      splitOffered,
      split,
      onSplit: () => updateChangesViewerPreferences({ split: !split }),
      wrap,
      onWrap: () =>
        updateChangesViewerPreferences(supportsSplit ? { wrapWide: !wrap } : { wrapNarrow: !wrap }),
      fullWidthOffered: beside,
      fullWidth,
      onFullWidth: () => setFullWidth((current) => !current),
    },
  };

  const facts = (totals?: ChangesManifest['totals'], loading = false) => (
    <IdentityFacts
      source={source}
      identity={identity}
      totals={totals}
      freshness={totals ? freshness : undefined}
      loading={loading}
      oneLine={narrow}
    />
  );

  const denied = manifest.isError && commitStateOf(manifest.error) === 'denied';
  // In a pane whose header names what is open, a state has nothing to repeat.
  const stateHead = namedByHost && !stacked ? null : <ChangesHead facts={facts()} />;
  let content: ReactNode;
  // Uncommitted files that could not be read again stay, with when they were read.
  if (manifest.isError && (!readAt || denied)) {
    content = (
      <>
        {stateHead}
        <CommitState
          kind={commitStateOf(manifest.error)}
          source={source}
          error={manifest.error}
          onRetry={() => void manifest.refetch()}
        />
      </>
    );
  } else if (!list) {
    content = <LoadingList frame={frame} facts={facts(undefined, true)} />;
  } else if (list.files.length === 0) {
    content = (
      <>
        {stateHead}
        <CommitState kind="empty" source={source} onRetry={() => undefined} />
      </>
    );
  } else {
    content = (
      <LoadedList
        key={key}
        source={source}
        manifest={list}
        isReading={manifest.isFetching}
        frame={frame}
        facts={facts(list.totals)}
        mode={splitOffered && split ? 'split' : 'unified'}
        wrap={wrap}
        onOpenCurrentVersion={onOpenCurrentVersion}
        initialPath={initialPath}
        openKey={openKey}
        keepsFocus={keepsFocus}
        conflictWith={identity.kind === 'conflict' ? identity.target : undefined}
        onMovedBranch={onMovedBranch}
        fileFooter={fileFooter}
      />
    );
  }

  return (
    <AppContent className="flex h-full w-full min-w-0 flex-col">
      <div
        ref={setViewer}
        className={cn(
          'relative w-full min-w-0',
          // Its own scroll only where no ancestor owns one: a stacked layout's page scrolls the
          // viewer with its header.
          !owner && 'h-full min-h-0 overflow-y-auto',
          CHANGES_TOOLBAR_HEIGHT_CLASS,
        )}
        data-changes-viewer={narrow ? 'narrow' : splitOffered ? 'split-offered' : 'wide'}
      >
        {content}
      </div>
    </AppContent>
  );
}
