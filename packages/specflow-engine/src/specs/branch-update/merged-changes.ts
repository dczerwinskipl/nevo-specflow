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
import { currentScratchObjects } from '../../git/scratch-objects';
import { KEEP_ADDED_FILES_IN_PLACE } from '../../version-control/git/integration-scratch';
import { simulateMerge, UNKNOWN_OPTION } from '../../version-control/git/simulated-merge';
import {
  attachedBranch,
  changedPaths,
  containsCommit,
  gitRead,
  isAncestor,
  isObjectId,
  mergeBase,
  mergeBases,
  readFixed,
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
  /** The Specifications' own records that somebody else changed. */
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

/** One the branch has the work of, or may have: then without `lastHere`. */
type OwnMerge = MergedChange & Partial<PendingChange>;

/** Merging a large repository takes seconds. */
export const SIMULATION_TIMEOUT_MS = 60_000;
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
  const merges = await mergesToLearn(root, head, { branch, commit }, merged, isRecord);
  const pending = merges.filter((change): change is PendingChange => change.lastHere !== undefined);
  const unsure = merges.filter(({ lastHere }) => lastHere === undefined);
  const input = { head, commit, isRecord };
  const isUnsureTakenBack = async () => {
    for (const { mergeCommit, headCommit: last } of unsure) {
      const base = await mergeBase(root, `${mergeCommit}^`, last);
      const missing = base && (await missingAt(root, commit, { base, last, isRecord }));
      if (missing && missing.paths.size > 0) {
        return true;
      }
    }

    return false;
  };

  const onlyUnsure = async () => {
    const base = unsure.length === 0 ? undefined : await mergeBase(root, head, commit);

    return base === undefined
      ? undefined
      : {
          changes: [],
          unsure: true,
          foreignRecords: await foreignRecordsOf(root, input, base, unsure, isUnsureTakenBack),
          update: await updateOf(root, isRecord, base, await treeOf(root, commit)),
          rewritten: [],
        };
  };

  const newest = pending.at(-1);
  if (newest === undefined) {
    return onlyUnsure();
  }

  // The branch does not have the first merge yet, so what it had of main then is where its work starts.
  const [mergeBaseOfHead, start] = await Promise.all([
    mergeBase(root, head, commit),
    mergeBase(root, `${pending[0]!.mergeCommit}^`, newest.headCommit),
  ]);
  if (mergeBaseOfHead === undefined || start === undefined) {
    return onlyUnsure();
  }

  const work = { base: start, last: newest.headCommit, isRecord };
  const fate = await fateOf(root, commit, work, pending);
  if (fate === undefined) {
    return onlyUnsure();
  }

  const foreignRecords = await foreignRecordsOf(
    root,
    input,
    mergeBaseOfHead,
    merges,
    async () => fate.takenBack.size > 0 || (await isUnsureTakenBack()),
  );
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

/** What an update makes of the branch's counterpart on the remote. */
export interface UpstreamChanges {
  /** The branch was at this very commit before. */
  readonly replacedHere: boolean;
  readonly foreignRecords: readonly string[];
  readonly update: MergedUpdate;
}

/**
 * The branch's counterpart on the remote at `commit`. After a rebase here it still has the replaced
 * commits with their versions of the records. So a record is somebody else's when it changed after the
 * newest commit there that this branch was at; when there is none, every one is.
 */
export async function readUpstream(
  root: string,
  { head, commit, isRecord }: { readonly head: string; readonly commit: string } & Records,
): Promise<UpstreamChanges | undefined> {
  const base = await mergeBase(root, head, commit);
  if (base === undefined) {
    return undefined;
  }

  const known = await lastKnown(root, head, commit, await branchLog(root));

  return {
    replacedHere: known === commit,
    foreignRecords: await recordsBetween(root, known ?? base, commit, { head, isRecord }),
    update: await updateOf(root, isRecord, base, await treeOf(root, commit)),
  };
}

export async function updateOf(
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
 * The records that somebody else changed on the integration branch: they differ between its tip and the
 * last commit of the newest merged change request that this branch had. By commits and not by versions,
 * because an old version can be put back on purpose. Not counted is a version from before one of the
 * change requests when main took its work back: the record went with it.
 */
async function foreignRecordsOf(
  root: string,
  { head, commit, isRecord }: { readonly head: string; readonly commit: string } & Records,
  base: string,
  merges: readonly OwnMerge[],
  isTakenBack: () => Promise<boolean>,
): Promise<readonly string[]> {
  const log = await branchLog(root);
  const found = await Promise.all(
    merges.map(
      async ({ headCommit, lastHere }) =>
        (await lastKnown(root, head, headCommit, log)) ?? lastHere,
    ),
  );
  const own = found.filter((version) => version !== undefined);
  const changed = await recordsBetween(root, own.at(-1) ?? base, commit, { head, isRecord });
  if (changed.length === 0) {
    return [];
  }

  const [first] = merges;
  const start = first && (await mergeBase(root, `${first.mergeCommit}^`, first.headCommit));
  let left = changed;
  for (const version of [start, ...own.slice(0, -1)]) {
    if (version !== undefined) {
      const differs = new Set(await changedPaths(root, version, commit));
      left = left.filter((path) => differs.has(path));
    }
  }

  return left.length < changed.length && (await isTakenBack()) ? left : changed;
}

type Records = Pick<Input, 'isRecord'>;

/**
 * The records that differ between `from` and `to`, without the ones that `head` has as `to` has them,
 * or also does not have: leaving those out of the merge gives what both sides have.
 */
async function recordsBetween(
  root: string,
  from: string,
  to: string,
  { head, isRecord }: { readonly head: string } & Records,
): Promise<readonly string[]> {
  const changed = (await changedPaths(root, from, to)).filter(isRecord);
  if (changed.length === 0) {
    return [];
  }

  const differs = new Set(await changedPaths(root, head, to));

  return changed.filter((path) => differs.has(path)).sort();
}

/** The commits the checked out branch itself was at, also before a rebase or a reset. */
async function branchLog(root: string): Promise<ReadonlySet<string>> {
  const branch = await attachedBranch(root);
  if (branch === undefined) {
    return new Set();
  }

  // Git deletes the log with the branch, so an older branch of the same name is not in it.
  const log = await executeGit(root, ['log', '-g', '--format=%H', `refs/heads/${branch}`, '--']);

  return new Set(log.stdout.split('\n').filter(Boolean));
}

/** The newest commit of `tip` that `head` does not have and the branch was at. */
async function lastKnown(
  root: string,
  head: string,
  tip: string,
  log: ReadonlySet<string>,
): Promise<string | undefined> {
  if (log.size === 0) {
    return undefined;
  }

  const commits = await readFixed(
    root,
    ['rev-list', '--topo-order', tip, `^${head}`],
    [tip, head],
    [head],
  );

  return commits.split('\n').find((commit) => log.has(commit));
}

/** Whether the checked out branch was at the last commit of a change request: {@link branchLog}. */
export const wasHere = async (
  root: string,
  { headCommit }: Pick<MergedChange, 'headCommit'>,
): Promise<boolean> => (await branchLog(root)).has(headCommit);

/**
 * The merged change requests the branch still has to learn of, oldest first: into the integration
 * branch and in it, not merged back yet, and with commits of this branch. The host can have merged
 * later commits that were never pulled: the branch has a part of it then. Without `lastHere`: the
 * branch may have its work ({@link partHere}), and no later one here brought that work too.
 */
async function mergesToLearn(
  root: string,
  head: string,
  { branch, commit }: Input['integration'],
  merged: readonly MergedChange[],
  isRecord: Input['isRecord'],
): Promise<readonly OwnMerge[]> {
  const found: { change: OwnMerge; age: number }[] = [];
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
    if (part !== undefined) {
      // An ancestor always has fewer commits behind it. The merges tell the order: the branch can have
      // the same last commit of two.
      const age = Number(
        (await readFixed(root, ['rev-list', '--count', mergeCommit], [mergeCommit])).trim(),
      );
      const known = part === 'unsure' ? {} : { lastHere: part.commit };
      found.push({ change: { ...change, ...known }, age });
    }
  }

  const merges = found.sort((a, b) => a.age - b.age).map(({ change }) => change);
  const isBroughtBy = async (change: MergedChange, later: OwnMerge) =>
    later.lastHere !== undefined &&
    (await isAncestor(root, change.headCommit, later.headCommit)) &&
    !(await containsBefore(root, later.mergeCommit, change.headCommit)) &&
    // With its merge in it, the later one starts after that and brings only its own work.
    !(await isAncestor(root, change.mergeCommit, later.headCommit));
  const isLeftOut = await Promise.all(
    merges.map(
      async (change) =>
        change.lastHere === undefined &&
        (await Promise.all(merges.map((later) => isBroughtBy(change, later)))).includes(true),
    ),
  );

  return merges.filter((_, index) => !isLeftOut[index]);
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

/** Whether one of `merged` concerns the update as in {@link mergesToLearn}, without its commits. */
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
export async function touchedPaths(
  root: string,
  from: string,
  to: string,
): Promise<ReadonlySet<string>> {
  // Of a merge only what it changed itself, so what it brought is not counted as work of the branch.
  const command = ['log', '--format=', '-c', '--name-only', '-z', '--no-renames', '--no-ext-diff'];
  const listed = await gitRead(root, [...command, '--ignore-submodules=none', `${from}..${to}`], {
    maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES,
  });

  return new Set(listed.split('\0').map((path) => path.replace(/^\n/u, '')));
}

/** Work of merged change requests that `integration` lost after `head` had got it from there. */
export interface LostWork {
  readonly references: readonly string[];
  /** Where the work of the first of them started. */
  readonly base: string;
  readonly paths: readonly string[];
}

/** The merged change requests that `integration` has, oldest first. */
export async function mergesIn(
  root: string,
  { branch, commit }: Input['integration'],
  merged: readonly MergedChange[],
): Promise<readonly MergedChange[]> {
  const found = await Promise.all(
    merged.map(async (change) => {
      const { base, mergeCommit } = change;
      if (base !== branch || !(await containsCommit(root, commit, mergeCommit))) {
        return [];
      }

      const behind = await readFixed(root, ['rev-list', '--count', mergeCommit], [mergeCommit]);

      return [{ change, age: Number(behind.trim()) }];
    }),
  );

  return found
    .flat()
    .sort((a, b) => a.age - b.age)
    .map(({ change }) => change);
}

/**
 * {@link readMergedChanges} asks about work whose merge the branch still has to learn of. This is the
 * rest: the branch has the merge (`learned`), and the integration branch took the work back later. Git
 * then sees nothing to merge, although only the branch has the work. A file counts when a whole place
 * of the work is gone, not when somebody edited it, and when `head` still has that place.
 */
export async function readLostWork(
  root: string,
  { head, commit, isRecord }: { readonly head: string; readonly commit: string } & Records,
  learned: readonly MergedChange[],
): Promise<LostWork | undefined> {
  const differs = new Set(await changedPaths(root, head, commit));
  const found = await mapBounded(learned, READ_GIT_CONCURRENCY, async (change) => {
    const { mergeCommit, headCommit, reference } = change;
    const before = await resolveCommit(root, `${mergeCommit}^`);
    if (before === undefined) {
      return [];
    }

    const start = (await hasHead(root, change))
      ? await mergeBase(root, before, headCommit)
      : undefined;
    const work =
      start === undefined ? { base: before, last: mergeCommit } : { base: start, last: headCommit };
    const own = (await changedPaths(root, work.base, work.last)).filter(
      (path) => !isRecord(path) && differs.has(path),
    );
    if (own.length === 0) {
      return [];
    }

    const [gone, goneHere] = await Promise.all([
      goneFrom(root, commit, work),
      goneFrom(root, head, work),
    ]);
    const lost = own.filter((path) => gone.has(path) && !goneHere.has(path));
    const moved = lost.length === 0 ? undefined : await movedSince(root, [change], commit);
    const paths = lost.filter((path) => moved?.has(path) !== true);

    return paths.length === 0 ? [] : [{ reference, base: work.base, paths }];
  });
  const lost = found.flat();
  const [first] = lost;

  return (
    first && {
      references: lost.map(({ reference }) => reference),
      base: first.base,
      paths: [...new Set(lost.flatMap(({ paths }) => paths))].sort(),
    }
  );
}

/**
 * The files `commit` has under another name than each merge brought them. Work in a file it added is not
 * gone with the name, which applying it again cannot see ({@link applyAgain}).
 */
export async function movedSince(
  root: string,
  merges: readonly MergedChange[],
  commit: string,
): Promise<ReadonlySet<string>> {
  const command = ['diff', '--name-status', '-z', '--find-renames', '--diff-filter=R'];
  const listed = await mapBounded(merges, READ_GIT_CONCURRENCY, ({ mergeCommit }) =>
    gitRead(root, [...command, '--no-ext-diff', mergeCommit, commit], {
      maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES,
    }),
  );

  // Of each three fields the second is the old name.
  return new Set(listed.flatMap((text) => text.split('\0').filter((_, index) => index % 3 === 1)));
}

/** The files that applying `work` again to `onto` brings back something in. */
async function goneFrom(
  root: string,
  onto: string,
  work: Pick<Work, 'base' | 'last'>,
): Promise<ReadonlySet<string>> {
  const again = await applyAgain(root, onto, work, ['-X', 'ours']);

  return new Set(again === undefined ? [] : await changedPaths(root, onto, again.tree));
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
  { base, last }: Pick<Work, 'base' | 'last'>,
  options: readonly string[] = [],
): Promise<{ readonly tree: string; readonly conflicts: readonly string[] } | undefined> {
  const merge = await simulateMerge(
    root,
    { ours: onto, theirs: last },
    {
      settings: ['-c', 'merge.renames=true', ...KEEP_ADDED_FILES_IN_PLACE],
      options: [...options, `--merge-base=${base}`],
      timeoutMs: SIMULATION_TIMEOUT_MS,
    },
  );
  if (!('failed' in merge)) {
    return merge;
  }

  if (merge.failed.exitCode === UNKNOWN_OPTION) {
    return undefined;
  }

  throw new GitCapabilityError(
    'GIT_OPERATION_FAILED',
    `git merge-tree failed: ${merge.failed.stderr.trim().slice(0, 300)}`,
  );
}

/** Whether this Git can apply work again: `merge-tree` has `--merge-base` since 2.40, `-X` since 2.43. */
export const canApplyAgain = async (root: string, commit: string): Promise<boolean> =>
  (await applyAgain(root, commit, { base: commit, last: commit }, ['-X', 'ours'])) !== undefined;

/** What an update gives Git to merge in place of the tip of the other branch. */
export interface MergedSide {
  readonly tree: string;
  readonly parents: readonly string[];
}

/** `undefined`: the tip `commit` itself will do. Writes objects only. */
export async function sideOfUpdate(
  root: string,
  commit: string,
  update: MergedUpdate,
): Promise<MergedSide | undefined> {
  const { contained } = update;
  const tree = await treeOfUpdate(root, update);

  return contained === undefined && tree === (await treeOf(root, commit))
    ? undefined
    : { tree, parents: [commit, ...(contained !== undefined ? [contained] : [])] };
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
    const options = { env, ...(stdin !== undefined ? { stdin } : {}) };
    const result =
      currentScratchObjects() === undefined
        ? await executeGitMutation(root, args, options)
        : await executeGit(root, args, { ...options, makesObjects: true });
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
