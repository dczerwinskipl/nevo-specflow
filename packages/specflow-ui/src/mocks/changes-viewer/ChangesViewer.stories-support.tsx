/*
 * PRESENTATION MOCK ONLY (design validation for docs/ideas/specflow-ui/changes-viewer.md, #418).
 * The shared Changes viewer composed from existing parts: the Documents tree rows built by the
 * commit dialog's `commitTree`, TreeSearchBar/TreeSearchEmpty, SegmentedControl, CopyableIdentifier,
 * EmptyState/InlineNote/Skeleton, and `@git-diff-view` restyled to CodeView. Static fixtures, a fake
 * source; not production code.
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  ChevronLeft,
  Copy,
  ExternalLink,
  FileCode2,
  FileCog,
  PanelLeftClose,
  PanelLeftOpen,
  WrapText,
} from 'lucide-react';
import {
  AppContent,
  Button,
  EmptyState,
  Icon,
  IconButton,
  InlineNote,
  SegmentedControl,
  SegmentedControlItem,
  Skeleton,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  Typography,
  cn,
  defineSecondaryStack,
  treeHintClassName,
  useSecondaryDetailHeaderHosted,
  useSecondaryNavigation,
  useSecondaryStack,
  type SecondaryScreenProps,
} from '@nevo/ui';
import type { CheckoutFile } from '@nevo/specflow-contracts/documents';
import { translateNow } from '../../i18n/message';
import { DisclosureToggle } from '../../shared/actions';
import { CopyableIdentifier } from '../../shared/clipboard/CopyableIdentifier';
import {
  TreeDocumentRow,
  TreeFolderRow,
  TreeLevel,
  TreePane,
  TreeSearchBar,
  TreeSearchEmpty,
  TreeSearchField,
  treePaneBlockClassName,
  treePaneTextClassName,
  useRovingTree,
  type TreeKeyRow,
} from '../../shared/document-tree';
import { productIcons } from '../../shared/product-icons';
import {
  buildCommitTree,
  fileKey,
  folderKey,
  folderPaths,
  visibleRows,
  type CommitFolder,
} from '../../features/git/commit/commitTree';
import { createWorkspaceFileStack } from '../../features/sessions/managed/workspaceFiles/WorkspaceFileStack';
import type { ManagedSessionsApi } from '../../features/sessions/managed/api';
import { DiffPane } from './DiffPane.stories-support';
import { useTreeFit, type FitRow } from './treeFit.stories-support';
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
  useViewerStore,
  type TabState,
  type ViewerStore,
} from './viewerState.stories-support';

type Copy = ReturnType<typeof useCopy>;

/** Where the viewer was opened from: decides "Open current version" and the subject line. */
/** `activity`: Activity history, which does not name the Task (the identity line does). */
export type ChangesHost = 'session' | 'history' | 'now' | 'activity';

export interface ChangesRoot {
  readonly sha: string;
  readonly host: ChangesHost;
  /** The attempt's title as the entry point has it ("Implementation · attempt 2"), shown while
   * the manifest loads or when the commit cannot be read. */
  readonly title: string;
}

interface ChangesPages {
  changes: Record<never, never>;
  'changes-file': { path: string };
}

interface ChangesData extends ChangesRoot {
  readonly store: ViewerStore;
}

/* ------------------------------------------------------------------------------------------------
 * Small facts.
 * ---------------------------------------------------------------------------------------------- */

const LARGE_LINES = 2000;
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);
/**
 * A name that wraps: break opportunities after `.`, `-` and `_` and between the words of a
 * camelCase name (anywhere as a last resort).
 */
const breakable = (name: string) =>
  name.replace(/([._-])/g, '$1\u200b').replace(/([a-z])([A-Z])/g, '$1\u200b$2');
const folderOf = (path: string) =>
  path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';
const isLarge = (file: ChangedFile) =>
  file.special === 'large' || file.additions + file.deletions > LARGE_LINES;

/** The commit dialog's status tones (CommitFileTree), plus copied and type change. */
const STATUS_TONE: Record<ChangeStatus, string> = {
  A: 'text-status-success',
  M: 'text-status-attention',
  D: 'text-status-danger',
  R: 'text-status-info',
  C: 'text-status-info',
  T: 'text-status-attention',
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

function filesWord(copy: Copy, count: number): string {
  if (copy('en', 'pl') === 'en') {
    return `${count} ${count === 1 ? 'file' : 'files'}`;
  }

  const tens = count % 100;
  const ones = count % 10;
  const few = ones >= 2 && ones <= 4 && (tens < 12 || tens > 14);

  return `${count} ${count === 1 ? 'plik' : few ? 'pliki' : 'plików'}`;
}

/** The tab's (and pushed root's) title: "Changes · 37ca67b". */
export function changesTitle(sha: string): string {
  return `${copyNow('Changes', 'Zmiany')} · ${sha.slice(0, 7)}`;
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
      className={cn('inline-flex shrink-0 items-baseline gap-1 font-mono tabular-nums', className)}
      role="img"
      aria-label={countsWords(copy, additions, deletions)}
    >
      <span className="text-status-success">+{additions}</span>
      <span className="text-status-danger">−{deletions}</span>
    </span>
  );
}

function StatusLetter({ status }: { readonly status: ChangeStatus }) {
  const copy = useCopy();

  return (
    <span
      className={cn('w-3 shrink-0 text-center font-medium', STATUS_TONE[status])}
      title={statusName(copy, status)}
      aria-label={statusName(copy, status)}
      role="img"
    >
      {status}
    </span>
  );
}

/* ------------------------------------------------------------------------------------------------
 * The tree: records apart, visible order, default expansion.
 * ---------------------------------------------------------------------------------------------- */

interface TreeModel {
  readonly code: readonly ChangedFile[];
  readonly records: readonly ChangedFile[];
  /** Every file in reading order (folders first), records last while their group is open. */
  readonly order: readonly ChangedFile[];
}

const asCheckout = (files: readonly ChangedFile[]) => files as unknown as readonly CheckoutFile[];
const fromCheckout = (file: CheckoutFile) => file as unknown as ChangedFile;

function treeOrder(folder: CommitFolder): readonly ChangedFile[] {
  return [...folder.folders.flatMap(treeOrder), ...folder.files.map(fromCheckout)];
}

function treeModel(commit: CommitFixture, recordsOpen: boolean): TreeModel {
  const code = commit.files.filter((file) => file.kind !== 'specflow-record');
  const records = commit.files.filter((file) => file.kind === 'specflow-record');

  return {
    code,
    records,
    order: [
      ...treeOrder(buildCommitTree(asCheckout(code))),
      ...(recordsOpen ? treeOrder(buildCommitTree(asCheckout(records))) : []),
    ],
  };
}

/** The selection on open: the first file of the tree, else the first record (its group opens). */
function defaultSelection(commit: CommitFixture): string | undefined {
  const code = commit.files.filter((file) => file.kind !== 'specflow-record');
  const first = treeOrder(buildCommitTree(asCheckout(code)))[0];

  return (
    first?.path ??
    treeOrder(
      buildCommitTree(asCheckout(commit.files.filter((f) => f.kind === 'specflow-record'))),
    )[0]?.path
  );
}

/** The tab's state with its defaults resolved against the commit. */
function resolvedTab(commit: CommitFixture, tab: TabState) {
  const onlyRecords =
    commit.files.length > 0 && commit.files.every((f) => f.kind === 'specflow-record');
  const selected = tab.selected ?? defaultSelection(commit);
  const selectedRecord =
    commit.files.find((file) => file.path === selected)?.kind === 'specflow-record';
  const recordsOpen = tab.recordsOpen ?? (onlyRecords || selectedRecord);
  const model = treeModel(commit, recordsOpen);
  const ancestors = (path: string | undefined) => {
    const parts = path ? path.split('/').slice(0, -1) : [];

    return parts.map((_, index) => parts.slice(0, index + 1).join('/'));
  };

  const allOpen = (files: readonly ChangedFile[]) =>
    new Set(folderPaths(buildCommitTree(asCheckout(files))));
  const expanded =
    tab.expanded ?? (model.code.length <= 50 ? allOpen(model.code) : new Set(ancestors(selected)));
  const recordsExpanded = tab.recordsExpanded ?? allOpen(model.records);

  return { selected, recordsOpen, model, expanded, recordsExpanded, onlyRecords };
}

/** Chains of single folders are one row: a path is open when every collapsed chain prefix is. */
function chainOpen(expanded: ReadonlySet<string>, folder: CommitFolder) {
  return (
    expanded.has(folder.path) || [...expanded].some((path) => path.startsWith(`${folder.path}/`))
  );
}

function ChangesTree({
  commit,
  tab,
  store,
  onSelect,
}: {
  readonly commit: CommitFixture;
  readonly tab: TabState;
  readonly store: ViewerStore;
  readonly onSelect: (path: string) => void;
}) {
  const copy = useCopy();
  const { selected, recordsOpen, model, expanded, recordsExpanded } = resolvedTab(commit, tab);
  const filter = tab.filter.trim().toLowerCase();
  const matches = (file: ChangedFile) =>
    !filter ||
    file.path.toLowerCase().includes(filter) ||
    (file.previousPath?.toLowerCase().includes(filter) ?? false);
  const codeShown = model.code.filter(matches);
  const recordsShown = model.records.filter(matches);
  const fullCodeTree = buildCommitTree(asCheckout(codeShown));
  // The folder every changed file sits in ("examples/ExampleApp/") is named once above the tree,
  // not as its first level: one indent less for every row.
  const hoisted =
    fullCodeTree.files.length === 0 && fullCodeTree.folders.length === 1
      ? fullCodeTree.folders[0]!
      : undefined;
  const codeTree = hoisted ?? fullCodeTree;
  const recordsTree = buildCommitTree(asCheckout(recordsShown));
  // A filter opens every folder with matches, and the records group while it holds matches.
  const codeOpen = filter ? new Set(folderPaths(fullCodeTree)) : expanded;
  const recordsGroupOpen = filter ? recordsShown.length > 0 : recordsOpen;
  const recordsFoldersOpen = filter ? new Set(folderPaths(recordsTree)) : recordsExpanded;

  const rows: readonly TreeKeyRow[] = [
    ...visibleRows(codeTree, new Set([...codeOpen].flatMap((p) => [p]))),
    ...(recordsGroupOpen
      ? visibleRows(recordsTree, recordsFoldersOpen).map((row) => ({
          ...row,
          key: `r:${row.key}`,
          ...(row.kind === 'folder' ? { id: `r:${row.id}` } : {}),
          ...(row.parentKey ? { parentKey: `r:${row.parentKey}` } : {}),
        }))
      : []),
  ];
  const toggleCode = (path: string) =>
    store.updateTab(commit.sha, (current) => {
      const next = new Set(resolvedTab(commit, current).expanded);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }

      return { ...current, expanded: next };
    });
  const toggleRecords = (path: string) =>
    store.updateTab(commit.sha, (current) => {
      const next = new Set(resolvedTab(commit, current).recordsExpanded);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }

      return { ...current, recordsExpanded: next };
    });
  const { onKeyDown, rowFocus } = useRovingTree({
    rows,
    expanded: new Set([
      ...[...codeOpen].map((path) => path),
      ...[...recordsFoldersOpen].map((path) => `r:${path}`),
    ]),
    ...(selected
      ? {
          preferredKey:
            commit.files.find((f) => f.path === selected)?.kind === 'specflow-record'
              ? `r:${fileKey(selected)}`
              : fileKey(selected),
        }
      : {}),
    onToggle: (id) => (id.startsWith('r:') ? toggleRecords(id.slice(2)) : toggleCode(id)),
  });

  const treeRef = useRef<HTMLDivElement | null>(null);
  const fitRows = (folder: CommitFolder, prefix: '' | 'r:'): FitRow[] => [
    ...folder.folders.flatMap((child) => [
      {
        key: `${prefix}${folderKey(child.path)}`,
        kind: 'folder' as const,
        label: child.name,
        path: child.path,
      },
      ...fitRows(child, prefix),
    ]),
    ...folder.files.map((checkout) => {
      const file = fromCheckout(checkout);

      return {
        key: `${prefix}${fileKey(file.path)}`,
        kind: 'file' as const,
        label: nameOf(file.path),
        counts: file.additions + file.deletions > 0,
      };
    }),
  ];
  const fit = useTreeFit(treeRef, [...fitRows(codeTree, ''), ...fitRows(recordsTree, 'r:')]);

  const level = (
    folder: CommitFolder,
    open: ReadonlySet<string>,
    prefix: '' | 'r:',
    toggle: (path: string) => void,
    top: boolean,
  ): ReactNode => (
    <TreeLevel top={top} flat={top && folder.folders.length === 0}>
      {folder.folders.map((child) => {
        const isOpen = chainOpen(open, child) || open.has(child.path);

        return (
          <TreeFolderRow
            key={child.path}
            name={fit.labels.get(`${prefix}${folderKey(child.path)}`) ?? child.name}
            expanded={isOpen}
            onToggle={() => toggle(child.path)}
            focus={rowFocus(`${prefix}${folderKey(child.path)}`)}
          >
            {isOpen ? level(child, open, prefix, toggle, false) : null}
          </TreeFolderRow>
        );
      })}
      {folder.files.map((checkout) => {
        const file = fromCheckout(checkout);
        const bare = fit.bare.has(`${prefix}${fileKey(file.path)}`);
        const wraps = fit.wrapped.has(`${prefix}${fileKey(file.path)}`);
        const movedLead = file.previousPath
          ? file.status === 'C'
            ? copy('Copied from', 'Skopiowany z')
            : copy('Renamed from', 'Poprzednio:')
          : undefined;
        const moved = movedLead ? `${movedLead} ${file.previousPath}` : undefined;

        return [
          <TreeDocumentRow
            key={file.path}
            name={wraps ? breakable(nameOf(file.path)) : nameOf(file.path)}
            wrap={wraps}
            glyph={
              file.kind === 'document'
                ? productIcons.document.item
                : file.kind === 'specflow-record'
                  ? FileCog
                  : FileCode2
            }
            current={file.path === selected}
            details={[file.path]}
            spokenDetail={`, ${statusName(copy, file.status)}, ${countsWords(copy, file.additions, file.deletions)}`}
            onOpen={() => onSelect(file.path)}
            focus={rowFocus(`${prefix}${fileKey(file.path)}`)}
            focusKey={`changes:${file.path}`}
            // DS gap (component map): the tree row has no trailing slot for a change summary, so
            // the mock puts it in the row's sibling slot, beside the row button.
            menu={
              <span
                aria-hidden="true"
                className="-ms-1 flex shrink-0 items-center gap-2 self-stretch ps-1 pe-2 text-body-sm"
                data-change-summary=""
              >
                {!bare && file.additions + file.deletions > 0 ? (
                  <span data-tree-counts="" className="inline-flex">
                    <Counts additions={file.additions} deletions={file.deletions} />
                  </span>
                ) : null}
                <StatusLetter status={file.status} />
              </span>
            }
          />,
          moved ? (
            <li
              key={`${file.path}:moved`}
              aria-hidden="true"
              className={cn(treeHintClassName, 'ml-tree-leaf-offset')}
              title={moved}
            >
              {movedLead} <FolderPath path={file.previousPath ?? ''} />
            </li>
          ) : null,
        ];
      })}
    </TreeLevel>
  );

  const nothing = codeShown.length === 0 && recordsShown.length === 0;

  return (
    <TreePane
      direction="both"
      header={
        <TreeSearchBar>
          <TreeSearchField
            className="flex-1"
            label={copy('Filter files', 'Filtruj pliki')}
            value={tab.filter}
            onChange={(value) =>
              store.updateTab(commit.sha, (current) => ({ ...current, filter: value }))
            }
            onClear={() => store.updateTab(commit.sha, (current) => ({ ...current, filter: '' }))}
          />
        </TreeSearchBar>
      }
    >
      {filter && nothing ? (
        <TreeSearchEmpty
          title={copy(`No files match “${tab.filter}”`, `Żaden plik nie pasuje do „${tab.filter}”`)}
          description={copy('The filter searches file paths.', 'Filtr przeszukuje ścieżki plików.')}
          clearLabel={copy('Clear filter', 'Wyczyść filtr')}
          onClear={() => store.updateTab(commit.sha, (current) => ({ ...current, filter: '' }))}
        />
      ) : null}
      {hoisted && codeShown.length > 0 ? (
        <p
          className={cn(treeHintClassName, treePaneTextClassName, 'truncate pt-2 font-mono')}
          title={`${hoisted.path}/`}
          data-changes-tree-root=""
        >
          {hoisted.name}/
        </p>
      ) : null}
      <div
        ref={treeRef}
        className={cn(
          treePaneBlockClassName,
          'empty:hidden',
          // The selected row is highlighted across its change summary too, as the commit dialog's
          // tree highlights its whole row (DS gap: the tree row has no trailing slot).
          '[&_button[aria-current=true]]:rounded-e-none',
          '[&_button[aria-current=true]~[data-change-summary]]:rounded-e-control',
          '[&_button[aria-current=true]~[data-change-summary]]:bg-surface-selected',
        )}
        role="tree"
        aria-label={copy('Changed files', 'Zmienione pliki')}
        onKeyDown={onKeyDown}
      >
        {codeShown.length > 0 ? level(codeTree, codeOpen, '', toggleCode, true) : null}
        {recordsShown.length > 0 ? (
          <div className={cn('grid gap-1', codeShown.length > 0 && 'mt-2')}>
            <DisclosureToggle
              expanded={recordsGroupOpen}
              className="ms-2"
              onClick={() =>
                store.updateTab(commit.sha, (current) => ({
                  ...current,
                  recordsOpen: !resolvedTab(commit, current).recordsOpen,
                }))
              }
            >
              {copy(
                `SpecFlow records (${model.records.length})`,
                `Rekordy SpecFlow (${model.records.length})`,
              )}
            </DisclosureToggle>
            {recordsGroupOpen
              ? level(recordsTree, recordsFoldersOpen, 'r:', toggleRecords, true)
              : null}
          </div>
        ) : null}
      </div>
    </TreePane>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Identity, file header, diff area.
 * ---------------------------------------------------------------------------------------------- */

function Identity({
  root,
  commit,
  loading,
  controls,
}: {
  readonly root: ChangesRoot;
  readonly commit: CommitFixture | undefined;
  /** The manifest read is still running: only the facts it brings wait. */
  readonly loading: boolean;
  readonly controls?: ReactNode;
}) {
  const copy = useCopy();
  const additions = commit?.files.reduce((sum, file) => sum + file.additions, 0) ?? 0;
  const deletions = commit?.files.reduce((sum, file) => sum + file.deletions, 0) ?? 0;
  const title = commit
    ? `${commit.stepTitle} · ${copy('attempt', 'próba')} ${commit.attempt}`
    : root.title;
  const facts: { key: string; node: ReactNode; className?: string }[] = commit
    ? [
        { key: 'files', node: filesWord(copy, commit.files.length) },
        ...(commit.files.length > 0
          ? [{ key: 'counts', node: <Counts additions={additions} deletions={deletions} /> }]
          : []),
        // The Task only where the host does not name it already (Activity history).
        ...(root.host === 'activity' && commit.taskTitle
          ? [{ key: 'task', node: `${copy('Task', 'Zadanie')}: ${commit.taskTitle}` }]
          : []),
        ...(commit.workInProgress
          ? [
              {
                key: 'wip',
                className: 'text-status-attention',
                node: (
                  <>
                    <Icon name="triangle-alert" size="sm" aria-hidden="true" />
                    {copy('Work in progress, not verified', 'Praca w toku, niezweryfikowana')}
                  </>
                ),
              },
            ]
          : []),
      ]
    : [];

  return (
    <div className="grid min-w-0 gap-1" data-changes-identity="">
      <Typography
        as="h2"
        variant="title-sm"
        className="flex min-w-0 items-start gap-2 text-content-primary [overflow-wrap:anywhere]"
      >
        <span className="flex h-[1lh] shrink-0 items-center text-content-secondary">
          <Icon name={productIcons.commit} size="sm" aria-hidden="true" />
        </span>
        <span className="min-w-0">{title}</span>
      </Typography>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-body-sm text-content-muted">
          <MetaFact last={facts.length === 0 && !loading}>
            <CopyableIdentifier
              value={commit?.sha ?? root.sha}
              displayValue={root.sha.slice(0, 7)}
              copyLabel={copy('Copy commit id', 'Kopiuj identyfikator commita')}
              copiedLabel={copy('Commit id copied', 'Skopiowano identyfikator commita')}
              failedLabel={copy('Could not copy', 'Nie udało się skopiować')}
            />
          </MetaFact>
          {loading ? <Skeleton className="h-3 w-40" /> : null}
          {facts.map((fact, index) => (
            <MetaFact key={fact.key} last={index === facts.length - 1} className={fact.className}>
              {fact.node}
            </MetaFact>
          ))}
        </div>
        {controls}
      </div>
    </div>
  );
}

/**
 * One fact of the identity's metadata line with the separator AFTER it, held to the fact by a
 * non-breaking space: a wrapped line never starts with "·" (it can only end a line).
 */
function MetaFact({
  children,
  last,
  className,
}: {
  readonly children: ReactNode;
  readonly last: boolean;
  readonly className?: string | undefined;
}) {
  return (
    <span
      className={cn('inline-flex min-w-0 items-center gap-1 [overflow-wrap:anywhere]', className)}
    >
      {children}
      {last ? null : (
        <span aria-hidden="true" className="text-content-muted">
          {'\u00a0·'}
        </span>
      )}
    </span>
  );
}

/** Folder path, wrapping only at `/`, never truncated. */
function FolderPath({ path }: { readonly path: string }) {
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

function FileHeader({
  commit,
  file,
  order,
  host,
  onStep,
}: {
  readonly commit: CommitFixture;
  readonly file: ChangedFile;
  readonly order: readonly ChangedFile[];
  readonly host: ChangesHost;
  readonly onStep: (path: string) => void;
}) {
  const copy = useCopy();
  const navigation = useSecondaryNavigation();
  const index = order.findIndex((candidate) => candidate.path === file.path);
  const previous = index > 0 ? order[index - 1] : undefined;
  const next = index >= 0 && index < order.length - 1 ? order[index + 1] : undefined;
  const folder = folderOf(file.path);
  const moved = file.previousPath ? `${file.previousPath} → ${file.path}` : undefined;

  return (
    <div
      className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1"
      data-changes-file-header=""
    >
      <div className="grid min-w-0 flex-1 basis-48 gap-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-body-sm">
            <StatusLetter status={file.status} />
          </span>
          <Typography
            as="h3"
            variant="label-md"
            className="min-w-0 text-content-primary [overflow-wrap:anywhere]"
          >
            {nameOf(file.path)}
          </Typography>
          {file.additions + file.deletions > 0 ? (
            <Counts
              additions={file.additions}
              deletions={file.deletions}
              className="text-body-sm"
            />
          ) : null}
        </div>
        <Typography as="p" variant="body-sm" className="font-mono text-content-muted">
          {moved ? <FolderPath path={moved} /> : folder ? <FolderPath path={folder} /> : null}
        </Typography>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <IconButton
          size="sm"
          variant="ghost"
          icon={ChevronLeft}
          aria-label={copy('Previous file', 'Poprzedni plik')}
          title={copy('Previous file (Alt+↑)', 'Poprzedni plik (Alt+↑)')}
          disabled={!previous}
          onClick={() => previous && onStep(previous.path)}
        />
        <Typography as="span" variant="body-sm" className="px-1 tabular-nums text-content-muted">
          {copy(`${index + 1} of ${order.length}`, `${index + 1} z ${order.length}`)}
        </Typography>
        <IconButton
          size="sm"
          variant="ghost"
          icon="chevron-right"
          aria-label={copy('Next file', 'Następny plik')}
          title={copy('Next file (Alt+↓)', 'Następny plik (Alt+↓)')}
          disabled={!next}
          onClick={() => next && onStep(next.path)}
        />
        <IconButton
          size="sm"
          variant="ghost"
          icon={Copy}
          aria-label={copy('Copy path', 'Kopiuj ścieżkę')}
          title={copy('Copy path', 'Kopiuj ścieżkę')}
          onClick={() => void navigator.clipboard?.writeText(file.path).catch(() => undefined)}
        />
        {host === 'session' && file.status !== 'D' ? (
          <IconButton
            size="sm"
            variant="ghost"
            icon={ExternalLink}
            aria-label={copy('Open current version', 'Otwórz bieżącą wersję')}
            title={copy('Open current version', 'Otwórz bieżącą wersję')}
            onClick={() =>
              void navigation.openTab(currentVersionStack, {
                sessionId: 'changes-mock',
                path: file.path,
              })
            }
          />
        ) : null}
      </div>
      <span className="sr-only">{commit.sha}</span>
    </div>
  );
}

/** "Open current version": the Session's file viewer tab, reading the file's new side. */
const currentVersionStack = createWorkspaceFileStack({
  workspaceFile: (_session: string, path: string) => {
    const text = (patchOf(path) ?? '')
      .split('\n')
      .filter((line) => !/^(\+\+\+|---|@@|diff |index |new file|deleted file)/.test(line))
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

/** Lines standing for a diff that is loading, at the diff's line height. */
function DiffSkeleton({ lines = 12 }: { readonly lines?: number }) {
  return (
    <div className="nevo-diff grid min-h-0 flex-1 content-start gap-0 py-2" aria-hidden="true">
      {Array.from({ length: lines }, (_, index) => (
        <div key={index} className="flex h-5 items-center gap-3 px-3">
          <Skeleton className="h-3 w-6" />
          <Skeleton className="h-3" style={{ width: `${30 + ((index * 37) % 55)}%` }} />
        </div>
      ))}
    </div>
  );
}

/** A file that shows a line instead of a diff, or before it (contract §8). */
function DiffLine({ children }: { readonly children: ReactNode }) {
  return (
    <div className="px-4 py-4">
      <Typography as="p" variant="body-sm" className="text-content-secondary">
        {children}
      </Typography>
    </div>
  );
}

function DiffBody({
  commit,
  file,
  tab,
  store,
  split,
}: {
  readonly commit: CommitFixture;
  readonly file: ChangedFile;
  readonly tab: TabState;
  readonly store: ViewerStore;
  readonly split: boolean;
}) {
  const copy = useCopy();
  const large = isLarge(file);
  const loaded = tab.loaded.has(file.path);
  const lines = ['binary', 'rename-only', 'mode-only', 'submodule', 'symlink'].includes(
    file.special ?? '',
  );
  const patch = usePatch(commit, file.path, !lines && (!large || loaded));
  const label = copy(`Diff of ${file.path}`, `Diff pliku ${file.path}`);
  const detail = file.detail;

  if (file.special === 'binary' && detail) {
    return (
      <DiffLine>
        {copy(
          `Binary file, no text diff. ${detail.from} → ${detail.to}.`,
          `Plik binarny, bez diffu tekstowego. ${detail.from} → ${detail.to}.`,
        )}
      </DiffLine>
    );
  }

  if (file.special === 'rename-only') {
    return (
      <DiffLine>
        {copy('Renamed without content changes.', 'Zmieniono nazwę bez zmian w treści.')}
      </DiffLine>
    );
  }

  if (file.special === 'mode-only' && detail) {
    return (
      <DiffLine>
        {copy(
          `Only the file mode changed: ${detail.from} → ${detail.to}.`,
          `Zmienił się tylko tryb pliku: ${detail.from} → ${detail.to}.`,
        )}
      </DiffLine>
    );
  }

  if (file.special === 'submodule' && detail) {
    return (
      <DiffLine>
        {copy(
          `Submodule commit changed: ${detail.from} → ${detail.to}.`,
          `Zmienił się commit submodułu: ${detail.from} → ${detail.to}.`,
        )}
      </DiffLine>
    );
  }

  if (file.special === 'symlink' && detail) {
    return (
      <DiffLine>
        {copy(
          `Symbolic link target changed: ${detail.from} → ${detail.to}.`,
          `Zmienił się cel dowiązania: ${detail.from} → ${detail.to}.`,
        )}
      </DiffLine>
    );
  }

  if (large && !loaded) {
    const changed = (file.additions + file.deletions).toLocaleString(copy('en-US', 'pl-PL'));

    return (
      <div className="grid justify-items-start gap-3 px-4 py-4">
        <Typography as="p" variant="body-sm" className="text-content-secondary">
          {copy(
            `This diff is large: ${changed} lines changed.`,
            `Ten diff jest duży: zmieniono ${changed} wierszy.`,
          )}
        </Typography>
        <Button
          variant="secondary"
          size="sm"
          onClick={() =>
            store.updateTab(commit.sha, (current) => ({
              ...current,
              loaded: new Set([...current.loaded, file.path]),
            }))
          }
        >
          {copy('Load diff', 'Wczytaj diff')}
        </Button>
      </div>
    );
  }

  if (patch.isError) {
    return (
      <div className="grid justify-items-start gap-3 px-4 py-4">
        <InlineNote tone="danger">
          {copy(
            'The diff of this file could not be loaded.',
            'Nie udało się wczytać diffu tego pliku.',
          )}
        </InlineNote>
        <Button variant="secondary" size="sm" onClick={() => void patch.refetch()}>
          {copy('Retry', 'Spróbuj ponownie')}
        </Button>
      </div>
    );
  }

  if (patch.data === undefined) {
    return <DiffSkeleton />;
  }

  return (
    <DiffPane
      path={file.path}
      previousPath={file.previousPath}
      patch={patch.data}
      mode={split ? 'split' : 'unified'}
      wrap={store.prefs.wrap}
      label={label}
    />
  );
}

/* ------------------------------------------------------------------------------------------------
 * Layout by the viewer's own width (D3), the screens and the stack.
 * ---------------------------------------------------------------------------------------------- */

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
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
  }, []);

  return { ref, width };
}

const TWO_COLUMNS = 640;
const TREE_WIDTH = 240;
const SPLIT_MIN = 720;

/**
 * O2 "Changes tab opens wide": when the viewer opens, the Secondary takes the widest share the
 * workspace allows (the conversation or page keeps its minimum). DS gap: a Secondary screen cannot
 * ask for that; the mock presses End on the workspace splitter (its own keyboard contract) once the
 * splitter is there. No splitter (a phone, a stacked layout): nothing to widen.
 */
function useOpensWide(sha: string, store: ViewerStore): boolean {
  const widened = store.tab(sha).widened === true;

  useEffect(() => store.showViewer(), [store]);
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
        // A few frames for the new width to reach the viewer.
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
 * The stacked and pushed headers' titles: the commit ("Changes · 37ca67b") and the file it shows.
 * DS gap (component map): a screen's header title cannot come from its params, so the mock keeps
 * the titles of the viewer it shows last.
 */
let fileTitle: string | undefined;
let rootTitle: string | undefined;

export function showChangesTitle(sha: string) {
  rootTitle = changesTitle(sha);
}

/** Unified / Split, with Split held back (still focusable) and its reason below 720 px. */
function ModeControl({
  store,
  splitAllowed,
}: {
  readonly store: ViewerStore;
  readonly splitAllowed: boolean;
}) {
  const copy = useCopy();
  const reason = copy(
    'Split needs a wider panel: drag the divider or hide the file tree.',
    'Widok obok siebie wymaga szerszego panelu: przeciągnij separator albo ukryj drzewo plików.',
  );
  const value = store.prefs.split && splitAllowed ? 'split' : 'unified';

  return (
    <SegmentedControl
      aria-label={copy('Diff layout', 'Układ diffu')}
      value={value}
      onValueChange={(next) => {
        if (next === 'split' && !splitAllowed) {
          return;
        }

        store.updatePrefs((prefs) => ({ ...prefs, split: next === 'split' }));
      }}
      className="text-body-sm"
    >
      <SegmentedControlItem value="unified" className="py-1">
        {copy('Unified', 'Ujednolicony')}
      </SegmentedControlItem>
      {splitAllowed ? (
        <SegmentedControlItem value="split" className="py-1">
          {copy('Split', 'Obok siebie')}
        </SegmentedControlItem>
      ) : (
        // DS gap (component map): no option state `aria-disabled` with a reason; the mock holds
        // the press back and shows the reason in a tooltip and as the description.
        <Tooltip>
          <TooltipTrigger asChild>
            <SegmentedControlItem
              value="split"
              aria-disabled="true"
              aria-description={reason}
              className="cursor-not-allowed py-1 opacity-50 hover:bg-transparent hover:text-content-secondary"
              onClick={(event) => event.preventDefault()}
            >
              {copy('Split', 'Obok siebie')}
            </SegmentedControlItem>
          </TooltipTrigger>
          <TooltipContent className="max-w-72">{reason}</TooltipContent>
        </Tooltip>
      )}
    </SegmentedControl>
  );
}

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
  const content =
    error === 'not-found'
      ? {
          title: copy('This commit is not in the repository', 'Tego commita nie ma w repozytorium'),
          description: copy(
            `Commit ${short} is not on any branch of this checkout any more, for example after a rewrite of the branch.`,
            `Commita ${short} nie ma już w tym repozytorium, na przykład po przepisaniu gałęzi.`,
          ),
          retry: false,
        }
      : error === 'denied'
        ? {
            title: copy(
              'You cannot view this repository’s files.',
              'Nie możesz przeglądać plików tego repozytorium.',
            ),
            retry: false,
          }
        : {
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
      icon={productIcons.commit}
      title={content.title}
      {...(content.description ? { description: content.description } : {})}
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

function TreeSkeleton() {
  return (
    <div className="grid content-start gap-1 p-3" aria-hidden="true">
      <Skeleton className="h-9 w-full" />
      {Array.from({ length: 6 }, (_, index) => (
        <div
          key={index}
          className="flex h-8 items-center gap-2 px-2"
          style={{ paddingLeft: `${8 + (index % 3) * 16}px` }}
        >
          <Skeleton className="size-4" />
          <Skeleton className="h-3" style={{ width: `${40 + ((index * 23) % 40)}%` }} />
        </div>
      ))}
    </div>
  );
}

function ChangesScreen({ data }: SecondaryScreenProps<ChangesData, Record<never, never>>) {
  const copy = useCopy();
  const { sha, host, store } = data;
  showChangesTitle(sha);
  const nav = useSecondaryStack<ChangesPages>();
  const hosted = useSecondaryDetailHeaderHosted();
  const manifest = useManifest(sha);
  const { ref, width } = useWidth<HTMLDivElement>();
  const commit = manifest.data;
  const tab = store.tab(sha);
  const twoColumns = width >= TWO_COLUMNS;
  const treeHidden = twoColumns && store.prefs.treeHidden;
  const treeWidth = treeHidden ? 0 : TREE_WIDTH;
  const splitAllowed = width - treeWidth - 1 >= SPLIT_MIN;
  const resolved = commit ? resolvedTab(commit, tab) : undefined;
  const file = commit?.files.find((candidate) => candidate.path === resolved?.selected);
  const widened = useOpensWide(sha, store);

  // Back from the file screen: focus the row of the file it showed.
  useEffect(() => {
    const key = tab.returnFocus;
    if (!key || !commit) {
      return;
    }

    store.updateTab(sha, (current) => ({ ...current, returnFocus: undefined }));
    requestAnimationFrame(() =>
      ref.current
        ?.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(`changes:${key}`)}"] button`)
        ?.focus(),
    );
  });

  const select = (path: string) => {
    store.updateTab(sha, (current) => ({ ...current, selected: path }));
    if (!twoColumns) {
      store.updateTab(sha, (current) => ({ ...current, returnFocus: path }));
      fileTitle = nameOf(path);
      void nav.navTo('changes-file', { path });
    }
  };

  // A story that starts at a later step opens its file once the viewer has its (wide) width.
  useEffect(() => {
    if (width > 0 && commit && widened) {
      const planned = takeAutopilot('file');
      if (planned) {
        select(planned);
      }
    }
  });

  const step = (direction: 1 | -1) => {
    if (!commit || !resolved) {
      return;
    }

    const order = resolved.model.order;
    const index = order.findIndex((candidate) => candidate.path === resolved.selected);
    const target = order[index + direction];
    if (target) {
      store.updateTab(sha, (current) => ({ ...current, selected: target.path }));
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!event.altKey || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) {
      return;
    }

    if ((event.target as HTMLElement).closest('input')) {
      return;
    }

    event.preventDefault();
    step(event.key === 'ArrowDown' ? 1 : -1);
  };

  // While the manifest loads the controls hold their place, unseen: the header keeps its height.
  const holding = twoColumns && manifest.isPending;
  const controls =
    (twoColumns && commit && commit.files.length > 0) || holding ? (
      <div
        className={cn('flex shrink-0 items-center gap-1', holding && 'invisible')}
        {...(holding ? { 'aria-hidden': true, inert: true } : {})}
      >
        <ModeControl store={store} splitAllowed={splitAllowed} />
        <IconButton
          size="sm"
          variant={treeHidden ? 'secondary' : 'ghost'}
          icon={treeHidden ? PanelLeftOpen : PanelLeftClose}
          aria-label={copy('Hide file tree', 'Ukryj drzewo plików')}
          title={copy('Hide file tree', 'Ukryj drzewo plików')}
          aria-pressed={treeHidden}
          onClick={() =>
            store.updatePrefs((prefs) => ({ ...prefs, treeHidden: !prefs.treeHidden }))
          }
        />
      </div>
    ) : null;

  const identity = (
    <Identity
      root={{ sha, host, title: data.title }}
      commit={commit}
      loading={manifest.isPending}
      controls={controls}
    />
  );

  const body = (() => {
    if (manifest.isError) {
      return (
        <CommitState
          sha={sha}
          error={manifest.error.code}
          onRetry={() => void manifest.refetch()}
        />
      );
    }

    if (!commit || !resolved) {
      return twoColumns ? (
        <div className="flex min-h-0 flex-1">
          <div className="w-60 shrink-0 border-r border-border-subtle">
            <TreeSkeleton />
          </div>
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="grid gap-1 px-4 py-3">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3 w-72" />
            </div>
            <DiffSkeleton />
          </div>
        </div>
      ) : (
        <TreeSkeleton />
      );
    }

    if (commit.files.length === 0) {
      return (
        <div className={treePaneTextClassName + ' py-4'}>
          <EmptyState
            variant="inline"
            title={copy('This commit changed no files.', 'Ten commit nie zmienił żadnych plików.')}
          />
        </div>
      );
    }

    const tree = <ChangesTree commit={commit} tab={tab} store={store} onSelect={select} />;
    if (!twoColumns) {
      return <div className="flex min-h-0 flex-1 flex-col">{tree}</div>;
    }

    return (
      <div className="flex min-h-0 flex-1">
        {treeHidden ? null : (
          <div
            className="flex min-h-0 shrink-0 flex-col border-r border-border-subtle"
            style={{ width: treeWidth }}
          >
            {tree}
          </div>
        )}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {file ? (
            <>
              <div className="shrink-0 border-b border-border-subtle px-4 py-2.5">
                <FileHeader
                  commit={commit}
                  file={file}
                  order={resolved.model.order}
                  host={host}
                  onStep={(path) =>
                    store.updateTab(sha, (current) => ({ ...current, selected: path }))
                  }
                />
              </div>
              <DiffBody
                key={file.path}
                commit={commit}
                file={file}
                tab={tab}
                store={store}
                split={store.prefs.split && splitAllowed}
              />
            </>
          ) : null}
        </div>
      </div>
    );
  })();

  return (
    <AppContent className="flex h-full w-full min-w-0 flex-col">
      <div
        ref={ref}
        className="flex h-full min-h-0 w-full min-w-0 flex-col"
        onKeyDown={onKeyDown}
        data-changes-viewer={twoColumns ? 'two-columns' : 'one-column'}
      >
        {hosted ? (
          controls ? (
            <div className="flex shrink-0 justify-end border-b border-border-subtle px-4 py-2">
              {controls}
            </div>
          ) : null
        ) : (
          <div className="shrink-0 border-b border-border-subtle px-4 pt-3 pb-2.5">{identity}</div>
        )}
        {commit && resolved?.onlyRecords ? (
          <Typography as="p" variant="body-sm" className="shrink-0 px-4 pt-2 text-content-muted">
            {copy('Only SpecFlow records changed.', 'Zmieniły się tylko rekordy SpecFlow.')}
          </Typography>
        ) : null}
        {body}
      </div>
    </AppContent>
  );
}

/** The pushed root's identity in the detail header row (history hosts). */
function ChangesDetailHeader({ data }: SecondaryScreenProps<ChangesData, Record<never, never>>) {
  const manifest = useManifest(data.sha);

  return <Identity root={data} commit={manifest.data} loading={manifest.isPending} />;
}

function FileScreen({ data, params }: SecondaryScreenProps<ChangesData, { path: string }>) {
  const { sha, host, store } = data;
  const nav = useSecondaryStack<ChangesPages>();
  const hosted = useSecondaryDetailHeaderHosted();
  const manifest = useManifest(sha);
  const commit = manifest.data;
  const tab = store.tab(sha);
  const file = commit?.files.find((candidate) => candidate.path === params.path);
  const order = commit ? resolvedTab(commit, tab).model.order : [];
  // Previous / Next replace the file in place: Back still returns to the tree.
  const stepTo = (path: string) => {
    store.updateTab(sha, (current) => ({ ...current, selected: path, returnFocus: path }));
    fileTitle = nameOf(path);
    void nav.replace('changes-file', { path });
  };

  useEffect(() => store.showViewer(), [store]);

  useEffect(() => {
    store.stepFile = stepTo;

    return () => {
      if (store.stepFile === stepTo) {
        store.stepFile = undefined;
      }
    };
  });

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!event.altKey || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) {
      return;
    }

    const index = order.findIndex((candidate) => candidate.path === params.path);
    const target = order[index + (event.key === 'ArrowDown' ? 1 : -1)];
    if (target) {
      event.preventDefault();
      stepTo(target.path);
    }
  };

  return (
    <AppContent className="flex h-full w-full min-w-0 flex-col">
      <div className="flex h-full min-h-0 w-full min-w-0 flex-col" onKeyDown={onKeyDown}>
        {commit && file ? (
          <>
            {hosted ? null : (
              <div className="shrink-0 border-b border-border-subtle px-4 py-2.5">
                <FileHeader commit={commit} file={file} order={order} host={host} onStep={stepTo} />
              </div>
            )}
            <DiffBody
              key={file.path}
              commit={commit}
              file={file}
              tab={tab}
              store={store}
              split={false}
            />
          </>
        ) : (
          <DiffSkeleton />
        )}
      </div>
    </AppContent>
  );
}

function FileDetailHeader({ data, params }: SecondaryScreenProps<ChangesData, { path: string }>) {
  const manifest = useManifest(data.sha);
  const commit = manifest.data;
  const file = commit?.files.find((candidate) => candidate.path === params.path);
  if (!commit || !file) {
    return null;
  }

  const order = resolvedTab(commit, data.store.tab(data.sha)).model.order;

  return (
    <FileHeader
      commit={commit}
      file={file}
      order={order}
      host={data.host}
      onStep={(path) => data.store.stepFile?.(path)}
    />
  );
}

const wrapAction = (store: ViewerStore) => ({
  id: 'wrap-lines',
  label: translateNow('workspaceFileViewer.wrapLines'),
  icon: WrapText,
  presentation: 'icon' as const,
  direct: 'wide' as const,
  checked: store.prefs.wrap,
  onPress: () => store.updatePrefs((prefs) => ({ ...prefs, wrap: !prefs.wrap })),
});

/**
 * The viewer as a Secondary stack: a root tab per commit in a Session (D4), pushed onto a
 * history's stack (D5); `changes-file` is the one-column file screen (§4.3).
 */
export const changesStack = defineSecondaryStack<ChangesRoot, ChangesData, ChangesPages>({
  id: 'changes-viewer-mock',
  initial: 'changes',
  instanceId: ({ sha }) => `commit:${sha}`,
  tabLabel: ({ sha }) => changesTitle(sha),
  useData: ({ sha, host, title }) => {
    const store = useViewerStore();

    return { status: 'ready', data: { sha, host, title, store } };
  },
  screens: {
    changes: {
      get title() {
        return rootTitle ?? copyNow('Changes', 'Zmiany');
      },
      breadcrumbLabel: () => rootTitle ?? copyNow('Changes', 'Zmiany'),
      detailHeader: ChangesDetailHeader,
      actions: ({ data }) => [wrapAction(data.store)],
      component: ChangesScreen,
    },
    'changes-file': {
      get title() {
        return fileTitle ?? copyNow('File', 'Plik');
      },
      breadcrumbLabel: ({ path }) => nameOf(path),
      detailHeader: FileDetailHeader,
      actions: ({ data }) => [wrapAction(data.store)],
      component: FileScreen,
    },
  },
});
