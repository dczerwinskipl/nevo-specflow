/**
 * What an update makes of change requests the host already merged (ADR 0048). After a squash or a
 * rebase the integration branch has their work under other commits, so Git alone would merge it a
 * second time. The host process says what was merged and as which commit; everything else is decided
 * here, from the commits of this repository.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { GitCapabilityError } from '../../git/errors';
import { executeGitMutation } from '../../git/mutation';
import { executeGit, PATH_LIST_MAX_OUTPUT_BYTES } from '../../git/process';
import { KEEP_ADDED_FILES_IN_PLACE } from '../../version-control/git/integration-scratch';
import {
  changedPaths,
  gitRead,
  isAncestor,
  isObjectId,
  mergeBase,
  resolveCommit,
  treeOf,
} from './git';

/** A merged change request, as the host names it. */
export interface MergedChange {
  /** `#82`. */
  readonly reference: string;
  /** The last commit it brought (H). */
  readonly headCommit: string;
  /** The commit of the base branch that brought it (M): the last one of a rebase. */
  readonly mergeCommit: string;
  readonly base: string;
}

/** What happens to work of a merged change request that the integration branch no longer has. */
export type TakenBackChoice = 'keep' | 'remove';

/** One way to merge the integration branch: what Git is given instead of its tip. */
export interface MergedUpdate {
  /** What both sides are compared with. */
  readonly base: string;
  /** The files of the merged side; `records` of it are the ones of `base`. */
  readonly tree: string;
  /** The Specifications' own records the merged side has in an older version: left as they are. */
  readonly records: readonly string[];
  /** The last commit the integration branch is taken to contain although Git does not see it. */
  readonly contained?: string;
  /** The paths the merged side changes. */
  readonly incoming: readonly string[];
}

export interface MergedChanges {
  /** Oldest first. */
  readonly changes: readonly MergedChange[];
  /** The Specifications' own records in a version neither the branch nor the base had. */
  readonly foreignRecords: readonly string[];
  /** The update when nothing was taken back, else the one that removes it from the branch too. */
  readonly update: MergedUpdate;
  readonly takenBack?: {
    readonly references: readonly string[];
    readonly paths: readonly string[];
    /** Absent: the work cannot be applied again without a conflict. */
    readonly keep?: MergedUpdate;
  };
}

/** `git merge-tree` of this Git has no `-X` (before 2.43) or no `--merge-base` (before 2.40). */
const UNKNOWN_OPTION = 129;
/** More than any host rebases at once. */
const REBASED_MAX = 1000;

interface Input {
  readonly head: string;
  readonly integration: { readonly branch: string; readonly commit: string };
  readonly merged: readonly MergedChange[];
  /** Whether a path is a record of a Specification of the checkout. */
  readonly isRecord: (path: string) => boolean;
}

/**
 * `undefined`: no merged change request concerns the update, or this Git is too old to say what
 * became of its work. The update is then the ordinary one.
 */
export async function readMergedChanges(
  root: string,
  { head, integration: { branch, commit }, merged, isRecord }: Input,
): Promise<MergedChanges | undefined> {
  const changes = await pendingChanges(root, head, { branch, commit }, merged);
  const newest = changes.at(-1);
  const base = newest && (await mergeBase(root, head, commit));
  if (newest === undefined || base === undefined) {
    return undefined;
  }

  const seen: (MergedChange & {
    readonly before: string;
    readonly takenBack: readonly string[];
  })[] = [];
  for (const change of changes) {
    const before = await commitBefore(
      root,
      change,
      seen.map((earlier) => earlier.headCommit),
    );
    const again = await applyAgain(root, commit, change.mergeCommit, before, ['-X', 'ours']);
    if (again === undefined) {
      return undefined;
    }

    const paths = new Set([...(await changedPaths(root, commit, again.tree)), ...again.conflicts]);
    seen.push({ ...change, before, takenBack: [...paths].filter((path) => !isRecord(path)) });
  }

  // Whatever main did to a record since: it is foreign only in a version the branch does not know.
  const known = [base, ...seen.flatMap(({ headCommit, before }) => [headCommit, before])];
  let foreign: readonly string[] | undefined;
  for (const version of new Set(known)) {
    const differs = new Set(await changedPaths(root, version, commit));
    foreign = (foreign ?? [...differs].filter(isRecord)).filter((path) => differs.has(path));
  }

  const updateFrom = async (from: string, tree: string, contained?: string) => {
    const paths = await changedPaths(root, from, tree);

    return {
      base: from,
      tree,
      records: paths.filter(isRecord),
      incoming: paths.filter((path) => !isRecord(path)),
      ...(contained !== undefined ? { contained } : {}),
    };
  };

  const tree = await treeOf(root, commit);
  const inGit = await isAncestor(root, newest.headCommit, commit);
  const update = await (inGit
    ? updateFrom(base, tree)
    : updateFrom(newest.headCommit, tree, newest.headCommit));
  const lost = seen.filter(({ takenBack }) => takenBack.length > 0);
  const answer = { changes, foreignRecords: [...foreign!].sort(), update };
  if (lost.length === 0) {
    return answer;
  }

  // Git sees the work of a squash or rebase only on the branch, so it stays there. Of a merge commit
  // Git sees it on both sides, and only its removal is new: it has to be applied again first.
  let kept: string | undefined = commit;
  for (const change of lost) {
    if (kept !== undefined && (await isAncestor(root, change.headCommit, commit))) {
      kept = await withWork(root, kept, change);
    }
  }

  return {
    ...answer,
    takenBack: {
      references: lost.map(({ reference }) => reference),
      paths: [...new Set(lost.flatMap(({ takenBack }) => takenBack))].sort(),
      ...(kept !== undefined
        ? { keep: await updateFrom(base, kept === commit ? tree : kept) }
        : {}),
    },
  };
}

/**
 * The merged change requests the branch still has to learn of, oldest first: into the integration
 * branch and in it, from this branch as it is now, and not merged back yet.
 */
async function pendingChanges(
  root: string,
  head: string,
  { branch, commit }: Input['integration'],
  merged: readonly MergedChange[],
): Promise<readonly MergedChange[]> {
  const pending: { change: MergedChange; age: number }[] = [];
  for (const change of merged) {
    const { base, headCommit, mergeCommit } = change;
    if (
      base === branch &&
      isObjectId(mergeCommit) &&
      isObjectId(headCommit) &&
      (await resolveCommit(root, mergeCommit)) !== undefined &&
      (await resolveCommit(root, headCommit)) !== undefined &&
      !(await isAncestor(root, mergeCommit, head)) &&
      (await isAncestor(root, mergeCommit, commit)) &&
      (await isAncestor(root, headCommit, head))
    ) {
      // An ancestor always has fewer commits behind it.
      const age = Number((await gitRead(root, ['rev-list', '--count', headCommit])).trim());
      pending.push({ change, age });
    }
  }

  return pending.sort((a, b) => a.age - b.age).map(({ change }) => change);
}

/**
 * The integration branch just before the merge: the first parent of M, and for a rebase the parent
 * of its first commit. A rebased commit keeps its author and the time it was written; the commit of a
 * squash is written when it is merged.
 */
async function commitBefore(
  root: string,
  { headCommit, mergeCommit }: MergedChange,
  earlier: readonly string[],
): Promise<string> {
  const read = async (format: string, ...revisions: readonly string[]) =>
    (
      await gitRead(root, [
        'rev-list',
        '--no-commit-header',
        `--format=${format}`,
        `--max-count=${String(REBASED_MAX)}`,
        ...revisions,
      ])
    )
      .split('\n')
      .filter(Boolean);
  const written = new Set(
    await read('%at %ae', '--no-merges', headCommit, '--not', mergeCommit, ...earlier),
  );
  let before = '';
  for (const line of await read('%P%x00%at %ae', '--first-parent', mergeCommit)) {
    const [parents = '', authored = ''] = line.split('\0');
    const [first = '', second] = parents.split(' ');
    const rebased = second === undefined && written.has(authored);
    before = before === '' || rebased ? first : before;
    if (!rebased) {
      break;
    }
  }

  if (before === '') {
    throw new GitCapabilityError('GIT_OPERATION_FAILED', `${mergeCommit} has no parent.`);
  }

  return before;
}

/**
 * The files of `onto` after what `mergeCommit` changed since `before` is applied again. `undefined`
 * when this Git cannot do it. Writes objects only.
 */
async function applyAgain(
  root: string,
  onto: string,
  mergeCommit: string,
  before: string,
  options: readonly string[] = [],
): Promise<{ readonly tree: string; readonly conflicts: readonly string[] } | undefined> {
  const result = await executeGit(root, [
    '-c',
    'merge.renames=true',
    ...KEEP_ADDED_FILES_IN_PLACE,
    'merge-tree',
    '--write-tree',
    ...options,
    '--name-only',
    '--no-messages',
    '-z',
    `--merge-base=${before}`,
    onto,
    mergeCommit,
  ]);
  if (result.exitCode === UNKNOWN_OPTION) {
    return undefined;
  }

  const [tree, ...conflicts] = result.stdout.split('\0').filter(Boolean);
  if ((result.exitCode !== 0 && result.exitCode !== 1) || tree === undefined) {
    throw new GitCapabilityError(
      'GIT_OPERATION_FAILED',
      `git merge-tree failed: ${result.stderr.trim().slice(0, 300)}`,
    );
  }

  return { tree, conflicts };
}

/**
 * `onto` with the work of a change request back in it; `undefined` when that conflicts. From the
 * second one on `onto` is a tree, which Git takes from 2.45 on.
 */
async function withWork(
  root: string,
  onto: string,
  { mergeCommit, before }: MergedChange & { readonly before: string },
): Promise<string | undefined> {
  const again = await applyAgain(root, onto, mergeCommit, before).catch(() => undefined);

  return again?.conflicts.length === 0 ? again.tree : undefined;
}

/** The tree of `update` with its `records` as `base` has them. Writes objects only. */
export async function treeOfUpdate(
  root: string,
  { tree, base, records }: MergedUpdate,
): Promise<string> {
  if (records.length === 0) {
    return tree;
  }

  const kept = new Set(records);
  const directories = [...new Set(records.map((path) => path.split('/')[0]!))];
  const listed = await gitRead(root, ['ls-tree', '-r', '-z', base, '--', ...directories], {
    maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES,
  });
  const entries = listed
    .split('\0')
    .filter((entry) => kept.has(entry.slice(entry.indexOf('\t') + 1)));
  const directory = await mkdtemp(join(tmpdir(), 'nevo-branch-update-'));
  const env = { GIT_INDEX_FILE: join(directory, 'index') };
  const write = async (args: readonly string[], stdin?: string) => {
    const result = await executeGitMutation(root, args, {
      env,
      ...(stdin !== undefined ? { stdin } : {}),
    });
    if (result.exitCode !== 0) {
      throw new GitCapabilityError(
        'GIT_OPERATION_FAILED',
        `git ${args[0]!} failed: ${result.stderr.trim().slice(0, 300)}`,
      );
    }

    return result.stdout.trim();
  };

  try {
    await write(['read-tree', tree]);
    await write(
      ['update-index', '--force-remove', '-z', '--stdin'],
      records.map((path) => path + '\0').join(''),
    );
    await write(
      ['update-index', '-z', '--index-info'],
      entries.map((entry) => entry + '\0').join(''),
    );

    return await write(['write-tree']);
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}
