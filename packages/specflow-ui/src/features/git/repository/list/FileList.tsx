import { useMemo } from 'react';
import { cn, useAppContentScrollOwner, useWorkspaceBodyScroll } from '@nevo/ui';
import { useCoarsePointer } from '../../../../shared/pointer/useCoarsePointer';
import { WindowedRows, useRowKeys, type WindowedRow } from '../../../../shared/windowed-list';
import type { PageFile } from '../model/model';
import { FileRow, Name, type RowEntry } from '../sections/Row';

const folderOf = (path: string) => path.slice(0, Math.max(path.lastIndexOf('/'), 0));

type Line =
  | { readonly kind: 'folder'; readonly folder: string; readonly isFirst: boolean }
  | { readonly kind: 'file'; readonly file: PageFile };

/** The heights of a list's lines, in px: `Row`'s, and a folder's with the space above it. */
const ROW = 28;
const TOUCH_ROW = 44;
const FOLDER = 24;
const FOLDER_GAP = 12;

/** Files under the name of their folder, which so stands once. */
function linesOf(files: readonly PageFile[]): readonly Line[] {
  const folders = new Map<string, PageFile[]>();
  for (const file of files) {
    const folder = folderOf(file.path);
    const inside = folders.get(folder);
    if (inside) {
      inside.push(file);
    } else {
      folders.set(folder, [file]);
    }
  }

  return [...folders].flatMap(([folder, inside], index): readonly Line[] => [
    ...(folder ? [{ kind: 'folder', folder, isFirst: index === 0 } as const] : []),
    ...inside.map((file) => ({ kind: 'file', file }) as const),
  ]);
}

/** Files by their folder; the keys of the list belong around it and its search field. */
export function useFileList(files: readonly PageFile[]) {
  const isTouch = useCoarsePointer();
  const lines = useMemo(() => linesOf(files), [files]);
  const rows = useMemo(
    () =>
      lines.map((line): WindowedRow =>
        line.kind === 'file'
          ? { key: line.file.path, height: isTouch ? TOUCH_ROW : ROW }
          : {
              key: `folder:${line.folder}`,
              height: line.isFirst ? FOLDER : FOLDER + FOLDER_GAP,
              heading: true,
            },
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
  // A phone scrolls its whole screen, a column its own body.
  const owner = useAppContentScrollOwner();
  const body = useWorkspaceBodyScroll();

  return (
    <WindowedRows rows={rows} scroller={owner ? owner.element : body} label={label} focus={focus}>
      {(index) => {
        const line = lines[index];
        if (!line) {
          return null;
        }

        return line.kind === 'file' ? (
          <FileRow isInFolder file={line.file} {...entryOf(line.file.path)} />
        ) : (
          <span
            className={cn(
              'flex min-w-0 pb-1 text-body-sm font-medium text-content-secondary',
              !line.isFirst && 'pt-3',
            )}
            title={line.folder}
          >
            <Name text={line.folder} className="min-w-0" />
          </span>
        );
      }}
    </WindowedRows>
  );
}
