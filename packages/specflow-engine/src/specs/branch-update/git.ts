/**
 * The Git steps of a branch update (#264) that are not an Engine commit: reads of the branch
 * relation and of the merge state, the merge itself (`git merge --no-ff --no-commit`), staging the
 * pinned paths, and `git merge --abort`. Commits go through the commit port. Every merge-changing
 * step runs with the user's Git configuration (merge drivers, `autocrlf`) but with hooks off.
 */
import { copyFile, lstat, mkdtemp, open, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';

import { GitCapabilityError } from '../../git/errors';
import { sha256Hex } from '../../hash';
import { executeGitMutation, MUTATION_TERMINATED } from '../../git/mutation';
import {
  executeGit,
  PATH_LIST_MAX_OUTPUT_BYTES,
  type GitCommandResult,
  type GitReadOptions,
} from '../../git/process';
import {
  BUSY_STATE,
  ENGINE_EMAIL,
  readHeadCommit,
} from '../../version-control/commits/git-adapter';
import { withPathspecFile } from '../../version-control/commits/pathspec-file';
import { askFixed } from '../../version-control/git/fixed-answers';
import { refCommit } from '../../version-control/git/ref-commit';
import { gitOperationIn } from '../../version-control/git/unfinished-operation';
import type { MergeEvidence } from './evidence';
import { isBinaryContent } from './markers';
import type { ConflictEntry, ConflictKind } from './model';

const OBJECT_ID = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u;
export const isObjectId = (value: unknown): value is string =>
  typeof value === 'string' && OBJECT_ID.test(value);
/** Git state files of another Git operation than a merge. */
const OTHER_OPERATIONS = BUSY_STATE.filter((name) => name !== 'MERGE_HEAD');
/** A merge of a large history can take longer than a commit. */
const MERGE_TIMEOUT_MS = 120_000;
/** For staging the files of a review, and for asking first what it would make of them. */
export const STAGE_TIMEOUT_MS = 30_000;

function failed(args: readonly string[], result: GitCommandResult): GitCapabilityError {
  return new GitCapabilityError(
    'GIT_OPERATION_FAILED',
    `git ${args.slice(0, 2).join(' ')} failed: ${result.stderr.trim().slice(0, 300)}`,
  );
}

/** A read that must succeed. */
export async function gitRead(
  root: string,
  args: readonly string[],
  options: GitReadOptions = {},
): Promise<string> {
  const result = await executeGit(root, args, options);
  if (result.exitCode !== 0) {
    throw failed(args, result);
  }

  return result.stdout;
}

const nul = (text: string): string[] => text.split('\0').filter((entry) => entry !== '');

/**
 * The paths Git's rerere handled in the merge in progress (`git rerere status`): with
 * `rerere.autoupdate` a recorded resolution was staged for them, so Git reported conflicts and left
 * no unmerged entry. Empty when rerere is off or Git cannot say.
 */
export async function rerereResolvedPaths(root: string): Promise<string[]> {
  const result = await executeGit(root, ['rerere', 'status']);
  if (result.exitCode !== 0) {
    return [];
  }

  return [
    ...new Set(
      result.stdout
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
    ),
  ]
    .sort()
    .slice(0, 200);
}

/** The commit `ref` names, or `undefined`. */
export const resolveCommit = refCommit;

export async function isAncestor(
  root: string,
  ancestor: string,
  descendant: string,
): Promise<boolean> {
  const result = await askFixed(root, {
    args: ['merge-base', '--is-ancestor', ancestor, descendant],
    revisions: [ancestor, descendant],
    isAnswer: ({ exitCode }) => exitCode === 0 || exitCode === 1,
  });
  if (result.exitCode === 0 || result.exitCode === 1) {
    return result.exitCode === 0;
  }

  throw failed(['merge-base', '--is-ancestor'], result);
}

/** Whether `head` contains `commit`, which this repository may not have. */
export const containsCommit = async (
  root: string,
  head: string,
  commit: string,
): Promise<boolean> =>
  isObjectId(commit) &&
  (await resolveCommit(root, commit)) !== undefined &&
  (await isAncestor(root, commit, head));

export async function mergeBase(
  root: string,
  left: string,
  right: string,
): Promise<string | undefined> {
  return (await mergeBases(root, left, right))[0];
}

/** All the best ones: there are several when both sides merged the same third branch. */
export async function mergeBases(
  root: string,
  left: string,
  right: string,
): Promise<readonly string[]> {
  const result = await askFixed(root, {
    args: ['merge-base', '--all', left, right],
    revisions: [left, right],
    isAnswer: ({ exitCode, stdout }) => exitCode === 0 || (exitCode === 1 && stdout === ''),
  });
  const commits = result.stdout.split('\n').filter(Boolean);
  if (result.exitCode === 1 && commits.length === 0) {
    return [];
  }

  if (result.exitCode !== 0 || commits.length === 0 || !commits.every(isObjectId)) {
    throw failed(['merge-base'], result);
  }

  return commits;
}

/**
 * {@link gitRead} of what `revisions`, all the ones in `args`, decide alone ({@link askFixed}).
 * `silent`: the ones `rev-list` leaves the history of out.
 */
export async function readFixed(
  root: string,
  args: readonly string[],
  revisions: readonly string[],
  silent: readonly string[] = [],
): Promise<string> {
  const isAnswer = ({ exitCode }: GitCommandResult) => exitCode === 0;
  const result = await askFixed(root, { args, revisions, isAnswer, silent });
  if (!isAnswer(result)) {
    throw failed(args, result);
  }

  return result.stdout;
}

/** Commits only on HEAD's side and only on `other`'s side. */
export async function aheadBehind(
  root: string,
  head: string,
  other: string,
): Promise<{ readonly ahead: number; readonly behind: number }> {
  const [ahead, behind] = (
    await readFixed(
      root,
      ['rev-list', '--left-right', '--count', `${head}...${other}`],
      [head, other],
      [head, other],
    )
  )
    .trim()
    .split(/\s+/u)
    .map(Number);

  return { ahead: ahead ?? 0, behind: behind ?? 0 };
}

/**
 * Paths that differ between two commits (no rename detection: a rename is two paths), a submodule also
 * when `.gitmodules` says to ignore it.
 */
export async function changedPaths(root: string, from: string, to: string): Promise<string[]> {
  const command = ['diff', '--name-only', '-z', '--no-renames', '--no-ext-diff'];

  return nul(
    await gitRead(root, [...command, '--ignore-submodules=none', from, to], {
      maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES,
    }),
  );
}

/** Paths that differ between two commits with Git's status letter (A, M, D, T). */
export async function changedPathStatuses(
  root: string,
  from: string,
  to: string,
): Promise<Map<string, string>> {
  const fields = nul(
    await gitRead(root, ['diff', '--name-status', '-z', '--no-renames', '--no-ext-diff', from, to]),
  );
  const statuses = new Map<string, string>();
  for (let index = 0; index + 1 < fields.length; index += 2) {
    statuses.set(fields[index + 1]!, fields[index]!.slice(0, 1));
  }

  return statuses;
}

/** The tree of a commit. */
export async function treeOf(root: string, commit: string): Promise<string> {
  const args = ['rev-parse', '--verify', commit + '^{tree}'];

  return (await readFixed(root, args, [commit])).trim();
}

/** Absolute locations of Git state files (correct for linked worktrees). */
async function gitPaths(root: string, names: readonly string[]): Promise<string[]> {
  const lines = (
    await gitRead(root, ['rev-parse', ...names.flatMap((name) => ['--git-path', name])])
  )
    .split('\n')
    .filter(Boolean);
  if (lines.length !== names.length) {
    throw new GitCapabilityError('GIT_OPERATION_FAILED', 'Git state paths cannot be read.');
  }

  return lines.map((line) => (isAbsolute(line) ? line : join(root, line)));
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);

    return true;
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      return false;
    }

    throw error;
  }
}

/** The branch HEAD is attached to, or `undefined` when detached. */
export async function attachedBranch(root: string): Promise<string | undefined> {
  const result = await executeGit(root, ['symbolic-ref', '--quiet', 'HEAD']);
  const ref = result.stdout.trim();

  return result.exitCode === 0 && ref.startsWith('refs/heads/')
    ? ref.slice('refs/heads/'.length)
    : undefined;
}

/** The branch HEAD is on, or the one an unfinished rebase works on: its commits are not HEAD's then. */
export const currentBranch = async (root: string): Promise<string | undefined> =>
  (await attachedBranch(root)) ?? (await gitOperationIn(root))?.branch;

/** Whether a Git operation other than a merge, or a merge, or an index lock is in progress. */
export async function gitOperationState(root: string): Promise<{
  readonly mergeHead?: string;
  readonly otherOperation?: string;
  readonly indexLocked: boolean;
}> {
  const names = ['MERGE_HEAD', ...OTHER_OPERATIONS, 'index.lock'];
  const paths = await gitPaths(root, names);
  let otherOperation: string | undefined;
  for (const [index, name] of OTHER_OPERATIONS.entries()) {
    if (await exists(paths[index + 1]!)) {
      otherOperation = name;
      break;
    }
  }

  const merge = await executeGit(root, ['rev-parse', '--verify', '--quiet', 'MERGE_HEAD']);
  const mergeHead = merge.exitCode === 0 ? merge.stdout.trim().split('\n')[0] : undefined;

  return {
    ...(mergeHead !== undefined && OBJECT_ID.test(mergeHead) ? { mergeHead } : {}),
    ...(otherOperation !== undefined ? { otherOperation } : {}),
    indexLocked: await exists(paths.at(-1)!),
  };
}

/** A path `git status` reports, with its XY code. */
interface StatusEntry {
  readonly status: string;
  readonly path: string;
}

/**
 * Every path `git status` reports (staged, modified, removed, untracked), each with its XY code.
 * `settings`: `-c` options of Git.
 */
export async function statusEntries(
  root: string,
  settings: readonly string[] = [],
): Promise<readonly StatusEntry[]> {
  const fields = (
    await gitRead(
      root,
      [...settings, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'],
      { maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES },
    )
  ).split('\0');
  const entries: StatusEntry[] = [];
  for (const field of fields) {
    if (field.length > 3) {
      entries.push({ status: field.slice(0, 2), path: field.slice(3) });
    }
  }

  return entries;
}

/**
 * Paths whose working file differs from the index (unmerged ones included), and the untracked ones
 * (ignored excepted). From `git status`: `git diff` would write the index anew for a file of which
 * only the time differs, also without optional locks. A submodule with only a new file in it is no
 * change: no commit here can have that file. What the owner set to be ignored in submodules stays so,
 * as in the check an update starts with.
 */
export async function worktreeChanges(root: string): Promise<{
  readonly modified: readonly string[];
  readonly untracked: readonly string[];
}> {
  const chosen = await executeGit(root, ['config', '--get', 'diff.ignoreSubmodules']);
  const entries = await statusEntries(
    root,
    chosen.exitCode === 0 ? [] : ['-c', 'diff.ignoreSubmodules=untracked'],
  );
  const untracked = entries.filter(({ status }) => status === '??');
  const modified = entries.filter(({ status }) => status !== '??' && status[1] !== ' ');

  return {
    modified: modified.map(({ path }) => path),
    untracked: untracked.map(({ path }) => path),
  };
}

/** Paths whose index entry differs from `tree` (unmerged paths included). */
export async function indexChangesAgainst(root: string, tree: string): Promise<string[]> {
  return [
    ...new Set(
      nul(
        await gitRead(root, ['diff-index', '--cached', '--name-only', '-z', '--no-renames', tree]),
      ),
    ),
  ];
}

/** The paths whose entries differ between two trees (no rename pairing). */
export async function treeChanges(root: string, from: string, to: string): Promise<string[]> {
  return [
    ...new Set(
      nul(await gitRead(root, ['diff-tree', '-r', '--name-only', '-z', '--no-renames', from, to])),
    ),
  ];
}

/** Whether the index equals `tree` exactly (no unmerged entry, every entry the same). */
export async function indexEquals(root: string, tree: string): Promise<boolean> {
  const result = await executeGit(root, [
    'diff-index',
    '--cached',
    '--quiet',
    '--no-renames',
    tree,
  ]);
  if (result.exitCode === 0 || result.exitCode === 1) {
    return result.exitCode === 0;
  }

  throw failed(['diff-index', '--cached'], result);
}

/** The paths that have unmerged index entries, sorted. */
export async function unmergedPaths(root: string): Promise<string[]> {
  return [
    ...new Set(
      nul(await gitRead(root, ['ls-files', '--unmerged', '-z'])).map((record) =>
        record.slice(record.indexOf('	') + 1),
      ),
    ),
  ].sort();
}

/**
 * The unmerged paths of the index with their conflict kind, from their index stages: 1, 2 and 3, or
 * 2 and 3 (both changed or both added) is `content` (`binary` when the working file is not text);
 * the base and one side is `delete-modify`; one stage alone is a `rename` (a path one side renamed
 * away or into, or the original of a rename on both sides).
 */
export async function readConflicts(root: string): Promise<ConflictEntry[]> {
  const stages = new Map<string, Set<string>>();
  for (const record of nul(await gitRead(root, ['ls-files', '--unmerged', '-z']))) {
    const tab = record.indexOf('\t');
    const stage = record.slice(0, tab).split(' ')[2] ?? '';
    const path = record.slice(tab + 1);
    stages.set(path, (stages.get(path) ?? new Set()).add(stage));
  }

  const sources = stages.size > 0 ? await renameSources(root) : new Map<string, string>();
  const entries: ConflictEntry[] = [];
  for (const [path, set] of [...stages].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    let kind: ConflictKind;
    if (set.has('2') && set.has('3')) {
      kind = (await workingFileIsBinary(root, path)) ? 'binary' : 'content';
    } else if (set.size === 2 && set.has('1')) {
      kind = 'delete-modify';
    } else {
      kind = 'rename';
    }

    const from = sources.get(path);
    entries.push({ path, kind, ...(from !== undefined ? { from } : {}) });
  }

  return entries;
}

/**
 * Where a conflicted path was renamed from: Git's rename detection between the merge base and each
 * side of the merge in progress (`HEAD`, `MERGE_HEAD`). A path two sides name different sources
 * for has none; so has every path when Git cannot say (no merge base, no `MERGE_HEAD`).
 */
async function renameSources(root: string): Promise<Map<string, string>> {
  const base = await executeGit(root, ['merge-base', 'HEAD', 'MERGE_HEAD']);
  const mergeBase = base.exitCode === 0 ? base.stdout.trim() : '';
  const sources = new Map<string, string>();
  const ambiguous = new Set<string>();
  if (!OBJECT_ID.test(mergeBase)) {
    return sources;
  }

  for (const side of ['HEAD', 'MERGE_HEAD']) {
    const diff = await executeGit(root, [
      'diff',
      '--name-status',
      '-z',
      '--find-renames',
      '--no-ext-diff',
      mergeBase,
      side,
    ]);
    if (diff.exitCode !== 0) {
      return new Map();
    }

    const fields = nul(diff.stdout);
    for (let index = 0; index < fields.length;) {
      const status = fields[index]!;
      if (status.startsWith('R') || status.startsWith('C')) {
        const [from, to] = [fields[index + 1], fields[index + 2]];
        if (status.startsWith('R') && from !== undefined && to !== undefined) {
          const known = sources.get(to);
          if (known !== undefined && known !== from) {
            ambiguous.add(to);
          }

          sources.set(to, from);
        }

        index += 3;
      } else {
        index += 2;
      }
    }
  }

  for (const path of ambiguous) {
    sources.delete(path);
  }

  return sources;
}

async function workingFileIsBinary(root: string, path: string): Promise<boolean> {
  try {
    const handle = await open(join(root, path), 'r');
    try {
      const buffer = Buffer.alloc(8000);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);

      return isBinaryContent(buffer.subarray(0, bytesRead));
    } finally {
      await handle.close();
    }
  } catch {
    return false;
  }
}

/**
 * Runs `work` with the environment that makes Git use a copy of the index, so the user's index is not
 * touched. Git trusts the times a copy has for a file even when they would not do in the index itself.
 */
export async function withIndexCopy<T>(
  root: string,
  work: (env: { readonly GIT_INDEX_FILE: string }) => Promise<T>,
): Promise<T> {
  const [indexPath] = await gitPaths(root, ['index']);
  const directory = await mkdtemp(join(tmpdir(), 'nevo-branch-update-'));
  try {
    const copy = join(directory, 'index');
    await copyFile(indexPath!, copy);

    return await work({ GIT_INDEX_FILE: copy });
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** A new shared index would be written to the repository, whatever index a command uses. */
export const WHOLE_INDEX = ['-c', 'core.splitIndex=false'] as const;

/**
 * Runs `work` with the environment that makes Git compare each of `paths` as it is on disk, also a file
 * {@link stageExactly} names that Git would take from the index. Only for `paths`: the copy is newer than
 * the index, so Git trusts the times of another file changed right after it was staged. Nothing of the
 * repository is written.
 */
export const withFilesReadAnew = <T>(
  root: string,
  paths: readonly string[],
  work: (env?: { readonly GIT_INDEX_FILE: string }) => Promise<T>,
): Promise<T> =>
  paths.length === 0
    ? work()
    : withIndexCopy(root, async (env) => {
        await forgetFileTimes(await readIndexRecords(root, paths, env), async (args, stdin) => {
          const written = await executeGit(root, [...WHOLE_INDEX, ...args], { env, stdin });
          if (written.exitCode !== 0) {
            throw failed(args, written);
          }
        });

        return work(env);
      });

/**
 * Writes the same entries again: they have no times then, so Git compares their files. `S`
 * (skip-worktree) stays as it is: the checkout does not have to hold such a file, and `git add`
 * refuses it.
 */
async function forgetFileTimes(
  indexed: readonly IndexRecord[],
  write: (args: readonly string[], stdin: string) => Promise<void>,
): Promise<void> {
  const settled = indexed.filter(({ stage, tag }) => stage === '0' && tag !== 'S');
  if (settled.length > 0) {
    await write(
      ['update-index', '-z', '--index-info'],
      settled.map(({ mode, object, path }) => `${mode} ${object} 0\t${path}\0`).join(''),
    );
  }
}

/**
 * The tree of the index with `excluded` left out (the conflict set C: its unmerged entries cannot be
 * written): built in a copy of the index. Writes tree objects.
 */
export const indexTreeWithout = (root: string, excluded: readonly string[]): Promise<string> =>
  withIndexCopy(root, async (env) => {
    if (excluded.length > 0) {
      const removed = await executeGitMutation(
        root,
        ['update-index', '--force-remove', '-z', '--stdin'],
        { env, stdin: excluded.map((path) => path + '\0').join('') },
      );
      if (removed.exitCode !== 0) {
        throw failed(['update-index', '--force-remove'], removed);
      }
    }

    const written = await executeGitMutation(root, ['write-tree'], { env });
    const tree = written.stdout.trim();
    if (written.exitCode !== 0 || !OBJECT_ID.test(tree)) {
      throw failed(['write-tree'], written);
    }

    return tree;
  });

/** `git write-tree` of the index (no unmerged entry may be left). */
export async function writeIndexTree(root: string): Promise<string> {
  const written = await executeGitMutation(root, ['write-tree']);
  const tree = written.stdout.trim();
  if (written.exitCode !== 0 || !OBJECT_ID.test(tree)) {
    throw failed(['write-tree'], written);
  }

  return tree;
}

/** HEAD's commit facts, with whether it is `operationId`'s Engine commit. */
async function headCommitOf(
  root: string,
  operationId: string,
): Promise<MergeEvidence['headCommit']> {
  const head = await readHeadCommit(root);

  return head === undefined
    ? undefined
    : {
        parents: head.parents,
        tree: head.tree,
        ours:
          head.committer === ENGINE_EMAIL && head.operations.includes(operationId.toLowerCase()),
      };
}

/**
 * Everything {@link MergeEvidence} holds, read from the checkout. `trees` are the trees the index is
 * compared with (the pinned merged index, the pinned commit tree). Read-only.
 */
export async function readMergeEvidence(
  root: string,
  operationId: string,
  trees: readonly string[],
): Promise<MergeEvidence> {
  const head = await resolveCommit(root, 'HEAD');
  const branch = await attachedBranch(root);
  const state = await gitOperationState(root);
  const unmerged = new Set(
    nul(await gitRead(root, ['ls-files', '--unmerged', '-z'])).map((record) =>
      record.slice(record.indexOf('\t') + 1),
    ),
  ).size;
  const status = await statusEntries(root);
  const worktree = await worktreeChanges(root);
  const indexMatches: string[] = [];
  if (unmerged === 0) {
    for (const tree of trees) {
      if (await indexEquals(root, tree)) {
        indexMatches.push(tree);
      }
    }
  }

  const headCommit = head !== undefined ? await headCommitOf(root, operationId) : undefined;

  return {
    ...(head !== undefined ? { head } : {}),
    ...(branch !== undefined ? { branch } : {}),
    ...state,
    unmerged,
    clean: status.length === 0,
    worktreeMatchesIndex: worktree.modified.length === 0 && worktree.untracked.length === 0,
    indexMatches,
    ...(headCommit !== undefined ? { headCommit } : {}),
  };
}

/** The outcome of a merge-changing step: what Git exited with, or that the process had to be killed. */
export interface GitStepOutcome {
  readonly exitCode: number | 'terminated';
  readonly stderr: string;
}

async function mutationStep(
  root: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<GitStepOutcome> {
  try {
    const result = await executeGitMutation(root, args, { timeoutMs });

    return { exitCode: result.exitCode, stderr: result.stderr };
  } catch (error) {
    // A killed Git whose process tree is gone: the evidence read after it decides.
    if (
      error instanceof GitCapabilityError &&
      error.code === 'GIT_OPERATION_UNCERTAIN' &&
      error.reason === MUTATION_TERMINATED
    ) {
      return { exitCode: 'terminated', stderr: '' };
    }

    throw error;
  }
}

/**
 * `git merge --no-ff --no-commit <commit>` with hooks off; the evidence read after it decides.
 * `options` are further `git` options.
 */
export function runMerge(
  root: string,
  commit: string,
  hooks: string,
  options: readonly string[] = [],
): Promise<GitStepOutcome> {
  return mutationStep(
    root,
    [
      '-c',
      'core.hooksPath=' + hooks,
      ...options,
      'merge',
      '--no-ff',
      '--no-commit',
      '--no-autostash',
      '--no-edit',
      '--no-stat',
      '--quiet',
      commit,
    ],
    MERGE_TIMEOUT_MS,
  );
}

/** `git merge --abort` with hooks off; the evidence read after it decides. */
export function runMergeAbort(root: string, hooks: string): Promise<GitStepOutcome> {
  return mutationStep(
    root,
    ['-c', 'core.hooksPath=' + hooks, 'merge', '--abort'],
    MERGE_TIMEOUT_MS,
  );
}

/**
 * Stages exactly `paths` as they are on disk (deletions included), with literal pathspecs read from a
 * file: never `git add -A` on the checkout. A file Git would not look at is read as well: one that has
 * the length and the times it was staged with, and one Git was told to overlook (`--assume-unchanged`).
 * `run`: runs the commands elsewhere than on the index of the checkout.
 */
export async function stageExactly(
  root: string,
  paths: readonly string[],
  run = (args: readonly string[], stdin?: string): Promise<GitCommandResult> =>
    executeGitMutation(root, args, {
      timeoutMs: STAGE_TIMEOUT_MS,
      ...(stdin !== undefined ? { stdin } : {}),
    }),
): Promise<void> {
  const stage = async (args: readonly string[], stdin?: string) => {
    const result = await run(args, stdin);
    if (result.exitCode !== 0) {
      throw failed(args, result);
    }
  };

  // A path absent from both the index and the worktree is a deletion already staged (`git rm`):
  // `git add` would refuse it as a pathspec that matches nothing.
  const indexed = await readIndexRecords(root, paths);
  const tracked = new Set(indexed.map(({ path }) => path));
  const present = await Promise.all(
    paths.map(async (path) => tracked.has(path) || (await exists(join(root, path)))),
  );
  const staged = paths.filter((_, index) => present[index]);
  if (staged.length === 0) {
    return;
  }

  await forgetFileTimes(indexed, stage);
  await withPathspecFile(staged, (fileArguments) =>
    stage(['--literal-pathspecs', 'add', '--all', ...fileArguments]),
  );
}

/** One entry of the index: its mode (`100644`, `100755`, `120000`, `160000`) and its object. */
export interface IndexEntry {
  readonly mode: string;
  readonly object: string;
}

/**
 * The index entries of `paths`; a path without one is not in the index. Of a path in conflict the one
 * `git add` takes the mode from: our side, else the base, else theirs.
 */
export async function readIndexEntries(
  root: string,
  paths: readonly string[],
  env: GitReadOptions['env'] = undefined,
): Promise<ReadonlyMap<string, IndexEntry>> {
  const stages = new Map<string, Map<string, IndexEntry>>();
  for (const { path, stage, mode, object } of await readIndexRecords(root, paths, env)) {
    const entries = stages.get(path) ?? new Map<string, IndexEntry>();
    stages.set(path, entries.set(stage, { mode, object }));
  }

  return new Map(
    [...stages].map(([path, entries]) => [
      path,
      ['0', '2', '1', '3'].map((stage) => entries.get(stage)).find((entry) => entry)!,
    ]),
  );
}

interface IndexRecord extends IndexEntry {
  readonly path: string;
  /** `0`, or `1` to `3` in a conflict. */
  readonly stage: string;
  /** The letter of `git ls-files -v`. */
  readonly tag: string;
}

/** What the index has of `paths`, every stage of one in conflict. */
async function readIndexRecords(
  root: string,
  paths: readonly string[],
  env: GitReadOptions['env'] = undefined,
): Promise<readonly IndexRecord[]> {
  const wanted = new Set(paths);
  const records: IndexRecord[] = [];
  // `ls-files` takes no pathspec file: literal pathspecs on the command line, in bounded chunks.
  for (const chunk of argumentChunks([...wanted])) {
    const args = ['--literal-pathspecs', 'ls-files', '-z', '-v', '--stage', '--', ...chunk];
    const maxOutputBytes = PATH_LIST_MAX_OUTPUT_BYTES;
    for (const record of nul(await gitRead(root, args, { maxOutputBytes, ...(env && { env }) }))) {
      const tab = record.indexOf('\t');
      const path = record.slice(tab + 1);
      const [tag, mode, object, stage] = record.slice(0, tab).split(' ');
      if (wanted.has(path)) {
        records.push({ path, tag: tag!, mode: mode!, object: object!, stage: stage! });
      }
    }
  }

  return records;
}

/** Those of `paths` that have the entry `entryOf` names in the commit `commit` too. */
export async function pathsAsIn(
  root: string,
  commit: string,
  paths: readonly string[],
  entryOf: (path: string) => IndexEntry | undefined,
): Promise<ReadonlySet<string>> {
  if (paths.length === 0) {
    return new Set();
  }

  const committed = new Set(
    nul(
      await gitRead(root, ['ls-tree', '-r', '-z', '--full-tree', commit], {
        maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES,
      }),
    ),
  );

  return new Set(
    paths.filter((path) => {
      const { mode, object } = entryOf(path) ?? {};

      return committed.has(`${mode} ${mode === '160000' ? 'commit' : 'blob'} ${object}\t${path}`);
    }),
  );
}

/** Splits paths into command-line chunks well below the Windows command-line limit. */
function argumentChunks(paths: readonly string[], budget = 8000): string[][] {
  const chunks: string[][] = [];
  let current: string[] = [];
  let length = 0;
  for (const path of paths) {
    if (current.length > 0 && length + path.length + 3 > budget) {
      chunks.push(current);
      current = [];
      length = 0;
    }

    current.push(path);
    length += path.length + 3;
  }

  if (current.length > 0) {
    chunks.push(current);
  }

  return chunks;
}

/** The SHA-256 of a working file, `null` when it is absent (or not a file). */
export async function workingFileHash(root: string, path: string): Promise<string | null> {
  try {
    return sha256Hex(await readFile(join(root, path)));
  } catch {
    return null;
  }
}

/**
 * The private ref that keeps the start-point bridge commit reachable while its update is open, so
 * `git gc` never prunes it: under `refs/nevo/` like secured work, keyed by the operation id.
 */
export const bridgeRefName = (operationId: string): string =>
  `refs/nevo/branch-update/${operationId}`;

/** Creates the bridge ref at `sha` (only when absent or already there). */
export async function holdBridge(root: string, operationId: string, sha: string): Promise<void> {
  const ref = bridgeRefName(operationId);
  const args = ['update-ref', '-m', 'nevo: branch update bridge', ref, sha, '0'.repeat(sha.length)];
  const result = await executeGitMutation(root, args);
  if (result.exitCode !== 0 && (await resolveCommit(root, ref)) !== sha) {
    throw failed(args, result);
  }
}

/** Deletes the bridge ref; an absent ref is fine. */
export const releaseBridge = (root: string, operationId: string): Promise<void> =>
  releaseCommit(root, bridgeRefName(operationId));

/** Points the private `ref` at `commit`, whatever it had, so `git gc` keeps the commit. */
export async function keepCommit(root: string, ref: string, commit: string): Promise<void> {
  const args = ['update-ref', ref, commit];
  const result = await executeGitMutation(root, args);
  if (result.exitCode !== 0 || (await resolveCommit(root, ref)) !== commit) {
    throw failed(args, result);
  }
}

/** Deletes the private `ref`; an absent one is fine. */
export async function releaseCommit(root: string, ref: string): Promise<void> {
  if ((await resolveCommit(root, ref)) === undefined) {
    return;
  }

  const args = ['update-ref', '-d', ref];
  const result = await executeGitMutation(root, args);
  if (result.exitCode !== 0) {
    throw failed(args, result);
  }
}

/**
 * The Create commit of `specId` on HEAD's first-parent history (committed by the Engine with
 * `Nevo-Kind: specification-create` and `Nevo-Spec: <specId>`) and its first parent F.
 */
export async function findCreateCommit(
  root: string,
  specId: string,
): Promise<{ readonly create?: string; readonly start?: string }> {
  const out = await gitRead(root, [
    'log',
    '--first-parent',
    '--fixed-strings',
    '--grep=Nevo-Kind: specification-create',
    '--format=%H%x1f%P%x1f%ce%x1f%(trailers:only,unfold)%x1e',
    'HEAD',
  ]);
  // Newest first: the Create commits of every Specification on the first-parent history (a parent
  // Specification's Create on the branch this one started from is one of them).
  const creates: { sha: string; parents: string; specs: string[] }[] = [];
  for (const record of out.split('\x1e')) {
    const [sha, parents, committer, trailers] = record.trim().split('\x1f');
    if (sha === undefined || sha === '' || committer !== ENGINE_EMAIL || trailers === undefined) {
      continue;
    }

    const lines = trailers.split('\n').map((line) => line.trim());
    if (lines.includes('Nevo-Kind: specification-create')) {
      creates.push({
        sha,
        parents: parents ?? '',
        specs: lines
          .filter((line) => line.startsWith('Nevo-Spec: '))
          .map((line) => line.slice('Nevo-Spec: '.length)),
      });
    }
  }

  const own = creates.find((entry) => entry.specs.includes(specId));
  if (own === undefined) {
    return {};
  }

  const start = own.parents.split(' ').find(Boolean);

  return { create: own.sha, ...(start !== undefined ? { start } : {}) };
}

/** The operation ids that hold a bridge ref in the repository of `root`. */
export async function listBridgeRefs(root: string): Promise<string[]> {
  const out = await gitRead(root, [
    'for-each-ref',
    '--format=%(refname)',
    'refs/nevo/branch-update/',
  ]);

  return out
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('refs/nevo/branch-update/'))
    .map((line) => line.slice('refs/nevo/branch-update/'.length));
}
