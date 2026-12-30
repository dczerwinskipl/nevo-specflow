import { useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { WindowedRows, useRowKeys, type WindowedRow } from '../../../../shared/windowed-list';
import { useFittedFolder } from './pathFit';
import { folderOf } from './pathShortening';

/** A line that names what follows, in px. */
const HEADING = 28;

type Line<File> =
  | { readonly kind: 'folder'; readonly folder: string }
  | { readonly kind: 'records'; readonly count: number }
  | { readonly kind: 'file'; readonly file: File };

interface Listed {
  readonly path: string;
  readonly kind?: string;
}

const fileLine = <File,>(file: File): Line<File> => ({ kind: 'file', file });

/** Files under the name of their folder, which so stands once; the SpecFlow records at the end. */
function linesOf<File extends Listed>(files: readonly File[]): readonly Line<File>[] {
  const folders = new Map<string, File[]>();
  const records: File[] = [];
  for (const file of files) {
    const folder = folderOf(file.path);
    const group = file.kind === 'specflow-record' ? records : folders.get(folder);
    if (group) {
      group.push(file);
    } else {
      folders.set(folder, [file]);
    }
  }

  return [
    ...[...folders].flatMap(([folder, inside]) => [
      ...(folder ? [{ kind: 'folder', folder } as const] : []),
      ...inside.map(fileLine),
    ]),
    ...(records.length > 0 ? [{ kind: 'records', count: records.length } as const] : []),
    ...records.map(fileLine),
  ];
}

/** Keep `files` and `heightOf` while they are the same. */
export function useFileList<File extends Listed>(
  files: readonly File[],
  heightOf: (file: File) => number,
  /** Without it every file has its folder in its row. */
  isGrouped = true,
) {
  const lines = useMemo(
    () => (isGrouped ? linesOf(files) : files.map(fileLine)),
    [files, isGrouped],
  );
  const rows = useMemo(
    () =>
      lines.map((line): WindowedRow =>
        line.kind === 'file'
          ? { key: line.file.path, height: heightOf(line.file) }
          : {
              key: line.kind === 'folder' ? `folder:${line.folder}` : 'records',
              height: HEADING,
              heading: true,
            },
      ),
    [lines, heightOf],
  );

  return { lines, rows, ...useRowKeys(rows) };
}

const HEADING_LINE = 'block px-2 pt-2 pb-1 text-body-sm text-content-muted';

function Folder({ folder }: { readonly folder: string }) {
  const { text, ref } = useFittedFolder(folder);

  return (
    <span className={`${HEADING_LINE} font-mono`} title={folder}>
      <span ref={ref} className="block min-w-0 overflow-hidden whitespace-nowrap">
        {text}
      </span>
    </span>
  );
}

/**
 * Changed files grouped by their folder, as the picker and the full lists of the Branch page show
 * them (changes-viewer.md, "One row of a file"). However many there are, only the rows near what is
 * seen are in the page.
 */
export function FileList<File extends Listed>({
  list: { lines, rows, focus },
  scroller,
  label,
  start,
  children,
}: {
  readonly list: {
    readonly lines: readonly Line<File>[];
    readonly rows: readonly WindowedRow[];
    readonly focus: ReturnType<typeof useRowKeys>['focus'];
  };
  readonly scroller: HTMLElement | null;
  readonly label: string;
  /** The file the list opens at; without one at its beginning. */
  readonly start?: string | undefined;
  readonly children: (file: File) => ReactNode;
}) {
  const { t } = useTranslation();

  return (
    <WindowedRows
      rows={rows}
      scroller={scroller}
      label={label}
      focus={focus}
      start={start === undefined ? undefined : rows.findIndex(({ key }) => key === start)}
    >
      {(index) => {
        const line = lines[index];
        switch (line?.kind) {
          case 'folder':
            return <Folder folder={line.folder} />;
          case 'records':
            return (
              <span className={`${HEADING_LINE} font-sans`}>
                {t('git.changes.records')} <span>{line.count}</span>
              </span>
            );
          case 'file':
            return children(line.file);
          default:
            return null;
        }
      }}
    </WindowedRows>
  );
}
