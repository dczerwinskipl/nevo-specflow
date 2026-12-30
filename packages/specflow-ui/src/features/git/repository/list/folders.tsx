import { cn, useAppContentScrollOwner, useWorkspaceBodyScroll } from '@nevo/ui';
import type { WindowedRow } from '../../../../shared/windowed-list';
import { Name } from '../sections/Row';

const folderOf = (path: string) => path.slice(0, Math.max(path.lastIndexOf('/'), 0));

interface FolderLine {
  readonly kind: 'folder';
  readonly folder: string;
  readonly isFirst: boolean;
}

export type FileLine<File> = FolderLine | { readonly kind: 'file'; readonly file: File };

/** The height of a folder's line and of the space above it, in px. */
const FOLDER = 24;
const FOLDER_GAP = 12;

/** Files under the name of their folder, which so stands once. */
export function byFolder<File extends { readonly path: string }>(
  files: readonly File[],
): readonly FileLine<File>[] {
  const folders = new Map<string, File[]>();
  for (const file of files) {
    const folder = folderOf(file.path);
    const inside = folders.get(folder);
    if (inside) {
      inside.push(file);
    } else {
      folders.set(folder, [file]);
    }
  }

  return [...folders].flatMap(([folder, inside], index): readonly FileLine<File>[] => [
    ...(folder ? [{ kind: 'folder', folder, isFirst: index === 0 } as const] : []),
    ...inside.map((file) => ({ kind: 'file', file }) as const),
  ]);
}

export const folderRow = ({ folder, isFirst }: FolderLine): WindowedRow => ({
  key: `folder:${folder}`,
  height: isFirst ? FOLDER : FOLDER + FOLDER_GAP,
  heading: true,
});

export const FolderName = ({ line: { folder, isFirst } }: { readonly line: FolderLine }) => (
  <span
    className={cn(
      'flex min-w-0 pb-1 text-body-sm font-medium text-content-secondary',
      !isFirst && 'pt-3',
    )}
    title={folder}
  >
    <Name text={folder} className="min-w-0" />
  </span>
);

/** What scrolls a list in full: on a phone the whole screen, in a column its own body. */
export function useListScroller(): HTMLElement | null {
  const owner = useAppContentScrollOwner();
  const body = useWorkspaceBodyScroll();

  return owner ? owner.element : body;
}
