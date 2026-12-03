import type { CheckoutFile } from '@nevo/specflow-contracts/documents';
import type { TreeKeyRow } from '../../../shared/document-tree';

/** A folder of the commit tree; a chain of single folders is one row (`src/identity`). */
export interface CommitFolder {
  readonly path: string;
  readonly name: string;
  readonly folders: readonly CommitFolder[];
  readonly files: readonly CheckoutFile[];
}

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

interface MutableFolder {
  path: string;
  name: string;
  folders: Map<string, MutableFolder>;
  files: CheckoutFile[];
}

function freeze(folder: MutableFolder): CommitFolder {
  const folders = [...folder.folders.values()]
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((child) => {
      let current = child;
      let name = child.name;
      // One folder holding only one folder: one row with both names.
      while (current.files.length === 0 && current.folders.size === 1) {
        current = [...current.folders.values()][0]!;
        name = `${name}/${current.name}`;
      }

      return freeze({ ...current, name });
    });

  return {
    path: folder.path,
    name: folder.name,
    folders,
    files: [...folder.files].sort((left, right) => left.path.localeCompare(right.path)),
  };
}

/**
 * The uncommitted files as a tree (folders first, then files, by name), with only the files whose
 * path contains `query` (case-insensitive) when there is one.
 */
export function buildCommitTree(files: readonly CheckoutFile[], query = ''): CommitFolder {
  const needle = query.trim().toLowerCase();
  const root: MutableFolder = { path: '', name: '', folders: new Map(), files: [] };
  for (const file of files) {
    if (needle && !file.path.toLowerCase().includes(needle)) {
      continue;
    }

    const segments = file.path.split('/');
    let folder = root;
    for (const segment of segments.slice(0, -1)) {
      const path = folder.path ? `${folder.path}/${segment}` : segment;
      let next = folder.folders.get(segment);
      if (!next) {
        next = { path, name: segment, folders: new Map(), files: [] };
        folder.folders.set(segment, next);
      }

      folder = next;
    }

    folder.files.push(file);
  }

  return freeze(root);
}

/** Every file below a folder (the folder's own and its folders'). */
export function filesUnder(folder: CommitFolder): readonly CheckoutFile[] {
  return [...folder.files, ...folder.folders.flatMap(filesUnder)];
}

/** Every folder path of the tree (all open by default). */
export function folderPaths(folder: CommitFolder): readonly string[] {
  return folder.folders.flatMap((child) => [child.path, ...folderPaths(child)]);
}

export const folderKey = (path: string) => `folder:${path}`;
export const fileKey = (path: string) => `file:${path}`;

/** The visible rows in reading order, for the tree's keyboard (`useRovingTree`). */
export function visibleRows(
  folder: CommitFolder,
  expanded: ReadonlySet<string>,
  parentKey?: string,
): readonly TreeKeyRow[] {
  return [
    ...folder.folders.flatMap((child) => [
      {
        key: folderKey(child.path),
        kind: 'folder' as const,
        id: child.path,
        ...(parentKey ? { parentKey } : {}),
      },
      ...(expanded.has(child.path) ? visibleRows(child, expanded, folderKey(child.path)) : []),
    ]),
    ...folder.files.map((file) => ({
      key: fileKey(file.path),
      kind: 'document' as const,
      id: file.path,
      ...(parentKey ? { parentKey } : {}),
    })),
  ];
}

/** The files that travel with `paths`: every file of their groups (files saved together). */
export function withGroups(
  files: readonly CheckoutFile[],
  paths: readonly string[],
): readonly string[] {
  const chosen = new Set(paths);
  const groups = new Set(
    files.filter((file) => chosen.has(file.path) && file.group).map((file) => file.group),
  );
  const together = files.filter((file) => file.group && groups.has(file.group));

  return [...new Set([...paths, ...together.map((file) => file.path)])];
}

/** Whether a set of files is chosen: all, some or none of those that can be committed. */
export function selectionOf(
  files: readonly CheckoutFile[],
  chosen: ReadonlySet<string>,
): boolean | 'indeterminate' {
  const committable = files.filter((file) => !file.locked);
  const picked = committable.filter((file) => chosen.has(file.path)).length;

  return picked === 0 ? false : picked === committable.length ? true : 'indeterminate';
}

/**
 * The selection after toggling `files` (a file, a folder, or all shown files): all of them chosen
 * when not all were, else none; locked files never; files saved together always travel together.
 */
export function toggled(
  all: readonly CheckoutFile[],
  files: readonly CheckoutFile[],
  chosen: ReadonlySet<string>,
): ReadonlySet<string> {
  const committable = files.filter((file) => !file.locked).map((file) => file.path);
  const every = committable.length > 0 && committable.every((path) => chosen.has(path));
  const locked = new Set(all.filter((file) => file.locked).map((file) => file.path));
  const affected = withGroups(all, committable).filter((path) => !locked.has(path));
  const next = new Set(chosen);
  for (const path of affected) {
    if (every) {
      next.delete(path);
    } else {
      next.add(path);
    }
  }

  return next;
}

/** The other files saved together with `file` (its group), in path order; none outside a group. */
export function partnersOf(
  files: readonly CheckoutFile[],
  file: CheckoutFile,
): readonly CheckoutFile[] {
  return file.group
    ? files.filter((other) => other.group === file.group && other.path !== file.path)
    : [];
}

/** The Specification's manifest: adding a document registers it there. */
export const isManifest = (file: CheckoutFile) => nameOf(file.path) === 'specification.yaml';

/**
 * The files a toggle of `subset` chose or left out beyond `subset` itself: the files saved
 * together that followed it (shown with why, so the coupling is never a surprise).
 */
export function followers(
  subset: readonly CheckoutFile[],
  before: ReadonlySet<string>,
  after: ReadonlySet<string>,
): readonly string[] {
  const toggledPaths = new Set(subset.map((file) => file.path));

  return [...new Set([...before, ...after])].filter(
    (path) => !toggledPaths.has(path) && before.has(path) !== after.has(path),
  );
}

export { nameOf };
