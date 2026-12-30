/** The contents of files from the object store, for a comparison by lines. */
import { randomUUID } from 'node:crypto';

import { GitCapabilityError } from '../../git/errors';
import { executeGit, PATH_LIST_MAX_OUTPUT_BYTES } from '../../git/process';

/** `mode id` of a file; `undefined`: there is none. */
export type Entry = string | undefined;

/** `undefined`: it cannot be compared by lines. */
export type TextOf = (entry: Entry) => string | undefined;

/** A larger file is compared as a whole. */
const TEXT_MAX_BYTES = 1024 * 1024;
/** Read by one process, whose output has a limit. */
const PORTION_BYTES = 32 * 1024 * 1024;

/** The output of a Git command that may be large. */
export async function readLong(
  root: string,
  args: readonly string[],
  stdin?: string,
): Promise<string> {
  const result = await executeGit(root, args, {
    maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES,
    timeoutMs: 60_000,
    ...(stdin !== undefined ? { stdin } : {}),
  });
  if (result.exitCode !== 0) {
    throw new GitCapabilityError(
      'GIT_OPERATION_FAILED',
      `git ${args.join(' ').slice(0, 100)} failed: ${result.stderr.trim().slice(0, 300)}`,
    );
  }

  return result.stdout;
}

/** `items` in their order, each group within `most` or a single item. */
export function inPortions<T extends { readonly size: number }>(
  items: readonly T[],
  most: number,
): readonly (readonly T[])[] {
  const portions: T[][] = [];
  let size = Infinity;
  for (const item of items) {
    if (size + item.size > most) {
      portions.push([]);
      size = 0;
    }

    portions.at(-1)!.push(item);
    size += item.size;
  }

  return portions;
}

/**
 * Calls `visit` with the text of each file, once for equal ones; not for a file that is no text or
 * larger than `maxBytes`. Only a portion of them is in memory at a time.
 */
export async function visitTexts(
  root: string,
  entries: readonly Entry[],
  visit: (id: string, text: string) => void,
  { maxBytes = TEXT_MAX_BYTES, portionBytes = PORTION_BYTES } = {},
): Promise<void> {
  const ids = [...new Set(entries.flatMap((entry) => idOf(entry) ?? []))];
  const sizes = await readLong(
    root,
    ['cat-file', '--batch-check=%(objectname) %(objectsize)'],
    ids.map((id) => `${id}\n`).join(''),
  );
  const small = sizes
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split(' '))
    .map(([id, size]) => ({ id: id!, size: Number(size) }))
    .filter(({ size }) => size <= maxBytes);
  // A name no object has, asked for after each file, ends its content: by its size it could not be
  // found any more once it is decoded.
  const end = `end-${randomUUID()}`;
  for (const portion of inPortions(small, portionBytes)) {
    const contents = await readLong(
      root,
      ['cat-file', '--batch'],
      portion.map(({ id }) => `${id}\n${end}\n`).join(''),
    );
    for (const [index, content] of contents.split(`\n${end} missing\n`).entries()) {
      const text = content.slice(content.indexOf('\n') + 1);
      if (index < portion.length && !text.includes('\0')) {
        visit(portion[index]!.id, text);
      }
    }
  }
}

/** The contents of files, all of them in memory. */
export async function readTexts(
  root: string,
  entries: readonly Entry[],
  maxBytes?: number,
): Promise<TextOf> {
  const texts = new Map<string, string>();
  await visitTexts(root, entries, (id, text) => texts.set(id, text), { maxBytes });

  return (entry) => texts.get(idOf(entry) ?? '');
}

/** The object of a file or a link; a submodule has none here. */
export const idOf = (entry: Entry): string | undefined =>
  entry?.startsWith('100') === true || entry?.startsWith('120') === true
    ? entry.split(' ')[1]
    : undefined;
