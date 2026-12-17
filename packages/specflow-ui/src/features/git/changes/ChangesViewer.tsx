import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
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
} from '@nevo/ui';
import { OperationalGroupHeader } from '../../../shared/operational-list';
import { IdentityFacts } from './identity/IdentityFacts';
import type { ChangesIdentity } from './identity/identity';
import { JumpToFile } from './jump-to-file/JumpToFile';
import { useScrollAnchoring } from './loading/scrollAnchoring';
import { useFileHydration } from './loading/useFileHydration';
import type { DiffPresentation } from './list/FileBody';
import { FileMenuProvider } from './list/FileMenu';
import { PathFitProvider, usePathFit } from './list/pathFit';
import { useProgressiveBodies, useProgressiveCount } from './list/progressiveMount';
import { CHANGES_FILE_TOGGLE_SELECTOR, FileSection } from './list/FileSection';
import { changesListModel, initialExpanded, type ChangesListModel } from './list/listModel';
import { useCommitManifest } from './queries';
import { sourceKey, type ChangesSource } from './source';
import { CommitState, commitStateOf } from './states/CommitState';
import { useChangesTabState, type ChangesTabState } from './state/changesTabState';
import { ChangesHead, ChangesToolbarActions } from './toolbar/ChangesHead';
import { CHANGES_TOOLBAR_HEIGHT_CLASS, underToolbar } from './toolbar/toolbarFrame';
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

/** The viewer's element and the element that scrolls it (itself, or a stacked layout's page). */
interface ScrollFrame {
  readonly viewer: HTMLElement | null;
  readonly scroller: HTMLElement | null;
}

interface ViewerFrame extends ScrollFrame {
  readonly width: number;
  readonly viewportLines: number;
  readonly narrow: boolean;
  readonly sheet: boolean;
  /** The workspace splits: the viewer names the attempt itself and offers Full width. */
  readonly split: boolean;
  readonly toolbar: Omit<ChangesToolbarParts, 'anyExpanded' | 'onToggleAll'>;
}

type ChangesToolbarParts = Parameters<typeof ChangesToolbarActions>[0];

/**
 * The Changes viewer (docs/product/specflow/ui/changes-viewer.md): the commit's identity, one sticky toolbar and the scrolling
 * list of collapsible file diffs, then the SpecFlow records group. It takes a source and the host's
 * identity of it and reads only the source's manifest and patches; it adapts to its own width.
 */
export function ChangesViewer({ source, identity, onOpenCurrentVersion }: ChangesViewerProps) {
  const [viewer, setViewer] = useState<HTMLDivElement | null>(null);
  // A stacked workspace scrolls its whole page (its header collapses into the floating navigation
  // row): there the viewer is part of that page and its sticky toolbar and headers stick to it.
  // Elsewhere the viewer fills its pane and scrolls itself.
  const owner = useAppContentScrollOwner();
  const scroller = owner ? owner.element : viewer;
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

  const width = size.width;
  const narrow = width > 0 && width < WIDE_FROM;
  const splitOffered = width >= SPLIT_FROM;
  const wrap = supportsSplit ? preferences.wrapWide : preferences.wrapNarrow;
  const frame: ViewerFrame = {
    viewer,
    scroller,
    width,
    viewportLines: Math.max(1, Math.floor((size.height || 800) / CODE_LINE_HEIGHT)),
    narrow,
    sheet: narrow || coarse,
    split,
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
      sha={source.sha}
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
        <ChangesHead
          facts={facts()}
          jump={null}
          actions={null}
          sheet={frame.sheet}
          width={width}
          toolbar={false}
        />
        <CommitState
          kind={commitStateOf(manifest.error)}
          sha={source.sha}
          error={manifest.error}
          onRetry={() => void manifest.refetch()}
        />
      </>
    );
  } else if (!manifest.data) {
    content = <LoadingList frame={frame} facts={facts(undefined, true)} identity={identity} />;
  } else if (manifest.data.files.length === 0) {
    content = (
      <>
        <ChangesHead
          facts={facts()}
          jump={null}
          actions={null}
          sheet={frame.sheet}
          width={width}
          toolbar={false}
        />
        <CommitState kind="empty" sha={source.sha} onRetry={() => undefined} />
      </>
    );
  } else {
    content = (
      <LoadedList
        source={source}
        manifest={manifest.data}
        identity={identity}
        frame={frame}
        facts={facts(manifest.data.totals)}
        mode={splitOffered && preferences.split ? 'split' : 'unified'}
        wrap={wrap}
        onOpenCurrentVersion={onOpenCurrentVersion}
      />
    );
  }

  return (
    <AppContent className="flex h-full w-full min-w-0 flex-col">
      <div
        ref={setViewer}
        className={cn(
          'relative w-full min-w-0',
          // Its own scroll only where no ancestor owns one: a scroll container here would hold
          // the sticky toolbar and headers while the page scrolls past them.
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

/** The manifest is on its way: the toolbar is real but Jump to file disabled; five card headers. */
function LoadingList({
  frame,
  facts,
  identity,
}: {
  readonly frame: ViewerFrame;
  readonly facts: ReactNode;
  readonly identity: ChangesIdentity;
}) {
  const { t } = useTranslation();

  return (
    <>
      <ChangesHead
        facts={facts}
        sheet={frame.sheet}
        width={frame.width}
        jump={
          <JumpToFile
            model={undefined}
            fileCount={0}
            title={t('git.changes.attemptTitle', {
              step: identity.step,
              attempt: identity.attempt,
            })}
            currentFile={() => undefined}
            sheet={frame.sheet}
            viewerWidth={frame.width}
            onChoose={() => undefined}
          />
        }
        actions={<ChangesToolbarActions {...frame.toolbar} anyExpanded onToggleAll={undefined} />}
      />
      <div aria-hidden="true" data-changes-loading="">
        {Array.from({ length: 5 }, (_, index) => (
          <div
            key={index}
            className="-mt-px flex h-10 items-center gap-3 border-y border-border-subtle px-4"
          >
            <Skeleton className="size-3" />
            <Skeleton className="h-3" style={{ width: `${30 + ((index * 23) % 35)}%` }} />
          </div>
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

/** The card whose header is at the top of the list (under the toolbar). */
function cardAtTop({ viewer, scroller }: ScrollFrame): string | undefined {
  if (!viewer || !scroller) {
    return undefined;
  }

  const top = underToolbar(viewer, scroller) + 1;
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
 * Scrolls a card's header right under the toolbar and gives it focus, with the selected-row
 * surface for a moment (Jump to file, Alt+↓/↑). The focus ring follows keyboard use only
 * (`:focus-visible`).
 */
function revealCard({ viewer, scroller }: ScrollFrame, path: string) {
  requestAnimationFrame(() => {
    const card = viewer?.querySelector<HTMLElement>(`[data-changes-card="${CSS.escape(path)}"]`);
    if (!viewer || !scroller || !card) {
      return;
    }

    scroller.scrollTop += card.getBoundingClientRect().top - underToolbar(viewer, scroller) + 1;
    const header = card.querySelector<HTMLElement>('[data-changes-file-header]');
    card.querySelector<HTMLElement>(CHANGES_FILE_TOGGLE_SELECTOR)?.focus({ preventScroll: true });
    header?.setAttribute('data-jumped', '');
    window.setTimeout(() => header?.removeAttribute('data-jumped'), JUMP_HIGHLIGHT_MS);
  });
}

function LoadedList({
  source,
  manifest,
  identity,
  frame,
  facts,
  mode,
  wrap,
  onOpenCurrentVersion,
}: {
  readonly source: ChangesSource;
  readonly manifest: CommitChanges;
  readonly identity: ChangesIdentity;
  readonly frame: ViewerFrame;
  readonly facts: ReactNode;
  readonly mode: DiffPresentation['mode'];
  readonly wrap: boolean;
  readonly onOpenCurrentVersion?: ((path: string) => void) | undefined;
}) {
  const { t } = useTranslation();
  const { viewer, scroller } = frame;
  const scrollFrame = useMemo(() => ({ viewer, scroller }), [viewer, scroller]);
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
  const hydration = useFileHydration({ source, manifest, files, expanded, loaded, root: scroller });
  const anchoring = useScrollAnchoring(scroller);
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
    () => ({ mode, wrap, lineHeight: CODE_LINE_HEIGHT, viewportLines: frame.viewportLines }),
    [mode, wrap, frame.viewportLines],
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
      <ChangesHead
        facts={facts}
        sheet={frame.sheet}
        width={frame.width}
        jump={
          <JumpToFile
            model={model}
            fileCount={manifest.totals.files}
            title={t('git.changes.attemptTitle', {
              step: identity.step,
              attempt: identity.attempt,
            })}
            currentFile={() => cardAtTop(scrollFrame)}
            sheet={frame.sheet}
            viewerWidth={frame.width}
            onChoose={choose}
          />
        }
        actions={
          <ChangesToolbarActions
            {...frame.toolbar}
            anyExpanded={anyExpanded}
            onToggleAll={toggleAll}
          />
        }
      />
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
