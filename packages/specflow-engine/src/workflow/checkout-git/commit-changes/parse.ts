import type { CommitChangeStatus } from '@nevo/specflow-contracts/documents';

import { GitCapabilityError } from '../../../git/errors';

/**
 * Pure parsing of the Git output a commit's changes are read from. Anything Git did not print the
 * way these readers ask for is refused (`GIT_OPERATION_FAILED`), never guessed.
 */

const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
const ABSENT_MODE = '000000';

/** The `GitCapabilityError.reason` of output these readers did not ask for. */
export const UNEXPECTED_OUTPUT_REASON = 'unexpected-output';

function unexpected(what: string): never {
  throw new GitCapabilityError(
    'GIT_OPERATION_FAILED',
    `Unexpected Git output: ${what}.`,
    UNEXPECTED_OUTPUT_REASON,
  );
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
 * The entries of `-r -z --raw --numstat -M -C`: every raw entry, then every numstat entry. A rename
 * or copy names its source, then its destination (numstat with an empty path field). Binary files
 * count `-` lines.
 */
function parseEntries(output: string): {
  readonly raw: readonly RawEntry[];
  readonly numstat: readonly NumstatEntry[];
} {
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

  return { raw, numstat };
}

function changeOf(entry: RawEntry, counted: NumstatEntry): DiffTreeChange {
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
}

/** `git diff-tree` of two trees with the options of {@link parseEntries}: both lists in one order. */
export function parseDiffTree(output: string): DiffTreeChange[] {
  const { raw, numstat } = parseEntries(output);
  if (raw.length !== numstat.length) {
    unexpected('raw and numstat entries differ');
  }

  return raw.map((entry, position) => changeOf(entry, numstat[position]!));
}

/**
 * `git diff-index` of a commit and the checkout with the options of {@link parseEntries}. Git names a
 * file here also when only its times differ from the index, which nothing refreshes for a read; such
 * a file has no line counts and is left out. The object of a file that is not staged as it is reads
 * as absent.
 */
export function parseDiffIndex(output: string): DiffTreeChange[] {
  const { raw, numstat } = parseEntries(output);
  let position = 0;
  const changes: DiffTreeChange[] = [];
  for (const entry of raw) {
    const counted = numstat[position];
    if (counted?.path === entry.path) {
      position += 1;
      const { newObject, ...change } = changeOf(entry, counted);
      const isKnown = newObject !== undefined && !/^0+$/u.test(newObject);
      changes.push({ ...change, ...(isKnown ? { newObject } : {}) });
    } else if (entry.status !== 'M') {
      unexpected('raw and numstat entries differ');
    }
  }

  if (position !== numstat.length) {
    unexpected('raw and numstat entries differ');
  }

  return changes;
}

const NAME_STATUS = /^([AMDRCT])\d*$/u;

/**
 * The renames and copies of `git diff-tree -r -z --name-status -M -C`: each one's status letter,
 * its source and its destination. Every other entry (a status letter and one path) is skipped.
 */
export function parseRenamesAndCopies(
  output: string,
): { readonly status: 'R' | 'C'; readonly previousPath: string; readonly path: string }[] {
  const tokens = output.split('\0');
  const pairs: { status: 'R' | 'C'; previousPath: string; path: string }[] = [];
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index]!;
    if (token === '' && index === tokens.length - 1) {
      break;
    }

    const letter = NAME_STATUS.exec(token)?.[1];
    if (letter === undefined) {
      unexpected('an unknown entry');
    }

    if (letter === 'R' || letter === 'C') {
      pairs.push({
        status: letter,
        previousPath: pathAt(tokens, index + 1),
        path: pathAt(tokens, index + 2),
      });
      index += 3;
    } else {
      pathAt(tokens, index + 1);
      index += 2;
    }
  }

  return pairs;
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

/** Longest symbolic link target the manifest carries, in characters. */
export const LINK_TARGET_MAX = 4096;

/** A symbolic link's target; `truncated` past {@link LINK_TARGET_MAX}. */
export interface LinkTarget {
  readonly target: string;
  readonly truncated: boolean;
}

/**
 * `git cat-file --batch` of the blobs `ids`, in that order (`<id> blob <size>\n<content>\n` each):
 * each content runs to the next blob's header, so a target that is not UTF-8 keeps replacement
 * characters rather than failing the read.
 */
export function parseBlobContents(output: string, ids: readonly string[]): Map<string, LinkTarget> {
  const contents = new Map<string, LinkTarget>();
  let offset = 0;
  ids.forEach((id, index) => {
    const end = output.indexOf('\n', offset);
    if (end < 0 || !/^[0-9a-f]+ blob \d+$/u.test(output.slice(offset, end))) {
      unexpected('a blob header');
    }

    if (!output.startsWith(`${id} blob `, offset)) {
      unexpected('another object');
    }

    const start = end + 1;
    const next = ids[index + 1];
    const stop =
      next === undefined
        ? output.endsWith('\n') && output.length > start
          ? output.length - 1
          : -1
        : output.indexOf(`\n${next} blob `, start);
    if (stop < start) {
      unexpected('a blob length');
    }

    const content = output.slice(start, stop);
    contents.set(id, {
      target: content.slice(0, LINK_TARGET_MAX),
      truncated: content.length > LINK_TARGET_MAX,
    });
    offset = stop + 1;
  });

  return contents;
}

const C_ESCAPES: Readonly<Record<string, string>> = {
  '\x07': '\\a',
  '\b': '\\b',
  '\t': '\\t',
  '\n': '\\n',
  '\v': '\\v',
  '\f': '\\f',
  '\r': '\\r',
  '"': '\\"',
  '\\': '\\\\',
};

/**
 * A name as Git prints it in a patch header with `core.quotePath=false`: as is, or in double quotes
 * with C escapes when it holds a quote, a backslash or a control character.
 */
export function quoteGitName(name: string): string {
  // eslint-disable-next-line no-control-regex -- control characters are what Git quotes
  if (!/["\\\x00-\x1f\x7f]/u.test(name)) {
    return name;
  }

  let quoted = '"';
  for (const character of name) {
    const code = character.charCodeAt(0);
    quoted +=
      C_ESCAPES[character] ??
      (code < 0x20 || code === 0x7f ? '\\' + code.toString(8).padStart(3, '0') : character);
  }

  return quoted + '"';
}

/**
 * The patch of one file from `git diff-tree -p` limited to its paths: the sections that name exactly
 * its paths (`namesFile`). A type change is two such sections
 * (the deletion and the creation), kept together; sections of other changes the pathspec matched
 * (a copy's modified source, the files of a directory that replaced the file) are left out.
 * `undefined`: the commit changes no such file.
 */
export function filePatchOf(
  output: string,
  path: string,
  previousPath: string | undefined,
): string | undefined {
  if (output === '') {
    return undefined;
  }

  const starts: number[] = [];
  // Not a `^` of the `m` flag: it also matches after a carriage return within a line of a file.
  for (const { index, 1: end } of output.matchAll(/(^|\n)diff --git /gu)) {
    starts.push(index + end!.length);
  }

  if (starts[0] !== 0) {
    unexpected('no file patch');
  }

  const sections = starts
    .map((start, index) => output.slice(start, starts[index + 1]))
    .filter((section) => namesFile(section, path, previousPath));

  return sections.length === 0 ? undefined : sections.join('');
}

/**
 * Whether a file patch section is the change of `path` (from `previousPath`). The `diff --git` line
 * alone is ambiguous (`a/q/x b/q b/q/x b/q` splits two ways), so a rename or copy is matched by its
 * `rename`/`copy` `from` and `to` lines, which name one path each; a change without them only by a
 * header of the same path on both sides, which splits one way.
 */
function namesFile(section: string, path: string, previousPath: string | undefined): boolean {
  const lines = extendedHeaderOf(section);
  const moved = lines.filter((line) => /^(?:rename|copy) (?:from|to) /u.test(line));
  if (previousPath === undefined) {
    return (
      moved.length === 0 &&
      lines[0] === `diff --git ${quoteGitName(`a/${path}`)} ${quoteGitName(`b/${path}`)}`
    );
  }

  return (['rename', 'copy'] as const).some(
    (kind) =>
      moved.length === 2 &&
      moved.includes(`${kind} from ${quoteGitName(previousPath)}`) &&
      moved.includes(`${kind} to ${quoteGitName(path)}`),
  );
}

/** The lines of a file patch section before its content (`---`, a hunk or `Binary files`). */
function extendedHeaderOf(section: string): string[] {
  const lines = section.split('\n');
  const end = lines.findIndex(
    (line, index) =>
      index > 0 &&
      (line.startsWith('--- ') || line.startsWith('@@ ') || line.startsWith('Binary files ')),
  );

  return end < 0 ? lines : lines.slice(0, end);
}
