import type { WorktreeChangedFile, WorktreeChanges } from '@nevo/specflow-contracts/documents';

import { PATH_LIST_MAX_OUTPUT_BYTES } from '../../../git/process';
import { readGit } from '../commit-changes/git';
import {
  changedFileOf,
  isHiddenChange,
  readHeldSides,
  repositoryIdentity,
  totalsOf,
  type HeldSides,
} from '../commit-changes/manifest';
import { LINK_TARGET_MAX, type DiffTreeChange, type LinkTarget } from '../commit-changes/parse';
import { inBatches } from '../commit-changes/patches';
import { contentOf, readHeldNow, type HeldNow } from './content';
import { readTrackedChanges, readUncommittedPaths, readWorktreeBase } from './git';

/** Files read from the checkout at a time. */
const FILE_CONCURRENCY = 8;

const linkTargetOf = (target: string): LinkTarget => ({
  target: target.slice(0, LINK_TARGET_MAX),
  truncated: target.length > LINK_TARGET_MAX,
});

/** What a name that is not UTF-8 has in place of its bytes: no file can be opened by it. */
const NOT_UTF8 = '\ufffd';

/** A file Git does not know yet, as the change that adds it; `undefined`: it is gone meanwhile. */
function addedChange(
  path: string,
  held: HeldNow,
  textAttribute: boolean | undefined,
): DiffTreeChange | undefined {
  switch (held.state) {
    case 'absent':
      return path.includes(NOT_UTF8)
        ? { status: 'A', path, additions: 0, deletions: 0, binary: false }
        : undefined;
    case 'elsewhere':
    case 'no-file':
      // A repository inside the checkout is a submodule for a reader: Git shows nothing of its files.
      return {
        status: 'A',
        path,
        ...(path.endsWith('/') ? { newMode: '160000' } : {}),
        additions: 0,
        deletions: 0,
        binary: false,
      };
    case 'link':
      return { status: 'A', path, newMode: '120000', additions: 1, deletions: 0, binary: false };
    case 'file': {
      const binary = textAttribute === undefined ? held.binary : !textAttribute;

      return {
        status: 'A',
        path,
        newMode: held.executable ? '100755' : '100644',
        additions: binary ? 0 : held.lines,
        deletions: 0,
        binary,
      };
    }
  }
}

/** Which of `paths` the attributes of the checkout declare text (`true`) or binary (`false`). */
async function readTextAttributes(
  root: string,
  paths: readonly string[],
): Promise<ReadonlyMap<string, boolean>> {
  if (paths.length === 0) {
    return new Map();
  }

  const fields = (
    await readGit(root, ['check-attr', '-z', '--stdin', 'diff'], {
      stdin: paths.map((path) => `${path}\0`).join(''),
      maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES,
    })
  ).split('\0');
  const declared = new Map<string, boolean>();
  for (let index = 0; index + 2 < fields.length; index += 3) {
    const value = fields[index + 2];
    if (value === 'set' || value === 'unset') {
      declared.set(fields[index]!, value === 'set');
    }
  }

  return declared;
}

/**
 * A change without what Git counted in its file, where Git went through a linked folder to it (a
 * junction on Windows). A deletion was counted in the last commit alone.
 */
const withoutElsewhere = (change: DiffTreeChange, held: HeldNow): DiffTreeChange =>
  held.state === 'elsewhere' && change.status !== 'D'
    ? { ...change, additions: 0, deletions: 0, binary: false }
    : change;

/** The new side of a change as the checkout holds it. */
function heldOnDisk(change: DiffTreeChange, held: HeldNow): HeldSides {
  return {
    ...(change.binary && held.state === 'file' ? { newSize: held.bytes } : {}),
    ...(held.state === 'link' ? { newLink: linkTargetOf(held.target) } : {}),
  };
}

/**
 * The manifest of the uncommitted files of the checkout at `root`: the last commit compared with the
 * files as they are, staged or not, and the files Git does not know yet. The Specification folder
 * `directory` tells SpecFlow's records (without one no file is). A hidden file is listed as a commit's, and nothing of it is
 * read. Reads only: no lock, no object and no index is written.
 */
export async function readWorktreeManifest(
  root: string,
  directory: string | undefined,
  isHidden: (path: string) => boolean,
): Promise<WorktreeChanges> {
  const readAt = new Date().toISOString();
  const { tree, readKey } = await readWorktreeBase(root);
  const uncommitted = readUncommittedPaths(root);
  const [repository, paths, changed] = await Promise.all([
    repositoryIdentity(root),
    uncommitted,
    readTrackedChanges(root, tree, uncommitted),
  ]);
  const known = new Set(changed.map(({ path }) => path));
  const untracked = new Set(paths.untracked);
  // In conflict and the same as in the last commit: still a file to look at.
  const same = [...paths.unmerged].filter((path) => !known.has(path));
  const read = [...changed.map(({ path }) => path), ...same, ...paths.untracked].filter(
    (path) => !isHidden(path),
  );
  const folders = new Map<string, Promise<boolean>>();
  const [held, declared, heldInCommit] = await Promise.all([
    inBatches(
      read,
      FILE_CONCURRENCY,
      async (path) => [path, await readHeldNow(root, path, folders)] as const,
    ).then((entries) => new Map(entries)),
    readTextAttributes(
      root,
      paths.untracked.filter((path) => !isHidden(path)),
    ),
    readHeldSides(
      root,
      changed.filter((change) => !isHiddenChange(change, isHidden)),
      ['old'],
    ),
  ]);
  const heldNow = (path: string): HeldNow => held.get(path) ?? { state: 'no-file' };
  const changes: DiffTreeChange[] = [
    ...changed.map((change) => withoutElsewhere(change, heldNow(change.path))),
    ...same.map((path): DiffTreeChange => {
      const isGone = heldNow(path).state === 'absent';

      return { status: isGone ? 'D' : 'M', path, additions: 0, deletions: 0, binary: false };
    }),
    ...paths.untracked.flatMap(
      (path) => addedChange(path, heldNow(path), declared.get(path)) ?? [],
    ),
  ];
  const files = changes
    .map((change): WorktreeChangedFile => {
      const now = heldNow(change.path);
      const hidden = isHiddenChange(change, isHidden);
      const content = hidden || paths.deleted.has(change.path) ? undefined : contentOf(now);

      return {
        ...changedFileOf(
          change,
          directory,
          hidden ? undefined : { ...heldInCommit(change), ...heldOnDisk(change, now) },
        ),
        ...(content !== undefined ? { content } : {}),
        ...(untracked.has(change.path) ? { untracked: true as const } : {}),
        ...(paths.unmerged.has(change.path) ? { unmerged: true as const } : {}),
      };
    })
    .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));

  return { repository, readKey, readAt, totals: totalsOf(files), files };
}
