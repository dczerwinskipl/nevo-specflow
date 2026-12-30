/**
 * The one way the Engine commits files of a checkout: from contents that were checked, never from a
 * second read of the working tree (ADR 0013). Each file is read once, compared with the hash its
 * caller recorded and stored as a Git object; the tree, the commit and the entries of the user's
 * index are made of those objects. A file edited meanwhile is neither read again nor written: it is
 * an ordinary uncommitted change afterwards.
 */
import { createHash } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { GitCapabilityError } from '../../git/errors';
import { MUTATION_NOT_TERMINATED, MUTATION_TERMINATED } from '../../git/mutation';
import { PATH_LIST_MAX_OUTPUT_BYTES, type GitCommandResult } from '../../git/process';
import type { GitProcessInput } from '../../git/process-shared';
import { sha256Hex } from '../../hash';
import { retryTransientFs } from '../../project/fs/windows-safe-fs';
import { isAbsent } from '../../specs/document-rules/errno';
import { COMMITTED_FILE_MAX_BYTES } from '../../specs/document-rules/limits';
import { readWorkingFile } from '../../specs/document-rules/working-file';
import { indexInfo, withTemporaryIndex, type TreeEntry } from '../git/temporary-index';
import { lockRefused, withLockRetry } from './checkout-locks';
import { blocked, failed, inspectionFailed } from './commit-errors';
import { gitMessageOf } from './git-message';
import { chunkPaths, PathFactsError, readAutoCrlfPaths, type GitReader } from './path-facts';
import { withPathspecFile } from './pathspec-file';

export interface ExactCommit {
  readonly root: string;
  /** The full name of the branch the commit moves (`refs/heads/...`). */
  readonly ref: string;
  /** The commit the branch points at: the parent. The branch moves only while this is true. */
  readonly parent: string;
  /** What each path must hold: the sha256 of the file, `null` for a deletion. */
  readonly contents: ReadonlyMap<string, string | null>;
  /**
   * Paths that are not committed; the intent-to-add entry of one that is neither on disk nor in the
   * parent is removed from the index.
   */
  readonly droppedPaths?: readonly string[];
  /** Paths the parent does not hold and whose files moved away: their index entries are removed. */
  readonly movedPaths?: readonly string[];
  /** The line-ending configuration the files are stored under (`-c` arguments). */
  readonly conversion: readonly string[];
  /** The whole message, tidied (`tidyMessage`). */
  readonly message: string;
  /** Author and committer. */
  readonly identity: GitProcessInput['env'];
}

export interface ExactCommitDeps {
  readonly read: GitReader;
  /** The mutating Git runner in the checkout, hooks off. */
  readonly write: (args: readonly string[], input?: GitProcessInput) => Promise<GitCommandResult>;
  /** Checks the checkout once more; runs when the commit object exists and nothing has changed yet. */
  readonly recheck: () => Promise<void>;
  /** Records the ID of the commit before the branch can move. */
  readonly onPrepared?: (sha: string) => Promise<void>;
  /** Test seam: the files were read and stored, nothing else was done. */
  readonly afterContentsRead?: () => Promise<void>;
  /** Test seam: the user's index holds the committed files, the branch has not moved. */
  readonly afterIndex?: () => Promise<void>;
}

/** The blob Git shows for an intent-to-add entry (SHA-1 and SHA-256 repositories). */
const EMPTY_BLOBS = new Set([
  'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391',
  '473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813',
]);
const EXECUTABLE = '100755';
const REGULAR = '100644';

/**
 * Commits exactly `contents` on top of `parent` and returns the ID.
 *
 * `COMMIT_BLOCKED` and `COMMIT_FAILED` prove that the branch did not move; the index entries this
 * call set are taken back. `GIT_OPERATION_UNCERTAIN` is only a Git process that may still run, or a
 * branch that cannot be read after the move was tried: the recorded ID tells what happened.
 */
export async function commitExactly(commit: ExactCommit, deps: ExactCommitDeps): Promise<string> {
  const { root, contents, parent } = commit;
  const { read } = deps;
  const paths = [...contents.keys()];
  const named = [...paths, ...(commit.droppedPaths ?? []), ...(commit.movedPaths ?? [])];
  const [settings, head] = await Promise.all([
    readCoreSettings(read, root),
    treeEntries(read, root, parent, named),
  ]);
  const index = await indexEntries(read, root, named, settings.ignoreCase);
  if (paths.some((path) => head.has(path) && !isFile(head.get(path)!))) {
    throw blocked('path-kind-conflict');
  }

  // Git would keep both spellings of a name in the tree, while the file system holds one file.
  const kept = new Map(
    [...index.keys()]
      .filter((path) => contents.get(path) !== null)
      .map((path) => [path.toLowerCase(), path]),
  );
  if (
    settings.ignoreCase &&
    paths.some((path) => {
      const other = kept.get(path.toLowerCase());

      return !index.has(path) && contents.get(path) !== null && other !== undefined;
    })
  ) {
    throw blocked('case-variant');
  }

  const stored = await storeContents(commit, deps, index);
  await deps.afterContentsRead?.();

  const wanted = new Map<string, TreeEntry | undefined>();
  for (const path of paths) {
    const file = stored.get(path);
    const entry = file && entryOf(file, index.get(path) ?? head.get(path), settings.fileMode);
    if (sameEntry(entry, head.get(path))) {
      throw blocked('effective-set-changed');
    }

    wanted.set(path, entry);
  }

  const tree = await treeOf(commit, deps, wanted);
  const [sha] = await Promise.all([
    object(commit, deps, ['commit-tree', tree, '-p', parent, '-F', '-'], {
      stdin: commit.message,
      env: commit.identity,
    }),
    assertChangesOnly(commit, deps, tree),
  ]);

  await deps.recheck();
  await deps.onPrepared?.(sha);

  const stale = (commit.droppedPaths ?? []).filter(
    (path) => !head.has(path) && EMPTY_BLOBS.has(index.get(path)?.id ?? ''),
  );
  const changes = new Map(wanted);
  for (const path of (commit.movedPaths ?? []).filter((moved) => index.has(moved))) {
    changes.set(path, undefined);
  }

  for (const path of stale) {
    if ((await entryKind(join(root, path))) === 'absent') {
      changes.set(path, undefined);
    }
  }

  // The index goes before the branch: a stop in between leaves the files staged as they were checked,
  // and the next attempt does the same again. The other order would leave an index with which the
  // user's next commit undoes this one.
  try {
    await updateIndex(deps, changes, parent, (stderr) => gitMessageOf(stderr, root, named));
    await deps.afterIndex?.();
    const { ref, message } = commit;
    const reflog = 'commit: ' + message.slice(0, message.indexOf('\n'));
    await moveBranch({ root, ref, from: parent, to: sha, reflog, paths }, deps);
  } catch (error) {
    if (isRefusal(error)) {
      try {
        await restoreIndex(commit, deps, { wanted, before: index, head });
      } catch (failure) {
        // A Git that may still run may still change the index: that is no refusal any more.
        if (isUncertain(failure, MUTATION_NOT_TERMINATED)) {
          throw failure;
        }
      }
    }

    throw error;
  }

  await refreshIndex(
    deps,
    commit.conversion,
    paths.filter((path) => contents.get(path) !== null),
  );

  return sha;
}

/** The files of a checkout to store, as {@link ExactCommit} names them. */
export type ExactFiles = Pick<
  ExactCommit,
  'root' | 'parent' | 'contents' | 'conversion' | 'droppedPaths'
>;
type ObjectDeps = Pick<ExactCommitDeps, 'read' | 'write'>;

/**
 * Stores files of the checkout as a commit on top of `parent` would and returns the entry of each.
 * Only objects are written. `COMMIT_BLOCKED`: a file is not the expected one.
 */
export async function storeExactly(
  files: ExactFiles,
  deps: ObjectDeps,
): Promise<ReadonlyMap<string, TreeEntry>> {
  const { root, parent, contents } = files;
  const paths = [...contents.keys()];
  const [settings, head, index] = await Promise.all([
    readCoreSettings(deps.read, root),
    treeEntries(deps.read, root, parent, paths),
    indexEntries(deps.read, root, paths),
  ]);
  const stored = await storeContents(files, deps, index);

  return new Map(
    [...stored].map(([path, file]) => [
      path,
      entryOf(file, index.get(path) ?? head.get(path), settings.fileMode),
    ]),
  );
}

/** The message as `git commit -m` stores its paragraphs: no trailing blanks, single blank lines. */
export function tidyMessage(paragraphs: readonly string[]): string {
  const lines: string[] = [];
  let blankBefore = false;
  for (const raw of paragraphs.join('\n\n').split('\n')) {
    const line = withoutTrailingBlanks(raw);
    if (line !== '') {
      lines.push(...(blankBefore ? ['', line] : [line]));
    }

    blankBefore = line === '' && lines.length > 0;
  }

  return lines.join('\n') + '\n';
}

/** Exactly what Git takes for a blank at the end of a line; `trimEnd` would strip more. */
const LINE_BLANKS = new Set([' ', '\t', '\r']);

/** A loop and no pattern: `[ \t\r]+$` takes quadratic time on long blanks inside a line. */
function withoutTrailingBlanks(line: string): string {
  let end = line.length;
  while (end > 0 && LINE_BLANKS.has(line[end - 1]!)) {
    end -= 1;
  }

  return line.slice(0, end);
}

/** The entries of `paths` in the tree of a commit. */
async function treeEntries(
  read: GitReader,
  root: string,
  at: string,
  paths: readonly string[],
): Promise<Map<string, TreeEntry>> {
  const entries = new Map<string, TreeEntry>();
  const known = new Set(paths);
  for (const chunk of chunkPaths(paths)) {
    const listed = await read(root, ['ls-tree', '-z', at, '--', ...chunk.map(literal)]);
    if (listed.exitCode !== 0) {
      throw inspectionFailed('ls-tree');
    }

    for (const record of listed.stdout.split('\0').filter(Boolean)) {
      const tab = record.indexOf('\t');
      const [mode = '', , id = ''] = record.slice(0, tab).split(' ');
      if (known.has(record.slice(tab + 1))) {
        entries.set(record.slice(tab + 1), { mode, id });
      }
    }
  }

  return entries;
}

/** The index entries of `paths`, and with `ignoreCase` those that differ from one only in case. */
async function indexEntries(
  read: GitReader,
  root: string,
  paths: readonly string[],
  ignoreCase = false,
): Promise<Map<string, TreeEntry>> {
  const entries = new Map<string, TreeEntry>();
  for (const chunk of chunkPaths(paths)) {
    const listed = await read(root, [
      'ls-files',
      '--stage',
      '-z',
      '--',
      ...chunk.map((path) => (ignoreCase ? ':(icase,literal)' + path : literal(path))),
    ]);
    if (listed.exitCode !== 0) {
      throw inspectionFailed('ls-files');
    }

    for (const record of listed.stdout.split('\0').filter(Boolean)) {
      const tab = record.indexOf('\t');
      const [mode = '', id = '', stage] = record.slice(0, tab).split(' ');
      if (stage !== '0') {
        throw blocked('unmerged-paths');
      }

      entries.set(record.slice(tab + 1), { mode, id });
    }
  }

  return entries;
}

interface StoredFile {
  readonly id: string;
  readonly executable: boolean;
}

/** The entry `git add` makes of a stored file: without file modes (`core.fileMode`) it keeps the known. */
function entryOf(file: StoredFile, known: TreeEntry | undefined, fileMode: boolean): TreeEntry {
  const isExecutable = fileMode ? file.executable : known?.mode === EXECUTABLE;

  return { mode: isExecutable ? EXECUTABLE : REGULAR, id: file.id };
}

/** What Git may store for a checked file without a filter of the repository. */
interface CheckedFile {
  readonly path: string;
  /** The ID of the bytes as they are. */
  readonly raw: string;
  /** The ID of the bytes with CRLF turned into LF, when there are any. */
  readonly lineFeeds?: string;
  readonly executable: boolean;
}

/**
 * Stores every file and proves each stored object from the checked bytes. Git reads the files by
 * name (one process for many), so its answer is compared with the ID computed from the bytes that
 * were checked. Any other answer (a filter, another encoding, an edit in between) is stored again
 * from the checked bytes themselves.
 */
async function storeContents(
  commit: ExactFiles,
  deps: ObjectDeps,
  index: ReadonlyMap<string, TreeEntry>,
): Promise<Map<string, StoredFile>> {
  const algorithm = commit.parent.length === 64 ? 'sha256' : 'sha1';
  const blobId = (bytes: Buffer): string =>
    createHash(algorithm)
      .update(`blob ${String(bytes.length)}\0`)
      .update(bytes)
      .digest('hex');
  const folders = new Map<string, Promise<boolean>>();
  const files: CheckedFile[] = [];
  for (const path of commit.contents.keys()) {
    if (await behindLink(commit.root, path, folders)) {
      throw blocked('path-kind-conflict');
    }

    const file = await readChecked(commit, path);
    if (file === undefined) {
      continue;
    }

    const text = file.bytes.includes('\r\n') ? file.bytes.toString('latin1') : undefined;
    files.push({
      path,
      raw: blobId(file.bytes),
      ...(text !== undefined
        ? { lineFeeds: blobId(Buffer.from(text.replaceAll('\r\n', '\n'), 'latin1')) }
        : {}),
      executable: file.executable,
    });
  }

  // `git add` keeps the CRLF of a tracked `text=auto` file, `hash-object` does not read the index.
  const tracked = files.filter((file) => index.has(file.path)).map((file) => file.path);
  const autoCrlf = await readAutoCrlfPaths(
    { run: deps.read, exactBytes: commit.conversion },
    commit.root,
    tracked,
  ).catch((error: unknown) => {
    throw error instanceof PathFactsError ? inspectionFailed(error.reason) : error;
  });
  if (autoCrlf.transformed.length > 0) {
    throw blocked('path-kind-conflict');
  }

  const kept = new Set(autoCrlf.plain);
  const asIs = (file: CheckedFile): boolean => file.lineFeeds !== undefined && kept.has(file.path);
  const stored = new Map<string, StoredFile>();
  for (const unfiltered of [true, false]) {
    const group = files.filter((file) => asIs(file) === unfiltered);
    const byPath = new Map(group.map((file) => [file.path, file]));
    const hash = [
      ...commit.conversion,
      'hash-object',
      '-w',
      ...(unfiltered ? ['--no-filters'] : []),
    ];
    for (const chunk of chunkPaths([...byPath.keys()])) {
      const result = await objectStep(() => deps.write([...hash, '--', ...chunk]));
      const ids = result.exitCode === 0 ? result.stdout.split('\n').filter(Boolean) : [];
      for (const [position, path] of chunk.entries()) {
        const file = byPath.get(path)!;
        const id = ids[position]?.trim();
        const proven =
          id === file.raw || (!unfiltered && id !== undefined && id === file.lineFeeds);
        stored.set(path, {
          id: proven ? id : await storeFromBytes(commit, deps, path, hash, unfiltered),
          executable: file.executable,
        });
      }
    }
  }

  return stored;
}

async function storeFromBytes(
  commit: ExactFiles,
  deps: ObjectDeps,
  path: string,
  hash: readonly string[],
  unfiltered: boolean,
): Promise<string> {
  const file = await readChecked(commit, path);

  return object(commit, deps, [...hash, '--stdin', ...(unfiltered ? [] : ['--path=' + path])], {
    stdin: file!.bytes,
  });
}

/** The bytes of a file when they are the expected ones; `undefined` for an expected deletion. */
async function readChecked(
  commit: ExactFiles,
  path: string,
): Promise<{ readonly bytes: Buffer; readonly executable: boolean } | undefined> {
  const expected = commit.contents.get(path) ?? null;
  const file = await retryTransientFs(() =>
    readWorkingFile(join(commit.root, path), COMMITTED_FILE_MAX_BYTES),
  ).catch(() => {
    throw failed('file-unreadable');
  });
  if (file.kind === 'not-regular') {
    throw blocked('path-kind-conflict');
  }

  if (file.kind === 'absent' && expected === null) {
    return undefined;
  }

  if (file.kind !== 'file' || sha256Hex(file.bytes) !== expected) {
    throw blocked('content-changed');
  }

  return file;
}

/** Whether a folder above the path is a symbolic link: Git keeps nothing behind one. */
async function behindLink(
  root: string,
  path: string,
  known: Map<string, Promise<boolean>>,
): Promise<boolean> {
  const folder = dirname(path);
  if (folder === '.') {
    return false;
  }

  const answer =
    known.get(folder) ??
    behindLink(root, folder, known).then(
      async (above) => above || (await entryKind(join(root, folder))) === 'link',
    );
  known.set(folder, answer);

  return answer;
}

async function entryKind(absolutePath: string): Promise<'absent' | 'link' | 'other'> {
  try {
    return (await lstat(absolutePath)).isSymbolicLink() ? 'link' : 'other';
  } catch (error) {
    if (isAbsent(error)) {
      return 'absent';
    }

    throw error;
  }
}

/** The tree of the parent with `entries`, written through a temporary index. */
async function treeOf(
  commit: ExactCommit,
  deps: ExactCommitDeps,
  entries: ReadonlyMap<string, TreeEntry | undefined>,
): Promise<string> {
  const { parent } = commit;

  return withTemporaryIndex(async (env) => {
    await run(commit, deps, ['read-tree', parent], { env });
    await run(commit, deps, ['update-index', '-z', '--index-info'], {
      env,
      stdin: indexInfo(entries, parent.length),
    });

    return object(commit, deps, ['write-tree'], { env });
  });
}

/** The tree differs from the parent in exactly the paths of the commit. */
async function assertChangesOnly(
  commit: ExactCommit,
  deps: ExactCommitDeps,
  tree: string,
): Promise<void> {
  const changed = await deps.read(
    commit.root,
    ['diff-tree', '-r', '-z', '--name-only', '--no-renames', commit.parent, tree],
    { maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES },
  );
  const names = new Set(changed.stdout.split('\0').filter(Boolean));
  if (
    changed.exitCode !== 0 ||
    names.size !== commit.contents.size ||
    ![...commit.contents.keys()].every((path) => names.has(path))
  ) {
    throw failed('unexpected-commit-content');
  }
}

async function updateIndex(
  deps: Pick<ExactCommitDeps, 'write'>,
  entries: ReadonlyMap<string, TreeEntry | undefined>,
  parent: string,
  gitMessage: (stderr: string) => string | undefined,
): Promise<void> {
  const result = await endedStep(() =>
    withLockRetry(() =>
      deps.write(['update-index', '-z', '--index-info'], {
        stdin: indexInfo(entries, parent.length),
      }),
    ),
  );
  if (result.exitCode !== 0) {
    throw lockRefused(result.stderr)
      ? blocked('index-locked')
      : failed('update-index', gitMessage(result.stderr));
  }
}

export interface BranchMove {
  readonly root: string;
  /** The full name of the branch. */
  readonly ref: string;
  /** The commit the branch must point at. */
  readonly from: string;
  readonly to: string;
  readonly reflog: string;
  /** The user's paths a message of Git may name. */
  readonly paths: readonly string[];
}

/**
 * Moves the branch from one commit to its child, or proves that it did not move. A repository that
 * cannot be read proves nothing: that is `GIT_OPERATION_UNCERTAIN`, never a refusal.
 */
export async function moveBranch(
  { root, ref, from, to, reflog, paths }: BranchMove,
  deps: Pick<ExactCommitDeps, 'read' | 'write'>,
): Promise<void> {
  const tip = async (): Promise<string | undefined> => {
    const result = await deps.read(root, ['rev-parse', '--verify', '--quiet', ref + '^{commit}']);

    // Only 1 says that there is no such commit; anything else is a repository that cannot be read.
    if (result.exitCode > 1 || result.exitCode < 0) {
      throw inspectionFailed('rev-parse');
    }

    return result.exitCode === 0 ? result.stdout.trim() : undefined;
  };

  let interrupted = false;
  let result: GitCommandResult | undefined;
  try {
    result = await withLockRetry(
      () => deps.write(['update-ref', '-m', reflog, ref, to, from]),
      // A branch that cannot be read is no reason to try again; it is read once more below.
      async () => (await tip().catch(() => undefined)) === from,
    );
  } catch (error) {
    if (!isUncertain(error, MUTATION_TERMINATED)) {
      throw error;
    }

    interrupted = true;
  }

  if (result?.exitCode === 0) {
    return;
  }

  let now: string | undefined;
  try {
    now = await tip();
    if (now !== undefined && now !== from) {
      // Another commit may already stand on top of this one.
      const landed = await deps.read(root, ['merge-base', '--is-ancestor', to, now]);
      if (landed.exitCode === 0) {
        return;
      }

      if (landed.exitCode !== 1) {
        throw inspectionFailed('merge-base');
      }
    }
  } catch {
    throw new GitCapabilityError(
      'GIT_OPERATION_UNCERTAIN',
      'The branch cannot be read after the Engine commit.',
      'commit-interrupted',
    );
  }

  if (now !== from) {
    throw blocked('head-changed');
  }

  throw interrupted
    ? blocked('commit-timed-out')
    : failed('update-ref', gitMessageOf(result?.stderr ?? '', root, paths));
}

/**
 * Takes back the index entries of a commit that did not land. Only an entry that still holds what
 * this commit put there, while HEAD still has the parent's version of the path: anything else is the
 * user's staging or already part of the user's own commit. An intent-to-add entry becomes untracked.
 */
async function restoreIndex(
  commit: ExactCommit,
  deps: ExactCommitDeps,
  state: {
    readonly wanted: ReadonlyMap<string, TreeEntry | undefined>;
    readonly before: ReadonlyMap<string, TreeEntry>;
    readonly head: ReadonlyMap<string, TreeEntry>;
  },
): Promise<void> {
  const paths = [...state.wanted.keys()];
  const now = await indexEntries(deps.read, commit.root, paths);
  const head = await treeEntries(deps.read, commit.root, 'HEAD', paths);
  const entries = new Map<string, TreeEntry | undefined>();
  for (const path of paths) {
    if (
      sameEntry(now.get(path), state.wanted.get(path)) &&
      sameEntry(head.get(path), state.head.get(path))
    ) {
      const before = state.before.get(path);
      const intentToAdd =
        before !== undefined && !state.head.has(path) && EMPTY_BLOBS.has(before.id);
      entries.set(path, intentToAdd ? undefined : before);
    }
  }

  if (entries.size > 0) {
    await updateIndex(deps, entries, commit.parent, () => undefined);
  }
}

/** Records the file times in the index, so `git status` need not read the files. Stages nothing. */
async function refreshIndex(
  deps: Pick<ExactCommitDeps, 'write'>,
  conversion: readonly string[],
  paths: readonly string[],
): Promise<void> {
  if (paths.length > 0) {
    await withPathspecFile(paths, (fileArguments) =>
      deps.write([...conversion, '--literal-pathspecs', 'add', '--refresh', ...fileArguments]),
    ).catch(() => undefined);
  }
}

/**
 * One Git step that writes objects or a temporary index: nobody sees what it does, so it may be
 * repeated, even while its process still runs.
 */
async function objectStep(step: () => Promise<GitCommandResult>): Promise<GitCommandResult> {
  try {
    return await endedStep(step);
  } catch (error) {
    throw isUncertain(error, MUTATION_NOT_TERMINATED) ? blocked('commit-timed-out') : error;
  }
}

/**
 * One Git step before the branch moves. It may be repeated once its process is gone; one that may still
 * run stays `GIT_OPERATION_UNCERTAIN`, because it may change the user's index after the answer.
 */
async function endedStep(step: () => Promise<GitCommandResult>): Promise<GitCommandResult> {
  try {
    return await step();
  } catch (error) {
    if (isUncertain(error, MUTATION_TERMINATED)) {
      throw blocked('commit-timed-out');
    }

    if (
      error instanceof GitCapabilityError &&
      error.code === 'GIT_OPERATION_UNCERTAIN' &&
      error.reason !== MUTATION_NOT_TERMINATED
    ) {
      throw new GitCapabilityError('GIT_UNAVAILABLE', 'Git could not be started.', error.reason);
    }

    throw error;
  }
}

async function run(
  commit: ExactFiles,
  deps: ObjectDeps,
  args: readonly string[],
  input: GitProcessInput,
): Promise<string> {
  const result = await objectStep(() => deps.write(args, input));
  if (result.exitCode !== 0) {
    throw failed(
      args.find((arg) => /^[a-z]+(-[a-z]+)+$/u.test(arg)) ?? 'git',
      gitMessageOf(result.stderr, commit.root, [
        ...commit.contents.keys(),
        ...(commit.droppedPaths ?? []),
      ]),
    );
  }

  return result.stdout.trim();
}

/** A step whose answer is an object ID. */
async function object(
  commit: ExactFiles,
  deps: ObjectDeps,
  args: readonly string[],
  input: GitProcessInput,
): Promise<string> {
  const id = await run(commit, deps, args, input);
  if (id.length !== commit.parent.length || !/^[0-9a-f]+$/u.test(id)) {
    throw failed('unexpected-answer');
  }

  return id;
}

async function readCoreSettings(
  read: GitReader,
  root: string,
): Promise<{ readonly fileMode: boolean; readonly ignoreCase: boolean }> {
  const result = await read(root, [
    'config',
    '--type=bool',
    '-z',
    '--get-regexp',
    '^core\\.(filemode|ignorecase)$',
  ]);
  const values = new Map(
    result.stdout
      .split('\0')
      .filter(Boolean)
      .map((entry) => entry.split('\n') as [string, string]),
  );

  return {
    fileMode: values.get('core.filemode') !== 'false',
    ignoreCase: values.get('core.ignorecase') === 'true',
  };
}

const literal = (path: string): string => ':(literal)' + path;

const isFile = (entry: TreeEntry): boolean =>
  entry.mode === REGULAR || entry.mode === EXECUTABLE || entry.mode === '100664';

const sameEntry = (left: TreeEntry | undefined, right: TreeEntry | undefined): boolean =>
  left?.id === right?.id && left?.mode === right?.mode;

const isUncertain = (error: unknown, reason: string): boolean =>
  error instanceof GitCapabilityError &&
  error.code === 'GIT_OPERATION_UNCERTAIN' &&
  error.reason === reason;

const isRefusal = (error: unknown): boolean =>
  error instanceof GitCapabilityError &&
  (error.code === 'COMMIT_BLOCKED' || error.code === 'COMMIT_FAILED');
