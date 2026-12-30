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
import type { CommitChangedFile } from '@nevo/specflow-contracts/documents';
import { Typography } from '@nevo/ui';
import { OperationalGroupHeader } from '../../../../shared/operational-list';
import type { ChangesManifest } from '../api';
import { FilesPill, JumpToFile, JumpToFileSheet, type JumpFiles } from '../jump-to-file/JumpToFile';
import { diffLayout } from '../loading/rendererWindow';
import { useScrollAnchoring } from '../loading/scrollAnchoring';
import { useFileHydration } from '../loading/useFileHydration';
import { sourceKey, type ChangesSource } from '../source';
import { useChangesTabState, type ChangesTabState } from '../state/changesTabState';
import { listTop } from '../toolbar/toolbarFrame';
import { ViewerHead } from '../toolbar/ViewerHead';
import { CODE_LINE_HEIGHT, type ViewerFrame } from '../viewerFrame';
import { cardAtTop, revealCard } from './cardNavigation';
import type { DiffPresentation } from './FileBody';
import { FileMenuProvider } from './FileMenu';
import { FileSection } from './FileSection';
import { changesListModel, initialExpanded, type ChangesListModel } from './listModel';
import { PathFitProvider, usePathFit } from './pathFit';
import { useProgressiveBodies, useProgressiveCount } from './progressiveMount';

const NO_FILES: ReadonlySet<string> = new Set();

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

/**
 * The opens whose initial file was shown (`ChangesViewerProps.openKey`). Weak: an open is
 * forgotten with its stack entry.
 */
const shownOpens = new WeakSet<object>();

export function LoadedList({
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
