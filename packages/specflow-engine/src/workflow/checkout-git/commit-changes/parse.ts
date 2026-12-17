import type { CommitChangeStatus } from '@nevo/specflow-contracts/documents';

import { GitCapabilityError } from '../../../git/errors';

/**
 * Pure parsing of the Git output a commit's changes are read from. Anything Git did not print the
 * way these readers ask for is refused (`GIT_OPERATION_FAILED`), never guessed.
 */

const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
const ABSENT_MODE = '000000';

function unexpected(what: string): never {
  throw new GitCapabilityError('GIT_OPERATION_FAILED', `Unexpected Git output: ${what}.`);
}

/** One changed path of `git diff-tree --raw --numstat -z`, raw and numstat joined. */
export interface DiffTreeChange {
  readonly status: CommitChangeStatus;
  /** The new path; the old one for a deletion. */
  readonly path: string;
  /** The source of a rename or copy. */
  readonly previousPath?: string;
  /** Absent on a missing side. */
  readonly oldMode?: string;
  readonly newMode?: string;
  readonly oldObject?: string;
  readonly newObject?: string;
  readonly additions: number;
  readonly deletions: number;
  readonly binary: boolean;
}

interface RawEntry {
  readonly status: CommitChangeStatus;
  readonly path: string;
  readonly previousPath?: string;
  readonly oldMode: string;
  readonly newMode: string;
  readonly oldObject: string;
  readonly newObject: string;
}

interface NumstatEntry {
  readonly path: string;
  readonly previousPath?: string;
  readonly additions: number;
  readonly deletions: number;
  readonly binary: boolean;
}

const RAW = /^:([0-7]{6}) ([0-7]{6}) ([0-9a-f]+) ([0-9a-f]+) ([AMDRCT])(\d*)$/u;
const NUMSTAT = /^(-|\d+)\t(-|\d+)\t(.*)$/su;

function pathAt(tokens: readonly string[], index: number): string {
  const path = tokens[index];
  if (path === undefined || path === '') {
    unexpected('a path is missing');
  }

  return path;
}

/**
 * `git diff-tree -r -z --raw --numstat -M -C` of two trees: every raw entry, then every numstat
 * entry, in the same order. A rename or copy names its source, then its destination (numstat with
 * an empty path field). Binary files count `-` lines.
 */
export function parseDiffTree(output: string): DiffTreeChange[] {
  const tokens = output.split('\0');
  const raw: RawEntry[] = [];
  const numstat: NumstatEntry[] = [];
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index]!;
    if (token === '' && index === tokens.length - 1) {
      break;
    }

    const header = RAW.exec(token);
    if (header) {
      if (numstat.length > 0) {
        unexpected('a raw entry after the numstat entries');
      }

      const [, oldMode, newMode, oldObject, newObject, letter] = header;
      const status = letter as CommitChangeStatus;
      if (!OBJECT_ID.test(oldObject!) || !OBJECT_ID.test(newObject!)) {
        unexpected('an abbreviated object id');
      }

      if (status === 'R' || status === 'C') {
        raw.push({
          status,
          previousPath: pathAt(tokens, index + 1),
          path: pathAt(tokens, index + 2),
          oldMode: oldMode!,
          newMode: newMode!,
          oldObject: oldObject!,
          newObject: newObject!,
        });
        index += 3;
      } else {
        raw.push({
          status,
          path: pathAt(tokens, index + 1),
          oldMode: oldMode!,
          newMode: newMode!,
          oldObject: oldObject!,
          newObject: newObject!,
        });
        index += 2;
      }

      continue;
    }

    const counts = NUMSTAT.exec(token);
    if (!counts) {
      unexpected('an unknown entry');
    }

    const [, added, deleted, inline] = counts;
    const binary = added === '-' || deleted === '-';
    const lines = {
      additions: binary ? 0 : Number(added),
      deletions: binary ? 0 : Number(deleted),
    };
    if (inline === '') {
      numstat.push({
        previousPath: pathAt(tokens, index + 1),
        path: pathAt(tokens, index + 2),
        ...lines,
        binary,
      });
      index += 3;
    } else {
      numstat.push({ path: inline!, ...lines, binary });
      index += 1;
    }
  }

  if (raw.length !== numstat.length) {
    unexpected('raw and numstat entries differ');
  }

  return raw.map((entry, position) => {
    const counted = numstat[position]!;
    if (counted.path !== entry.path || counted.previousPath !== entry.previousPath) {
      unexpected('raw and numstat entries differ');
    }

    const oldSide = entry.oldMode !== ABSENT_MODE;
    const newSide = entry.newMode !== ABSENT_MODE;

    return {
      status: entry.status,
      path: entry.path,
      ...(entry.previousPath !== undefined ? { previousPath: entry.previousPath } : {}),
      ...(oldSide ? { oldMode: entry.oldMode, oldObject: entry.oldObject } : {}),
      ...(newSide ? { newMode: entry.newMode, newObject: entry.newObject } : {}),
      additions: counted.additions,
      deletions: counted.deletions,
      binary: counted.binary,
    };
  });
}

/** The header of a `git cat-file --batch` answer for a commit: `missing`, or its first parent. */
export function parseCommitObject(
  output: string,
  sha: string,
): { readonly state: 'missing' } | { readonly state: 'found'; readonly parent: string | null } {
  const newline = output.indexOf('\n');
  const header = (newline < 0 ? output : output.slice(0, newline)).split(' ');
  if (header[0] !== sha) {
    unexpected('another object');
  }

  if (header[1] !== 'commit') {
    // `missing`, `ambiguous`, or not a commit (a tree, a blob, a tag).
    return { state: 'missing' };
  }

  const lines = output.slice(newline + 1).split('\n');
  for (const line of lines) {
    if (line === '') {
      break;
    }

    if (line.startsWith('parent ')) {
      const parent = line.slice('parent '.length);
      if (!OBJECT_ID.test(parent)) {
        unexpected('a parent id');
      }

      return { state: 'found', parent };
    }
  }

  return { state: 'found', parent: null };
}

/** `git cat-file --batch-check` (`<id> <type> <size>` per line): the size of each object. */
export function parseObjectSizes(output: string): Map<string, number> {
  const sizes = new Map<string, number>();
  for (const line of output.split('\n')) {
    if (line === '') {
      continue;
    }

    const match = /^([0-9a-f]+) [a-z]+ (\d+)$/u.exec(line);
    if (!match || !OBJECT_ID.test(match[1]!)) {
      unexpected('an object size');
    }

    sizes.set(match[1]!, Number(match[2]));
  }

  return sizes;
}

/**
 * `git cat-file --batch` of blobs (`<id> <type> <size>\n<content>\n` each): their contents, read by
 * byte length.
 */
export function parseBlobContents(output: string): Map<string, string> {
  const bytes = Buffer.from(output, 'utf8');
  const contents = new Map<string, string>();
  let offset = 0;
  while (offset < bytes.length) {
    const end = bytes.indexOf(0x0a, offset);
    if (end < 0) {
      unexpected('a blob header');
    }

    const match = /^([0-9a-f]+) blob (\d+)$/u.exec(bytes.subarray(offset, end).toString('utf8'));
    if (!match || !OBJECT_ID.test(match[1]!)) {
      unexpected('a blob header');
    }

    const start = end + 1;
    const stop = start + Number(match[2]);
    if (stop >= bytes.length || bytes[stop] !== 0x0a) {
      unexpected('a blob length');
    }

    contents.set(match[1]!, bytes.subarray(start, stop).toString('utf8'));
    offset = stop + 1;
  }

  return contents;
}

/**
 * The one file patch of `git diff-tree -p` limited to one file's paths. Limited to a copy and its
 * source, Git also prints the source's own change: the copy is the section with `copy from`.
 */
export function selectFilePatch(output: string): string {
  const starts: number[] = [];
  const header = /^diff --git /gmu;
  for (let match = header.exec(output); match !== null; match = header.exec(output)) {
    starts.push(match.index);
  }

  if (starts.length === 0 || starts[0] !== 0) {
    unexpected('no file patch');
  }

  const sections = starts.map((start, index) => output.slice(start, starts[index + 1]));
  if (sections.length === 1) {
    return sections[0]!;
  }

  const copies = sections.filter((section) => /^copy from /mu.test(extendedHeaderOf(section)));
  if (copies.length !== 1) {
    unexpected('several file patches');
  }

  return copies[0]!;
}

/** The lines of a file patch before its content (`---`, `Binary files`, or a hunk). */
function extendedHeaderOf(section: string): string {
  const end = section.search(/^(?:--- |Binary files |@@ )/mu);

  return end < 0 ? section : section.slice(0, end);
}
