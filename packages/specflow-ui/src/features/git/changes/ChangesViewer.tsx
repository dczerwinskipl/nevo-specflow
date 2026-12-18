import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import type { CommitChanges, CommitChangedFile } from '@nevo/specflow-contracts/documents';
import {
  AppContent,
  Skeleton,
  Typography,
  cn,
  useAppContentScrollOwner,
  useSecondaryPresentation,
  useWorkspaceCapabilities,
  useWorkspaceLayout,
  useWorkspaceScrollMemory,
} from '@nevo/ui';
import { OperationalGroupHeader } from '../../../shared/operational-list';
import { IdentityFacts } from './identity/IdentityFacts';
import type { ChangesIdentity } from './identity/identity';
import { FilesPill, JumpToFile, JumpToFileSheet, type JumpFiles } from './jump-to-file/JumpToFile';
import { diffLayout } from './loading/rendererWindow';
import { useScrollAnchoring } from './loading/scrollAnchoring';
import { SKELETON_BAR } from './loading/skeleton';
import { useFileHydration } from './loading/useFileHydration';
import type { DiffPresentation } from './list/FileBody';
import { FileMenuProvider } from './list/FileMenu';
import { PathFitProvider, usePathFit } from './list/pathFit';
import { useProgressiveBodies, useProgressiveCount } from './list/progressiveMount';
import { CHANGES_FILE_TOGGLE_SELECTOR, FileSection } from './list/FileSection';
import { changesListModel, initialExpanded, type ChangesListModel } from './list/listModel';
import type { ChangesManifest } from './api';
import { useCommitManifest } from './queries';
import { sourceKey, type ChangesSource } from './source';
import { CommitState, commitStateOf } from './states/CommitState';
import { useChangesTabState, type ChangesTabState } from './state/changesTabState';
import {
  ChangesHead,
  ChangesToolbar,
  ChangesToolbarActions,
  type ChangesToolbarActionsProps,
} from './toolbar/ChangesHead';
import { StackedControls, type ChangesChrome } from './toolbar/stackedChrome';
import { CHANGES_TOOLBAR_HEIGHT_CLASS, listTop } from './toolbar/toolbarFrame';
import {
  updateChangesViewerPreferences,
  useChangesViewerPreferences,
} from './toolbar/viewerPreferences';
import { useElementSize } from './useElementSize';

/** Viewer widths (changes-viewer.md, "Diff presentation"): Split is offered from 1 100 px, one-line headers from 640 px. */
const SPLIT_FROM = 1100;
const WIDE_FROM = 640;
/** One code line (`text-code-md`'s line height, 1.25rem), in px. */
const CODE_LINE_HEIGHT = 20;
/** How long a jumped-to header shows the selected-row surface, in ms. */
const JUMP_HIGHLIGHT_MS = 900;

const NO_FILES: ReadonlySet<string> = new Set();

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

/**
 * The viewer's element, the element that scrolls it (itself, or a stacked layout's page) and how
 * much of the scroller's top the page's floating navigation row covers.
 */
interface ScrollFrame {
  readonly viewer: HTMLElement | null;
  readonly scroller: HTMLElement | null;
  readonly covered: () => number;
}

interface ViewerFrame extends ScrollFrame {
  readonly width: number;
  readonly viewportLines: number;
  readonly narrow: boolean;
  readonly sheet: boolean;
  /**
   * A stacked layout's header and floating row hold the controls; `null` in a pane, where the
   * list has its sticky toolbar and sticky file headers.
   */
  readonly stacked: ChangesChrome | null;
  readonly toolbar: Omit<ChangesToolbarActionsProps, 'anyExpanded' | 'onToggleAll'>;
  /** The host's identity of what is shown and its source: the pane's toolbar names them. */
  readonly identity: ChangesIdentity;
  readonly source: ChangesSource;
  /** The pane's header names only the screen (no tab names the commit): the toolbar shows the sha. */
  readonly showSha: boolean;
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

/**
 * The viewer's controls where its layout shows them: in a pane one compact sticky toolbar row
 * (the attempt, the files pill, the counts, the diff actions, ⋯); on a phone the files pill and the
 * actions in the screen's header (or, under a tab strip, the row right under it) and in the
 * floating row, and the identity as the list's start.
 */
function ViewerHead({
  frame,
  facts,
  totals,
  jump,
  pill,
  actions,
}: {
  readonly frame: ViewerFrame;
  /** The identity in a row of its own: a phone's. */
  readonly facts: ReactNode;
  /** `undefined` while the manifest loads. */
  readonly totals: CommitChanges['totals'] | undefined;
  /** The pane's files pill with its picker. */
  readonly jump: ReactNode;
  /** A phone's files pill. */
  readonly pill: ReactNode;
  readonly actions: ChangesToolbarActionsProps;
}) {
  if (frame.stacked) {
    return (
      <>
        <StackedControls
          chrome={frame.stacked}
          pill={pill}
          actions={<ChangesToolbarActions {...actions} />}
        />
        <ChangesHead facts={facts} />
      </>
    );
  }

  return (
    <ChangesToolbar
      identity={frame.identity}
      source={frame.source}
      showSha={frame.showSha}
      totals={totals}
      jump={jump}
      actions={actions}
      width={frame.width}
    />
  );
}

/** One placeholder of a file header's skeleton, in the viewer's skeleton fill. */
function HeaderBar({ className, ...props }: ComponentProps<typeof Skeleton>) {
  return <Skeleton className={cn(SKELETON_BAR, className)} {...props} />;
}

/**
 * A file header while the manifest is read: the real header's row (its height, inset and border)
 * with a placeholder in each of its columns: chevron, status letter, the folder and the name (two
 * lines under 640 px), the counts, Copy path (from 640 px) and ⋯.
 */
function HeaderSkeleton({ index, narrow }: { readonly index: number; readonly narrow: boolean }) {
  const folder = `${35 + ((index * 23) % 30)}%`;
  const name = `${18 + ((index * 17) % 20)}%`;

  return (
    <div
      className={cn(
        '-mt-px flex min-w-0 items-center gap-2 border-y border-border-subtle bg-workspace-material pr-1.5 pl-3',
        narrow ? 'h-12' : 'h-10',
      )}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2 px-1">
        <span className="flex size-4 shrink-0 items-center justify-center">
          <HeaderBar className="size-3" />
        </span>
        <HeaderBar className="h-3 w-[1ch] shrink-0 font-mono text-body-sm" />
        {narrow ? (
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="flex h-4 items-center">
              <HeaderBar className="h-2.5" style={{ width: folder }} />
            </span>
            <span className="flex h-5 items-center">
              <HeaderBar className="h-3" style={{ width: name }} />
            </span>
          </span>
        ) : (
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            <HeaderBar className="h-2.5" style={{ width: folder }} />
            <HeaderBar className="h-3" style={{ width: name }} />
          </span>
        )}
      </span>
      <HeaderBar className="h-3 w-10 shrink-0" />
      <span className="flex shrink-0 items-center">
        {narrow ? null : (
          <span className="flex size-8 items-center justify-center">
            <HeaderBar className="size-4" />
          </span>
        )}
        <span className="flex size-8 items-center justify-center">
          <HeaderBar className="h-1.5 w-4" />
        </span>
      </span>
    </div>
  );
}

/**
 * The manifest is on its way: the controls are real but Jump to file (the files pill) and
 * Collapse all are disabled; five file headers' skeletons.
 */
function LoadingList({ frame, facts }: { readonly frame: ViewerFrame; readonly facts: ReactNode }) {
  return (
    <>
      <ViewerHead
        frame={frame}
        facts={facts}
        totals={undefined}
        jump={
          <JumpToFile
            files={undefined}
            currentFile={() => undefined}
            sheet={frame.sheet}
            viewerWidth={frame.width}
            onChoose={() => undefined}
          />
        }
        pill={<FilesPill fileCount={undefined} expanded={false} onOpen={() => undefined} />}
        actions={{ ...frame.toolbar, anyExpanded: true, onToggleAll: undefined }}
      />
      <div aria-hidden="true" data-changes-loading="">
        {Array.from({ length: 5 }, (_, index) => (
          <HeaderSkeleton key={index} index={index} narrow={frame.narrow} />
        ))}
      </div>
    </>
  );
}

/** Cards mounted at once, then per idle moment; diff bodies released at once, then per idle moment. */
const FIRST_CARDS = 100;
const MORE_CARDS = 60;
const FIRST_BODIES = 50;
const MORE_BODIES = 20;

function toggled(set: ReadonlySet<string>, paths: readonly string[], on: boolean): Set<string> {
  const next = new Set(set);
  for (const path of paths) {
    if (on) {
      next.add(path);
    } else {
      next.delete(path);
    }
  }

  return next;
}

/** The card whose header is at the top of the list (under the toolbar or the floating row). */
function cardAtTop({ viewer, scroller, covered }: ScrollFrame): string | undefined {
  if (!viewer || !scroller) {
    return undefined;
  }

  const top = listTop(viewer, scroller, covered()) + 1;
  let found: string | undefined;
  for (const card of viewer.querySelectorAll<HTMLElement>('[data-changes-card]')) {
    if (card.getBoundingClientRect().top > top) {
      break;
    }

    found = card.dataset.changesCard;
  }

  return found ?? viewer.querySelector<HTMLElement>('[data-changes-card]')?.dataset.changesCard;
}

/**
 * Scrolls a card's header right under the toolbar (on a phone: under the floating navigation row,
 * wholly visible) and gives it focus, with the selected-row surface for a moment (Jump to file,
 * Alt+↓/↑). The focus ring follows keyboard use only (`:focus-visible`).
 */
function revealCard({ viewer, scroller, covered }: ScrollFrame, path: string) {
  requestAnimationFrame(() => {
    const card = viewer?.querySelector<HTMLElement>(`[data-changes-card="${CSS.escape(path)}"]`);
    if (!viewer || !scroller || !card) {
      return;
    }

    // One pixel past the line: the card's top border (shared with the card above) goes under it.
    scroller.scrollTop +=
      card.getBoundingClientRect().top - listTop(viewer, scroller, covered()) + 1;
    const header = card.querySelector<HTMLElement>('[data-changes-file-header]');
    card.querySelector<HTMLElement>(CHANGES_FILE_TOGGLE_SELECTOR)?.focus({ preventScroll: true });
    header?.setAttribute('data-jumped', '');
    window.setTimeout(() => header?.removeAttribute('data-jumped'), JUMP_HIGHLIGHT_MS);
  });
}

/**
 * The opens whose initial file was shown (`ChangesViewerProps.openKey`). Weak: an open is
 * forgotten with its stack entry.
 */
const shownOpens = new WeakSet<object>();

function LoadedList({
  source,
  manifest,
  frame,
  facts,
  mode,
  wrap,
  onOpenCurrentVersion,
  initialPath,
  openKey,
}: {
  readonly source: ChangesSource;
  readonly manifest: ChangesManifest;
  readonly frame: ViewerFrame;
  readonly facts: ReactNode;
  readonly mode: DiffPresentation['mode'];
  readonly wrap: boolean;
  readonly onOpenCurrentVersion?: ((path: string) => void) | undefined;
  readonly initialPath?: string | undefined;
  readonly openKey?: object | undefined;
}) {
  const { t } = useTranslation();
  const { viewer, scroller, covered } = frame;
  const scrollFrame = useMemo(() => ({ viewer, scroller, covered }), [viewer, scroller, covered]);
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const model: ChangesListModel = useMemo(() => changesListModel(manifest.files), [manifest]);
  const initial = useMemo(() => initialExpanded(model), [model]);
  const [tab, updateTab] = useChangesTabState(sourceKey(source));
  const expanded = tab.expanded ?? initial;
  const recordsOpen = tab.recordsOpen ?? model.onlyRecords;
  const loaded = tab.loaded ?? NO_FILES;
  const files = useMemo(
    () => (recordsOpen ? [...model.code, ...model.records] : model.code),
    [model, recordsOpen],
  );
  const hydration = useFileHydration({
    source,
    manifest,
    files,
    expanded,
    loaded,
    root: scroller,
    geometry: tab.geometry,
  });
  // The window's measurements stay with the tab: shown again, its placeholders keep their heights
  // before the workspace puts the scroll offset back.
  useEffect(() => {
    const { geometry } = hydration.window;
    updateTab((current) => (current.geometry === geometry ? current : { ...current, geometry }));
  }, [hydration.window, updateTab]);
  // Cards above the list's top (under the toolbar or the floating row) keep what is read in place.
  const coveredTop = useCallback(
    () =>
      viewer && scroller
        ? listTop(viewer, scroller, covered()) - scroller.getBoundingClientRect().top
        : 0,
    [viewer, scroller, covered],
  );
  // A card across the list's top keeps the line of its body the reader is at.
  const anchoring = useScrollAnchoring(scroller, coveredTop, '[data-changes-body]');
  const pathFit = usePathFit(content, frame.width, frame.narrow, files.length);
  // A large commit mounts its first screen of cards at once and the rest while the browser is
  // idle; many expanded bodies (Expand all) mount the same way, nearest to the top first.
  const [mounted, ensureMounted] = useProgressiveCount(files.length, FIRST_CARDS, MORE_CARDS);
  const topIndex = useCallback(() => {
    const path = cardAtTop(scrollFrame);

    return Math.max(
      0,
      files.findIndex((file) => file.path === path),
    );
  }, [scrollFrame, files]);
  const [released, release] = useProgressiveBodies(
    files,
    expanded,
    FIRST_BODIES,
    MORE_BODIES,
    topIndex,
  );
  // Reading near the end of what is mounted mounts more at once.
  const [spacer, setSpacer] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!spacer || !scroller || typeof IntersectionObserver === 'undefined') {
      return undefined;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          ensureMounted(mounted + MORE_CARDS);
        }
      },
      { root: scroller, rootMargin: '100% 0px' },
    );
    observer.observe(spacer);

    return () => observer.disconnect();
  }, [spacer, scroller, mounted, ensureMounted]);

  /** Mounts a card and its body at once, then scrolls it under the toolbar. */
  const reveal = (path: string, list: readonly CommitChangedFile[] = files) => {
    const index = list.findIndex((file) => file.path === path);
    if (index >= 0) {
      ensureMounted(index + 1);
    }

    revealCard(scrollFrame, path);
  };

  const presentation: DiffPresentation = useMemo(
    () => ({
      mode,
      wrap,
      lineHeight: CODE_LINE_HEIGHT,
      viewportLines: frame.viewportLines,
      layout: diffLayout(manifest.readKey, frame.width, mode, wrap),
    }),
    [mode, wrap, frame.viewportLines, manifest.readKey, frame.width],
  );

  const setExpanded = useCallback(
    (paths: readonly string[], on: boolean) =>
      updateTab((current: ChangesTabState) => ({
        ...current,
        expanded: toggled(current.expanded ?? initial, paths, on),
      })),
    [updateTab, initial],
  );

  // The sections' callbacks stay the same across toggles (memoised sections re-render alone):
  // they read the current sets from here.
  const current = useRef({ expanded, loaded });
  useLayoutEffect(() => {
    current.current = { expanded, loaded };
  }, [expanded, loaded]);

  const toggle = useCallback(
    (file: CommitChangedFile) => {
      const opening = !current.current.expanded.has(file.path);
      setExpanded([file.path], opening);
      if (opening) {
        release(file.path);
        hydration.request(file, current.current.loaded.has(file.path));
      }
    },
    [hydration, setExpanded, release],
  );

  const loadDiff = useCallback(
    (file: CommitChangedFile) => {
      updateTab((current) => ({
        ...current,
        loaded: toggled(current.loaded ?? NO_FILES, [file.path], true),
      }));
      hydration.request(file, true);
    },
    [updateTab, hydration],
  );

  const choose = (file: CommitChangedFile) => {
    // A record chosen while the records are closed opens them: it is found in the list they make.
    const opening = file.kind === 'specflow-record' && !recordsOpen;
    if (opening) {
      updateTab((current) => ({ ...current, recordsOpen: true }));
    }

    setExpanded([file.path], true);
    release(file.path);
    hydration.request(file, loaded.has(file.path));
    reveal(file.path, opening ? [...model.code, ...model.records] : files);
  };

  // Opened at a file (a history's file row): that file, as Jump to file chooses it, once the list
  // can scroll; once per open, so a manifest read again or the entry shown again stays where it is.
  const [mountKey] = useState(() => ({}));
  const open = openKey ?? mountKey;
  const goToInitialFile = useEffectEvent(() => {
    if (!initialPath || shownOpens.has(open)) {
      return;
    }

    shownOpens.add(open);
    const file = manifest.files.find((candidate) => candidate.path === initialPath);
    if (file) {
      choose(file);
    }
  });
  useEffect(() => {
    if (viewer && scroller) {
      goToInitialFile();
    }
  }, [viewer, scroller]);

  const jumpFiles: JumpFiles = useMemo(
    () => ({ model, totals: manifest.totals }),
    [model, manifest.totals],
  );
  // The phone's sheet, and the file at the top of the list when it opened (marked as current).
  const [sheet, setSheet] = useState<{ open: boolean; current: string | undefined }>({
    open: false,
    current: undefined,
  });

  const anyExpanded = files.some((file) => expanded.has(file.path));
  const toggleAll = () =>
    setExpanded(
      files.map((file) => file.path),
      !anyExpanded,
    );

  // Alt+↓ / Alt+↑: the next or previous file header, outside a text field (changes-viewer.md, "Keyboard and accessibility").
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!event.altKey || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) {
      return;
    }

    if ((event.target as HTMLElement).closest('input, textarea')) {
      return;
    }

    // The files in the list's order: the next one may not be mounted yet.
    const focused = (document.activeElement as HTMLElement | null)?.dataset.changesFileToggle;
    const from = focused ?? cardAtTop(scrollFrame);
    const at = files.findIndex((file) => file.path === from);
    const target = files[at + (event.key === 'ArrowDown' ? 1 : -1)];
    if (at >= 0 && target) {
      event.preventDefault();
      reveal(target.path);
    }
  };

  const section = (file: CommitChangedFile) => (
    <FileSection
      key={file.path}
      file={file}
      expanded={expanded.has(file.path)}
      loaded={loaded.has(file.path)}
      narrow={frame.narrow}
      stickyHeader={!frame.stacked}
      hydration={hydration}
      presentation={presentation}
      onToggle={toggle}
      onLoadDiff={loadDiff}
      bodyReady={released.has(file.path)}
      watch={anchoring.watch}
    />
  );
  const codeShown = model.code.slice(0, mounted);
  const allCodeShown = mounted >= model.code.length;
  const recordsShown = recordsOpen
    ? model.records.slice(0, Math.max(0, mounted - model.code.length))
    : [];

  return (
    <div onKeyDown={onKeyDown}>
      <ViewerHead
        frame={frame}
        facts={facts}
        jump={
          <JumpToFile
            files={jumpFiles}
            currentFile={() => cardAtTop(scrollFrame)}
            sheet={frame.sheet}
            viewerWidth={frame.width}
            onChoose={choose}
          />
        }
        pill={
          <FilesPill
            fileCount={manifest.totals.files}
            expanded={sheet.open}
            onOpen={() => setSheet({ open: true, current: cardAtTop(scrollFrame) })}
          />
        }
        totals={manifest.totals}
        actions={{ ...frame.toolbar, anyExpanded, onToggleAll: toggleAll }}
      />
      {frame.stacked ? (
        // One sheet for the pill in the header and the one in the floating row.
        <JumpToFileSheet
          files={jumpFiles}
          open={sheet.open}
          current={sheet.current}
          onOpenChange={(open) => setSheet((state) => ({ ...state, open }))}
          onChoose={choose}
        />
      ) : null}
      {model.onlyRecords ? (
        <Typography as="p" variant="body-sm" className="px-4 py-2 text-content-muted">
          {t('git.changes.onlyRecords')}
        </Typography>
      ) : null}
      <div ref={setContent} className="relative" data-changes-list="">
        <FileMenuProvider list={content} onOpenCurrentVersion={onOpenCurrentVersion}>
          <PathFitProvider value={pathFit}>
            {codeShown.map(section)}
            {allCodeShown && model.records.length > 0 ? (
              <div className="pt-3" data-changes-records={recordsOpen ? 'open' : 'closed'}>
                {/* Full width, its chevron and label on the cards' chevron and path columns. */}
                <OperationalGroupHeader
                  className="rounded-none"
                  label={t('git.changes.records')}
                  count={model.records.length}
                  expanded={recordsOpen}
                  headingTag="h3"
                  onToggle={() =>
                    updateTab((current) => ({ ...current, recordsOpen: !recordsOpen }))
                  }
                />
              </div>
            ) : null}
            {recordsShown.map(section)}
          </PathFitProvider>
        </FileMenuProvider>
        {mounted < files.length ? (
          // The cards still to mount, at a header's height each.
          <div
            ref={setSpacer}
            aria-hidden="true"
            style={{ height: (files.length - mounted) * 40 }}
            data-changes-pending=""
          />
        ) : null}
        {/* Room to bring the last card's header under the toolbar. */}
        <div aria-hidden="true" className="h-24" />
      </div>
    </div>
  );
}
