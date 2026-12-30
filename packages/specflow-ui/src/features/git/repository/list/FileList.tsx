import { useMemo } from 'react';

import { useCoarsePointer } from '../../../../shared/pointer/useCoarsePointer';
import { WindowedRows, useRowKeys, type WindowedRow } from '../../../../shared/windowed-list';
import type { PageFile } from '../model/model';
import { FileRow, type RowEntry } from '../sections/Row';
import { FolderName, byFolder, folderRow, useListScroller } from './folders';

/** The height of a file's line, in px: `Row`'s. */
const ROW = 28;
const TOUCH_ROW = 44;

/** Files by their folder; the keys of the list belong around it and its search field. */
export function useFileList(files: readonly PageFile[]) {
  const isTouch = useCoarsePointer();
  const lines = useMemo(() => byFolder(files), [files]);
  const rows = useMemo(
    () =>
      lines.map((line): WindowedRow =>
        line.kind === 'file'
          ? { key: line.file.path, height: isTouch ? TOUCH_ROW : ROW }
          : folderRow(line),
      ),
    [lines, isTouch],
  );

  return { lines, rows, ...useRowKeys(rows) };
}

/** However many files there are, only the rows near what is seen are in the page. */
export function FileList({
  list: { lines, rows, focus },
  label,
  entryOf,
}: {
  readonly list: ReturnType<typeof useFileList>;
  readonly label: string;
  readonly entryOf: (path: string) => RowEntry;
}) {
  const scroller = useListScroller();

  return (
    <WindowedRows
      rows={rows}
      scroller={scroller}
      label={label}
      focus={focus}
      start={lines.findIndex((line) => line.kind === 'file' && entryOf(line.file.path).selected)}
    >
      {(index) => {
        const line = lines[index];
        if (!line) {
          return null;
        }

        return line.kind === 'file' ? (
          <FileRow isInFolder file={line.file} {...entryOf(line.file.path)} />
        ) : (
          <FolderName line={line} />
        );
      }}
    </WindowedRows>
  );
}
