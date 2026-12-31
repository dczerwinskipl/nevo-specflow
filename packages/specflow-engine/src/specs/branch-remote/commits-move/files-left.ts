import { lstat } from 'node:fs/promises';
import { join } from 'node:path';

import { PATH_LIST_MAX_OUTPUT_BYTES } from '../../../git/process';
import { attachedBranch, gitRead, resolveCommit, statusEntries } from '../../branch-update';
import type { CommitsMove } from './record';

/** What a move that stopped among the files left uncommitted in the checkout. */
export interface FilesLeft {
  /** What Git had moved: each has the content of one of the two commits, or is not there. */
  readonly moved: readonly string[];
  /** The ones of `moved` that are there: Git has to be told of them before it goes on. */
  readonly toStage: readonly string[];
  /** Everything else, so work of a person. */
  readonly others: readonly string[];
}

const NOTHING: FilesLeft = { moved: [], toStage: [], others: [] };
const HASH_TIMEOUT_MS = 60_000;

/**
 * Tells the files that Git had moved from `from` to `to` before it was stopped (a loss of power) from
 * the ones of a person. Reads only. Nothing is left where the checkout is not on `branch` at `from`.
 */
export async function filesLeftBy(
  root: string,
  { branch, from, to }: CommitsMove,
): Promise<FilesLeft> {
  if ((await attachedBranch(root)) !== branch || (await resolveCommit(root, 'HEAD')) !== from) {
    return NOTHING;
  }

  const paths = (await statusEntries(root)).map(({ path }) => path);
  if (paths.length === 0) {
    return NOTHING;
  }

  const [sides, staged, inFolder, onDisk] = await Promise.all([
    changes(root, ['diff-tree', '-r', from, to]),
    changes(root, ['diff-index', '--cached', from]),
    changes(root, ['diff-index', from]),
    contentsOf(
      root,
      paths.filter((path) => !path.includes('\n')),
    ),
  ]);
  const isMoved = (path: string): boolean => {
    const side = sides.get(path);
    const content = onDisk.get(path);
    if (side === undefined || content === undefined) {
      return false;
    }

    const inIndex = staged.get(path);
    if (inIndex !== undefined && !isSame(inIndex.after, side.after)) {
      return false;
    }

    // Where the files have no modes (`core.fileMode`) Git shows the one of its index, so either will do.
    const mode = inFolder.get(path)?.after?.mode;
    const both = [side.before, side.after];

    return (
      content === GONE ||
      (both.some((blob) => blob?.object === content) &&
        (mode === undefined || both.some((blob) => blob?.mode === mode)))
    );
  };

  const moved = paths.filter(isMoved);

  return {
    moved,
    toStage: moved.filter((path) => onDisk.get(path) !== GONE),
    others: paths.filter((path) => !isMoved(path)),
  };
}

interface Blob {
  /** `100644`, `100755` for a file that can be run, `120000`. */
  readonly mode: string;
  /** Only zeros for a file in the folder that Git has not read. */
  readonly object: string;
}

const isSame = (a: Blob | undefined, b: Blob | undefined): boolean =>
  a?.mode === b?.mode && a?.object === b?.object;

/** Both sides of each path that a raw diff names; `undefined`: that side does not have the path. */
async function changes(
  root: string,
  [command, ...args]: readonly [string, ...string[]],
): Promise<ReadonlyMap<string, { readonly before?: Blob; readonly after?: Blob }>> {
  const fields = (
    await gitRead(root, [command, '--raw', '--no-abbrev', '--no-renames', '-z', ...args], {
      maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES,
    })
  ).split('\0');
  const found = new Map<string, { before?: Blob; after?: Blob }>();
  // `:<mode> <mode> <object> <object> <letter>`, then the path.
  for (let at = 0; at + 1 < fields.length; at += 2) {
    const [modeBefore = '', modeAfter = '', before = '', after = ''] =
      fields[at]!.slice(1).split(' ');
    found.set(fields[at + 1]!, {
      ...(isThere(modeBefore) ? { before: { mode: modeBefore, object: before } } : {}),
      ...(isThere(modeAfter) ? { after: { mode: modeAfter, object: after } } : {}),
    });
  }

  return found;
}

const isThere = (mode: string): boolean => /[^0]/u.test(mode);

const GONE = Symbol('not there');

/** What Git would store of each file. One that is no plain file has no answer. */
async function contentsOf(
  root: string,
  paths: readonly string[],
): Promise<ReadonlyMap<string, string | typeof GONE>> {
  const found = new Map<string, string | typeof GONE>();
  const files: string[] = [];
  for (const path of paths) {
    const kind = await kindOf(join(root, path));
    if (kind === 'file') {
      files.push(path);
    } else if (kind === 'none') {
      found.set(path, GONE);
    }
  }

  if (files.length > 0) {
    const ids = await gitRead(root, ['hash-object', '--stdin-paths'], {
      stdin: files.map((path) => `${path}\n`).join(''),
      timeoutMs: HASH_TIMEOUT_MS,
      maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES,
    });
    for (const [at, id] of ids.trim().split('\n').entries()) {
      found.set(files[at]!, id.trim());
    }
  }

  return found;
}

async function kindOf(path: string): Promise<'file' | 'none' | 'other'> {
  try {
    return (await lstat(path)).isFile() ? 'file' : 'other';
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error && error.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return 'none';
    }

    throw error;
  }
}
