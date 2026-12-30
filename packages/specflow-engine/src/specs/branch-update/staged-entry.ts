/**
 * What `git add` makes of a file of the checkout: the mode and the object of its index entry (#264).
 * Read before the owner confirms, and compared with what was staged before it is committed. Nothing is
 * written: no object, no index.
 */
import { createHash } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';

import { executeGit } from '../../git/process';
import { quoteGitName } from '../../workflow/checkout-git/commit-changes/parse';
import { isAbsent } from '../document-rules/errno';
import { readSymbolicLink } from '../document-rules/working-file';
import { gitRead, isObjectId, readIndexEntries, type IndexEntry } from './git';

const FILE = '100644';
const EXECUTABLE = '100755';
const SYMLINK = '120000';
const SUBMODULE = '160000';
/** One process hashes every file of a review; its clean filters can take a while. */
const HASH_TIMEOUT_MS = 60_000;

/** `object` is absent when Git could not hash the file: then nothing staged is equal to it. */
export type StagedEntry = Omit<IndexEntry, 'object'> & { readonly object?: string };

/**
 * The entry `git add` would make of each of `paths` as it is on disk now, `null` for a path that holds
 * nothing. `index`: their entries now. The rules are those of Git: the executable bit comes from the
 * disk where the repository trusts it, else from the index; a file goes through the clean filters and
 * the line-end conversion; a symbolic link is its own target; a submodule is the commit checked out in
 * it, or the one of the index while it is not initialised.
 */
export async function readStagedEntries(
  root: string,
  paths: readonly string[],
  index: ReadonlyMap<string, IndexEntry>,
): Promise<ReadonlyMap<string, StagedEntry | null>> {
  const entries = new Map<string, StagedEntry | null>();
  if (paths.length === 0) {
    return entries;
  }

  const trusts = await readTrust(root);
  const files: string[] = [];
  for (const path of paths) {
    const indexed = index.get(path);
    const stat = await lstat(join(root, path)).catch((error: unknown) => {
      if (isAbsent(error)) {
        return undefined;
      }

      throw error;
    });
    if (stat === undefined) {
      entries.set(path, null);
    } else if (stat.isDirectory()) {
      const object = await submoduleCommit(join(root, path));
      entries.set(path, object !== undefined ? { mode: SUBMODULE, object } : (indexed ?? null));
    } else if (stat.isSymbolicLink()) {
      entries.set(path, { mode: SYMLINK, ...(await linkObject(root, path)) });
    } else {
      files.push(path);
      entries.set(path, {
        mode:
          !trusts.symlinks && indexed?.mode === SYMLINK
            ? SYMLINK
            : (trusts.fileMode ? (stat.mode & 0o100) !== 0 : indexed?.mode === EXECUTABLE)
              ? EXECUTABLE
              : FILE,
      });
    }
  }

  const objects = await hashFiles(root, files);
  for (const [path, object] of objects) {
    entries.set(path, { ...entries.get(path)!, object });
  }

  return entries;
}

/**
 * The first of `paths` whose staged entry is not `confirmed`. A file is also the confirmed one when it
 * is staged byte for byte: Git keeps the line ends of a file that is committed with CRLF, which
 * `hash-object` does not know.
 */
export async function stagedOtherwise(
  root: string,
  paths: readonly string[],
  confirmed: (path: string) => StagedEntry | null | undefined,
): Promise<string | undefined> {
  const staged = await readIndexEntries(root, paths);
  const converted: string[] = [];
  for (const path of paths) {
    const [entry, wanted] = [staged.get(path), confirmed(path)];
    if (!entry || !wanted) {
      if (entry || wanted !== null) {
        return path;
      }
    } else if (entry.mode !== wanted.mode) {
      return path;
    } else if (entry.object !== wanted.object) {
      converted.push(path);
    }
  }

  const raw = await hashFiles(
    root,
    converted.filter((path) => [FILE, EXECUTABLE].includes(staged.get(path)!.mode)),
    ['--no-filters'],
  );

  return converted.find((path) => raw.get(path) !== staged.get(path)!.object);
}

/** Git's own defaults hold for a setting that is not there. */
async function readTrust(root: string): Promise<{ fileMode: boolean; symlinks: boolean }> {
  const args = ['config', '--type=bool', '--get-regexp', '^core\\.(filemode|symlinks)$'];
  const { stdout } = await executeGit(root, args);
  const values = new Map(stdout.split('\n').map((line) => line.split(' ') as [string, string]));

  return {
    fileMode: values.get('core.filemode') !== 'false',
    symlinks: values.get('core.symlinks') !== 'false',
  };
}

/** `undefined`: no repository is there, so Git would answer for the one around it. */
async function submoduleCommit(folder: string): Promise<string | undefined> {
  try {
    await lstat(join(folder, '.git'));
  } catch {
    return undefined;
  }

  const head = await executeGit(folder, ['rev-parse', '--verify', '--quiet', 'HEAD']);

  return head.exitCode === 0 ? head.stdout.trim() : undefined;
}

async function linkObject(root: string, path: string): Promise<{ readonly object?: string }> {
  const link = await readSymbolicLink(join(root, path));
  if (link === undefined) {
    return {};
  }

  const format = (await gitRead(root, ['rev-parse', '--show-object-format'])).trim();
  const target = Buffer.from(
    process.platform === 'win32' ? link.target.replaceAll('\\', '/') : link.target,
  );

  return {
    object: createHash(format)
      .update(`blob ${String(target.length)}\0`)
      .update(target)
      .digest('hex'),
  };
}

/** The object of each file, in one process. None when Git cannot hash one of them. */
async function hashFiles(
  root: string,
  paths: readonly string[],
  options: readonly string[] = [],
): Promise<ReadonlyMap<string, string>> {
  if (paths.length === 0) {
    return new Map();
  }

  const result = await executeGit(root, ['hash-object', ...options, '--stdin-paths'], {
    stdin: paths.map((path) => `${quoteGitName(path)}\n`).join(''),
    timeoutMs: HASH_TIMEOUT_MS,
    maxOutputBytes: paths.length * 80 + 1024 * 1024,
  });
  const objects = result.stdout.split('\n').filter(isObjectId);

  return result.exitCode === 0 && objects.length === paths.length
    ? new Map(paths.map((path, position) => [path, objects[position]!]))
    : new Map();
}
