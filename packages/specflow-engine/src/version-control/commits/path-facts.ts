import { lstat } from 'node:fs/promises';
import { join } from 'node:path';

import type { GitCommandResult, GitReadOptions } from '../../git/process';
import { nonBlobState, type DocumentPathFacts } from './document-change';

const OBJECT_ID = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/iu;
/** A read names at most this many paths: a batch holds 200, and argv is capped (about 32K on Windows). */
export const READ_CHUNK_PATHS = 100;
/** ... and at most this many characters of path arguments. */
export const READ_CHUNK_CHARS = 12_000;

/** Runs one read-only Git command in a checkout (`executeGit` in production, a fake in unit tests). */
export type GitReader = (
  root: string,
  args: readonly string[],
  options?: Pick<GitReadOptions, 'maxOutputBytes'>,
) => Promise<GitCommandResult>;

/**
 * What a working-tree entry is: nothing, a regular file, a symbolic link (Git would record mode
 * 120000, never a document), or anything else.
 */
export type WorkingEntry = 'absent' | 'file' | 'symlink' | 'other';

export interface PathFactsDeps {
  readonly run: GitReader;
  /** Whether the working-tree entry exists (`lstat` in production). Used when `entry` is not given. */
  readonly exists?: (absolutePath: string) => Promise<boolean>;
  /** What the working-tree entry is (`lstat` in production). */
  readonly entry?: (absolutePath: string) => Promise<WorkingEntry>;
  /** Hashing must see the exact bytes: no `core.autocrlf` conversion, `.gitattributes` still apply. */
  readonly exactBytes: readonly string[];
}

/** The error raised when a Git read gives an answer the reader cannot interpret. */
export class PathFactsError extends Error {
  readonly reason: string;
  /** What Git printed (raw), when it refused the read. */
  readonly stderr?: string;

  constructor(reason: string, stderr?: string) {
    super('Unable to read the state of document paths.');
    this.name = 'PathFactsError';
    this.reason = reason;
    if (stderr !== undefined) {
      this.stderr = stderr;
    }
  }
}

/** Splits `paths` so that no chunk exceeds the path count or character bound of one Git process. */
export function chunkPaths(
  paths: readonly string[],
  maxCount = READ_CHUNK_PATHS,
  maxChars = READ_CHUNK_CHARS,
): string[][] {
  const chunks: string[][] = [];
  let current: string[] = [];
  let chars = 0;
  for (const path of paths) {
    if (current.length > 0 && (current.length >= maxCount || chars + path.length + 1 > maxChars)) {
      chunks.push(current);
      current = [];
      chars = 0;
    }

    current.push(path);
    chars += path.length + 1;
  }

  if (current.length > 0) {
    chunks.push(current);
  }

  return chunks;
}

/**
 * Reads, for each path, the attribute-aware blob id of the working-tree file (`git hash-object --
 * <path>`, the same filters a hand `git add` applies; `null` when the file is absent, which is
 * decided without hash-object because it fails with exit 128 on a deleted path) and the blob id the
 * commit `at` holds (one `git ls-tree -z <at> -- <paths>` per chunk: a blob entry gives the id, no entry
 * means the path is absent there, and a directory or submodule entry is not a blob).
 *
 * A directory where a document is expected (on disk or in the commit) is reported as a `non-blob:`
 * state, never as an absent path and never as a blob id, so it cannot be mistaken for either. Every
 * read names at most `READ_CHUNK_PATHS` paths.
 */
export async function readPathFacts(
  deps: PathFactsDeps,
  root: string,
  paths: readonly string[],
  at = 'HEAD',
): Promise<DocumentPathFacts[]> {
  const entry = deps.entry ?? defaultEntry(deps.exists);
  const kinds = new Map<string, WorkingEntry>();
  for (const path of paths) {
    kinds.set(path, await entry(join(root, ...path.split('/'))));
  }

  const existing = paths.filter((path) => kinds.get(path) === 'file');
  const working = await readWorkingBlobIds(deps, root, existing);

  // One `ls-tree` per chunk answers for every path at once: a blob entry gives its id, a tree or a
  // submodule entry is not a blob, and no entry means the path is absent. (`rev-parse <rev>:<path>`
  // cannot be peeled to a blob: everything after the colon is the path.)
  const head = new Map<string, string | null>(paths.map((path) => [path, null]));
  for (const chunk of chunkPaths(paths)) {
    const listed = await deps.run(root, [
      'ls-tree',
      '-z',
      at,
      '--',
      ...chunk.map((path) => ':(literal)' + path),
    ]);
    if (listed.exitCode !== 0) {
      // An unborn branch has no tree: every path is absent there.
      const commit = await deps.run(root, ['rev-parse', '--verify', '--quiet', at + '^{commit}']);
      if (commit.exitCode === 1) {
        break;
      }

      throw new PathFactsError('ls-tree');
    }

    for (const record of listed.stdout.split('\0').filter(Boolean)) {
      const tab = record.indexOf('\t');
      const [mode, type, id] = record.slice(0, tab).split(' ');
      const name = record.slice(tab + 1);
      if (!head.has(name)) {
        continue;
      }

      // A committed symbolic link (mode 120000) is a blob but never a document: its mode is checked, not only its id.
      if (mode === '120000') {
        head.set(name, nonBlobState('committed-symlink'));
      } else if (type === 'blob' && id !== undefined && OBJECT_ID.test(id)) {
        head.set(name, id);
      } else {
        head.set(name, nonBlobState('tree'));
      }
    }
  }

  return paths.map((path) => ({
    path,
    working: workingState(kinds.get(path), working.get(path)),
    head: head.get(path) ?? null,
  }));
}

/** Attributes that transform blob contents during `git add` in ways `--no-filters` would bypass. */
const TRANSFORM_ATTRIBUTES: ReadonlySet<string> = new Set([
  'filter',
  'ident',
  'working-tree-encoding',
]);

interface AutoCrlfIndexCandidate {
  readonly path: string;
  readonly workHasCrlf: boolean;
}

/**
 * Computes the blob id Git would store for each existing working-tree file, independent of which
 * commit it will be compared against.
 *
 * Normally `git hash-object -- <path>` applies `.gitattributes` just like `git add`, EXCEPT it
 * does not read the index: for a file already tracked with CRLF (`i/crlf` or `i/mixed`) under
 * `.gitattributes` `text=auto`, `git add` / `git commit` preserves CRLF whereas `git hash-object`
 * converts CRLF -> LF.
 *
 * For any tracked path with `i/crlf|i/mixed` and `attr/text=auto` (regardless of raw working-tree
 * EOL, because a clean filter or `working-tree-encoding` can introduce CRLF before EOL handling):
 * - Inspect all explicitly assigned attributes via `git check-attr -z --all` (which omits
 *   unspecified attributes, so even an explicit `filter=unspecified` is detected).
 * - If any of `filter`, `ident`, or `working-tree-encoding` is present, fail closed with a
 *   non-blob marker rather than risking a false-positive match from either raw bytes or
 *   index-unaware `hash-object`.
 * - Otherwise, if the working-tree file has CRLF (`w/crlf|w/mixed`), hash with `--no-filters` so
 *   the OID matches the preserved CRLF blob Git actually stores.
 * - Otherwise (no CRLF in working tree and no extra transforms), hash normally with `hash-object`.
 */
export async function readWorkingBlobIds(
  deps: Pick<PathFactsDeps, 'run' | 'exactBytes'>,
  root: string,
  existingPaths: readonly string[],
): Promise<Map<string, string>> {
  const working = new Map<string, string>();
  if (existingPaths.length === 0) {
    return working;
  }

  const indexCandidates = await findAutoCrlfIndexCandidates(deps, root, existingPaths);
  const { safe: noFilterPaths, blocked: blockedPaths } =
    indexCandidates.length === 0
      ? { safe: [], blocked: [] }
      : await classifyAutoCrlfCandidates(deps, root, indexCandidates);

  for (const path of blockedPaths) {
    working.set(path, nonBlobState('auto-crlf-transform'));
  }

  const handled = new Set([...noFilterPaths, ...blockedPaths]);
  const standardPaths = existingPaths.filter((path) => !handled.has(path));

  for (const chunk of chunkPaths(standardPaths)) {
    const hashed = await deps.run(root, [...deps.exactBytes, 'hash-object', '--', ...chunk]);
    const lines = hashed.stdout.split('\n').filter(Boolean);
    if (hashed.exitCode !== 0 || lines.length !== chunk.length) {
      throw new PathFactsError('hash-object', hashed.stderr);
    }

    chunk.forEach((path, index) => {
      const id = lines[index]!.trim();
      if (!OBJECT_ID.test(id)) {
        throw new PathFactsError('hash-object');
      }

      working.set(path, id);
    });
  }

  for (const chunk of chunkPaths(noFilterPaths)) {
    const hashed = await deps.run(root, [
      ...deps.exactBytes,
      'hash-object',
      '--no-filters',
      '--',
      ...chunk,
    ]);
    const lines = hashed.stdout.split('\n').filter(Boolean);
    if (hashed.exitCode !== 0 || lines.length !== chunk.length) {
      throw new PathFactsError('hash-object', hashed.stderr);
    }

    chunk.forEach((path, index) => {
      const id = lines[index]!.trim();
      if (!OBJECT_ID.test(id)) {
        throw new PathFactsError('hash-object');
      }

      working.set(path, id);
    });
  }

  return working;
}

async function findAutoCrlfIndexCandidates(
  deps: Pick<PathFactsDeps, 'run' | 'exactBytes'>,
  root: string,
  paths: readonly string[],
): Promise<AutoCrlfIndexCandidate[]> {
  const candidates: AutoCrlfIndexCandidate[] = [];
  for (const chunk of chunkPaths(paths)) {
    const listed = await deps.run(root, [
      ...deps.exactBytes,
      'ls-files',
      '--eol',
      '-z',
      '--',
      ...chunk.map((path) => ':(literal)' + path),
    ]);
    if (listed.exitCode !== 0) {
      throw new PathFactsError('ls-files');
    }

    for (const record of listed.stdout.split('\0').filter(Boolean)) {
      const tab = record.indexOf('\t');
      if (tab === -1) {
        continue;
      }

      const meta = record.slice(0, tab);
      const name = record.slice(tab + 1);
      const candidate = parseAutoCrlfIndexCandidate(meta, name);
      if (candidate !== undefined) {
        candidates.push(candidate);
      }
    }
  }

  return candidates;
}

async function classifyAutoCrlfCandidates(
  deps: Pick<PathFactsDeps, 'run'>,
  root: string,
  candidates: readonly AutoCrlfIndexCandidate[],
): Promise<{ safe: string[]; blocked: string[] }> {
  const hasTransform = new Set<string>();
  for (const chunk of chunkPaths(candidates.map((candidate) => candidate.path))) {
    // `--all` emits only attributes that are explicitly present on the path, distinguishing
    // absence from an explicit value literally named `"unspecified"` or `"unset"`.
    const checked = await deps.run(root, ['check-attr', '-z', '--all', '--', ...chunk]);
    if (checked.exitCode !== 0) {
      throw new PathFactsError('check-attr');
    }

    const parts = checked.stdout.split('\0');
    for (let index = 0; index + 2 < parts.length; index += 3) {
      const name = parts[index]!;
      const attr = parts[index + 1]!;
      if (TRANSFORM_ATTRIBUTES.has(attr)) {
        hasTransform.add(name);
      }
    }
  }

  const safe: string[] = [];
  const blocked: string[] = [];
  for (const candidate of candidates) {
    if (hasTransform.has(candidate.path)) {
      blocked.push(candidate.path);
    } else if (candidate.workHasCrlf) {
      safe.push(candidate.path);
    }
  }

  return { safe, blocked };
}

function parseAutoCrlfIndexCandidate(
  meta: string,
  path: string,
): AutoCrlfIndexCandidate | undefined {
  const attrStart = meta.indexOf('attr/');
  if (attrStart === -1) {
    return undefined;
  }

  const eolTokens = meta.slice(0, attrStart).trim().split(/\s+/u);
  const indexEol = eolTokens[0];
  const workEol = eolTokens[1];
  const attrs = meta
    .slice(attrStart + 'attr/'.length)
    .trim()
    .split(/\s+/u);

  if ((indexEol !== 'i/crlf' && indexEol !== 'i/mixed') || !attrs.includes('text=auto')) {
    return undefined;
  }

  return {
    path,
    workHasCrlf: workEol === 'w/crlf' || workEol === 'w/mixed',
  };
}

function workingState(kind: WorkingEntry | undefined, id: string | undefined): string | null {
  if (kind === 'other') {
    return nonBlobState('directory');
  }

  if (kind === 'symlink') {
    return nonBlobState('symlink');
  }

  return id ?? null;
}

function defaultEntry(
  exists: ((absolutePath: string) => Promise<boolean>) | undefined,
): (absolutePath: string) => Promise<WorkingEntry> {
  if (exists) {
    return async (path) => ((await exists(path)) ? 'file' : 'absent');
  }

  return async (absolutePath) => {
    try {
      const stats = await lstat(absolutePath);

      return stats.isSymbolicLink() ? 'symlink' : stats.isFile() ? 'file' : 'other';
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error.code === 'ENOENT' || error.code === 'ENOTDIR')
      ) {
        return 'absent';
      }

      throw error;
    }
  };
}
