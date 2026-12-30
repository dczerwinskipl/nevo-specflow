import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Typography } from '@nevo/ui';
import { OperationalGroupHeader } from '../../../../shared/operational-list';
import type { ChangedFile, ChangesManifest } from '../api';
import { FilesPill, JumpToFile, JumpToFileSheet, type JumpFiles } from '../jump-to-file/JumpToFile';
import { diffLayout } from '../loading/rendererWindow';
import { useScrollAnchoring } from '../loading/scrollAnchoring';
import { useFileHydration } from '../loading/useFileHydration';
import { sourceKey, type ChangesSource } from '../source';
import { useChangesTabState, type ChangesTabState } from '../state/changesTabState';
import { listTop } from '../toolbar/toolbarFrame';
import { ViewerHead } from '../toolbar/ViewerHead';
import { CODE_LINE_HEIGHT, type FileFooter, type ViewerFrame } from '../viewerFrame';
import { CardHeights, type CardLayout } from './cardHeights';
import { CardList, type CardTarget } from './CardList';
import { cardAtTop } from './cardNavigation';
import type { DiffPresentation } from './FileBody';
import { FileMenuProvider } from './FileMenu';
import { cardsStart, changesListModel, expandedCards, type ChangesListModel } from './listModel';
import { PathFitProvider, usePathFit } from './pathFit';

const NO_FILES: ReadonlySet<string> = new Set();
const NO_TOGGLES: ReadonlyMap<string, boolean> = new Map();
/** What a person moves in the list with; the list itself scrolls too, so a scroll alone tells nothing. */
const OWN_MOVES = ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const;

/**
 * The opens whose initial file was shown (`ChangesViewerProps.openKey`). Weak: an open is
 * forgotten with its stack entry.
 */
const shownOpens = new WeakSet<object>();

export function LoadedList({
  source,
  manifest,
  isReading,
  frame,
  facts,
  mode,
  wrap,
  onOpenCurrentVersion,
  initialPath,
  openKey,
  keepsFocus,
  conflictWith,
  onMovedBranch,
  fileFooter,
}: {
  readonly source: ChangesSource;
  readonly manifest: ChangesManifest;
  /** The list is of before: it is being read again. */
  readonly isReading: boolean;
  readonly frame: ViewerFrame;
  readonly facts: ReactNode;
  readonly mode: DiffPresentation['mode'];
  readonly wrap: boolean;
  readonly onOpenCurrentVersion?: ((path: string) => void) | undefined;
  readonly initialPath?: string | undefined;
  readonly openKey?: object | undefined;
  readonly keepsFocus: boolean;
  /** See `DiffPresentation.conflictWith`. */
  readonly conflictWith?: string | undefined;
  readonly onMovedBranch?: (() => void) | undefined;
  readonly fileFooter?: FileFooter | undefined;
}) {
  const { t } = useTranslation();
  const { viewer, scroller, covered } = frame;
  const scrollFrame = useMemo(() => ({ viewer, scroller, covered }), [viewer, scroller, covered]);
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const model: ChangesListModel = useMemo(() => changesListModel(manifest.files), [manifest]);
  const [tab, updateTab] = useChangesTabState(sourceKey(source));
  const toggles = tab.toggles ?? NO_TOGGLES;
  const start = useMemo(() => cardsStart(model, tab.start), [model, tab.start]);
  const expanded = useMemo(() => expandedCards(model, start, toggles), [model, start, toggles]);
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
    onMovedBranch,
  });
  // How the first list started stays with the tab, for the lists read after it.
  useEffect(() => {
    if (start) {
      updateTab((current) => (current.start === start ? current : { ...current, start }));
    }
  }, [start, updateTab]);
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
  const watchHeader = useCallback(
    (header: HTMLElement | null) => (header ? anchoring.watch(header) : undefined),
    [anchoring],
  );
  const pathFit = usePathFit(content, frame.width, frame.narrow, files.length);
  // The card to show under the toolbar next (Jump to file, Alt+↓/↑), mounted already or not.
  const [target, setTarget] = useState<CardTarget | null>(null);
  const onRevealed = useCallback(() => setTarget(null), []);

  const presentation: DiffPresentation = useMemo(
    () => ({
      mode,
      wrap,
      lineHeight: CODE_LINE_HEIGHT,
      viewportLines: frame.viewportLines,
      layout: diffLayout(manifest.readKey, frame.width, mode, wrap),
      conflictWith,
    }),
    [mode, wrap, frame.viewportLines, manifest.readKey, frame.width, conflictWith],
  );

  const layout: CardLayout = useMemo(
    () => ({ presentation, narrow: frame.narrow, expanded, loaded }),
    [presentation, frame.narrow, expanded, loaded],
  );
  const [heights] = useState(() => new CardHeights(hydration.window.geometry.cards));

  const setExpanded = useCallback(
    (paths: readonly string[], on: boolean) =>
      updateTab((current: ChangesTabState) => ({
        ...current,
        toggles: new Map([
          ...(current.toggles ?? NO_TOGGLES),
          ...paths.map((path) => [path, on] as const),
        ]),
      })),
    [updateTab],
  );

  // The sections' callbacks stay the same across toggles (memoised sections re-render alone):
  // they read the current sets from here.
  const current = useRef({ expanded, loaded });
  useLayoutEffect(() => {
    current.current = { expanded, loaded };
  }, [expanded, loaded]);

  const toggle = useCallback(
    (file: ChangedFile) => {
      const opening = !current.current.expanded.has(file.path);
      setExpanded([file.path], opening);
      if (opening) {
        hydration.request(file, current.current.loaded.has(file.path));
      }
    },
    [hydration, setExpanded],
  );

  const loadDiff = useCallback(
    (file: ChangedFile) => {
      updateTab((current) => ({
        ...current,
        loaded: new Set([...(current.loaded ?? NO_FILES), file.path]),
      }));
      hydration.request(file, true);
    },
    [updateTab, hydration],
  );

  const [mountKey] = useState(() => ({}));
  const open = openKey ?? mountKey;
  const choose = (file: ChangedFile, isFocused = true) => {
    shownOpens.add(open);
    // A record chosen while the records are closed opens them: it is found in the list they make.
    const opening = file.kind === 'specflow-record' && !recordsOpen;
    if (opening) {
      updateTab((current) => ({ ...current, recordsOpen: true }));
    }

    setExpanded([file.path], true);
    hydration.request(file, loaded.has(file.path));
    setTarget({ path: file.path, isFocused });
  };

  // Opened at a file (a history's file row): that file, as Jump to file chooses it, once the list
  // can scroll; once per open, so a manifest read again or the entry shown again stays where it is.
  const [firstOpen] = useState(open);
  const initialFile = useMemo(
    () => manifest.files.find(({ path }) => path === initialPath),
    [manifest, initialPath],
  );
  const goToInitialFile = useEffectEvent(() => {
    if (shownOpens.has(open)) {
      return;
    }

    if (!initialPath) {
      // The whole set asked for again, over the file that is read: from its beginning.
      if (open !== firstOpen) {
        shownOpens.add(open);
        scroller?.scrollTo?.({ top: 0 });
      }

      return;
    }

    if (initialFile) {
      choose(initialFile, !keepsFocus);
    } else if (!isReading) {
      shownOpens.add(open);
    }
  });
  useEffect(() => {
    if (viewer && scroller) {
      goToInitialFile();
    }
  }, [viewer, scroller, open, manifest, isReading]);
  // A list kept from before may not have the file yet. Whoever moves in it meanwhile stays there.
  const isAwaited = initialPath !== undefined && !initialFile && isReading;
  useEffect(() => {
    if (!isAwaited || !scroller) {
      return undefined;
    }

    const stay = () => shownOpens.add(open);
    for (const move of OWN_MOVES) {
      scroller.addEventListener(move, stay, { passive: true });
    }

    return () => {
      for (const move of OWN_MOVES) {
        scroller.removeEventListener(move, stay);
      }
    };
  }, [isAwaited, scroller, open]);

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
    const next = files[at + (event.key === 'ArrowDown' ? 1 : -1)];
    if (at >= 0 && next) {
      event.preventDefault();
      setTarget({ path: next.path, isFocused: true });
    }
  };

  const cards = {
    layout,
    stickyHeader: !frame.stacked,
    frame: scrollFrame,
    hydration,
    anchoring,
    heights,
    target,
    onRevealed,
    onToggle: toggle,
    onLoadDiff: loadDiff,
    fileFooter,
  };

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
            onChoose={(file) => choose(file)}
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
          onChoose={(file) => choose(file)}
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
            {model.code.length > 0 ? (
              <CardList files={model.code} label={t('git.changes.files')} {...cards} />
            ) : null}
            {model.records.length > 0 ? (
              <div
                ref={watchHeader}
                className="pt-3"
                data-changes-records={recordsOpen ? 'open' : 'closed'}
              >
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
            {recordsOpen && model.records.length > 0 ? (
              <CardList files={model.records} label={t('git.changes.records')} {...cards} />
            ) : null}
          </PathFitProvider>
        </FileMenuProvider>
        {/* Room to bring the last card's header under the toolbar. */}
        <div aria-hidden="true" className="h-24" />
      </div>
    </div>
  );
}
