import { useState, useSyncExternalStore, type ReactNode } from 'react';
import type { CommitChanges } from '@nevo/specflow-contracts/documents';
import {
  AppContent,
  cn,
  useAppContentScrollOwner,
  useSecondaryPresentation,
  useWorkspaceCapabilities,
  useWorkspaceLayout,
  useWorkspaceScrollMemory,
} from '@nevo/ui';
import { IdentityFacts } from './identity/IdentityFacts';
import type { ChangesIdentity } from './identity/identity';
import { LoadedList } from './list/LoadedList';
import { LoadingList } from './list/LoadingList';
import { useCommitManifest } from './queries';
import type { ChangesSource } from './source';
import { CommitState, commitStateOf } from './states/CommitState';
import { ChangesHead } from './toolbar/ChangesHead';
import type { ChangesChrome } from './toolbar/stackedChrome';
import { CHANGES_TOOLBAR_HEIGHT_CLASS } from './toolbar/toolbarFrame';
import {
  updateChangesViewerPreferences,
  useChangesViewerPreferences,
} from './toolbar/viewerPreferences';
import { useElementSize } from './useElementSize';
import { CODE_LINE_HEIGHT, type ViewerFrame } from './viewerFrame';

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
  /**
   * The screen's header and floating row on a stacked layout (`changesStack`): the files pill and
   * the diff actions are shown there instead of a toolbar in the list.
   */
  readonly chrome?: ChangesChrome | undefined;
}

const COARSE_POINTER = '(pointer: coarse)';

function subscribeCoarsePointer(onChange: () => void): () => void {
  if (typeof matchMedia !== 'function') {
    return () => undefined;
  }

  const query = matchMedia(COARSE_POINTER);
  query.addEventListener('change', onChange);

  return () => query.removeEventListener('change', onChange);
}

function coarsePointer(): boolean {
  return typeof matchMedia === 'function' && matchMedia(COARSE_POINTER).matches;
}

/** A touch-first pointer, followed as it changes (a tablet's keyboard attached or removed). */
function useCoarsePointer(): boolean {
  return useSyncExternalStore(subscribeCoarsePointer, coarsePointer, () => false);
}

const NOTHING_COVERED = () => 0;

/**
 * The Changes viewer (docs/product/specflow/ui/changes-viewer.md): the commit's identity, its
 * controls and the scrolling list of collapsible file diffs, then the SpecFlow records group. In a
 * pane the controls are one sticky toolbar; on a phone they are in the screen's header and
 * floating navigation row. It takes a source and the host's identity of it and reads only the
 * source's manifest and patches; it adapts to its own width.
 */
export function ChangesViewer({
  source,
  identity,
  onOpenCurrentVersion,
  initialPath,
  openKey,
  chrome,
}: ChangesViewerProps) {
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
  const split = layout.mode === 'split';
  useSecondaryPresentation({ primaryHidden: split && fullWidth });
  const manifest = useCommitManifest(source);
  // Where the viewer scrolls itself, the workspace remembers it (a tab shown again, Back from a
  // file). The list's height is known once the manifest answers and the viewer's width is measured
  // (the layout its diffs' heights were kept in): every card is laid out from then (a skeleton
  // sized as its diff), and `ScrollAnchoring` keeps the reader in place as cards fill.
  useWorkspaceScrollMemory(owner ? null : viewer, 'changes', {
    ready: ownSize.width > 0 && (manifest.data !== undefined || manifest.isError),
  });

  const width = size.width;
  const narrow = width > 0 && width < WIDE_FROM;
  const splitOffered = width >= SPLIT_FROM;
  const wrap = supportsSplit ? preferences.wrapWide : preferences.wrapNarrow;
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
    toolbar: {
      splitOffered,
      split: preferences.split,
      onSplit: () => updateChangesViewerPreferences({ split: !preferences.split }),
      wrap,
      onWrap: () =>
        updateChangesViewerPreferences(supportsSplit ? { wrapWide: !wrap } : { wrapNarrow: !wrap }),
      fullWidthOffered: split,
      fullWidth,
      onFullWidth: () => setFullWidth((current) => !current),
    },
  };

  const facts = (totals?: CommitChanges['totals'], loading = false) => (
    <IdentityFacts
      source={source}
      identity={identity}
      totals={totals}
      loading={loading}
      oneLine={narrow}
    />
  );

  let content: ReactNode;
  if (manifest.isError) {
    content = (
      <>
        <ChangesHead facts={facts()} />
        <CommitState
          kind={commitStateOf(manifest.error)}
          source={source}
          error={manifest.error}
          onRetry={() => void manifest.refetch()}
        />
      </>
    );
  } else if (!manifest.data) {
    content = <LoadingList frame={frame} facts={facts(undefined, true)} />;
  } else if (manifest.data.files.length === 0) {
    content = (
      <>
        <ChangesHead facts={facts()} />
        <CommitState kind="empty" source={source} onRetry={() => undefined} />
      </>
    );
  } else {
    content = (
      <LoadedList
        source={source}
        manifest={manifest.data}
        frame={frame}
        facts={facts(manifest.data.totals)}
        mode={splitOffered && preferences.split ? 'split' : 'unified'}
        wrap={wrap}
        onOpenCurrentVersion={onOpenCurrentVersion}
        initialPath={initialPath}
        openKey={openKey}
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
