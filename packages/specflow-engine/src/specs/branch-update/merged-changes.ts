/**
 * What an update makes of change requests the host already merged (ADR 0048). After a squash or a
 * rebase the integration branch has their work under other commits, so Git alone would merge it a
 * second time. The host process says what was merged and as which commit; everything else is decided
 * here, from the commits of this repository.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { mapBounded, READ_GIT_CONCURRENCY } from '../../concurrency';
import { GitCapabilityError } from '../../git/errors';
import { executeGitMutation } from '../../git/mutation';
import { executeGit, PATH_LIST_MAX_OUTPUT_BYTES } from '../../git/process';
import { KEEP_ADDED_FILES_IN_PLACE } from '../../version-control/git/integration-scratch';
import {
  attachedBranch,
  changedPaths,
  containsCommit,
  gitRead,
  isAncestor,
  isObjectId,
  mergeBase,
  mergeBases,
  resolveCommit,
  treeOf,
} from './git';

/** A merged change request, as the host names it. */
export interface MergedChange {
  /** `#82`. */
  readonly reference: string;
  /** The last commit it brought (H). */
  readonly headCommit: string;
  /**
   * The ref of the host that still has it when the branch is gone, `refs/pull/82/head`; absent: it has
   * none.
   */
  readonly headRef?: string;
  /** The commit of the base branch that brought it (M): the last one of a rebase. */
  readonly mergeCommit: string;
  readonly base: string;
}

/** `unknown`: the host was never read and does not answer, so the branch may have merged work. */
export type MergedFacts = readonly MergedChange[] | 'unknown';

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
  /**
   * Oldest first; `headCommit` is the last commit of each that the branch has. None: the branch may
   * have their work and nobody can say as which commit ({@link partHere}). `update` is then Git's own
   * merge, only without the records.
   */
  readonly changes: readonly MergedChange[];
  /** The branch may have the work of others too ({@link partHere}); nothing here takes them into account. */
  readonly unsure: boolean;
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
  /** Where the integration branch wrote something else in place of merged work, not taken back. */
  readonly rewritten: readonly string[];
}

/** A merged change request the branch still has to learn of. */
interface PendingChange extends MergedChange {
  /**
   * The last commit of it that the branch has (K). The host can have merged later ones (H), and what
   * became of the work is judged from them: they are what the integration branch got.
   */
  readonly lastHere: string;
}

/** `git merge-tree` of this Git has no `-X` (before 2.43) or no `--merge-base` (before 2.40). */
const UNKNOWN_OPTION = 129;
/** Most commits looked at for work that was taken back and written over; more count as taken back. */
const HISTORY_MAX = 30;
/** Most commits of a branch looked at for the one with the merged work; with more it is not known. */
const REWRITTEN_MAX = 100;

interface Input {
  readonly head: string;
  readonly integration: { readonly branch: string; readonly commit: string };
  readonly merged: readonly MergedChange[];
  /** Whether a path is a record of a Specification of the checkout. */
  readonly isRecord: (path: string) => boolean;
}

/** What the change requests brought together: the files of `last` compared with `base`. */
interface Work {
  readonly base: string;
  readonly last: string;
  /** Records are not merged, so what became of them is not asked. */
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
  const { pending, unsure } = await pendingChanges(
    root,
    head,
    { branch, commit },
    merged,
    isRecord,
  );
  const onlyUnsure = async () => {
    const update =
      unsure.length === 0
        ? undefined
        : await withoutRecords(root, head, commit, { unsure, isRecord });

    return update === undefined ? undefined : { ...update, unsure: true };
  };

  const newest = pending.at(-1);
  if (newest === undefined) {
    return onlyUnsure();
  }

  // The branch does not have the first merge yet, so what it had of main then is where its work starts.
  const startOf = (last: string) => mergeBase(root, `${pending[0]!.mergeCommit}^`, last);
  const [mergeBaseOfHead, start, startHere] = await Promise.all([
    mergeBase(root, head, commit),
    startOf(newest.headCommit),
    startOf(newest.lastHere),
  ]);
  if (mergeBaseOfHead === undefined || start === undefined || startHere === undefined) {
    return onlyUnsure();
  }

  const work = { base: start, last: newest.headCommit, isRecord };
  const fate = await fateOf(root, commit, work, pending);
  if (fate === undefined) {
    return onlyUnsure();
  }

  const foreignRecords = await foreignRecordsOf(root, head, commit, {
    isRecord,
    base: mergeBaseOfHead,
    known: [
      startHere,
      ...pending.map(({ lastHere }) => lastHere),
      ...(await onceHere(root, unsure)),
    ],
  });
  const updateFrom = (from: string, tree: string, contained?: string) =>
    updateOf(root, isRecord, from, tree, contained);

  const tree = await treeOf(root, commit);
  const inGit = await isAncestor(root, newest.lastHere, commit);
  // What Git merges: from the last commit the branch has, unless it sees that one in main itself.
  const onto = (files: string) =>
    inGit
      ? updateFrom(mergeBaseOfHead, files)
      : updateFrom(newest.lastHere, files, newest.lastHere);
  const takenBack = [...fate.takenBack].sort();
  const answer = {
    changes: pending.map(({ lastHere, ...change }) => ({ ...change, headCommit: lastHere })),
    unsure: unsure.length > 0,
    foreignRecords,
    update: await onto(tree),
    rewritten: [...fate.rewritten].sort(),
  };
  if (takenBack.length === 0) {
    return answer;
  }

  // Git sees the work of a squash or rebase only on the branch, so it stays there. Of a merge commit
  // Git sees it on both sides, and only its removal is new: it has to be applied again first. So has
  // work with commits the branch does not have: left alone, it would lose what those changed.
  const isWhole = pending.every(({ headCommit, lastHere }) => headCommit === lastHere);
  const isOnlyHere = isWhole && !(await isAncestor(root, pending[0]!.lastHere, commit));
  let keep: MergedUpdate | undefined;
  if (isOnlyHere) {
    keep = await updateFrom(mergeBaseOfHead, tree);
  } else if (fate.restored !== undefined) {
    keep = await (isWhole ? updateFrom(mergeBaseOfHead, fate.restored) : onto(fate.restored));
  }

  return {
    ...answer,
    takenBack: {
      references: await referencesOf(root, start, pending, takenBack),
      paths: takenBack,
      ...(keep !== undefined ? { keep } : {}),
    },
  };
}

/**
 * What an update makes of the branch's counterpart on the remote at `commit`. The records there can be
 * the branch's own, from commits that a rebase replaced here: those do not count as foreign.
 */
export async function readUpstream(
  root: string,
  { head, commit, isRecord }: Pick<Input, 'head' | 'isRecord'> & { readonly commit: string },
): Promise<MergedChanges | undefined> {
  const update = await withoutRecords(root, head, commit, {
    unsure: [{ headCommit: commit }],
    isRecord,
  });

  return update === undefined ? undefined : { ...update, unsure: false };
}

async function updateOf(
  root: string,
  isRecord: Input['isRecord'],
  from: string,
  tree: string,
  contained?: string,
): Promise<MergedUpdate> {
  const paths = await changedPaths(root, from, tree);

  return {
    base: from,
    tree,
    records: paths.filter(isRecord),
    incoming: paths.filter((path) => !isRecord(path)),
    ...(contained !== undefined ? { contained } : {}),
  };
}

/**
 * Git's own merge of `commit`, only without the records: when no commit of the branch can be named as
 * the merged one of `unsure`, and for the branch's counterpart on the remote ({@link readUpstream}).
 */
async function withoutRecords(
  root: string,
  head: string,
  commit: string,
  {
    unsure,
    isRecord,
  }: { readonly unsure: readonly Pick<MergedChange, 'headCommit'>[] } & Pick<Input, 'isRecord'>,
): Promise<Omit<MergedChanges, 'unsure'> | undefined> {
  const base = await mergeBase(root, head, commit);
  if (base === undefined) {
    return undefined;
  }

  const known = await onceHere(root, unsure);

  return {
    changes: [],
    foreignRecords: await foreignRecordsOf(root, head, commit, { isRecord, base, known }),
    update: await updateOf(root, isRecord, base, await treeOf(root, commit)),
    rewritten: [],
  };
}

/**
 * The records the integration branch has in a version that neither `base`, nor one of the `known`
 * commits, nor any commit of the branch since `base` has. A rebase keeps the versions of its commits.
 */
async function foreignRecordsOf(
  root: string,
  head: string,
  commit: string,
  {
    isRecord,
    base,
    known,
  }: Pick<Input, 'isRecord'> & { readonly base: string; readonly known: readonly string[] },
): Promise<readonly string[]> {
  let foreign = (await changedPaths(root, base, commit)).filter(isRecord);
  for (const version of new Set(known)) {
    if (foreign.length === 0) {
      return [];
    }

    const differs = new Set(await changedPaths(root, version, commit));
    foreign = foreign.filter((path) => differs.has(path));
  }

  if (foreign.length === 0) {
    return [];
  }

  const paths = [...new Set(foreign.map((path) => `:(literal)${path.split('/')[0]!}`))];
  const read = async (command: readonly string[]) =>
    versionsIn(
      await gitRead(root, [...command, '--', ...paths], {
        maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES,
      }),
    );
  const [there, here] = await Promise.all([
    read(['diff-tree', '-r', ...RAW_VERSIONS, base, commit]),
    read(['log', '--format=', '-m', ...RAW_VERSIONS, `${base}..${head}`]),
  ]);
  const had = new Set(here.map(({ path, object }) => `${object} ${path}`));
  const seen = new Set(
    there.filter(({ path, object }) => had.has(`${object} ${path}`)).map(({ path }) => path),
  );

  return foreign.filter((path) => !seen.has(path)).sort();
}

const RAW_VERSIONS = ['--raw', '-z', '--no-abbrev', '--no-renames', '--no-ext-diff'];

/** What `--raw -z` says each path became: its object, all zeros when it was deleted. */
function versionsIn(raw: string): readonly { readonly path: string; readonly object: string }[] {
  const fields = raw.split('\0');

  return fields.flatMap((field, index) => {
    const object = /^\n?:\d+ \d+ [a-f0-9]+ ([a-f0-9]+) [A-Z]\d*$/u.exec(field)?.[1];
    const path = fields[index + 1];

    return object === undefined || path === undefined ? [] : [{ path, object }];
  });
}

/** The last commits of `changes` that the checked out branch itself was at, before a rebase or reset. */
async function onceHere(
  root: string,
  changes: readonly Pick<MergedChange, 'headCommit'>[],
): Promise<readonly string[]> {
  const branch = changes.length === 0 ? undefined : await attachedBranch(root);
  if (branch === undefined) {
    return [];
  }

  // Git deletes the log with the branch, so an older branch of the same name is not in it.
  const log = await executeGit(root, ['log', '-g', '--format=%H', `refs/heads/${branch}`, '--']);
  const tips = new Set(log.stdout.split('\n'));

  return changes.map(({ headCommit }) => headCommit).filter((commit) => tips.has(commit));
}

/** Whether the checked out branch was at the last commit of `change`, as {@link onceHere}. */
export const wasHere = async (
  root: string,
  change: Pick<MergedChange, 'headCommit'>,
): Promise<boolean> => (await onceHere(root, [change])).length > 0;

/**
 * The merged change requests the branch still has to learn of, oldest first: into the integration
 * branch and in it, not merged back yet, and with commits of this branch. The host can have merged
 * later commits that were never pulled: the branch has a part of it then. `unsure`: the ones the
 * branch may have the work of, unless a pending one brought it too.
 */
async function pendingChanges(
  root: string,
  head: string,
  { branch, commit }: Input['integration'],
  merged: readonly MergedChange[],
  isRecord: Input['isRecord'],
): Promise<{
  readonly pending: readonly PendingChange[];
  readonly unsure: readonly MergedChange[];
}> {
  const pending: { change: PendingChange; age: number }[] = [];
  const unsure: MergedChange[] = [];
  for (const change of merged) {
    const { base, mergeCommit } = change;
    if (
      base !== branch ||
      !(await containsCommit(root, commit, mergeCommit)) ||
      (await isAncestor(root, mergeCommit, head))
    ) {
      continue;
    }

    const part = await partHere(root, { head, integration: commit, isRecord }, change);
    if (part === 'unsure') {
      unsure.push(change);
    } else if (part !== undefined) {
      // An ancestor always has fewer commits behind it. The merges tell the order: the branch can have
      // the same last commit of two.
      const age = Number((await gitRead(root, ['rev-list', '--count', mergeCommit])).trim());
      pending.push({ change: { ...change, lastHere: part.commit }, age });
    }
  }

  const uncovered: MergedChange[] = [];
  for (const change of unsure) {
    const covered = await Promise.all(
      pending.map(
        async ({ change: { headCommit, mergeCommit } }) =>
          (await isAncestor(root, change.headCommit, headCommit)) &&
          !(await containsBefore(root, mergeCommit, change.headCommit)),
      ),
    );
    if (!covered.includes(true)) {
      uncovered.push(change);
    }
  }

  return {
    pending: pending.sort((a, b) => a.age - b.age).map(({ change }) => change),
    unsure: uncovered,
  };
}

/**
 * Whether this repository has the commits a merged change request brought. Without them its work
 * cannot be told from new work: that is not known, and never "nothing was merged".
 */
export const hasHead = async (
  root: string,
  { headCommit }: Pick<MergedChange, 'headCommit'>,
): Promise<boolean> =>
  isObjectId(headCommit) && (await resolveCommit(root, headCommit)) !== undefined;

/** Whether one of `merged` concerns the update as in {@link pendingChanges}, without its commits. */
export async function isWithoutHead(
  root: string,
  head: string,
  { branch, commit }: Input['integration'],
  merged: readonly MergedChange[],
): Promise<boolean> {
  for (const change of merged) {
    if (
      change.base === branch &&
      !(await hasHead(root, change)) &&
      (await containsCommit(root, commit, change.mergeCommit)) &&
      !(await isAncestor(root, change.mergeCommit, head))
    ) {
      return true;
    }
  }

  return false;
}

/**
 * The commit of `head` up to which a merged change request brought its work to `integration` (K):
 * the last one both have. When a rebase or an amended commit replaced all of them, it is the one whose
 * files are the merged work on the commit of `integration` that `head` stands on, and nothing else.
 * `unsure`: there is none, and a commit of `head` changed a file of the work, so it may have it.
 * `undefined`: `head` has nothing of the change request. That is so for an older branch of the same
 * name, and also when its commits are not here ({@link hasHead}).
 */
export async function partHere(
  root: string,
  {
    head,
    integration,
    isRecord,
  }: Pick<Input, 'head' | 'isRecord'> & { readonly integration: string },
  change: Pick<MergedChange, 'headCommit' | 'mergeCommit'>,
): Promise<{ readonly commit: string } | 'unsure' | undefined> {
  const shared = await sharedPart(root, head, change);
  if (shared !== undefined) {
    return { commit: shared };
  }

  if (!(await hasHead(root, change))) {
    return undefined;
  }

  const [start, onto] = await Promise.all([
    mergeBase(root, `${change.mergeCommit}^`, change.headCommit),
    mergeBase(root, head, integration),
  ]);
  if (start === undefined || onto === undefined) {
    return undefined;
  }

  // Not the files of `head`: a later commit can have renamed or deleted all of the work.
  const touched = await touchedPaths(root, onto, head);
  if (!(await changedPaths(root, start, change.headCommit)).some((path) => touched.has(path))) {
    return undefined;
  }

  const work = { base: start, last: change.headCommit, isRecord };
  const [applied, listed] = await Promise.all([
    applyAgain(root, onto, work),
    gitRead(root, ['rev-list', `--max-count=${String(REWRITTEN_MAX + 1)}`, head, `^${onto}`]),
  ]);
  const commits = listed.split('\n').filter(Boolean);
  if (
    applied === undefined ||
    applied.conflicts.some((path) => !isRecord(path)) ||
    commits.length > REWRITTEN_MAX
  ) {
    return 'unsure';
  }

  const isWork = await mapBounded(commits, READ_GIT_CONCURRENCY, async (commit) =>
    (await changedPaths(root, applied.tree, commit)).every(isRecord),
  );

  const found = commits.find((_, index) => isWork[index]);

  return found === undefined ? 'unsure' : { commit: found };
}

/** The paths a commit of `from..to` changed, also when a later one took the change back. */
async function touchedPaths(root: string, from: string, to: string): Promise<ReadonlySet<string>> {
  // Of a merge only what it changed itself, so what it brought is not counted as work of the branch.
  const command = ['log', '--format=', '-c', '--name-only', '-z', '--no-renames', '--no-ext-diff'];
  const listed = await gitRead(root, [...command, `${from}..${to}`], {
    maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES,
  });

  return new Set(listed.split('\0').map((path) => path.replace(/^\n/u, '')));
}

/** Whether two ranges of commits, each `[from, to]`, change a file in common that `isCounted`. */
export async function changeSameFile(
  root: string,
  one: readonly [string, string],
  other: readonly [string, string],
  isCounted: (path: string) => boolean = () => true,
): Promise<boolean> {
  const paths = new Set(await changedPaths(root, ...one));

  return (await changedPaths(root, ...other)).some((path) => isCounted(path) && paths.has(path));
}

/**
 * The last commit of a merged change request that `head` has. `undefined`: this repository does not
 * have the change request, or all they share was in the integration branch before it.
 */
export async function sharedPart(
  root: string,
  head: string,
  { headCommit, mergeCommit }: Pick<MergedChange, 'headCommit' | 'mergeCommit'>,
): Promise<string | undefined> {
  if (!(await hasHead(root, { headCommit }))) {
    return undefined;
  }

  // When both sides were updated from the same main, its commit is one of the best, too.
  for (const shared of await mergeBases(root, head, headCommit)) {
    if (!(await containsBefore(root, mergeCommit, shared))) {
      return shared;
    }
  }

  return undefined;
}

/** Whether main had `commit` before `mergeCommit`; `false` when that one was not fetched. */
const containsBefore = async (root: string, mergeCommit: string, commit: string) =>
  isObjectId(mergeCommit) &&
  (await resolveCommit(root, `${mergeCommit}^`)) !== undefined &&
  (await isAncestor(root, commit, `${mergeCommit}^`));

/** The change requests that touched one of `paths`; all of them when none did. */
async function referencesOf(
  root: string,
  start: string,
  changes: readonly MergedChange[],
  paths: readonly string[],
): Promise<readonly string[]> {
  const touched: string[] = [];
  let from = start;
  for (const { reference, headCommit } of changes) {
    const own = new Set(await changedPaths(root, from, headCommit));
    if (paths.some((path) => own.has(path))) {
      touched.push(reference);
    }

    from = headCommit;
  }

  return touched.length > 0 ? touched : changes.map(({ reference }) => reference);
}

/** What became of merged work on the integration branch, by path. */
interface Fate {
  readonly takenBack: ReadonlySet<string>;
  readonly rewritten: ReadonlySet<string>;
  /** The files of the integration branch with what was taken back; absent when that conflicts. */
  readonly restored?: string;
}

/**
 * Applies the work again to the integration branch. Where that changes nothing, it is still there.
 * Where it conflicts, somebody wrote at the same places since. That is taken back when a part of the
 * work is gone without a replacement, now or in an earlier commit since the merge, and otherwise
 * only `rewritten`. `undefined` when this Git cannot do it. Writes objects only.
 */
async function fateOf(
  root: string,
  commit: string,
  work: Work,
  changes: readonly MergedChange[],
): Promise<Fate | undefined> {
  const missing = await missingAt(root, commit, work);
  if (missing === undefined) {
    return undefined;
  }

  const open = new Set(missing.conflicts.filter((path) => !missing.paths.has(path)));
  const takenBack = new Set(missing.paths);
  if (open.size > 0) {
    for (const path of await missingBefore(root, commit, work, changes, open)) {
      open.delete(path);
      takenBack.add(path);
    }
  }

  const isRestorable = !missing.conflicts.some((path) => takenBack.has(path));

  return { takenBack, rewritten: open, ...(isRestorable ? { restored: missing.tree } : {}) };
}

/** Of `paths`, the ones whose work was gone in a commit of the integration branch since the merge. */
async function missingBefore(
  root: string,
  commit: string,
  work: Work,
  changes: readonly MergedChange[],
  paths: ReadonlySet<string>,
): Promise<ReadonlySet<string>> {
  const found = new Set<string>();
  for (const [index, { mergeCommit, headCommit }] of changes.entries()) {
    const next = changes[index + 1];
    const until = next === undefined ? commit : `${next.mergeCommit}^`;
    const commits = (
      await gitRead(root, [
        'rev-list',
        '--first-parent',
        `--max-count=${String(HISTORY_MAX + 1)}`,
        until,
        `^${mergeCommit}`,
        '--',
        ...[...paths].map((path) => `:(literal)${path}`),
      ])
    )
      .split('\n')
      .filter(Boolean);
    if (commits.length > HISTORY_MAX) {
      return paths;
    }

    const seen = await mapBounded(commits, READ_GIT_CONCURRENCY, async (state) =>
      // On a branch that was merged later the work may never have been.
      (await isAncestor(root, mergeCommit, state))
        ? missingAt(root, state, { ...work, last: headCommit })
        : undefined,
    );
    for (const path of seen.flatMap((state) => [...(state?.paths ?? [])])) {
      if (paths.has(path)) {
        found.add(path);
      }
    }
  }

  return found;
}

/**
 * Where a part of the work is gone from `commit` without a replacement: what applying it again
 * brings back, and where that conflicts, what {@link isUndone} says. `tree`: with that part again,
 * and the version of `commit` in the places that conflict.
 */
async function missingAt(
  root: string,
  commit: string,
  work: Work,
): Promise<
  | {
      readonly tree: string;
      readonly paths: ReadonlySet<string>;
      readonly conflicts: readonly string[];
    }
  | undefined
> {
  const [plain, again] = await Promise.all([
    applyAgain(root, commit, work),
    applyAgain(root, commit, work, ['-X', 'ours']),
  ]);
  if (plain === undefined || again === undefined) {
    return undefined;
  }

  const ofWork = (path: string) => !work.isRecord(path);
  const conflicts = plain.conflicts.filter(ofWork);
  const paths = new Set(
    [...(await changedPaths(root, commit, again.tree)), ...again.conflicts].filter(ofWork),
  );
  const unsure = conflicts.filter((path) => !paths.has(path));
  const undone = await mapBounded(unsure, READ_GIT_CONCURRENCY, (path) =>
    // Of a file whose changes are too large to compare the owner is asked.
    isUndone(root, commit, work, path).catch(() => true),
  );
  unsure.filter((_, index) => undone[index]).forEach((path) => paths.add(path));

  return { tree: again.tree, paths, conflicts };
}

/**
 * Whether one place of the file lost a line of the work and got nothing for it, or has a line again
 * that the work had removed. Also a file under another name, which cannot be compared.
 */
async function isUndone(root: string, commit: string, work: Work, path: string): Promise<boolean> {
  const [own, since] = await Promise.all([
    hunksOf(root, work.base, work.last, path),
    hunksOf(root, work.last, commit, path),
  ]);
  const added = new Set(own.flatMap((hunk) => hunk.added));
  const removed = new Set(own.flatMap((hunk) => hunk.removed));

  return (
    own.length === 0 ||
    since.some(
      (hunk) =>
        hunk.added.some((line) => removed.has(line)) ||
        (hunk.added.length === 0 && hunk.removed.some((line) => added.has(line))),
    )
  );
}

/** The lines each place of a file lost and got, without the ones that have no letter or digit. */
async function hunksOf(
  root: string,
  from: string,
  to: string,
  path: string,
): Promise<readonly { readonly added: string[]; readonly removed: string[] }[]> {
  const diff = await gitRead(root, [
    'diff',
    '-U0',
    '--no-color',
    '--no-ext-diff',
    '--no-textconv',
    '--no-renames',
    from,
    to,
    '--',
    `:(literal)${path}`,
  ]);
  const of = (hunk: readonly string[], sign: string) =>
    hunk
      .filter((line) => line.startsWith(sign) && /[\p{L}\p{N}]/u.test(line))
      .map((line) => line.slice(1));

  return diff
    .split(/^@@ .*$/mu)
    .slice(1)
    .map((hunk) => hunk.split('\n'))
    .map((hunk) => ({ added: of(hunk, '+'), removed: of(hunk, '-') }));
}

/** The files of `onto` after `work` is applied again. `undefined` when this Git cannot do it. */
async function applyAgain(
  root: string,
  onto: string,
  { base, last }: Work,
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
    `--merge-base=${base}`,
    onto,
    last,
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
