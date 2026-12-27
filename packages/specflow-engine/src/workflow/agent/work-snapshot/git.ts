import { createHash } from 'node:crypto';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  rmdir,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { readGitBlob } from '../../../git/blob';
import { GitCapabilityError } from '../../../git/errors';
import { executeGitMutation } from '../../../git/mutation';
import { executeGit, type GitCommandResult } from '../../../git/process';
import type { GitProcessInput } from '../../../git/process-shared';
import { removeFileWindowsSafe, retryTransientFs } from '../../../project/fs/windows-safe-fs';
import { AttributionRefusalError } from '../boundary/attribution';
import { AGENT_DIRTY_FILE_BYTES_MAX } from '../journal/model';
import { snapshotMessage, type WorkSnapshotManifest, type WorkSnapshotPath } from './manifest';

/**
 * The plain Git steps of a work snapshot (#328 S3b): secure files of an attempt's work on a private
 * ref, clean exactly those files back to the base, and (Restore) bring them back onto a base where
 * none of them changed. Plumbing only (`read-tree`, `hash-object`, `update-index`, `write-tree`,
 * `commit-tree`, `update-ref`, `checkout-index`, `ls-tree`, `ls-files`, `status`), all in Git 2.31.
 * The user's index is never used to build a snapshot (a temporary index is), and nothing in the
 * worktree is written before the ref is proven.
 *
 * Line endings: the snapshot stores each file's raw bytes (`hash-object --no-filters`), so a
 * restore is byte-exact; every other command runs with the user's effective configuration
 * (`core.autocrlf` included), so a cleaned file is what Git itself checks out.
 */

/** Hooks never run (an Engine plumbing step is no user event), and no automatic gc. */
const BASE_ARGS = ['-c', 'core.hooksPath=/dev/null', '-c', 'gc.auto=0', '--literal-pathspecs'];
/** Paths per command line (Windows limits a command line to about 32 000 characters). */
const CHUNK = 80;

const SNAPSHOT_IDENTITY = { name: 'Nevo SpecFlow', email: 'specflow@nevo.invalid' };

export type WorkPathCause =
  | 'changed'
  | 'not-a-file'
  | 'symbolic-link'
  | 'submodule'
  | 'filter'
  | 'unmerged'
  | 'index-diverged'
  | 'oversize'
  | 'base-changed'
  | 'target-dirty'
  | 'case-collision';

const CAUSES: Readonly<Record<WorkPathCause, string>> = {
  changed: 'changed since the agent stopped',
  'not-a-file': 'a directory or other entry that is not a file',
  'symbolic-link': 'a symbolic link',
  submodule: 'a submodule',
  filter: 'a file under a Git filter (for example LFS)',
  unmerged: 'unmerged',
  'index-diverged': 'partially staged (its staged content is neither HEAD nor the file)',
  oversize: 'too large',
  'base-changed': 'changed in the commits since the work was secured',
  'target-dirty': 'has uncommitted changes now',
  'case-collision': 'collides with another file whose name differs only in case',
};

/** A refusal naming each path with its cause; nothing was written. */
export function workPathsRefusal(
  code: 'WORKFLOW_WORK_UNSUPPORTED' | 'WORKFLOW_WORK_RESTORE_REFUSED',
  lead: string,
  causes: ReadonlyMap<string, WorkPathCause>,
  remedy: string,
): AttributionRefusalError {
  const paths = [...causes.keys()].sort();
  const listed = paths.slice(0, 20);
  const more =
    paths.length > listed.length ? `; and ${String(paths.length - listed.length)} more` : '';
  const named = listed.map((path) => `${path} (${CAUSES[causes.get(path)!]})`).join(', ');

  return new AttributionRefusalError(code, `${lead}: ${named}${more}. ${remedy}`, {
    paths: listed,
    count: paths.length,
  });
}

function failed(args: readonly string[], result: GitCommandResult): GitCapabilityError {
  return new GitCapabilityError(
    'GIT_OPERATION_FAILED',
    `git ${args.slice(0, 2).join(' ')} failed: ${result.stderr.trim().slice(0, 500)}`,
  );
}

async function read(
  root: string,
  args: readonly string[],
  input: GitProcessInput = {},
): Promise<string> {
  const result = await executeGit(root, [...BASE_ARGS, ...args], input);
  if (result.exitCode !== 0) {
    throw failed(args, result);
  }

  return result.stdout;
}

async function write(
  root: string,
  args: readonly string[],
  input: GitProcessInput = {},
): Promise<string> {
  const result = await executeGitMutation(root, [...BASE_ARGS, ...args], input);
  if (result.exitCode !== 0) {
    throw failed(args, result);
  }

  return result.stdout;
}

function chunks<T>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += CHUNK) {
    out.push(items.slice(index, index + CHUNK));
  }

  return out;
}

const nul = (text: string): string[] => text.split('\0').filter((entry) => entry !== '');

export interface TreeEntry {
  readonly mode: string;
  readonly type: string;
  readonly oid: string;
}

/** The entries of `paths` in a tree-ish (absent: not in it). */
export async function lsTree(
  root: string,
  treeish: string,
  paths: readonly string[],
): Promise<Map<string, TreeEntry>> {
  const entries = new Map<string, TreeEntry>();
  for (const group of chunks(paths)) {
    for (const record of nul(await read(root, ['ls-tree', '-z', treeish, '--', ...group]))) {
      const tab = record.indexOf('\t');
      const [mode, type, oid] = record.slice(0, tab).split(' ');
      entries.set(record.slice(tab + 1), { mode: mode!, type: type!, oid: oid! });
    }
  }

  return entries;
}

interface IndexEntry {
  readonly mode: string;
  readonly oid: string;
  readonly stage: number;
}

/** The index entries of `paths` (the user's index, or `$GIT_INDEX_FILE`). */
async function lsFiles(
  root: string,
  paths: readonly string[],
  input: GitProcessInput = {},
): Promise<Map<string, IndexEntry[]>> {
  const entries = new Map<string, IndexEntry[]>();
  for (const group of chunks(paths)) {
    for (const record of nul(await read(root, ['ls-files', '-s', '-z', '--', ...group], input))) {
      const tab = record.indexOf('\t');
      const [mode, oid, stage] = record.slice(0, tab).split(' ');
      const path = record.slice(tab + 1);
      entries.set(path, [
        ...(entries.get(path) ?? []),
        { mode: mode!, oid: oid!, stage: Number(stage) },
      ]);
    }
  }

  return entries;
}

/** The paths of `paths` Git reports as changed (staged, unstaged or untracked). */
export async function dirtyPaths(root: string, paths: readonly string[]): Promise<Set<string>> {
  const dirty = new Set<string>();
  for (const group of chunks(paths)) {
    const records = nul(
      await read(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', ...group]),
    );
    for (let index = 0; index < records.length; index += 1) {
      const record = records[index]!;
      dirty.add(record.slice(3));
      // A rename or copy names its source in the next record.
      if (record.startsWith('R') || record.startsWith('C')) {
        dirty.add(records[index + 1]!);
        index += 1;
      }
    }
  }

  return dirty;
}

export async function headOf(root: string): Promise<string> {
  return (await read(root, ['rev-parse', '--verify', 'HEAD'])).trim();
}

/** sha256 of the file's bytes, `null` when absent; `undefined` for anything but a regular file. */
export async function fileSha256(path: string): Promise<string | null | undefined> {
  try {
    const stat = await lstat(path);
    if (!stat.isFile()) {
      return undefined;
    }

    return createHash('sha256')
      .update(await retryTransientFs(() => readFile(path)))
      .digest('hex');
  } catch (error) {
    if (
      (error as NodeJS.ErrnoException).code === 'ENOENT' ||
      (error as NodeJS.ErrnoException).code === 'ENOTDIR'
    ) {
      return null;
    }

    throw error;
  }
}

export interface DeclaredWorkPath {
  readonly path: string;
  readonly sha256: string | null;
  readonly oversize?: true;
}

/**
 * The checks of a snapshot before anything is decided or written: each declared file still has the
 * content it was judged with, and Git can secure and restore it exactly. Returns the paths to
 * secure: a declared file that equals both HEAD and its judged content is left out (nothing to
 * secure). Refused `WORKFLOW_WORK_UNSUPPORTED`, naming each path with its cause.
 */
export async function preflightWorkSnapshot(
  root: string,
  declared: readonly DeclaredWorkPath[],
): Promise<readonly DeclaredWorkPath[]> {
  const causes = new Map<string, WorkPathCause>();
  const paths = declared.map((entry) => entry.path);
  const dirty = await dirtyPaths(root, paths);
  const head = await lsTree(root, 'HEAD', paths);
  const index = await lsFiles(root, paths);
  const kept: DeclaredWorkPath[] = [];
  for (const entry of declared) {
    const absolute = join(root, entry.path);
    const stat = await lstat(absolute).catch(() => undefined);
    if (entry.oversize === true) {
      causes.set(entry.path, 'oversize');
    } else if (stat?.isSymbolicLink() === true) {
      causes.set(entry.path, 'symbolic-link');
    } else if (
      head.get(entry.path)?.mode === '160000' ||
      index.get(entry.path)?.some((row) => row.mode === '160000')
    ) {
      causes.set(entry.path, 'submodule');
    } else if (stat !== undefined && !stat.isFile()) {
      causes.set(entry.path, 'not-a-file');
    } else if ((index.get(entry.path) ?? []).some((row) => row.stage !== 0)) {
      causes.set(entry.path, 'unmerged');
    } else if ((await fileSha256(absolute)) !== entry.sha256) {
      causes.set(entry.path, 'changed');
    } else if (dirty.has(entry.path)) {
      kept.push(entry);
    }
  }

  const present = kept.filter((entry) => entry.sha256 !== null).map((entry) => entry.path);
  for (const group of chunks(present)) {
    const records = nul(await read(root, ['check-attr', '-z', 'filter', '--', ...group]));
    for (let index = 0; index + 2 < records.length; index += 3) {
      const value = records[index + 2];
      if (value !== 'unspecified' && value !== 'unset') {
        causes.set(records[index]!, 'filter');
      }
    }
  }

  // Staged content that is neither HEAD nor the file now would be lost by a byte snapshot.
  const filtered = await filteredOids(root, present);
  for (const entry of kept) {
    const staged = index.get(entry.path)?.[0];
    const committed = head.get(entry.path);
    const asFile = filtered.get(entry.path);
    if (staged === undefined) {
      continue;
    }

    if (staged.oid !== committed?.oid && staged.oid !== asFile) {
      causes.set(entry.path, 'index-diverged');
    }
  }

  if (causes.size > 0) {
    throw workPathsRefusal(
      'WORKFLOW_WORK_UNSUPPORTED',
      "SpecFlow cannot secure these files of the agent's work exactly",
      causes,
      'Nothing was written. Undo the change and try again, or commit the work instead.',
    );
  }

  return kept;
}

/** The blob each file would be committed as (Git's clean filters and line-ending conversion). */
async function filteredOids(root: string, paths: readonly string[]): Promise<Map<string, string>> {
  const oids = new Map<string, string>();
  for (const group of chunks(paths)) {
    const lines = (await read(root, ['hash-object', '--', ...group])).trim().split('\n');
    group.forEach((path, index) => oids.set(path, lines[index]!.trim()));
  }

  return oids;
}

async function withTemporaryIndex<T>(
  work: (env: GitProcessInput['env']) => Promise<T>,
): Promise<T> {
  const directory = await mkdtemp(join(tmpdir(), 'nevo-work-'));
  try {
    return await work({ GIT_INDEX_FILE: join(directory, 'index') });
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}

const indexLine = (path: string, entry: { mode: string; oid: string } | undefined, zero: string) =>
  entry === undefined ? `0 ${zero}\t${path}\0` : `${entry.mode} ${entry.oid}\t${path}\0`;

async function treeOf(
  root: string,
  base: string,
  entries: ReadonlyMap<string, { mode: string; oid: string } | undefined>,
  zero: string,
): Promise<string> {
  return withTemporaryIndex(async (env) => {
    await write(root, ['read-tree', base], { env });
    await write(root, ['update-index', '-z', '--index-info'], {
      env,
      stdin: [...entries].map(([path, entry]) => indexLine(path, entry, zero)).join(''),
    });

    return (await write(root, ['write-tree'], { env })).trim();
  });
}

async function commitTree(
  root: string,
  tree: string,
  parents: readonly string[],
  message: string,
  at: string,
): Promise<string> {
  const env = {
    GIT_AUTHOR_NAME: SNAPSHOT_IDENTITY.name,
    GIT_AUTHOR_EMAIL: SNAPSHOT_IDENTITY.email,
    GIT_AUTHOR_DATE: at,
    GIT_COMMITTER_NAME: SNAPSHOT_IDENTITY.name,
    GIT_COMMITTER_EMAIL: SNAPSHOT_IDENTITY.email,
    GIT_COMMITTER_DATE: at,
  };

  return (
    await write(
      root,
      ['commit-tree', tree, ...parents.flatMap((parent) => ['-p', parent]), '-F', '-'],
      {
        env,
        stdin: message,
      },
    )
  ).trim();
}

export interface WrittenSnapshot {
  readonly sha: string;
  readonly base: string;
  readonly manifest: WorkSnapshotManifest;
}

/**
 * Builds the snapshot commit S of `paths` (checked by {@link preflightWorkSnapshot}) on top of HEAD:
 * its first parent is the base B, its second a commit of the files' index entries (staged state),
 * its tree B with the files' raw bytes. Writes objects only; the same files and date give the same S.
 *
 * Each blob is written from the one buffer whose sha256 was checked against the judged hash, so S
 * holds exactly the bytes its manifest names; a file written meanwhile refuses (`changed`) before
 * any ref exists.
 */
export async function buildWorkSnapshot(
  root: string,
  manifest: Omit<WorkSnapshotManifest, 'paths'>,
  paths: readonly DeclaredWorkPath[],
): Promise<WrittenSnapshot> {
  const base = await headOf(root);
  const zero = '0'.repeat(base.length);
  const names = paths.map((entry) => entry.path);
  const head = await lsTree(root, base, names);
  const index = await lsFiles(root, names);
  const raw = new Map<string, string>();
  const changed = new Map<string, WorkPathCause>();
  for (const entry of paths.filter((candidate) => candidate.sha256 !== null)) {
    const bytes = await retryTransientFs(() => readFile(join(root, entry.path))).catch(
      () => undefined,
    );
    if (bytes === undefined || createHash('sha256').update(bytes).digest('hex') !== entry.sha256) {
      changed.set(entry.path, 'changed');
      continue;
    }

    // `--stdin` with `--no-filters`: exactly these bytes, whatever the path's attributes.
    const oid = await write(root, ['hash-object', '-w', '--no-filters', '--stdin'], {
      stdin: bytes,
    });
    raw.set(entry.path, oid.trim());
  }

  if (changed.size > 0) {
    throw workPathsRefusal(
      'WORKFLOW_WORK_UNSUPPORTED',
      "SpecFlow cannot secure these files of the agent's work exactly",
      changed,
      'Nothing was secured or cleaned. Undo the change and try again, or commit the work instead.',
    );
  }

  // Where Git reads the executable bit (`core.fileMode`, never on Windows) the file alone decides it,
  // elsewhere the index.
  const fileMode = await executeGit(root, ['config', '--bool', 'core.filemode']);
  const readsMode = process.platform !== 'win32' && fileMode.stdout.trim() !== 'false';
  const work = new Map<string, { mode: string; oid: string } | undefined>();
  const manifestPaths: WorkSnapshotPath[] = [];
  for (const entry of paths) {
    const oid = raw.get(entry.path);
    if (oid === undefined) {
      work.set(entry.path, undefined);
      manifestPaths.push({ path: entry.path, sha256: null });
      continue;
    }

    const known = index.get(entry.path)?.[0]?.mode ?? head.get(entry.path)?.mode;
    const executable = readsMode
      ? ((await lstat(join(root, entry.path))).mode & 0o111) !== 0
      : known === '100755';
    const mode = executable ? '100755' : '100644';
    work.set(entry.path, { mode, oid });
    manifestPaths.push({ path: entry.path, sha256: entry.sha256, mode });
  }

  const staged = new Map<string, { mode: string; oid: string } | undefined>(
    names.map((path) => [path, index.get(path)?.[0]]),
  );
  const full: WorkSnapshotManifest = { ...manifest, paths: manifestPaths };
  const workTree = await treeOf(root, base, work, zero);
  const indexTree = await treeOf(root, base, staged, zero);
  const indexCommit = await commitTree(
    root,
    indexTree,
    [base],
    `nevo: index of ${manifest.attemptId}\n`,
    manifest.at,
  );
  const sha = await commitTree(
    root,
    workTree,
    [base, indexCommit],
    snapshotMessage(full, base),
    manifest.at,
  );

  return { sha, base, manifest: full };
}

export async function readRef(root: string, ref: string): Promise<string | undefined> {
  const result = await executeGit(root, [...BASE_ARGS, 'rev-parse', '--verify', '--quiet', ref]);

  return result.exitCode === 0 ? result.stdout.trim() : undefined;
}

/** Creates `ref` at `sha` only if it does not exist; an existing one with another value refuses. */
export async function createRef(
  root: string,
  ref: string,
  sha: string,
  reason: string,
): Promise<void> {
  const zero = '0'.repeat(sha.length);
  const result = await executeGitMutation(root, [
    ...BASE_ARGS,
    'update-ref',
    '-m',
    reason,
    ref,
    sha,
    zero,
  ]);
  const now = await readRef(root, ref);
  if (now === sha) {
    return;
  }

  if (result.exitCode !== 0 || now !== undefined) {
    throw new GitCapabilityError(
      'GIT_OPERATION_FAILED',
      `The ref ${ref} exists with another value; SpecFlow did not replace it.`,
    );
  }

  throw failed(['update-ref', ref], result);
}

/** Moves or deletes refs in one Git transaction, each only while it has its expected value. */
export async function updateRefs(
  root: string,
  changes: readonly (
    | { readonly kind: 'create'; readonly ref: string; readonly sha: string }
    | { readonly kind: 'delete'; readonly ref: string; readonly sha: string }
  )[],
  reason: string,
): Promise<void> {
  const stdin = changes
    .map((change) =>
      change.kind === 'create'
        ? `create ${change.ref} ${change.sha}\n`
        : `delete ${change.ref} ${change.sha}\n`,
    )
    .join('');
  await write(root, ['update-ref', '-m', reason, '--stdin'], { stdin });
}

/** Whether `root` is inside a Git repository (Git itself answers; a missing Git answers no). */
export async function isGitRepository(root: string): Promise<boolean> {
  const result = await executeGit(root, ['rev-parse', '--git-dir']).catch(() => undefined);

  return result?.exitCode === 0;
}

export interface RefRow {
  readonly ref: string;
  readonly sha: string;
}

export async function listRefs(root: string, prefix: string): Promise<readonly RefRow[]> {
  const out = await read(root, ['for-each-ref', '--format=%(refname) %(objectname)', prefix]);

  return out
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const [ref, sha] = line.split(' ');

      return { ref: ref!, sha: sha! };
    });
}

export interface SnapshotCommit {
  readonly parents: readonly string[];
  readonly message: string;
}

export async function readSnapshotCommit(root: string, sha: string): Promise<SnapshotCommit> {
  const text = await read(root, ['cat-file', 'commit', sha]);
  const split = text.indexOf('\n\n');
  const headers = text.slice(0, split).split('\n');

  return {
    parents: headers.filter((line) => line.startsWith('parent ')).map((line) => line.slice(7)),
    message: text.slice(split + 2),
  };
}

/**
 * Cleans the secured files back to the base B (the ref is proven first, by the caller): their index
 * entries and worktree files become B's, through Git's own checkout (the user's line-ending
 * configuration applies). Before any write, HEAD must still have B's entries for them (an owner's
 * commit of one of them meanwhile refuses, `base-changed`), and each file must be either clean
 * already (a cleanup a crash cut short) or still the secured bytes (`changed` otherwise). Verified
 * clean afterwards.
 */
export async function cleanWorkPaths(
  root: string,
  base: string,
  paths: readonly WorkSnapshotPath[],
): Promise<void> {
  const names = paths.map((entry) => entry.path);
  const causes = new Map<string, WorkPathCause>();
  const atBase = await lsTree(root, base, names);
  const atHead = await lsTree(root, 'HEAD', names);
  for (const path of names) {
    const before = atBase.get(path);
    const now = atHead.get(path);
    if (before?.oid !== now?.oid || before?.mode !== now?.mode) {
      causes.set(path, 'base-changed');
    }
  }

  const dirty = await dirtyPaths(root, names);
  const pending: WorkSnapshotPath[] = [];
  for (const entry of paths) {
    if (causes.has(entry.path) || !dirty.has(entry.path)) {
      continue;
    }

    if ((await fileSha256(join(root, entry.path))) !== entry.sha256) {
      causes.set(entry.path, 'changed');
    } else {
      pending.push(entry);
    }
  }

  if (causes.size > 0) {
    throw workPathsRefusal(
      'WORKFLOW_WORK_UNSUPPORTED',
      'SpecFlow secured the work but cannot clean these files',
      causes,
      'Their secured version is kept. Put each back to the committed content (or to the secured one) and retry.',
    );
  }

  if (pending.length === 0) {
    return;
  }

  const zero = '0'.repeat(base.length);
  await write(root, ['update-index', '-z', '--index-info'], {
    stdin: pending.map((entry) => indexLine(entry.path, atBase.get(entry.path), zero)).join(''),
  });
  const tracked = pending.filter((entry) => atBase.has(entry.path)).map((entry) => entry.path);
  if (tracked.length > 0) {
    await write(root, ['checkout-index', '-f', '-z', '--stdin'], {
      stdin: tracked.map((path) => `${path}\0`).join(''),
    });
  }

  for (const entry of pending.filter((candidate) => !atBase.has(candidate.path))) {
    await removeFileWindowsSafe(join(root, entry.path));
    await pruneEmptyParents(root, entry.path);
  }

  const left = await dirtyPaths(root, names);
  if (left.size > 0) {
    throw new GitCapabilityError(
      'GIT_OPERATION_FAILED',
      `SpecFlow could not clean ${[...left].sort().slice(0, 10).join(', ')}; the secured version is kept. Retry.`,
    );
  }
}

/** Removes the empty folders a removed file leaves, never the checkout's root. */
async function pruneEmptyParents(root: string, path: string): Promise<void> {
  let directory = dirname(path);
  while (directory !== '.' && directory !== '' && directory !== '/') {
    const absolute = join(root, directory);
    const entries = await readdir(absolute).catch(() => undefined);
    if (entries === undefined || entries.length > 0) {
      return;
    }

    await rmdir(absolute).catch(() => undefined);
    directory = dirname(directory);
  }
}

export type RestoreTier = 'A' | 'B';

export interface RestorePlan {
  readonly tier: RestoreTier;
  readonly head: string;
}

/**
 * Whether the snapshot can be restored now, and how (Restore, tiers A and B only):
 *
 * - A: HEAD is still the base;
 * - B: HEAD moved (the records commit of the discard always moves it) but none of the files changed
 *   in it;
 * - otherwise refused (`base-changed`): restoring would need a merge, which SpecFlow never does.
 *
 * In both tiers the files and their staged state come back: HEAD has the base's entries for every
 * file, so the staged state means what it meant when the work was secured.
 *
 * Each file must be clean now (`target-dirty`), and on a case-insensitive checkout none may collide
 * with another file by case. `resumed` (the snapshot's index commit): a file a restore a crash cut
 * short already wrote counts as clean, only when it is exactly as that restore leaves it: its
 * restored bytes, and an index entry that is the snapshot's (already restored) or HEAD's (not
 * written yet, so nothing is staged there). Any other index entry is the owner's staged change, which
 * the restore would overwrite: refused. A clean file has HEAD's entry, so the non-resumed case loses
 * nothing either. Refused `WORKFLOW_WORK_RESTORE_REFUSED`, naming each path.
 */
export async function planRestore(
  root: string,
  base: string,
  manifest: WorkSnapshotManifest,
  resumed?: { readonly index: string },
): Promise<RestorePlan> {
  const names = manifest.paths.map((entry) => entry.path);
  const causes = new Map<string, WorkPathCause>();
  const dirty = await dirtyPaths(root, names);
  const restored =
    resumed === undefined ? undefined : await restoredPaths(root, resumed.index, manifest, dirty);
  for (const entry of manifest.paths) {
    if (dirty.has(entry.path) && restored?.has(entry.path) !== true) {
      causes.set(entry.path, 'target-dirty');
    }
  }

  const ignoreCase = await executeGit(root, ['config', '--bool', 'core.ignorecase']);
  if (ignoreCase.stdout.trim() === 'true') {
    const wanted = new Set(names);
    for (const group of chunks(names)) {
      const listed = await executeGit(root, [
        '-c',
        'core.hooksPath=/dev/null',
        'ls-files',
        '-z',
        '--',
        ...group.map((path) => `:(icase,literal)${path}`),
      ]);
      for (const path of nul(listed.stdout)) {
        if (!wanted.has(path)) {
          const twin = group.find((name) => name.toLowerCase() === path.toLowerCase());
          if (twin !== undefined) {
            causes.set(twin, 'case-collision');
          }
        }
      }
    }
  }

  const head = await headOf(root);
  if (head !== base) {
    const atBase = await lsTree(root, base, names);
    const atHead = await lsTree(root, head, names);
    for (const path of names) {
      if (
        atBase.get(path)?.oid !== atHead.get(path)?.oid ||
        atBase.get(path)?.mode !== atHead.get(path)?.mode
      ) {
        causes.set(path, 'base-changed');
      }
    }
  }

  if (causes.size > 0) {
    throw workPathsRefusal(
      'WORKFLOW_WORK_RESTORE_REFUSED',
      'SpecFlow cannot restore the work safely',
      causes,
      'Nothing was written and the work stays secured. Drop it, or undo the listed changes and start again.',
    );
  }

  return { tier: head === base ? 'A' : 'B', head };
}

/**
 * The dirty paths of `manifest` exactly as a restore a crash cut short leaves them: the restored
 * bytes, and the index entry the snapshot's (`index` commit) or HEAD's.
 */
async function restoredPaths(
  root: string,
  index: string,
  manifest: WorkSnapshotManifest,
  dirty: ReadonlySet<string>,
): Promise<Set<string>> {
  const candidates = manifest.paths.filter((entry) => dirty.has(entry.path));
  const names = candidates.map((entry) => entry.path);
  const restored = new Set<string>();
  if (names.length === 0) {
    return restored;
  }

  const staged = await lsTree(root, index, names);
  const atHead = await lsTree(root, 'HEAD', names);
  const now = await lsFiles(root, names);
  const same = (entries: readonly IndexEntry[] | undefined, wanted: TreeEntry | undefined) =>
    entries === undefined || entries.length === 0
      ? wanted === undefined
      : entries.length === 1 &&
        entries[0]!.stage === 0 &&
        entries[0]!.oid === wanted?.oid &&
        entries[0]!.mode === wanted.mode;
  for (const entry of candidates) {
    const entries = now.get(entry.path);
    if (
      (await fileSha256(join(root, entry.path))) === entry.sha256 &&
      (same(entries, staged.get(entry.path)) || same(entries, atHead.get(entry.path)))
    ) {
      restored.add(entry.path);
    }
  }

  return restored;
}

/**
 * Writes the snapshot's files into the checkout as planned: each file's raw bytes (removed for a
 * file the attempt removed), then their staged state from the index commit. Verified: every file has
 * its secured sha256 afterwards.
 */
export async function applyRestore(
  root: string,
  sha: string,
  indexCommit: string,
  manifest: WorkSnapshotManifest,
): Promise<void> {
  const names = manifest.paths.map((entry) => entry.path);
  const targets = await lsTree(root, sha, names);
  for (const entry of manifest.paths) {
    const absolute = join(root, entry.path);
    const target = targets.get(entry.path);
    if (target === undefined) {
      await removeFileWindowsSafe(absolute);
      await pruneEmptyParents(root, entry.path);
      continue;
    }

    if ((await fileSha256(absolute)) === entry.sha256) {
      continue;
    }

    const bytes = await readGitBlob(root, target.oid, AGENT_DIRTY_FILE_BYTES_MAX);
    await mkdir(dirname(absolute), { recursive: true });
    await retryTransientFs(() => writeFile(absolute, bytes));
    if (process.platform !== 'win32') {
      await chmod(absolute, target.mode === '100755' ? 0o755 : 0o644);
    }
  }

  const staged = await lsTree(root, indexCommit, names);
  const zero = '0'.repeat(sha.length);
  await write(root, ['update-index', '-z', '--index-info'], {
    stdin: names.map((path) => indexLine(path, staged.get(path), zero)).join(''),
  });

  const wrong = [];
  for (const entry of manifest.paths) {
    if ((await fileSha256(join(root, entry.path))) !== entry.sha256) {
      wrong.push(entry.path);
    }
  }

  if (wrong.length > 0) {
    throw new GitCapabilityError(
      'GIT_OPERATION_FAILED',
      `SpecFlow could not restore ${wrong.slice(0, 10).join(', ')}; the work stays secured. Retry.`,
    );
  }
}
