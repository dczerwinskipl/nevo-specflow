import { lstat, readFile, readdir, realpath } from 'node:fs/promises';
import { isAbsolute, join, posix, relative, sep } from 'node:path';

import { isAbsent } from '../specs/document-rules/errno';
import { WorkflowError } from './errors';
import { AGENT_CONTEXT_REFERENCE_BYTES_MAX, CONTEXT_PATH_ENTRIES_MAX } from './limits';

const GLOB_CHARACTERS = /[*?[\]{}]/u;
/** Never searched: Git's own data and installed packages (cheap stand-ins for ignore rules). */
const SKIPPED_FOLDERS = new Set(['.git', 'node_modules']);

/**
 * One symlink rule for every path the check touches (plain path, a glob's literal leading folders
 * and a glob match): the path counts only when it resolves (`realpath`, so every segment and
 * symlink on the way) to an existing target inside the checkout's real root. Dangling, looping and
 * escaping symlinks are "not found".
 */
async function resolvesInside(rootReal: string, absolute: string): Promise<boolean> {
  let real: string;
  try {
    real = await realpath(absolute);
  } catch (error) {
    if (isAbsent(error) || (error as NodeJS.ErrnoException).code === 'ELOOP') {
      return false;
    }

    throw error;
  }

  const rel = relative(rootReal, real);

  // `..` or `../…` leaves the root; a root entry whose name starts with dots (`..env`) does not.
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/**
 * Whether a `path` context reference resolves in a checkout: a plain path names an existing file or
 * folder; a glob matches at least one file or folder (the UX shows folders as code paths). The path
 * is repository-relative and already checked (`contextPathProblem`: no absolute path, no `..`
 * segment). A glob is matched by walking the checkout from its literal leading folders, without
 * descending into symlinked folders and without entering `.git` or `node_modules` (Git ignore rules are not consulted:
 * that needs a Git process per question). The walk runs under the project control lock, so it is
 * bounded: a glob that needs more than `CONTEXT_PATH_ENTRIES_MAX` entries to decide is refused
 * (`WORKFLOW_INPUT_INVALID`) instead of holding the lock.
 */
export async function checkoutPathExists(
  root: string,
  path: string,
  limit = CONTEXT_PATH_ENTRIES_MAX,
): Promise<boolean> {
  let rootReal: string;
  try {
    rootReal = await realpath(root);
  } catch (error) {
    if (isAbsent(error)) {
      return false;
    }

    throw error;
  }

  if (!GLOB_CHARACTERS.test(path)) {
    return resolvesInside(rootReal, join(root, ...path.split('/')));
  }

  const segments = path.split('/');
  const literal = segments.slice(
    0,
    segments.findIndex((segment) => GLOB_CHARACTERS.test(segment)),
  );
  if (literal.length > 0 && !(await resolvesInside(rootReal, join(root, ...literal)))) {
    return false;
  }

  let visited = 0;
  const pending = [literal.join('/')];
  while (pending.length > 0) {
    const folder = pending.shift() ?? '';
    let entries;
    try {
      entries = await readdir(join(root, ...(folder === '' ? [] : folder.split('/'))), {
        withFileTypes: true,
      });
    } catch (error) {
      if (isAbsent(error)) {
        continue;
      }

      throw error;
    }

    for (const entry of entries) {
      visited += 1;
      if (visited > limit) {
        throw new WorkflowError(
          'WORKFLOW_INPUT_INVALID',
          `The path check for "${path}" is too broad (more than ${String(limit)} entries); name a narrower path.`,
        );
      }

      const relativePath = folder === '' ? entry.name : `${folder}/${entry.name}`;
      if (
        posix.matchesGlob(relativePath, path) &&
        (!entry.isSymbolicLink() ||
          (await resolvesInside(rootReal, join(root, ...relativePath.split('/')))))
      ) {
        return true;
      }

      if (entry.isDirectory() && !entry.isSymbolicLink() && !SKIPPED_FOLDERS.has(entry.name)) {
        pending.push(relativePath);
      }
    }
  }

  return false;
}

/**
 * The files a `path` context reference names in a checkout, as sorted checkout-relative paths: the
 * file itself, the files below a folder, or the files a glob matches (a matched folder counts for the
 * files below it). Same rules as {@link checkoutPathExists} (no symlink escapes, no `.git` or
 * `node_modules`, a bounded walk). `undefined`: the reference does not resolve.
 */
export async function checkoutFilesOf(
  root: string,
  path: string,
  limit = CONTEXT_PATH_ENTRIES_MAX,
): Promise<string[] | undefined> {
  if (!(await checkoutPathExists(root, path, limit))) {
    return undefined;
  }

  const rootReal = await realpath(root);
  let visited = 0;
  const files = new Set<string>();
  const tooMany = () =>
    new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      `The path "${path}" names too many entries (more than ${String(limit)}); name a narrower path.`,
    );
  const addEntry = async (relativePath: string): Promise<void> => {
    const absolute = join(root, ...relativePath.split('/'));
    if (!(await resolvesInside(rootReal, absolute))) {
      return;
    }

    if ((await lstat(absolute)).isFile()) {
      files.add(relativePath);

      return;
    }

    const pending = [relativePath];
    while (pending.length > 0) {
      const folder = pending.shift() ?? '';
      for (const entry of await readdir(join(root, ...folder.split('/')), {
        withFileTypes: true,
      })) {
        visited += 1;
        if (visited > limit) {
          throw tooMany();
        }

        const child = `${folder}/${entry.name}`;
        if (entry.isFile()) {
          files.add(child);
        } else if (entry.isDirectory() && !SKIPPED_FOLDERS.has(entry.name)) {
          pending.push(child);
        }
      }
    }
  };

  if (!GLOB_CHARACTERS.test(path)) {
    await addEntry(path);

    return [...files].sort();
  }

  const segments = path.split('/');
  const literal = segments.slice(
    0,
    segments.findIndex((segment) => GLOB_CHARACTERS.test(segment)),
  );
  const matches: string[] = [];
  const pending = [literal.join('/')];
  while (pending.length > 0) {
    const folder = pending.shift() ?? '';
    let entries;
    try {
      entries = await readdir(join(root, ...(folder === '' ? [] : folder.split('/'))), {
        withFileTypes: true,
      });
    } catch (error) {
      if (isAbsent(error)) {
        continue;
      }

      throw error;
    }

    for (const entry of entries) {
      visited += 1;
      if (visited > limit) {
        throw tooMany();
      }

      const relativePath = folder === '' ? entry.name : `${folder}/${entry.name}`;
      if (posix.matchesGlob(relativePath, path)) {
        matches.push(relativePath);
      }

      if (entry.isDirectory() && !entry.isSymbolicLink() && !SKIPPED_FOLDERS.has(entry.name)) {
        pending.push(relativePath);
      }
    }
  }

  for (const match of matches) {
    await addEntry(match);
  }

  return [...files].sort();
}

/**
 * A reference is a checkout-relative path with `/` separators: no leading `/`, no drive letter, no
 * backslash and no empty, `.` or `..` segment. Anything else never names a file of the checkout.
 */
export function isCheckoutRelative(path: string): boolean {
  return (
    path !== '' &&
    !path.startsWith('/') &&
    !path.includes('\\') &&
    !/^[A-Za-z]:/u.test(path) &&
    !path.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')
  );
}

/** Failures that mean "no such file here": the path cannot name one (or names none). */
const ABSENT_CODES = new Set(['ENOENT', 'ENOTDIR', 'EINVAL', 'ENAMETOOLONG']);

/** Whether a filesystem failure means the path names no file here (`ABSENT_CODES`). */
export const isAbsentFile = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && ABSENT_CODES.has(String(error.code));

/**
 * A regular file inside the checkout: its absolute path and size, or `undefined` for a symlinked
 * file, a folder, a missing file and a path that resolves outside the checkout.
 */
export async function regularFileInside(
  root: string,
  path: string,
): Promise<{ readonly absolute: string; readonly size: number } | undefined> {
  if (!isCheckoutRelative(path)) {
    return undefined;
  }

  const absolute = join(root, ...path.split('/'));
  try {
    const status = await lstat(absolute);
    if (!status.isFile()) {
      return undefined;
    }

    const inside = relative(await realpath(root), await realpath(absolute));
    if (inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
      return undefined;
    }

    return { absolute, size: status.size };
  } catch (error) {
    if (isAbsentFile(error)) {
      return undefined;
    }

    throw error;
  }
}

/**
 * The text of a regular file inside the checkout (UTF-8), at most `maxBytes`; `undefined` when it is
 * not such a file or is larger. For a section reference's outline (`TaskReferences.documentText`).
 */
export async function readCheckoutText(
  root: string,
  path: string,
  maxBytes: number = AGENT_CONTEXT_REFERENCE_BYTES_MAX,
): Promise<string | undefined> {
  const file = await regularFileInside(root, path);
  if (!file || file.size > maxBytes) {
    return undefined;
  }

  try {
    return (await readFile(file.absolute)).toString('utf8');
  } catch (error) {
    if (isAbsentFile(error)) {
      return undefined;
    }

    throw error;
  }
}
