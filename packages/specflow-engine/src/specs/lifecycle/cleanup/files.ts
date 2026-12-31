import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';

import type { FolderSize, MeasuredSize } from './model';

export interface WalkedFile {
  /** Relative to the walked path with `/`; empty when it is itself a file. */
  readonly path: string;
  readonly link: boolean;
}

const CONCURRENCY = 16;

/** Symbolic links, and on Windows junctions, which Node reports the same way. */
export function isLink(entry: { isSymbolicLink(): boolean }): boolean {
  return entry.isSymbolicLink();
}

export function isMissing(error: unknown): boolean {
  return codeOf(error) === 'ENOENT';
}

const IN_USE: ReadonlySet<string | undefined> = new Set([
  'EPERM',
  'EBUSY',
  'EACCES',
  'ENOTEMPTY',
  'EEXIST',
]);

/** Whether a rename or a deletion failed because a program holds or changes the folder. */
export function isInUse(error: unknown): boolean {
  return IN_USE.has(codeOf(error));
}

export function codeOf(error: unknown): string | undefined {
  return typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
    ? error.code
    : undefined;
}

/** The files and links below `root`, or `root` itself when it is one. Links are not followed. */
export async function* walk(root: string): AsyncGenerator<WalkedFile> {
  const top = await lstat(root);
  if (isLink(top) || !top.isDirectory()) {
    yield { path: '', link: isLink(top) };

    return;
  }

  const folders = [''];
  for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
    for (const entry of await readdir(join(root, folder), { withFileTypes: true })) {
      const path = folder === '' ? entry.name : folder + '/' + entry.name;
      if (isLink(entry)) {
        yield { path, link: true };
      } else if (entry.isDirectory()) {
        folders.push(path);
      } else if (entry.isFile()) {
        yield { path, link: false };
      }
    }
  }
}

/** Counts what `path` holds and takes it from `budget`; stops when the budget is used up. */
export async function measure(path: string, budget: FolderSize): Promise<MeasuredSize> {
  const size = { files: 0, bytes: 0 };
  let partial = false;
  await inParallel(walk(path), async (file) => {
    if (budget.files <= 0 || budget.bytes <= 0) {
      partial = true;

      return false;
    }

    budget.files -= 1;
    size.files += 1;
    if (!file.link) {
      const { size: bytes } = await lstat(join(path, file.path));
      budget.bytes -= bytes;
      size.bytes += bytes;
    }

    return true;
  });

  return partial ? { ...size, partial } : size;
}

/** Counting stops here, for all entries of one list together. */
const MEASURED: FolderSize = { files: 10_000, bytes: Number.MAX_SAFE_INTEGER };

/** `entries` of the folder `root` with their sizes. */
export async function measureAll<T extends { readonly path: string }>(
  root: string,
  entries: readonly T[],
): Promise<(T & MeasuredSize)[]> {
  const budget = { ...MEASURED };
  const measured: (T & MeasuredSize)[] = [];
  for (const entry of entries) {
    measured.push({ ...entry, ...(await measure(join(root, entry.path), budget)) });
  }

  return measured;
}

/** The files below `path`, counted up to `limit` by name alone. */
export async function countFiles(path: string, limit: number): Promise<number> {
  let files = 0;
  for await (const _file of walk(path)) {
    files += 1;
    if (files >= limit) {
      break;
    }
  }

  return files;
}

/** Runs `action` for every item, a bounded number at a time, until one returns `false` or fails. */
export async function inParallel<T>(
  items: AsyncIterable<T> | Iterable<T>,
  action: (item: T) => Promise<boolean | void>,
): Promise<void> {
  const iterator = (async function* () {
    yield* items;
  })();
  let stopped = false;
  const worker = async () => {
    while (!stopped) {
      const next = await iterator.next();
      if (next.done || stopped) {
        return;
      }

      try {
        stopped ||= (await action(next.value)) === false;
      } catch (error) {
        stopped = true;

        throw error;
      }
    }
  };

  const results = await Promise.allSettled(Array.from({ length: CONCURRENCY }, worker));
  const failed = results.find((result) => result.status === 'rejected');
  if (failed) {
    throw failed.reason;
  }
}
