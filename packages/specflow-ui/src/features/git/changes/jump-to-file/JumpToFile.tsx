import {
  memo,
  useCallback,
  useDeferredValue,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from 'react';
import { useTranslation } from 'react-i18next';
import type { CommitChangedFile, CommitChanges } from '@nevo/specflow-contracts/documents';
import {
  Button,
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  Popover,
  PopoverContent,
  PopoverTrigger,
  cn,
} from '@nevo/ui';
import { TreeSearchBar, TreeSearchEmpty, TreeSearchField } from '../../../../shared/document-tree';
import { WindowedRows, useRowKeys, type WindowedRow } from '../../../../shared/windowed-list';
import { textMeasurer } from '../../../../shared/text-measure/measureText';
import { Counts, StatusLetter } from '../list/fileParts';
import type { ChangesListModel } from '../list/listModel';
import { folderOf, nameOf, shortenFolder } from '../list/pathShortening';

/** A commit with more files than this offers a search. */
const SEARCH_FROM = 8;

/** What the picker lists: the list's model and the commit's totals. */
export interface JumpFiles {
  readonly model: ChangesListModel;
  readonly totals: CommitChanges['totals'];
}

function matches(file: CommitChangedFile, query: string): boolean {
  const needle = query.trim().toLowerCase();

  return (
    !needle ||
    file.path.toLowerCase().includes(needle) ||
    (file.previousPath?.toLowerCase().includes(needle) ?? false)
  );
}

function byFolder(files: readonly CommitChangedFile[]) {
  const groups = new Map<string, CommitChangedFile[]>();
  for (const file of files) {
    const folder = folderOf(file.path);
    const group = groups.get(folder);
    if (group) {
      group.push(file);
    } else {
      groups.set(folder, [file]);
    }
  }

  return [...groups.entries()];
}

/** A folder heading shortened from its middle to its line; the full folder in its tooltip. */
function FittedFolder({ folder }: { readonly folder: string }) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const [text, setText] = useState(folder);

  useLayoutEffect(() => {
    const node = ref.current;
    const measure = node ? textMeasurer(node) : null;
    if (!node || !measure) {
      return;
    }

    const width = node.getBoundingClientRect().width;
    setText(width > 0 ? shortenFolder(folder, (candidate) => measure(candidate) <= width) : folder);
  }, [folder]);

  return (
    <span ref={ref} className="block min-w-0 overflow-hidden whitespace-nowrap">
      {text}
    </span>
  );
}

type JumpItem =
  | { readonly kind: 'folder'; readonly folder: string }
  | { readonly kind: 'records'; readonly count: number }
  | { readonly kind: 'file'; readonly file: CommitChangedFile };

/** The heights of the picker's lines, in px: a file (`h-8`, on a sheet `h-11`) and a heading. */
const ROW_HEIGHT = 32;
const SHEET_ROW_HEIGHT = 44;
const HEADING_HEIGHT = 28;

function jumpItems(
  code: readonly (readonly [string, readonly CommitChangedFile[]])[],
  records: readonly CommitChangedFile[],
): readonly JumpItem[] {
  const items: JumpItem[] = [];
  for (const [folder, files] of code) {
    if (folder) {
      items.push({ kind: 'folder', folder });
    }

    for (const file of files) {
      items.push({ kind: 'file', file });
    }
  }

  if (records.length > 0) {
    items.push({ kind: 'records', count: records.length });
    for (const file of records) {
      items.push({ kind: 'file', file });
    }
  }

  return items;
}

const jumpRow = (item: JumpItem, sheet: boolean): WindowedRow =>
  item.kind === 'file'
    ? { key: item.file.path, height: sheet ? SHEET_ROW_HEIGHT : ROW_HEIGHT }
    : {
        key: item.kind === 'folder' ? `f:${item.folder}` : 'records',
        height: HEADING_HEIGHT,
        heading: true,
      };

/** One file of the picker (memoised: a narrower filter keeps the rows it still shows). */
const JumpRow = memo(function JumpRow({
  file,
  current,
  sheet,
  onChoose,
}: {
  readonly file: CommitChangedFile;
  readonly current: boolean;
  readonly sheet: boolean;
  readonly onChoose: (file: CommitChangedFile) => void;
}) {
  return (
    <button
      type="button"
      data-jump-row={file.path}
      aria-current={current ? 'true' : undefined}
      title={file.path}
      onClick={() => onChoose(file)}
      className={cn(
        'flex w-full min-w-0 items-center gap-2 rounded-control px-2 text-left text-body-md outline-none',
        sheet ? 'h-11' : 'h-8',
        'hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring',
        current && 'bg-surface-selected',
      )}
    >
      <StatusLetter status={file.status} />
      <span className="min-w-0 flex-1 truncate text-content-primary">{nameOf(file.path)}</span>
      {file.additions + file.deletions > 0 ? (
        <Counts additions={file.additions} deletions={file.deletions} className="text-body-sm" />
      ) : null}
    </button>
  );
});

function JumpList({
  model,
  fileCount,
  current,
  query,
  sheet,
  autoFocusSearch,
  onQuery,
  onChoose,
}: {
  readonly model: ChangesListModel;
  readonly fileCount: number;
  readonly current: string | undefined;
  readonly query: string;
  readonly sheet: boolean;
  readonly autoFocusSearch: boolean;
  readonly onQuery: (query: string) => void;
  readonly onChoose: (file: CommitChangedFile) => void;
}) {
  const { t } = useTranslation();
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const searchable = fileCount > SEARCH_FROM;
  // A keystroke updates the field at once; the list follows when React has time (5 000 files).
  const filter = useDeferredValue(query);
  // Every file of the commit is searched, also the many that are not in the page.
  const items = useMemo(
    () =>
      jumpItems(
        byFolder(model.code.filter((file) => matches(file, filter))),
        model.records.filter((file) => matches(file, filter)),
      ),
    [model, filter],
  );
  const rows = useMemo(() => items.map((item) => jumpRow(item, sheet)), [items, sheet]);
  const { focus, onKeyDown } = useRowKeys(rows);
  // The first match is seen wherever the list was scrolled to.
  useLayoutEffect(() => {
    scroller?.scrollTo?.({ top: 0 });
  }, [scroller, filter]);

  useLayoutEffect(() => {
    if (autoFocusSearch && searchable) {
      inputRef.current?.focus();
    }
  }, [autoFocusSearch, searchable]);

  // The rows keep their elements while the field changes: a keystroke renders the field alone.
  const choose = useRef(onChoose);
  useLayoutEffect(() => {
    choose.current = onChoose;
  }, [onChoose]);
  const onRow = useCallback((file: CommitChangedFile) => choose.current(file), []);

  return (
    <div className="flex min-h-0 flex-col" onKeyDown={onKeyDown}>
      {searchable ? (
        <TreeSearchBar className={sheet ? 'px-4 pt-0' : 'p-2'}>
          <TreeSearchField
            inputRef={inputRef}
            className="flex-1"
            label={t('git.changes.findFile')}
            value={query}
            onChange={onQuery}
            onClear={() => onQuery('')}
          />
        </TreeSearchBar>
      ) : null}
      <div
        ref={setScroller}
        className={cn('min-h-0 overflow-y-auto', sheet ? 'px-2 pb-3' : 'px-1 pb-1')}
      >
        {items.length === 0 ? (
          <TreeSearchEmpty
            title={t('git.changes.noMatch', { query: filter })}
            description={t('git.changes.noMatchDescription')}
            clearLabel={t('git.changes.clearSearch')}
            onClear={() => onQuery('')}
          />
        ) : (
          <WindowedRows
            rows={rows}
            scroller={scroller}
            label={t('git.changes.files')}
            focus={focus}
          >
            {(index) => {
              const item = items[index];
              switch (item?.kind) {
                case 'folder':
                  return (
                    <span
                      className="block px-2 pt-2 pb-1 font-mono text-body-sm text-content-muted"
                      title={item.folder}
                    >
                      <FittedFolder folder={item.folder} />
                    </span>
                  );
                case 'records':
                  return (
                    <span className="block px-2 pt-2 pb-1 font-sans text-body-sm text-content-muted">
                      {t('git.changes.records')} <span>{item.count}</span>
                    </span>
                  );
                case 'file':
                  return (
                    <JumpRow
                      file={item.file}
                      current={item.file.path === current}
                      sheet={sheet}
                      onChoose={onRow}
                    />
                  );
                default:
                  return null;
              }
            }}
          </WindowedRows>
        )}
      </div>
    </div>
  );
}

/**
 * The picker gives the focus back to its button when it is closed, but not after a choice: the file's
 * header has it by then. (The picker leaves the page only once its closing animation has ended.)
 */
function useFocusAfterChoice() {
  const chosen = useRef(false);

  return {
    choosing: () => {
      chosen.current = true;
    },
    onCloseAutoFocus: (event: Event) => {
      if (chosen.current) {
        event.preventDefault();
      }

      chosen.current = false;
    },
  };
}

/**
 * The changed files as a bottom sheet (changes-viewer.md, "Jump to file"): "Changed files", the
 * commit's counts, the search and the list. Choosing a row closes it and hands the file over. Its
 * trigger is the host's: the files pill on a phone, the Jump to file button in a pane.
 */
export function JumpToFileSheet({
  files,
  open,
  current,
  onOpenChange,
  onChoose,
}: {
  readonly files: JumpFiles;
  readonly open: boolean;
  /** The file at the top of the viewer when the sheet opened: marked as current. */
  readonly current: string | undefined;
  readonly onOpenChange: (open: boolean) => void;
  readonly onChoose: (file: CommitChangedFile) => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const { choosing, onCloseAutoFocus } = useFocusAfterChoice();
  const { totals } = files;

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent
        ref={sheetRef}
        side="bottom"
        closeLabel={t('git.changes.close')}
        onOpenAutoFocus={(event) => {
          // The sheet itself takes focus: no keyboard over the list on a phone.
          event.preventDefault();
          sheetRef.current?.focus();
        }}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DrawerHeader>
          <DrawerTitle>{t('git.changes.changedFiles')}</DrawerTitle>
          {/* "6 files · +183 −8": the title already says the files changed. */}
          <DrawerDescription className="flex flex-wrap items-baseline gap-x-1.5">
            <span>{t('git.changes.fileCount', { count: totals.files })}</span>
            {totals.additions + totals.deletions > 0 ? (
              <>
                <span aria-hidden="true">·</span>
                <Counts additions={totals.additions} deletions={totals.deletions} />
              </>
            ) : null}
          </DrawerDescription>
        </DrawerHeader>
        <DrawerBody className="flex min-h-0 flex-col p-0">
          <JumpList
            model={files.model}
            fileCount={totals.files}
            current={current}
            query={query}
            sheet
            autoFocusSearch={false}
            onQuery={setQuery}
            onChoose={(file) => {
              choosing();
              onOpenChange(false);
              onChoose(file);
            }}
          />
        </DrawerBody>
      </DrawerContent>
    </Drawer>
  );
}

/**
 * The trigger of Jump to file (changes-viewer.md, "Jump to file"): "6 files" between the list icon
 * and a chevron, drawn as the Documents switcher is (a small ghost button): in a pane's toolbar,
 * and on a phone in the stacked header and again in the floating navigation row. Other button
 * props (a popover trigger's) pass through.
 */
export function FilesPill({
  fileCount,
  expanded,
  onOpen,
  onClick,
  ...props
}: Omit<ComponentProps<typeof Button>, 'children'> & {
  /** `undefined` while the manifest loads: the pill is disabled and reads "Files". */
  readonly fileCount: number | undefined;
  readonly expanded: boolean;
  /** Absent where a popover trigger opens it (its `onClick`). */
  readonly onOpen?: () => void;
}) {
  const { t } = useTranslation();

  return (
    <Button
      variant="ghost"
      size="sm"
      leadingIcon="list"
      trailingIcon="chevron-down"
      labelOverflow="truncate"
      className="min-w-0 max-w-full"
      disabled={fileCount === undefined}
      aria-haspopup="dialog"
      aria-expanded={expanded}
      aria-label={
        fileCount === undefined
          ? t('git.changes.files')
          : t('git.changes.filesPillLabel', { count: fileCount })
      }
      data-changes-files-pill=""
      {...props}
      onClick={(event) => {
        onClick?.(event);
        onOpen?.();
      }}
    >
      {fileCount === undefined
        ? t('git.changes.files')
        : t('git.changes.fileCount', { count: fileCount })}
    </Button>
  );
}

export interface JumpToFileProps {
  /** `undefined` while the manifest loads: the button is disabled. */
  readonly files: JumpFiles | undefined;
  /** The file whose card is at the top of the viewer when the picker opens. */
  readonly currentFile: () => string | undefined;
  /** The bottom sheet (a viewer under 640 px or a coarse pointer) instead of a popover. */
  readonly sheet: boolean;
  /** The viewer's width: the popover's width follows it. */
  readonly viewerWidth: number;
  readonly onChoose: (file: CommitChangedFile) => void;
}

/**
 * Jump to file in the viewer's own toolbar, in a pane (changes-viewer.md, "Jump to file"): the
 * files pill opens the commit's files grouped by folder, the records last, with a search from nine
 * files on; a popover from 640 px (its end on the pill's), the bottom sheet below or on a coarse
 * pointer.
 */
export function JumpToFile({ files, currentFile, sheet, viewerWidth, onChoose }: JumpToFileProps) {
  const { t } = useTranslation();
  const [open, setOpenState] = useState(false);
  const [query, setQuery] = useState('');
  const [current, setCurrent] = useState<string | undefined>(undefined);
  const { choosing, onCloseAutoFocus } = useFocusAfterChoice();
  const setOpen = (next: boolean) => {
    if (next) {
      setCurrent(currentFile());
    }

    setOpenState(next);
  };

  const popoverWidth = useMemo(() => Math.max(360, Math.min(720, viewerWidth - 24)), [viewerWidth]);
  const fileCount = files?.totals.files ?? 0;
  // The popover stays over the viewer: anchored at the pill's end, it shifts to stay inside it.
  const [triggerElement, setTriggerElement] = useState<HTMLButtonElement | null>(null);
  const viewer = triggerElement?.closest<HTMLElement>('[data-changes-viewer]') ?? undefined;

  // The files pill, as on a phone; its tooltip names the keyboard moves between files.
  const trigger = (
    <FilesPill
      ref={setTriggerElement}
      fileCount={files?.totals.files}
      expanded={open}
      title={t('git.changes.jumpToFileHint')}
      onOpen={sheet ? () => setOpen(true) : undefined}
      data-changes-jump=""
    />
  );

  if (sheet) {
    return (
      <>
        {trigger}
        {files ? (
          <JumpToFileSheet
            files={files}
            open={open}
            current={current}
            onOpenChange={setOpen}
            onChoose={onChoose}
          />
        ) : null}
      </>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align="end"
        collisionBoundary={viewer}
        aria-label={t('git.changes.jumpToFile')}
        className="flex max-h-[60vh] w-[var(--changes-jump-width)] max-w-[calc(100vw-1.5rem)] flex-col p-0"
        style={{ ['--changes-jump-width' as string]: `${popoverWidth}px` }}
        onOpenAutoFocus={(event) => {
          if (fileCount <= SEARCH_FROM) {
            // No search: focus the current row (or the first).
            event.preventDefault();
            const content = event.currentTarget as HTMLElement | null;
            requestAnimationFrame(() =>
              (
                content?.querySelector<HTMLElement>('[data-jump-row][aria-current="true"]') ??
                content?.querySelector<HTMLElement>('[data-jump-row]')
              )?.focus(),
            );
          }
        }}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        {files ? (
          <JumpList
            model={files.model}
            fileCount={fileCount}
            current={current}
            query={query}
            sheet={false}
            autoFocusSearch
            onQuery={setQuery}
            onChoose={(file) => {
              choosing();
              setOpenState(false);
              onChoose(file);
            }}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
