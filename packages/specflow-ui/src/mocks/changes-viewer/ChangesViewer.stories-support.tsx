/*
 * PRESENTATION MOCK ONLY (design validation for docs/ideas/specflow-ui/changes-viewer.md, #418,
 * round 2). The shared Changes viewer: a one-line-per-fact identity, one sticky toolbar, and a
 * scrolling list of collapsible file diffs with sticky headers, then the SpecFlow records group on
 * the grouped-list header band; Jump to file in a popover or a bottom sheet. Composed from existing
 * parts (Button, IconButton, Popover, Drawer, OverflowMenu, TreeSearchBar/TreeSearchEmpty,
 * OperationalGroupHeader, CopyableIdentifier, EmptyState/InlineNote/Skeleton) and
 * `@git-diff-view` restyled to the contract's renderer. Static fixtures, a fake source with
 * progressive loading; not production code.
 */
import './changesViewer.css';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { Columns2, Copy as CopyIcon, FoldVertical, UnfoldVertical } from 'lucide-react';
import {
  AppContent,
  Button,
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  EmptyState,
  Icon,
  IconButton,
  InlineNote,
  MenuItem,
  MenuNote,
  MenuSeparator,
  OverflowMenu,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Skeleton,
  Typography,
  cn,
  defineSecondaryStack,
  useSecondaryNavigation,
  useWorkspaceCapabilities,
  type SecondaryScreenProps,
} from '@nevo/ui';
import type { CheckoutFile } from '@nevo/specflow-contracts/documents';
import { CopyableIdentifier } from '../../shared/clipboard/CopyableIdentifier';
import { TreeSearchBar, TreeSearchEmpty, TreeSearchField } from '../../shared/document-tree';
import { OperationalGroupHeader } from '../../shared/operational-list';
import { productIcons } from '../../shared/product-icons';
import { buildCommitTree, type CommitFolder } from '../../features/git/commit/commitTree';
import { createWorkspaceFileStack } from '../../features/sessions/managed/workspaceFiles/WorkspaceFileStack';
import type { ManagedSessionsApi } from '../../features/sessions/managed/api';
import { DiffPane } from './DiffPane.stories-support';
import {
  patchOf,
  type ChangeStatus,
  type ChangedFile,
  type CommitFixture,
} from './fixtures.stories-support';
import {
  copyNow,
  takeAutopilot,
  useCopy,
  useManifest,
  usePatch,
  usePatchLoader,
  useViewerStore,
  type PatchLoader,
  type PatchPriority,
  type TabState,
  type ViewerStore,
} from './viewerState.stories-support';

type Copy = ReturnType<typeof useCopy>;

/** Where the viewer was opened from: decides "Open current version" and the Task line. */
export type ChangesHost = 'session' | 'history' | 'now' | 'activity';

export interface ChangesRoot {
  readonly sha: string;
  readonly host: ChangesHost;
  /** The attempt as the entry point names it ("Implementation · attempt 2"). */
  readonly title: string;
  /** The step and attempt: the tab's label ("Changes · Implementation 2"). */
  readonly step: string;
  readonly attempt: number;
}

interface ChangesData extends ChangesRoot {
  readonly store: ViewerStore;
}

/* ------------------------------------------------------------------------------------------------
 * Small facts.
 * ---------------------------------------------------------------------------------------------- */

const LARGE_LINES = 2000;
const INITIAL_FILES = 50;
const INITIAL_LINES = 3000;
/** Viewer widths of contract §4.2. */
const SPLIT_MIN = 1100;
const WIDE_HEADER = 640;
const TOOLBAR_HEIGHT = 44;
const LINE_HEIGHT = 20;

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const folderOf = (path: string) =>
  path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';
const isRecord = (file: ChangedFile) => file.kind === 'specflow-record';
const isLarge = (file: ChangedFile) =>
  file.special === 'large' || file.additions + file.deletions > LARGE_LINES;
/** Files that show one line in place of a diff and are never fetched (§8, §9.2). */
const lineOnly = (file: ChangedFile) =>
  ['binary', 'rename-only', 'mode-only', 'submodule', 'symlink'].includes(file.special ?? '');

/** The status tones of contract §5.1. */
const STATUS_TONE: Record<ChangeStatus, string> = {
  A: 'text-status-success',
  M: 'text-status-attention',
  D: 'text-status-danger',
  R: 'text-status-info',
  C: 'text-status-info',
  T: 'text-content-secondary',
};

function statusName(copy: Copy, status: ChangeStatus): string {
  switch (status) {
    case 'A':
      return copy('Added', 'Dodany');
    case 'M':
      return copy('Modified', 'Zmodyfikowany');
    case 'D':
      return copy('Deleted', 'Usunięty');
    case 'R':
      return copy('Renamed', 'Zmieniona nazwa');
    case 'C':
      return copy('Copied', 'Skopiowany');
    case 'T':
      return copy('Type changed', 'Zmieniony typ');
  }
}

function countsWords(copy: Copy, additions: number, deletions: number): string {
  return copy(
    `${additions} ${additions === 1 ? 'line' : 'lines'} added, ${deletions} removed`,
    `dodano ${additions} ${additions === 1 ? 'wiersz' : 'wierszy'}, usunięto ${deletions}`,
  );
}

function plural(count: number, one: string, few: string, many: string) {
  const tens = count % 100;
  const ones = count % 10;

  return count === 1 ? one : ones >= 2 && ones <= 4 && (tens < 12 || tens > 14) ? few : many;
}

/** "5 files changed" / "Zmieniono 5 plików". */
function filesChanged(copy: Copy, count: number): string {
  return copy(
    `${count} ${count === 1 ? 'file' : 'files'} changed`,
    `Zmieniono ${count} ${plural(count, 'plik', 'pliki', 'plików')}`,
  );
}

/**
 * Room for a root tab's label: the strip's tabs are at most 240 px wide (`ITEM_TAB_MAX_WIDTH`, the
 * same for Task key and Work history tabs), less the rail tab's 12 px start and 32 px close slot.
 */
const TAB_LABEL_ROOM = 240 - 12 - 32 - 2;
let tabCanvas: CanvasRenderingContext2D | null | undefined;

function tabTextWidth(text: string) {
  if (tabCanvas === undefined) {
    tabCanvas =
      typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  }

  if (!tabCanvas) {
    return text.length * 7.4;
  }

  const family =
    getComputedStyle(document.documentElement).getPropertyValue('--font-sans').trim() ||
    'sans-serif';
  tabCanvas.font = `400 14px ${family}`;

  return tabCanvas.measureText(text).width;
}

/**
 * The tab's label: "Changes · Implementation · attempt 2" (no sha, D7), the same separator as the
 * screen title. When it is wider than a tab may be, only the step name is shortened, at its end;
 * "Changes" and the attempt stay whole (§3.1).
 */
export function changesTabLabel(step: string, attempt: number): string {
  const head = `${copyNow('Changes', 'Zmiany')} · `;
  const tail = ` · ${copyNow('attempt', 'próba')} ${attempt}`;
  if (tabTextWidth(head + step + tail) <= TAB_LABEL_ROOM) {
    return head + step + tail;
  }

  let keep = step.length - 1;
  while (
    keep > 1 &&
    tabTextWidth(`${head}${step.slice(0, keep).trimEnd()}…${tail}`) > TAB_LABEL_ROOM
  ) {
    keep -= 1;
  }

  return `${head}${step.slice(0, keep).trimEnd()}…${tail}`;
}

/** "+6 −3": the counts in their tones, the words as the accessible name. */
function Counts({
  additions,
  deletions,
  className,
}: {
  readonly additions: number;
  readonly deletions: number;
  readonly className?: string;
}) {
  const copy = useCopy();

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-baseline gap-1.5 font-mono tabular-nums',
        className,
      )}
      role="img"
      aria-label={countsWords(copy, additions, deletions)}
    >
      {/* A zero side is left out ("+11", not "+11 −0"); the accessible words keep both. */}
      {additions > 0 ? <span className="text-status-success">+{additions}</span> : null}
      {deletions > 0 ? <span className="text-status-danger">−{deletions}</span> : null}
    </span>
  );
}

function StatusLetter({ status }: { readonly status: ChangeStatus }) {
  const copy = useCopy();

  return (
    <span
      className={cn('w-[1ch] shrink-0 text-center font-mono font-medium', STATUS_TONE[status])}
      title={statusName(copy, status)}
      aria-label={statusName(copy, status)}
      role="img"
    >
      {status}
    </span>
  );
}

/** A path wrapping only at `/` (the ⋯ menu's full path, a rename's note). */
function SlashPath({ path }: { readonly path: string }) {
  const parts = path.split('/');

  return (
    <>
      {parts.map((part, index) => (
        <span key={index}>
          {part}
          {index < parts.length - 1 ? (
            <>
              /<wbr />
            </>
          ) : null}
        </span>
      ))}
    </>
  );
}

/* ------------------------------------------------------------------------------------------------
 * The list's order and initial expansion (§4.1, §5.3).
 * ---------------------------------------------------------------------------------------------- */

const asCheckout = (files: readonly ChangedFile[]) => files as unknown as readonly CheckoutFile[];

function treeOrder(folder: CommitFolder): readonly ChangedFile[] {
  return [
    ...folder.folders.flatMap(treeOrder),
    ...folder.files.map((file) => file as unknown as ChangedFile),
  ];
}

interface ListModel {
  /** Every non-record file, in tree order: one card each. */
  readonly code: readonly ChangedFile[];
  /** The SpecFlow records, in tree order: the group's cards. */
  readonly records: readonly ChangedFile[];
  readonly onlyRecords: boolean;
}

function listModel(commit: CommitFixture): ListModel {
  const code = treeOrder(buildCommitTree(asCheckout(commit.files.filter((f) => !isRecord(f)))));
  const records = treeOrder(buildCommitTree(asCheckout(commit.files.filter(isRecord))));

  return { code, records, onlyRecords: code.length === 0 && records.length > 0 };
}

/** At most 50 files and 3 000 lines: every card expanded; above either, only the first. */
function initialExpanded(model: ListModel): ReadonlySet<string> {
  // A large file shows Load diff, not its lines: it does not count toward the cap (§5.3, §9).
  const lines = model.code
    .filter((file) => !isLarge(file))
    .reduce((sum, file) => sum + file.additions + file.deletions, 0);
  if (model.code.length <= INITIAL_FILES && lines <= INITIAL_LINES) {
    return new Set(model.code.map((file) => file.path));
  }

  return new Set(model.code.slice(0, 1).map((file) => file.path));
}

function resolved(commit: CommitFixture, tab: TabState) {
  const model = listModel(commit);

  return {
    model,
    expanded: tab.expanded ?? initialExpanded(model),
    recordsOpen: tab.recordsOpen ?? model.onlyRecords,
  };
}

/* ------------------------------------------------------------------------------------------------
 * Fitting a path on one line: the folder shortened in its middle first, then the name (§5.1).
 * ---------------------------------------------------------------------------------------------- */

let canvas: HTMLCanvasElement | undefined;

/** The last kind of input, for a ring that follows keyboard use only (a story starts as pointer). */
let lastInput: 'keyboard' | 'pointer' = 'pointer';
if (typeof document !== 'undefined') {
  document.addEventListener('keydown', () => (lastInput = 'keyboard'), true);
  document.addEventListener('pointerdown', () => (lastInput = 'pointer'), true);
}

function textWidth(text: string, element: HTMLElement | null): number {
  if (!element) {
    return text.length * 8;
  }

  canvas ??= document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) {
    return text.length * 8;
  }

  const style = getComputedStyle(element);
  context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;

  return context.measureText(text).width;
}

/**
 * One rule for every folder shown on one line (file header, picker headings), never cutting a word
 * (§5.1): whole folders leave from the middle ("examples/…/NEvo.ExampleApp.Identity.Api/"), then the
 * first one too ("…/NEvo.ExampleApp.Identity.Api/"); a last folder that alone does not fit loses
 * words from its left at a ".", "-" or "_" ("…/…Identity.Api/").
 */
export function shortenFolder(folder: string, fits: (text: string) => boolean): string {
  if (!folder || fits(folder)) {
    return folder;
  }

  const segments = folder.replace(/\/$/, '').split('/');
  const tail = (keep: number) => segments.slice(segments.length - keep).join('/');
  for (let keep = segments.length - 2; keep >= 1; keep -= 1) {
    const candidate = `${segments[0]}/…/${tail(keep)}/`;
    if (fits(candidate)) {
      return candidate;
    }
  }

  for (let keep = segments.length - 1; keep >= 1; keep -= 1) {
    const candidate = `…/${tail(keep)}/`;
    if (fits(candidate)) {
      return candidate;
    }
  }

  const last = segments[segments.length - 1] ?? '';
  const prefix = segments.length > 1 ? '…/…' : '…';
  for (let index = 0; index < last.length; index += 1) {
    if ('.-_'.includes(last[index] ?? '') && index + 1 < last.length) {
      const candidate = `${prefix}${last.slice(index + 1)}/`;
      if (fits(candidate)) {
        return candidate;
      }
    }
  }

  return '…/';
}

/**
 * "Messaging…Configuration.cs": the name shortened in its middle at word boundaries (camelCase,
 * ".", "-", "_"), its extension kept, never inside a word (§5.1).
 */
export function shortenName(name: string, fits: (text: string) => boolean): string {
  if (fits(name)) {
    return name;
  }

  const dot = name.lastIndexOf('.');
  const extension = dot > 0 ? name.slice(dot) : '';
  const stem = name.slice(0, name.length - extension.length);
  const words = stem.match(/[A-Z]?[a-z0-9]+|[A-Z]+(?![a-z])|[._-]+[^._-]*/g) ?? [stem];
  let best: string | undefined;
  for (let head = 0; head <= words.length; head += 1) {
    for (let tail = 0; head + tail < words.length; tail += 1) {
      const candidate = `${words.slice(0, head).join('')}…${words.slice(words.length - tail).join('')}${extension}`;
      if ((head > 0 || tail > 0) && fits(candidate) && candidate.length > (best?.length ?? 0)) {
        best = candidate;
      }
    }
  }

  return best ?? `…${extension}`;
}

function useWidthOf<T extends HTMLElement>(ref: RefObject<T | null>): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) {
      return;
    }

    setWidth(node.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0));
    observer.observe(node);

    return () => observer.disconnect();
  }, [ref]);

  return width;
}

/** The folder and name a header shows in `width` px, the full path always available elsewhere. */
function useFittedPath(
  path: string,
  oneLine: boolean,
  folderRef: RefObject<HTMLElement | null>,
  nameRef: RefObject<HTMLElement | null>,
  boxRef: RefObject<HTMLElement | null>,
) {
  const width = useWidthOf(boxRef);
  const folder = folderOf(path);
  const name = nameOf(path);

  return useMemo(() => {
    if (width === 0) {
      return { folder, name };
    }

    const folderWidth = (text: string) => textWidth(text, folderRef.current);
    const nameWidth = (text: string) => textWidth(text, nameRef.current);
    // A small gap between the folder and the name.
    const gap = 6;
    if (!oneLine) {
      return {
        folder: shortenFolder(folder, (text) => folderWidth(text) <= width),
        name: shortenName(name, (text) => nameWidth(text) <= width),
      };
    }

    const nameWide = nameWidth(name);
    const fitted = shortenFolder(folder, (text) => folderWidth(text) + gap + nameWide <= width);
    if (folderWidth(fitted) + gap + nameWide <= width) {
      return { folder: fitted, name };
    }

    const rest = width - (folder ? folderWidth('…/') + gap : 0);

    return {
      folder: folder ? '…/' : '',
      name: shortenName(name, (text) => nameWidth(text) <= rest),
    };
    // Widths are read from the rendered spans' fonts.
  }, [width, folder, name, oneLine, folderRef, nameRef]);
}

/* ------------------------------------------------------------------------------------------------
 * Identity (§4.1) and the toolbar (§4.3).
 * ---------------------------------------------------------------------------------------------- */

function totals(commit: CommitFixture) {
  return {
    additions: commit.files.reduce((sum, file) => sum + file.additions, 0),
    deletions: commit.files.reduce((sum, file) => sum + file.deletions, 0),
  };
}

function ShaCopy({ sha }: { readonly sha: string }) {
  const copy = useCopy();

  return (
    <CopyableIdentifier
      value={sha}
      displayValue={sha.slice(0, 7)}
      copyLabel={copy('Copy commit id', 'Kopiuj identyfikator commita')}
      copiedLabel={copy('Commit id copied', 'Skopiowano identyfikator commita')}
      failedLabel={copy('Could not copy', 'Nie udało się skopiować')}
    />
  );
}

/** "5 files changed +14 −11", the work-in-progress words and the Task where the host needs it. */
function Facts({
  root,
  commit,
  loading,
}: {
  readonly root: ChangesRoot;
  readonly commit: CommitFixture | undefined;
  readonly loading: boolean;
}) {
  const copy = useCopy();
  if (loading) {
    return <Skeleton className="h-3 w-44" />;
  }

  if (!commit) {
    return null;
  }

  const { additions, deletions } = totals(commit);

  return (
    <>
      <span className="inline-flex items-baseline gap-2 whitespace-nowrap">
        {filesChanged(copy, commit.files.length)}
        {commit.files.length > 0 ? <Counts additions={additions} deletions={deletions} /> : null}
      </span>
      {root.host === 'activity' && commit.taskTitle ? (
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {copy('Task', 'Zadanie')}: {commit.taskTitle}
        </span>
      ) : null}
    </>
  );
}

/**
 * The identity (§4.1): one row in every host, "37ca67b ⧉  5 files changed +14 −11". The attempt's
 * title is already named by the host (the Session's header and the tab, or the pushed screen's
 * header), so the viewer never repeats it; the work-in-progress words take a second line.
 */
function Identity({
  root,
  commit,
  loading,
}: {
  readonly root: ChangesRoot;
  readonly commit: CommitFixture | undefined;
  readonly loading: boolean;
}) {
  const copy = useCopy();

  return (
    <div className="grid gap-0.5 px-4 py-1" data-changes-identity="">
      <div className="flex min-h-5 min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-body-sm text-content-secondary">
        <ShaCopy sha={root.sha} />
        {commit?.files.length === 0 ? null : (
          <Facts root={root} commit={commit} loading={loading} />
        )}
      </div>
      {commit?.workInProgress ? (
        <span className="inline-flex items-center gap-1 text-body-sm text-status-attention">
          <Icon name="triangle-alert" size="sm" aria-hidden="true" />
          {copy('Work in progress, not verified', 'Praca w toku, niezweryfikowana')}
        </span>
      ) : null}
    </div>
  );
}

function Toggle({
  icon,
  label,
  pressed,
  onPress,
}: {
  readonly icon: Parameters<typeof IconButton>[0]['icon'];
  readonly label: string;
  readonly pressed: boolean;
  readonly onPress: () => void;
}) {
  return (
    <IconButton
      size="sm"
      variant={pressed ? 'secondary' : 'ghost'}
      icon={icon}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      className="pointer-coarse:size-11"
      onClick={onPress}
    />
  );
}

/* ------------------------------------------------------------------------------------------------
 * Jump to file (§6).
 * ---------------------------------------------------------------------------------------------- */

interface JumpProps {
  readonly commit: CommitFixture | undefined;
  readonly model: ListModel | undefined;
  readonly title: string;
  readonly current: string | undefined;
  readonly sheet: boolean;
  /** Viewer width in px; the popover is portaled, so it cannot read the viewer's CSS variable. */
  readonly viewerWidth: number;
  readonly onChoose: (path: string) => void;
}

function matchesQuery(file: ChangedFile, query: string) {
  const q = query.trim().toLowerCase();

  return (
    !q ||
    file.path.toLowerCase().includes(q) ||
    (file.previousPath?.toLowerCase().includes(q) ?? false)
  );
}

/** A picker's folder heading, shortened in the middle to its line (full in the tooltip). */
function FittedFolder({ folder }: { readonly folder: string }) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const width = useWidthOf(ref);
  const text = useMemo(
    () => (width === 0 ? folder : shortenFolder(folder, (t) => textWidth(t, ref.current) <= width)),
    [folder, width],
  );

  return (
    <span ref={ref} className="block min-w-0 whitespace-nowrap">
      {text}
    </span>
  );
}

function JumpList({
  commit,
  model,
  current,
  query,
  onQuery,
  onChoose,
  sheet,
  autoFocusSearch,
}: {
  readonly commit: CommitFixture;
  readonly model: ListModel;
  readonly current: string | undefined;
  readonly query: string;
  readonly onQuery: (query: string) => void;
  readonly onChoose: (path: string) => void;
  readonly sheet: boolean;
  readonly autoFocusSearch: boolean;
}) {
  const copy = useCopy();
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const searchable = commit.files.length > 8;
  const groups = (files: readonly ChangedFile[]) => {
    const byFolder = new Map<string, ChangedFile[]>();
    for (const file of files.filter((candidate) => matchesQuery(candidate, query))) {
      const folder = folderOf(file.path);
      byFolder.set(folder, [...(byFolder.get(folder) ?? []), file]);
    }

    return [...byFolder.entries()];
  };

  const code = groups(model.code);
  const records = groups(model.records);
  const recordCount = model.records.filter((file) => matchesQuery(file, query)).length;

  useEffect(() => {
    if (autoFocusSearch && searchable) {
      inputRef.current?.focus();
    }
  }, [autoFocusSearch, searchable]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
      return;
    }

    const rows = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-jump-row]') ?? [])];
    if (rows.length === 0) {
      return;
    }

    event.preventDefault();
    const index = rows.indexOf(document.activeElement as HTMLElement);
    const next =
      event.key === 'ArrowDown'
        ? rows[Math.min(index + 1, rows.length - 1)]
        : rows[Math.max(index - 1, 0)];
    next?.focus();
  };

  const row = (file: ChangedFile) => (
    <li key={file.path}>
      <button
        type="button"
        data-jump-row=""
        aria-current={file.path === current ? 'true' : undefined}
        title={file.path}
        onClick={() => onChoose(file.path)}
        className={cn(
          'flex w-full min-w-0 items-center gap-2 rounded-control px-2 text-left text-body-md outline-none',
          sheet ? 'h-11' : 'h-8',
          'hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring',
          file.path === current && 'bg-surface-selected',
        )}
      >
        <StatusLetter status={file.status} />
        <span className="min-w-0 flex-1 truncate text-content-primary">{nameOf(file.path)}</span>
        {file.additions + file.deletions > 0 ? (
          <Counts additions={file.additions} deletions={file.deletions} className="text-body-sm" />
        ) : null}
      </button>
    </li>
  );

  const heading = (key: string, text: ReactNode, title?: string) => (
    <li
      key={key}
      aria-hidden="true"
      className="truncate px-2 pt-2 pb-1 font-mono text-body-sm text-content-muted"
      title={title}
    >
      {text}
    </li>
  );

  const none = code.length === 0 && records.length === 0;

  return (
    <div className="flex min-h-0 flex-col" onKeyDown={onKeyDown}>
      {searchable ? (
        <TreeSearchBar className={sheet ? 'px-4 pt-0' : 'p-2'}>
          <TreeSearchField
            inputRef={inputRef}
            className="flex-1"
            label={copy('Find a file', 'Znajdź plik')}
            value={query}
            onChange={onQuery}
            onClear={() => onQuery('')}
          />
        </TreeSearchBar>
      ) : null}
      <div
        ref={listRef}
        className={cn('min-h-0 overflow-y-auto', sheet ? 'px-2 pb-3' : 'px-1 pb-1')}
      >
        {none ? (
          <TreeSearchEmpty
            title={copy(`No files match “${query}”`, `Żaden plik nie pasuje do „${query}”`)}
            description={copy(
              'Search looks in the full path and the old path of a rename.',
              'Szukanie obejmuje pełną ścieżkę i dawną ścieżkę zmienionej nazwy.',
            )}
            clearLabel={copy('Clear search', 'Wyczyść wyszukiwanie')}
            onClear={() => onQuery('')}
          />
        ) : (
          <ul aria-label={copy('Files', 'Pliki')}>
            {code.flatMap(([folder, files]) => [
              ...(folder ? [heading(`f:${folder}`, <FittedFolder folder={folder} />, folder)] : []),
              ...files.map(row),
            ])}
            {records.length > 0
              ? [
                  heading(
                    'records',
                    <span className="font-sans">
                      {copy('SpecFlow records', 'Rekordy SpecFlow')}{' '}
                      <span className="text-content-muted">{recordCount}</span>
                    </span>,
                  ),
                  ...records.flatMap(([, files]) => files.map(row)),
                ]
              : null}
          </ul>
        )}
      </div>
    </div>
  );
}

function JumpToFile({ commit, model, title, current, sheet, viewerWidth, onChoose }: JumpProps) {
  const copy = useCopy();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);

  // A story that starts with the picker open (and a search typed).
  useEffect(() => {
    if (commit) {
      const planned = takeAutopilot('picker');
      if (planned) {
        setQuery(planned.search ?? '');
        setOpen(true);
      }
    }
  }, [commit]);

  const choose = (path: string) => {
    setOpen(false);
    onChoose(path);
  };

  const trigger = (
    <Button
      ref={triggerRef}
      variant="secondary"
      size="sm"
      leadingIcon="list"
      trailingIcon="chevron-down"
      disabled={!commit}
      title={copy(
        'Jump to file (Alt+↓, Alt+↑: next, previous file)',
        'Przejdź do pliku (Alt+↓, Alt+↑: następny, poprzedni plik)',
      )}
      className={cn(
        'pointer-coarse:h-11',
        sheet && 'min-w-0 flex-1 justify-start [&>span:last-child]:ml-auto',
      )}
      onClick={sheet ? () => setOpen(true) : undefined}
    >
      {copy('Jump to file', 'Przejdź do pliku')}
    </Button>
  );

  const list =
    commit && model ? (
      <JumpList
        commit={commit}
        model={model}
        current={current}
        query={query}
        onQuery={setQuery}
        onChoose={choose}
        sheet={sheet}
        autoFocusSearch={!sheet}
      />
    ) : null;

  if (sheet) {
    return (
      <>
        {trigger}
        <Drawer open={open} onOpenChange={setOpen}>
          <DrawerContent
            ref={sheetRef}
            side="bottom"
            closeLabel={copy('Close', 'Zamknij')}
            onOpenAutoFocus={(event) => {
              // The sheet itself takes focus: no keyboard over the list, no ring around it.
              event.preventDefault();
              sheetRef.current?.focus();
            }}
          >
            <DrawerHeader>
              <DrawerTitle className="[overflow-wrap:anywhere]">{title}</DrawerTitle>
              {commit ? (
                <DrawerDescription>{filesChanged(copy, commit.files.length)}</DrawerDescription>
              ) : null}
            </DrawerHeader>
            <DrawerBody className="flex min-h-0 flex-col p-0">{list}</DrawerBody>
          </DrawerContent>
        </Drawer>
      </>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={copy('Jump to file', 'Przejdź do pliku')}
        // As wide as the viewer allows (its width − 24 px, at least 360, at most 720 to stay readable).
        className="max-h-[60vh] w-[var(--changes-jump-width)] p-0"
        style={{
          ['--changes-jump-width' as string]: `${Math.max(360, Math.min(720, viewerWidth - 24))}px`,
        }}
        onOpenAutoFocus={(event) => {
          if (commit && commit.files.length <= 8) {
            event.preventDefault();
            requestAnimationFrame(() =>
              document
                .querySelector<HTMLElement>('[data-jump-row][aria-current="true"], [data-jump-row]')
                ?.focus(),
            );
          }
        }}
      >
        {list}
      </PopoverContent>
    </Popover>
  );
}

/* ------------------------------------------------------------------------------------------------
 * A file card (§5).
 * ---------------------------------------------------------------------------------------------- */

/** "Open current version": the Session's file viewer tab, reading the file's new side. */
const currentVersionStack = createWorkspaceFileStack({
  workspaceFile: (_session: string, path: string) => {
    const text = (patchOf(path) ?? '')
      .split('\n')
      .filter(
        (line) =>
          !/^(\+\+\+|---|@@|diff |index |new file|deleted file|similarity|rename )/.test(line),
      )
      .filter((line) => !line.startsWith('-'))
      .map((line) => line.slice(1))
      .join('\n');

    return Promise.resolve({
      relativePath: path,
      name: nameOf(path),
      kind: 'text' as const,
      mediaType: 'text/plain',
      size: text.length,
      tooLarge: false,
      text,
    });
  },
} as unknown as ManagedSessionsApi);

function copyPath(path: string) {
  void navigator.clipboard?.writeText(path).catch(() => undefined);
}

function FileActions({
  file,
  host,
  narrow,
}: {
  file: ChangedFile;
  host: ChangesHost;
  narrow: boolean;
}) {
  const copy = useCopy();
  const navigation = useSecondaryNavigation();
  const noteId = `changes-path-${file.path.replace(/[^a-z0-9]/gi, '-')}`;

  return (
    <span className="flex shrink-0 items-center">
      {narrow ? null : (
        <IconButton
          size="sm"
          variant="ghost"
          icon={CopyIcon}
          aria-label={copy('Copy path', 'Kopiuj ścieżkę')}
          title={copy('Copy path', 'Kopiuj ścieżkę')}
          onClick={() => copyPath(file.path)}
        />
      )}
      <OverflowMenu
        size="sm"
        label={nameOf(file.path)}
        triggerLabel={copy('File actions', 'Akcje pliku')}
        title={copy('File actions', 'Akcje pliku')}
      >
        <MenuNote id={noteId} className="font-mono text-body-sm">
          <SlashPath path={file.path} />
        </MenuNote>
        <MenuSeparator />
        <MenuItem leadingIcon={CopyIcon} onSelect={() => copyPath(file.path)}>
          {copy('Copy path', 'Kopiuj ścieżkę')}
        </MenuItem>
        {host === 'session' && file.status !== 'D' ? (
          <MenuItem
            leadingIcon="open-full"
            onSelect={() =>
              void navigation.openTab(currentVersionStack, {
                sessionId: 'changes-mock',
                path: file.path,
              })
            }
          >
            {copy('Open current version', 'Otwórz bieżącą wersję')}
          </MenuItem>
        ) : null}
      </OverflowMenu>
    </span>
  );
}

function FileHeader({
  file,
  expanded,
  narrow,
  host,
  onToggle,
}: {
  readonly file: ChangedFile;
  readonly expanded: boolean;
  /** The viewer is under 640 px: two lines at most, ⋯ only. */
  readonly narrow: boolean;
  readonly host: ChangesHost;
  readonly onToggle: () => void;
}) {
  const copy = useCopy();
  const folderRef = useRef<HTMLSpanElement | null>(null);
  const nameRef = useRef<HTMLSpanElement | null>(null);
  const boxRef = useRef<HTMLSpanElement | null>(null);
  const fitted = useFittedPath(file.path, !narrow, folderRef, nameRef, boxRef);
  const folder = folderOf(file.path);
  const accessible = [
    nameOf(file.path),
    folder.replace(/\/$/, ''),
    statusName(copy, file.status).toLowerCase(),
    file.additions + file.deletions > 0 ? countsWords(copy, file.additions, file.deletions) : '',
    expanded ? copy('expanded', 'rozwinięty') : copy('collapsed', 'zwinięty'),
  ]
    .filter(Boolean)
    .join(', ');
  const chevron = (
    <Icon
      name="chevron-right"
      size="sm"
      aria-hidden="true"
      className={cn('shrink-0 text-content-muted transition-transform', expanded && 'rotate-90')}
    />
  );
  const counts =
    file.additions + file.deletions > 0 ? (
      <Counts additions={file.additions} deletions={file.deletions} className="text-body-sm" />
    ) : null;

  return (
    <div
      className={cn(
        'sticky z-[5] flex min-w-0 items-center gap-2 border-y border-border-subtle bg-workspace-material pr-1.5 pl-2',
        // The whole row is the focus target's frame: a ring for keyboard focus only, and a short
        // selected-row highlight after a jump (§6.3).
        'has-[[data-changes-file-toggle]:not([data-pointer-jump]):focus-visible]:outline-2 has-[[data-changes-file-toggle]:not([data-pointer-jump]):focus-visible]:-outline-offset-2 has-[[data-changes-file-toggle]:not([data-pointer-jump]):focus-visible]:outline-focus-ring',
        'transition-[background-color] duration-700 data-[jumped]:bg-surface-selected data-[jumped]:duration-0',
        narrow && folder ? 'h-12' : 'h-10',
      )}
      style={{ top: TOOLBAR_HEIGHT }}
      data-changes-file-header=""
    >
      <h3 className="flex min-w-0 flex-1 self-stretch">
        <button
          type="button"
          data-changes-file-toggle={file.path}
          aria-expanded={expanded}
          aria-label={accessible}
          title={file.path}
          onClick={onToggle}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-control px-1 text-left outline-none hover:bg-surface-hover focus-visible:outline-none!"
        >
          {narrow && folder ? (
            <span className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2">
              <span />
              <span
                ref={folderRef}
                className="truncate font-mono text-body-sm leading-4 text-content-muted"
              >
                {fitted.folder}
              </span>
              <span className="flex items-center gap-2 text-body-sm">
                {chevron}
                <StatusLetter status={file.status} />
              </span>
              <span ref={boxRef} className="flex min-w-0 items-center">
                <span ref={nameRef} className="truncate text-label-md text-content-primary">
                  {fitted.name}
                </span>
              </span>
            </span>
          ) : (
            <>
              {chevron}
              <span className="text-body-sm">
                <StatusLetter status={file.status} />
              </span>
              <span
                ref={boxRef}
                className="flex min-w-0 flex-1 items-baseline gap-1.5 overflow-hidden whitespace-nowrap"
              >
                {folder ? (
                  <span
                    ref={folderRef}
                    className="shrink-0 font-mono text-body-sm text-content-muted"
                  >
                    {fitted.folder}
                  </span>
                ) : null}
                <span ref={nameRef} className="shrink-0 text-label-md text-content-primary">
                  {fitted.name}
                </span>
              </span>
            </>
          )}
        </button>
      </h3>
      {counts}
      <FileActions file={file} host={host} narrow={narrow} />
    </div>
  );
}

/** Lines standing for a patch that is loading, as many as it changes (one viewport at most). */
function DiffSkeleton({ file }: { readonly file: ChangedFile }) {
  const lines = Math.min(file.additions + file.deletions + 4, 30);

  return (
    <div className="nevo-diff grid content-start py-0" aria-hidden="true" data-changes-skeleton="">
      {Array.from({ length: lines }, (_, index) => (
        <div key={index} className="flex items-center gap-3 px-3" style={{ height: LINE_HEIGHT }}>
          <Skeleton className="h-3 w-6" />
          <Skeleton className="h-3" style={{ width: `${30 + ((index * 37) % 55)}%` }} />
        </div>
      ))}
    </div>
  );
}

/** A file that shows a line in place of a diff (§9.2). */
function BodyLine({ children }: { readonly children: ReactNode }) {
  return (
    <div className="px-4 py-3">
      <Typography as="p" variant="body-sm" className="text-content-secondary">
        {children}
      </Typography>
    </div>
  );
}

function CardBody({
  file,
  loader,
  priority,
  loaded,
  split,
  wrap,
  narrow,
  onLoad,
  onRetry,
}: {
  readonly file: ChangedFile;
  readonly loader: PatchLoader;
  readonly priority: PatchPriority;
  readonly loaded: boolean;
  readonly split: boolean;
  readonly wrap: boolean;
  readonly narrow: boolean;
  readonly onLoad: () => void;
  readonly onRetry: () => void;
}) {
  const copy = useCopy();
  const large = isLarge(file);
  const fetchable = !lineOnly(file) && (!large || loaded);
  const patch = usePatch(loader, file.path, fetchable, priority);
  const detail = file.detail;
  const moved = file.previousPath ? (
    <Typography as="p" variant="body-sm" className="px-4 pt-2 pb-1 text-content-muted">
      {file.status === 'C'
        ? copy('Copied from ', 'Skopiowano z ')
        : copy('Renamed from ', 'Poprzednio: ')}
      <span className="font-mono">
        <SlashPath path={file.previousPath} />
      </span>
    </Typography>
  ) : null;

  const body = (() => {
    switch (file.special) {
      case 'binary':
        return (
          <BodyLine>
            {copy(
              `Binary file, no text diff. ${detail?.from} → ${detail?.to}.`,
              `Plik binarny, bez diffu tekstowego. ${detail?.from} → ${detail?.to}.`,
            )}
          </BodyLine>
        );
      case 'rename-only':
        // One line: where it came from, and that nothing else changed.
        return (
          <BodyLine>
            {copy('Renamed from ', 'Poprzednio: ')}
            <span className="font-mono">
              <SlashPath path={file.previousPath ?? ''} />
            </span>
            {copy(', no content changes.', ', bez zmian w treści.')}
          </BodyLine>
        );
      case 'mode-only':
        return (
          <BodyLine>
            {copy(
              `Only the file mode changed: ${detail?.from} → ${detail?.to}.`,
              `Zmienił się tylko tryb pliku: ${detail?.from} → ${detail?.to}.`,
            )}
          </BodyLine>
        );
      case 'submodule':
        return (
          <BodyLine>
            {copy(
              `Submodule commit changed: ${detail?.from} → ${detail?.to}.`,
              `Zmienił się commit submodułu: ${detail?.from} → ${detail?.to}.`,
            )}
          </BodyLine>
        );
      case 'symlink':
        return (
          <BodyLine>
            {copy(
              `Symbolic link target changed: ${detail?.from} → ${detail?.to}.`,
              `Zmienił się cel dowiązania: ${detail?.from} → ${detail?.to}.`,
            )}
          </BodyLine>
        );
      default:
        break;
    }

    if (large && !loaded) {
      const changed = (file.additions + file.deletions).toLocaleString(copy('en-US', 'pl-PL'));

      return (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
          <Typography as="p" variant="body-sm" className="text-content-secondary">
            {copy(
              `This diff is large: ${changed} lines changed.`,
              `Ten diff jest duży: zmieniono ${changed} wierszy.`,
            )}
          </Typography>
          <Button variant="secondary" size="sm" onClick={onLoad}>
            {copy('Load diff', 'Wczytaj diff')}
          </Button>
        </div>
      );
    }

    if (patch.status === 'failed') {
      return (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
          <InlineNote tone="danger">
            {copy(
              'The diff of this file could not be loaded.',
              'Nie udało się wczytać diffu tego pliku.',
            )}
          </InlineNote>
          <Button variant="secondary" size="sm" onClick={onRetry}>
            {copy('Retry', 'Spróbuj ponownie')}
          </Button>
        </div>
      );
    }

    if (patch.status === 'waiting') {
      return <DiffSkeleton file={file} />;
    }

    return (
      <DiffPane
        path={file.path}
        previousPath={file.previousPath}
        patch={patch.patch}
        mode={split ? 'split' : 'unified'}
        wrap={wrap}
        narrow={narrow}
        label={copy(`Diff of ${file.path}`, `Diff pliku ${file.path}`)}
      />
    );
  })();

  return (
    <>
      {file.special === 'rename-only' ? null : moved}
      {body}
    </>
  );
}

function FileCard({
  file,
  expanded,
  loader,
  explicit,
  scroller,
  loaded,
  split,
  wrap,
  narrow,
  host,
  onToggle,
  onLoad,
  onRetry,
}: {
  readonly file: ChangedFile;
  readonly expanded: boolean;
  readonly loader: PatchLoader;
  readonly explicit: boolean;
  readonly scroller: HTMLElement | null;
  readonly loaded: boolean;
  readonly split: boolean;
  readonly wrap: boolean;
  readonly narrow: boolean;
  readonly host: ChangesHost;
  readonly onToggle: () => void;
  readonly onLoad: () => void;
  readonly onRetry: () => void;
}) {
  const ref = useRef<HTMLElement | null>(null);
  const [near, setNear] = useState(false);

  // An expanded card within the viewport or one viewport below loads before the rest (§8).
  useEffect(() => {
    const node = ref.current;
    if (!node || !scroller || !expanded) {
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => setNear(entry?.isIntersecting ?? false),
      { root: scroller, rootMargin: '0px 0px 100% 0px' },
    );
    observer.observe(node);

    return () => observer.disconnect();
  }, [scroller, expanded]);

  return (
    <section
      ref={ref}
      aria-label={file.path}
      data-changes-card={file.path}
      className="-mt-px min-w-0"
    >
      <FileHeader file={file} expanded={expanded} narrow={narrow} host={host} onToggle={onToggle} />
      {expanded ? (
        <CardBody
          file={file}
          loader={loader}
          priority={explicit ? 1 : near ? 2 : 3}
          loaded={loaded}
          split={split}
          wrap={wrap}
          narrow={narrow}
          onLoad={onLoad}
          onRetry={onRetry}
        />
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------------------------------------------------
 * States of the commit (§9.1).
 * ---------------------------------------------------------------------------------------------- */

function CommitState({
  sha,
  error,
  onRetry,
}: {
  readonly sha: string;
  readonly error: string;
  readonly onRetry: () => void;
}) {
  const copy = useCopy();
  const short = sha.slice(0, 7);
  // One layout for every commit-level state (§9.1): icon, title, one line, Retry where it helps.
  const content: {
    readonly icon: Parameters<typeof EmptyState>[0]['icon'];
    readonly title: string;
    readonly description: string;
    readonly retry: boolean;
  } =
    error === 'not-found'
      ? {
          icon: 'file-search',
          title: copy('This commit is not in the repository', 'Tego commita nie ma w repozytorium'),
          description: copy(
            `Commit ${short} is not in this checkout any more, for example after a rewrite of the branch.`,
            `Commita ${short} nie ma już w tym repozytorium, na przykład po przepisaniu gałęzi.`,
          ),
          retry: false,
        }
      : error === 'denied'
        ? {
            icon: 'ban',
            title: copy('You cannot view these changes', 'Nie możesz przeglądać tych zmian'),
            description: copy(
              'Viewing repository files needs access to this project’s files.',
              'Przeglądanie plików repozytorium wymaga dostępu do plików tego projektu.',
            ),
            retry: false,
          }
        : error === 'empty'
          ? {
              icon: productIcons.commit,
              title: copy('No files changed', 'Brak zmienionych plików'),
              description: copy(
                `Commit ${short} records the step without changing any file.`,
                `Commit ${short} zapisuje krok bez zmiany żadnego pliku.`,
              ),
              retry: false,
            }
          : {
              icon: 'triangle-alert',
              title: copy(
                'The repository cannot be read right now',
                'Nie można teraz odczytać repozytorium',
              ),
              description: copy(
                'Git did not answer: the checkout is locked by another Git process.',
                'Git nie odpowiedział: checkout jest zablokowany przez inny proces Gita.',
              ),
              retry: true,
            };

  return (
    <EmptyState
      variant="pane"
      icon={content.icon}
      title={content.title}
      description={content.description}
      {...(content.retry
        ? {
            actions: (
              <Button variant="secondary" onClick={onRetry}>
                {copy('Retry', 'Spróbuj ponownie')}
              </Button>
            ),
          }
        : {})}
    />
  );
}

function ListSkeleton() {
  return (
    <div aria-hidden="true">
      {Array.from({ length: 5 }, (_, index) => (
        <div
          key={index}
          className="-mt-px flex h-10 items-center gap-3 border-y border-border-subtle px-3"
        >
          <Skeleton className="size-3" />
          <Skeleton className="h-3" style={{ width: `${30 + ((index * 23) % 35)}%` }} />
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Opening wide (O2) and Full width (§4.4): DS gaps, emulated by the mock.
 * ---------------------------------------------------------------------------------------------- */

/**
 * O2 "Changes tab opens wide": when the viewer opens, the Secondary takes the widest share the
 * workspace allows. DS gap: a Secondary screen cannot ask for that; the mock presses End on the
 * workspace splitter (its own keyboard contract) once the splitter is there.
 */
function useOpensWide(sha: string, store: ViewerStore): boolean {
  const widened = store.tab(sha).widened === true;

  useEffect(() => store.showViewer(sha), [sha, store]);
  useEffect(() => {
    if (widened) {
      return;
    }

    let frame = 0;
    let waited = 0;
    let settling = 0;
    const done = () => store.updateTab(sha, (current) => ({ ...current, widened: true }));
    const tick = () => {
      const splitter = document.querySelector<HTMLElement>('[role="separator"][aria-valuemax]');
      if (settling === 0 && splitter) {
        splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
        settling = 1;
      } else if (settling > 0) {
        settling += 1;
        if (settling > 4) {
          return done();
        }
      } else if (++waited > 30) {
        return done();
      }

      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);

    return () => cancelAnimationFrame(frame);
  }, [sha, store, widened]);

  return widened;
}

/**
 * Full width: the Primary hidden, the Secondary with its tab strip over the whole workspace. DS
 * gap: `AppWorkspace` cannot hide its Primary on a screen's request; the mock marks the document
 * and `changesViewer.css` hides the Primary and the splitter of the split workspace while the
 * viewer is shown and pressed. Leaving the screen, or a hidden screen (another tab), restores it.
 */
function useFullWidth(on: boolean, shown: boolean) {
  useEffect(() => {
    if (!on || !shown) {
      return;
    }

    document.documentElement.dataset.changesFullWidth = 'true';

    return () => {
      delete document.documentElement.dataset.changesFullWidth;
    };
  }, [on, shown]);
}

/* ------------------------------------------------------------------------------------------------
 * The screen.
 * ---------------------------------------------------------------------------------------------- */

/**
 * The stacked header's title: the attempt ("Implementation · attempt 2"). DS gap: a screen's header
 * title cannot come from its params, so the mock keeps the title of the viewer it shows last.
 */
let screenTitle: string | undefined;

/**
 * A long step name gives way first, at a word: the attempt ("· próba 2") stays readable where the
 * stacked header truncates its end (§4.5). The full title is the tab's and the sheet's.
 */
export function showChangesTitle(title: string) {
  const cut = title.lastIndexOf(' · ');
  const step = cut > 0 ? title.slice(0, cut) : title;
  const attempt = cut > 0 ? title.slice(cut) : '';
  const room = 28;
  const at = step.lastIndexOf(' ', room);
  screenTitle =
    step.length <= room ? title : `${step.slice(0, at > 0 ? at : room).trim()}…${attempt}`;
}

function ChangesScreen({ data }: SecondaryScreenProps<ChangesData, Record<never, never>>) {
  const copy = useCopy();
  const { sha, host, store } = data;
  showChangesTitle(data.title);
  const manifest = useManifest(sha);
  const commit = manifest.data;
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const width = useWidthOf(scrollerRef);
  const { supportsSplit } = useWorkspaceCapabilities();
  const tab = store.tab(sha);
  const state = commit ? resolved(commit, tab) : undefined;
  const loader = usePatchLoader(commit);
  const [explicit, setExplicit] = useState<ReadonlySet<string>>(new Set());
  const [current, setCurrent] = useState<string | undefined>(undefined);
  useOpensWide(sha, store);
  useFullWidth(tab.fullWidth === true && supportsSplit, width > 0);

  const narrow = width > 0 && width < WIDE_HEADER;
  const splitOffered = width >= SPLIT_MIN;
  const split = splitOffered && store.prefs.split;
  const wrap = supportsSplit ? store.prefs.wrapWide : store.prefs.wrapNarrow;
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const sheet = narrow || coarse;

  const setExpanded = (change: (expanded: Set<string>) => void) =>
    store.updateTab(sha, (currentTab) => {
      const next = new Set(commit ? resolved(commit, currentTab).expanded : []);
      change(next);

      return { ...currentTab, expanded: next };
    });

  const markExplicit = (path: string) => setExplicit((paths) => new Set([...paths, path]));

  const toggle = (path: string) => {
    const opening = !state?.expanded.has(path);
    setExpanded((next) => (opening ? next.add(path) : next.delete(path)));
    if (opening) {
      markExplicit(path);
    }
  };

  /** Scrolls a card's header right under the toolbar and focuses it (§6.3, Alt+↓/↑). */
  const reveal = (path: string, focus: boolean) => {
    requestAnimationFrame(() => {
      const card = scrollerRef.current?.querySelector<HTMLElement>(
        `[data-changes-card="${CSS.escape(path)}"]`,
      );
      const node = scrollerRef.current;
      if (!card || !node) {
        return;
      }

      node.scrollTop +=
        card.getBoundingClientRect().top - node.getBoundingClientRect().top - TOOLBAR_HEIGHT + 1;
      if (focus) {
        const toggle = card.querySelector<HTMLElement>('[data-changes-file-toggle]');
        const header = card.querySelector<HTMLElement>('[data-changes-file-header]');
        // The ring follows keyboard use only; a pointer jump shows the highlight alone.
        if (lastInput === 'pointer') {
          toggle?.setAttribute('data-pointer-jump', '');
          toggle?.addEventListener('blur', () => toggle.removeAttribute('data-pointer-jump'), {
            once: true,
          });
        }

        toggle?.focus({ preventScroll: true });
        header?.setAttribute('data-jumped', '');
        window.setTimeout(() => header?.removeAttribute('data-jumped'), 900);
      }
    });
  };

  const choose = (path: string) => {
    if (!commit || !state) {
      return;
    }

    const file = commit.files.find((candidate) => candidate.path === path);
    if (file && isRecord(file) && !state.recordsOpen) {
      store.updateTab(sha, (currentTab) => ({ ...currentTab, recordsOpen: true }));
    }

    setExpanded((next) => next.add(path));
    markExplicit(path);
    loader?.want(path, 1);
    reveal(path, true);
  };

  // A story that starts at a later step: a file chosen, Full width or Collapse all pressed.
  useEffect(() => {
    if (!commit || width === 0) {
      return;
    }

    if (takeAutopilot('fullWidth')) {
      store.updateTab(sha, (currentTab) => ({ ...currentTab, fullWidth: true }));
    }

    if (takeAutopilot('collapseAll')) {
      store.updateTab(sha, (currentTab) => ({ ...currentTab, expanded: new Set() }));
    }

    const jump = takeAutopilot('jump');
    if (jump) {
      setTimeout(() => choose(jump), 300);
    }

    const scroll = takeAutopilot('scroll');
    if (scroll) {
      setTimeout(() => scrollerRef.current?.scrollBy({ top: scroll }), 900);
    }
  });

  // The card at the top of the viewer: the picker marks its row.
  useEffect(() => {
    const node = scroller;
    if (!node) {
      return;
    }

    const update = () => {
      const top = node.getBoundingClientRect().top + TOOLBAR_HEIGHT + 1;
      let found: string | undefined;
      for (const card of node.querySelectorAll<HTMLElement>('[data-changes-card]')) {
        if (card.getBoundingClientRect().top <= top) {
          found = card.dataset.changesCard;
        }
      }

      setCurrent(
        found ?? node.querySelector<HTMLElement>('[data-changes-card]')?.dataset.changesCard,
      );
    };

    update();
    node.addEventListener('scroll', update, { passive: true });

    return () => node.removeEventListener('scroll', update);
  }, [scroller, commit]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!event.altKey || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) {
      return;
    }

    if ((event.target as HTMLElement).closest('input, textarea')) {
      return;
    }

    const headers = [
      ...(scrollerRef.current?.querySelectorAll<HTMLElement>('[data-changes-file-toggle]') ?? []),
    ];
    const at = headers.findIndex((header) => header.contains(document.activeElement));
    const index = at < 0 ? headers.findIndex((h) => h.dataset.changesFileToggle === current) : at;
    const target = headers[index + (event.key === 'ArrowDown' ? 1 : -1)];
    if (target?.dataset.changesFileToggle) {
      event.preventDefault();
      reveal(target.dataset.changesFileToggle, true);
    }
  };

  const failed = manifest.isError;
  const empty = commit?.files.length === 0;
  const visible = state
    ? [...state.model.code, ...(state.recordsOpen ? state.model.records : [])]
    : [];
  const anyExpanded = visible.some((file) => state?.expanded.has(file.path));
  const toggleAll = () =>
    setExpanded((next) => {
      for (const file of visible) {
        if (anyExpanded) {
          next.delete(file.path);
        } else {
          next.add(file.path);
        }
      }
    });

  const toolbar =
    failed || empty ? null : (
      <div
        className="sticky top-0 z-10 flex min-w-0 items-center gap-1 border-b border-border-subtle bg-workspace-material px-3"
        style={{ height: TOOLBAR_HEIGHT }}
        role="toolbar"
        aria-label={copy('Changes', 'Zmiany')}
        data-changes-toolbar=""
      >
        <JumpToFile
          commit={commit}
          model={state?.model}
          title={data.title}
          current={current}
          sheet={sheet}
          viewerWidth={width}
          onChoose={choose}
        />
        <span className={cn('flex shrink-0 items-center gap-0.5', !sheet && 'ml-auto')}>
          {splitOffered ? (
            <Toggle
              icon={Columns2}
              label={copy('Split view', 'Widok obok siebie')}
              pressed={store.prefs.split}
              onPress={() => store.updatePrefs((prefs) => ({ ...prefs, split: !prefs.split }))}
            />
          ) : null}
          <Toggle
            icon="wrap"
            label={copy('Wrap lines', 'Zawijaj wiersze')}
            pressed={wrap}
            onPress={() =>
              store.updatePrefs((prefs) =>
                supportsSplit
                  ? { ...prefs, wrapWide: !prefs.wrapWide }
                  : { ...prefs, wrapNarrow: !prefs.wrapNarrow },
              )
            }
          />
          <IconButton
            size="sm"
            variant="ghost"
            icon={anyExpanded ? FoldVertical : UnfoldVertical}
            aria-label={
              anyExpanded
                ? copy('Collapse all', 'Zwiń wszystkie')
                : copy('Expand all', 'Rozwiń wszystkie')
            }
            title={
              anyExpanded
                ? copy('Collapse all', 'Zwiń wszystkie')
                : copy('Expand all', 'Rozwiń wszystkie')
            }
            className="pointer-coarse:size-11"
            disabled={!commit}
            onClick={toggleAll}
          />
          {supportsSplit ? (
            <Toggle
              icon="fullscreen"
              label={copy('Full width', 'Pełna szerokość')}
              pressed={tab.fullWidth === true}
              onPress={() =>
                store.updateTab(sha, (currentTab) => ({
                  ...currentTab,
                  fullWidth: !currentTab.fullWidth,
                }))
              }
            />
          ) : null}
        </span>
      </div>
    );

  const card = (file: ChangedFile) =>
    state && loader ? (
      <FileCard
        key={file.path}
        file={file}
        expanded={state.expanded.has(file.path)}
        loader={loader}
        explicit={explicit.has(file.path)}
        scroller={scroller}
        loaded={tab.loaded.has(file.path)}
        split={split}
        wrap={wrap}
        narrow={narrow}
        host={host}
        onToggle={() => toggle(file.path)}
        onLoad={() => {
          markExplicit(file.path);
          store.updateTab(sha, (currentTab) => ({
            ...currentTab,
            loaded: new Set([...currentTab.loaded, file.path]),
          }));
        }}
        onRetry={() => {
          markExplicit(file.path);
          loader.want(file.path, 1);
        }}
      />
    ) : null;

  const list = (() => {
    if (failed) {
      return (
        <CommitState
          sha={sha}
          error={manifest.error.code}
          onRetry={() => void manifest.refetch()}
        />
      );
    }

    if (!commit || !state) {
      return <ListSkeleton />;
    }

    if (empty) {
      return <CommitState sha={sha} error="empty" onRetry={() => undefined} />;
    }

    return (
      <>
        {state.model.code.map(card)}
        {state.model.records.length > 0 ? (
          <div className="pt-3" data-changes-records="">
            {/* Full width, its chevron and label on the cards' chevron and path columns. */}
            <OperationalGroupHeader
              className="rounded-none pl-1"
              label={copy('SpecFlow records', 'Rekordy SpecFlow')}
              count={state.model.records.length}
              expanded={state.recordsOpen}
              headingTag="h3"
              onToggle={() =>
                store.updateTab(sha, (currentTab) => ({
                  ...currentTab,
                  recordsOpen: !(currentTab.recordsOpen ?? state.model.onlyRecords),
                }))
              }
            />
          </div>
        ) : null}
        {state.recordsOpen ? state.model.records.map(card) : null}
        {/* Room to bring the last card's header under the toolbar. */}
        <div aria-hidden="true" className="h-24" />
      </>
    );
  })();

  return (
    <AppContent className="flex h-full w-full min-w-0 flex-col">
      <div
        ref={(node) => {
          scrollerRef.current = node;
          setScroller(node);
        }}
        className="h-full min-h-0 w-full min-w-0 overflow-y-auto"
        onKeyDown={onKeyDown}
        data-changes-viewer={narrow ? 'narrow' : splitOffered ? 'split-offered' : 'wide'}
      >
        <Identity root={data} commit={commit} loading={manifest.isPending} />
        {state?.model.onlyRecords ? (
          <Typography as="p" variant="body-sm" className="px-4 pb-2 text-content-muted">
            {copy('Only SpecFlow records changed.', 'Zmieniły się tylko rekordy SpecFlow.')}
          </Typography>
        ) : null}
        {toolbar}
        {list}
      </div>
    </AppContent>
  );
}

/**
 * The viewer as a Secondary stack: a root tab per commit in a Session (D4), pushed onto a history's
 * stack, or replacing Now's Secondary. One screen: no file screen any more.
 */
export const changesStack = defineSecondaryStack<
  ChangesRoot,
  ChangesData,
  { changes: Record<never, never> }
>({
  id: 'changes-viewer-mock',
  initial: 'changes',
  instanceId: ({ sha }) => `commit:${sha}`,
  tabLabel: ({ step, attempt }) => changesTabLabel(step, attempt),
  useData: (root) => {
    const store = useViewerStore();

    return { status: 'ready', data: { ...root, store } };
  },
  screens: {
    changes: {
      get title() {
        return screenTitle ?? copyNow('Changes', 'Zmiany');
      },
      breadcrumbLabel: () => screenTitle ?? copyNow('Changes', 'Zmiany'),
      component: ChangesScreen,
    },
  },
});
