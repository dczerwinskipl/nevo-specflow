import {
  useCallback,
  useDeferredValue,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from 'react';
import { useTranslation } from 'react-i18next';
import type { CommitChanges } from '@nevo/specflow-contracts/documents';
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
import type { ChangedFile } from '../api';
import { FileList, useFileList } from '../list/FileList';
import { FileRow, fileRowHeight } from '../list/FileRow';
import { Counts } from '../list/fileParts';
import type { ChangesListModel } from '../list/listModel';
import type { HostParts } from '../viewerFrame';

/** A commit with more files than this offers a search. */
const SEARCH_FROM = 8;

/** What the picker lists: the list's model and the commit's totals, and what the host says of the files. */
export interface JumpFiles {
  readonly model: ChangesListModel;
  readonly totals: CommitChanges['totals'];
  readonly hostParts?: HostParts | undefined;
}

function matches(file: ChangedFile, query: string): boolean {
  const needle = query.trim().toLowerCase();

  return (
    !needle ||
    file.path.toLowerCase().includes(needle) ||
    (file.previousPath?.toLowerCase().includes(needle) ?? false)
  );
}

const heightOf =
  (isNarrow: boolean) =>
  ({ path }: ChangedFile) =>
    fileRowHeight(path, isNarrow, true);
const SHEET_HEIGHT = heightOf(true);
const POPOVER_HEIGHT = heightOf(false);

function JumpList({
  files: { model, totals, hostParts },
  current,
  query,
  sheet,
  autoFocusSearch,
  onQuery,
  onChoose,
}: {
  readonly files: JumpFiles;
  readonly current: string | undefined;
  readonly query: string;
  readonly sheet: boolean;
  readonly autoFocusSearch: boolean;
  readonly onQuery: (query: string) => void;
  readonly onChoose: (file: ChangedFile) => void;
}) {
  const { t } = useTranslation();
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const searchable = totals.files > SEARCH_FROM;
  // A keystroke updates the field at once; the list follows when React has time (5 000 files).
  const filter = useDeferredValue(query);
  // Every file of the commit is searched, also the many that are not in the page.
  const files = useMemo(
    () => [...model.code, ...model.records].filter((file) => matches(file, filter)),
    [model, filter],
  );
  const list = useFileList(files, sheet ? SHEET_HEIGHT : POPOVER_HEIGHT);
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
  const onRow = useCallback((file: ChangedFile) => choose.current(file), []);

  return (
    <div className="flex min-h-0 flex-col" onKeyDown={list.onKeyDown}>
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
      {hostParts && !sheet ? (
        // The sheet has it in its heading.
        <p
          className={cn(
            'px-3 pb-2 text-body-sm text-content-secondary empty:hidden',
            !searchable && 'pt-2',
          )}
        >
          <hostParts.Summary />
        </p>
      ) : null}
      <div
        ref={setScroller}
        className={cn('min-h-0 overflow-y-auto', sheet ? 'px-2 pb-3' : 'px-1 pb-1')}
      >
        {files.length === 0 ? (
          <TreeSearchEmpty
            title={t('git.changes.noMatch', { query: filter })}
            description={t('git.changes.noMatchDescription')}
            clearLabel={t('git.changes.clearSearch')}
            onClear={() => onQuery('')}
          />
        ) : (
          <FileList list={list} scroller={scroller} label={t('git.changes.files')}>
            {(file) => (
              <FileRow
                isInFolder
                file={file}
                isNarrow={sheet}
                selected={file.path === current}
                onOpen={onRow}
                State={hostParts?.RowState}
              />
            )}
          </FileList>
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
  readonly onChoose: (file: ChangedFile) => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const { choosing, onCloseAutoFocus } = useFocusAfterChoice();
  const { totals, hostParts } = files;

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
            {hostParts ? (
              <span className="before:mr-1.5 before:content-['·'] empty:hidden">
                <hostParts.Summary />
              </span>
            ) : null}
          </DrawerDescription>
        </DrawerHeader>
        <DrawerBody className="flex min-h-0 flex-col p-0">
          <JumpList
            files={files}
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
  readonly onChoose: (file: ChangedFile) => void;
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
                content?.querySelector<HTMLElement>('[data-focus-key][aria-current="true"]') ??
                content?.querySelector<HTMLElement>('[data-focus-key]')
              )?.focus(),
            );
          }
        }}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        {files ? (
          <JumpList
            files={files}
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
