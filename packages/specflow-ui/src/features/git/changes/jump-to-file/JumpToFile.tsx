import {
  useDeferredValue,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import type { CommitChangedFile } from '@nevo/specflow-contracts/documents';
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
import { textMeasurer } from '../../../../shared/text-measure/measureText';
import { Counts, StatusLetter } from '../list/fileParts';
import type { ChangesListModel } from '../list/listModel';
import { folderOf, nameOf, shortenFolder } from '../list/pathShortening';

/** A commit with more files than this offers a search (contract §6.2). */
const SEARCH_FROM = 8;

export interface JumpToFileProps {
  /** `undefined` while the manifest loads: the button is disabled. */
  readonly model: ChangesListModel | undefined;
  readonly fileCount: number;
  /** The sheet's heading: the attempt's title. */
  readonly title: string;
  /** The file whose card is at the top of the viewer when the picker opens. */
  readonly currentFile: () => string | undefined;
  /** A bottom sheet (a viewer under 640 px or a coarse pointer) instead of a popover. */
  readonly sheet: boolean;
  /** The viewer's width: the popover's width follows it. */
  readonly viewerWidth: number;
  readonly onChoose: (file: CommitChangedFile) => void;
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
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const searchable = fileCount > SEARCH_FROM;
  // A keystroke updates the field at once; the list follows when React has time (5 000 files).
  const filter = useDeferredValue(query);
  const code = useMemo(
    () => byFolder(model.code.filter((file) => matches(file, filter))),
    [model, filter],
  );
  const records = useMemo(
    () => model.records.filter((file) => matches(file, filter)),
    [model, filter],
  );

  useLayoutEffect(() => {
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

  const row = (file: CommitChangedFile) => (
    <li key={file.path}>
      <button
        type="button"
        data-jump-row={file.path}
        aria-current={file.path === current ? 'true' : undefined}
        title={file.path}
        onClick={() => onChoose(file)}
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

  const heading = (key: string, content: ReactNode, title?: string) => (
    <li
      key={key}
      aria-hidden="true"
      className="px-2 pt-2 pb-1 font-mono text-body-sm text-content-muted"
      title={title}
    >
      {content}
    </li>
  );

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
        ref={listRef}
        className={cn('min-h-0 overflow-y-auto', sheet ? 'px-2 pb-3' : 'px-1 pb-1')}
      >
        {code.length === 0 && records.length === 0 ? (
          <TreeSearchEmpty
            title={t('git.changes.noMatch', { query: filter })}
            description={t('git.changes.noMatchDescription')}
            clearLabel={t('git.changes.clearSearch')}
            onClear={() => onQuery('')}
          />
        ) : (
          <ul aria-label={t('git.changes.files')}>
            {code.flatMap(([folder, files]) => [
              ...(folder ? [heading(`f:${folder}`, <FittedFolder folder={folder} />, folder)] : []),
              ...files.map(row),
            ])}
            {records.length > 0
              ? [
                  heading(
                    'records',
                    <span className="font-sans">
                      {t('git.changes.records')} <span>{records.length}</span>
                    </span>,
                  ),
                  ...records.map(row),
                ]
              : null}
          </ul>
        )}
      </div>
    </div>
  );
}

/**
 * Jump to file (contract §6): the commit's files grouped by folder, the records last, with a
 * search from nine files on; a popover from 640 px, a bottom sheet below or on a coarse pointer.
 * Choosing a row closes it and hands the file to the viewer.
 */
export function JumpToFile({
  model,
  fileCount,
  title,
  currentFile,
  sheet,
  viewerWidth,
  onChoose,
}: JumpToFileProps) {
  const { t } = useTranslation();
  const [open, setOpenState] = useState(false);
  const [query, setQuery] = useState('');
  const [current, setCurrent] = useState<string | undefined>(undefined);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const setOpen = (next: boolean) => {
    if (next) {
      setCurrent(currentFile());
    }

    setOpenState(next);
  };

  const choose = (file: CommitChangedFile) => {
    setOpenState(false);
    onChoose(file);
  };

  const popoverWidth = useMemo(() => Math.max(360, Math.min(720, viewerWidth - 24)), [viewerWidth]);

  const trigger = (
    <Button
      variant="secondary"
      size="sm"
      leadingIcon="list"
      trailingIcon="chevron-down"
      disabled={!model}
      title={t('git.changes.jumpToFileHint')}
      className={cn(
        'pointer-coarse:h-11',
        sheet && 'min-w-0 flex-1 justify-start [&>span:last-child]:ml-auto',
      )}
      onClick={sheet ? () => setOpen(true) : undefined}
      data-changes-jump=""
    >
      {t('git.changes.jumpToFile')}
    </Button>
  );

  const list = model ? (
    <JumpList
      model={model}
      fileCount={fileCount}
      current={current}
      query={query}
      sheet={sheet}
      autoFocusSearch={!sheet}
      onQuery={setQuery}
      onChoose={choose}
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
            closeLabel={t('git.changes.close')}
            onOpenAutoFocus={(event) => {
              // The sheet itself takes focus: no keyboard over the list on a phone.
              event.preventDefault();
              sheetRef.current?.focus();
            }}
          >
            <DrawerHeader>
              <DrawerTitle className="[overflow-wrap:anywhere]">{title}</DrawerTitle>
              <DrawerDescription>
                {t('git.changes.filesChanged', { count: fileCount })}
              </DrawerDescription>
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
      >
        {list}
      </PopoverContent>
    </Popover>
  );
}
