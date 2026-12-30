import { memo, type ComponentType, type ReactNode } from 'react';
import { Icon, cn } from '@nevo/ui';
import { useCoarsePointer } from '../../../../shared/pointer/useCoarsePointer';
import { Counts, StatusLetter } from './fileParts';
import type { RowFile } from './listModel';
import { useFittedPath } from './pathFit';
import { folderOf } from './pathShortening';

/** A row's heights in px: beside a mouse, under a finger, and with its folder above the name. */
const ROW = 32;
const TOUCH_ROW = 44;
const TWO_LINES = 48;

const hasTwoLines = (path: string, isNarrow: boolean, isInFolder: boolean) =>
  isNarrow && !isInFolder && folderOf(path) !== '';

export const fileRowHeight = (path: string, isNarrow: boolean, isInFolder = false): number =>
  !isNarrow ? ROW : hasTwoLines(path, isNarrow, isInFolder) ? TWO_LINES : TOUCH_ROW;

export interface FileRowProps<File extends RowFile = RowFile> {
  readonly file: File;
  /** Under the name of its folder, so without it in the row. */
  readonly isInFolder?: boolean;
  /** Its folder stands above its name. Without it the pointer decides: under a finger it does. */
  readonly isNarrow?: boolean | undefined;
  readonly selected?: boolean;
  /** Absent where the reader may not see the changes: the row is then a plain line. */
  readonly onOpen?: ((file: File) => void) | undefined;
  /** Of a card's header, which gives the row its height: the row opens and closes the card. */
  readonly card?: { readonly toggleId: string; readonly expanded: boolean } | undefined;
  /** On touch it leads to a screen of its own, which a chevron says. */
  readonly opensScreen?: boolean;
  /** What a list says of the file beside its changes. */
  readonly children?: ReactNode;
  /** The same from a host (`HostParts.RowState`), which knows it by the path. */
  readonly State?: ComponentType<{ readonly path: string }> | undefined;
}

/** The status, the folder and the name, and the counts of a file. */
function Parts({
  file,
  isInFolder = false,
  isNarrow,
}: Pick<FileRowProps, 'file' | 'isInFolder'> & { readonly isNarrow: boolean }) {
  const { path, status, additions = 0, deletions = 0, uncounted = false } = file;
  const folder = isInFolder ? '' : folderOf(path);
  const twoLines = hasTwoLines(path, isNarrow, isInFolder);
  const { ref, ...fitted } = useFittedPath(file, !twoLines, isInFolder);
  // Read whole, however much of it is shown.
  const wholeFolder = folder ? <span className="sr-only">{folder}</span> : null;

  return (
    <>
      <span className="text-body-sm">
        {/* A file of a conflict is one that both sides changed. */}
        <StatusLetter status={status === 'U' ? 'M' : status} />
      </span>
      {twoLines ? (
        <span className="flex min-w-0 flex-1 flex-col" data-changes-two-lines="">
          <span
            aria-hidden="true"
            className="truncate font-mono text-body-sm leading-4 text-content-muted"
            data-changes-folder=""
          >
            {fitted.folder}
          </span>
          <span ref={ref} className="flex min-w-0 items-center" data-changes-path-box="">
            {wholeFolder}
            <span className="truncate text-label-md text-content-primary" data-changes-name="">
              {fitted.name}
            </span>
          </span>
        </span>
      ) : (
        <span
          ref={ref}
          className="flex min-w-0 flex-1 items-baseline gap-1.5 overflow-hidden whitespace-nowrap"
          data-changes-path-box=""
        >
          {folder ? (
            <span
              aria-hidden="true"
              className="shrink-0 font-mono text-body-sm text-content-muted"
              data-changes-folder=""
            >
              {fitted.folder}
            </span>
          ) : null}
          {wholeFolder}
          <span className="shrink-0 text-label-md text-content-primary" data-changes-name="">
            {fitted.name}
          </span>
        </span>
      )}
      {additions + deletions > 0 && !uncounted ? (
        <Counts additions={additions} deletions={deletions} className="text-body-sm" />
      ) : null}
    </>
  );
}

const LINE = 'flex w-full min-w-0 items-center gap-2 text-left';

function Row<File extends RowFile>({
  file,
  isInFolder = false,
  isNarrow: asked,
  selected = false,
  onOpen,
  card,
  opensScreen = false,
  children,
  State,
}: FileRowProps<File>) {
  const isTouch = useCoarsePointer();
  const isNarrow = asked ?? isTouch;
  const { path } = file;
  const parts = (
    <>
      <Parts file={file} isInFolder={isInFolder} isNarrow={isNarrow} />
      {children}
      {State ? <State path={path} /> : null}
    </>
  );
  if (card) {
    return (
      <button
        type="button"
        id={card.toggleId}
        data-changes-file-toggle={path}
        aria-expanded={card.expanded}
        title={path}
        onClick={() => onOpen?.(file)}
        // The whole header is the focus ring's frame.
        className={cn(LINE, 'flex-1 rounded-control pl-1 outline-none hover:bg-surface-hover')}
      >
        <Icon
          name="chevron-right"
          size="sm"
          aria-hidden="true"
          className={cn(
            'shrink-0 text-content-muted transition-transform',
            card.expanded && 'rotate-90',
          )}
        />
        {parts}
      </button>
    );
  }

  const style = { height: fileRowHeight(path, isNarrow, isInFolder) };

  return !onOpen ? (
    <div className={cn(LINE, 'px-2')} style={style} title={path} data-focus-key={path}>
      {parts}
    </div>
  ) : (
    <button
      type="button"
      aria-current={selected || undefined}
      title={path}
      onClick={() => onOpen(file)}
      className={cn(
        LINE,
        'cursor-pointer rounded-control px-2 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring',
        selected ? 'bg-surface-selected' : 'hover:bg-surface-hover',
      )}
      style={style}
      data-focus-key={path}
    >
      {parts}
      {opensScreen ? (
        <Icon
          name="chevron-right"
          size="sm"
          aria-hidden="true"
          className="hidden shrink-0 text-content-muted pointer-coarse:block"
        />
      ) : null}
    </button>
  );
}

/**
 * One changed file, wherever files are listed (changes-viewer.md, "One row of a file"): the header
 * of its card, the picker, the lists of the Branch page and the files of a merge.
 */
export const FileRow = memo(Row) as typeof Row;
