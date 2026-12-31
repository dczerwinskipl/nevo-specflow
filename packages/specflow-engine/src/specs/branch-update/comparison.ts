/**
 * What a branch has that its integration branch does not (ADR 0048, decisions 21 and 22). History and
 * content are two answers: the commits are counted, and whether their work is missing is decided by a
 * simulated merge. `unknown` is the answer whenever `integrated` could be wrong.
 */
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import type { SpecFlowEngine } from '../../application';
import { askGitOnce } from '../../git/ask-once';
import { SharedRead } from '../../git/client-read';
import { supportsAttrSource } from '../../git/attr-source';
import { GitCapabilityError } from '../../git/errors';
import { executeGit, PATH_LIST_MAX_OUTPUT_BYTES } from '../../git/process';
import { gitExecutableIdentity } from '../../git/process-shared';
import { withScratchObjects, type ScratchOptions } from '../../git/scratch-objects';
import { ENGINE_EMAIL } from '../../version-control/commits/git-adapter';
import { fixedRepositoryIdentity } from '../../version-control/git/fixed-answers';
import { KEEP_ADDED_FILES_IN_PLACE } from '../../version-control/git/integration-scratch';
import {
  simulateMerge,
  UNKNOWN_OPTION,
  type SimulatedMerge,
} from '../../version-control/git/simulated-merge';
import {
  hiddenIn,
  type HiddenCommitPaths,
  type HidingRules,
} from '../../workflow/checkout-git/commit-changes/hidden';
import { readWithWholeConflicts } from '../../workflow/checkout-git/commit-changes/conflict-patch';
import { diffTreeOf, readGit } from '../../workflow/checkout-git/commit-changes/git';
import { filePatchOf } from '../../workflow/checkout-git/commit-changes/parse';
import {
  inBatches,
  PATCH_CONCURRENCY,
  pathsPairedWithHidden,
  pathspecsOf,
  readFilePatch,
} from '../../workflow/checkout-git/commit-changes/patches';
import { resolveIntegrationBranch } from '../integration-branch';
import {
  COMPARED_PATHS_MAX,
  type BranchComparison,
  type BranchHistoryCounts,
  type BranchIntegration,
  type ComparedPaths,
  type ConflictPatches,
  type ConflictPatchesRequest,
  type PredictedConflicts,
} from './comparison-model';
import {
  changedPaths,
  gitRead,
  isAncestor,
  mergeBase,
  readFixed,
  resolveCommit,
  treeOf,
} from './git';
import {
  canApplyAgain,
  hasHead,
  isWithoutHead,
  mergesIn,
  readMergedChanges,
  sharedPart,
  sideOfUpdate,
  SIMULATION_TIMEOUT_MS,
  updateOf,
  type MergedChange,
  type MergedChanges,
  type MergedFacts,
  type MergedSide,
  type MergedUpdate,
} from './merged-changes';
import { branchUpdateError } from './model';
import {
  currentBranchOf,
  headOf,
  hidingRulesOf,
  recordDirectoriesOf,
  resolveBranchUpdateTarget,
  type BranchRef,
} from './target';
import { mergeByLines } from './merge-by-lines';
import { hasMergeProgram, mergeSettings } from './merge-settings';
import { hasOwnWorkMissing, readWorkFate, type WorkFate } from './work-fate';

/** Everything the answer depends on, apart from the Git configuration. */
export interface ComparedBranch {
  readonly root: string;
  readonly head: string;
  readonly integration: { readonly branch: string; readonly commit: string };
  readonly merged: MergedFacts;
  /** The folders with the Specifications' own records. */
  readonly recordDirectories: readonly string[];
  /** Its Close moved the folder of the Specification: the update merges as Close does. */
  readonly archived: boolean;
}

type Compared = Omit<BranchComparison, 'head' | 'tip'>;

/** A read starts no program of the repository. */
export const COMPARING: ScratchOptions = { runsFilters: false };

/** Most results kept; the ones not used for longest go first. */
const KEPT_MAX = 50;
/** Git may work again soon, but the next read does not wait for the same deadline. */
const KEPT_FAILURE_MS = 60_000;

interface Kept {
  readonly work: SharedRead<Compared>;
  /** When it is worth asking again. */
  until: number;
}

const kept = new Map<string, Kept>();

/**
 * How the branch of `ref` stands against its integration branch as of the last fetch. `merged`: its
 * merged change requests, as the host process read them. Refuses as the commit list does when there is
 * nothing to compare with. A pure read.
 */
export async function readBranchComparison(
  engine: SpecFlowEngine,
  ref: BranchRef,
  merged: MergedFacts,
): Promise<BranchComparison> {
  const { branch } = await comparedBranch(engine, ref, merged);

  return { head: branch.head, tip: branch.integration.commit, ...(await compareOnce(branch)) };
}

/**
 * The files of the simulated update against the branch, for a client that has read the comparison.
 * `BRANCH_UPDATE_STALE` when one of its two commits is no longer the current one.
 */
export async function readConflictPatches(
  engine: SpecFlowEngine,
  ref: BranchRef,
  merged: MergedFacts,
  request: ConflictPatchesRequest,
  hidden: HiddenCommitPaths,
): Promise<ConflictPatches> {
  const { head, tip, paths, full = false } = request;
  if (full && paths.length !== 1) {
    throw branchUpdateError('BRANCH_UPDATE_INVALID', 'Only one file is read in full.');
  }

  const { branch, rules } = await comparedBranch(engine, ref, merged);
  if (branch.head !== head || branch.integration.commit !== tip) {
    throw branchUpdateError(
      'BRANCH_UPDATE_STALE',
      'The branch or its integration branch moved: compare them again.',
    );
  }

  const { root } = branch;
  const isHidden = await hiddenIn(rules, hidden);

  return withScratchObjects(
    root,
    async () => {
      const merge = (await hasMergeProgram(root))
        ? undefined
        : await simulateUpdate(branch, (await mergedOf(branch))?.update);
      if (merge === undefined || 'failed' in merge) {
        throw branchUpdateError('BRANCH_UPDATE_BLOCKED', 'The merge cannot be simulated.', {
          reason: 'merge-not-simulated',
        });
      }

      const { tree } = merge;
      const compare = ['-z', '--name-status'];
      const paired = await pathsPairedWithHidden(root, diffTreeOf(tree, head, compare), isHidden);

      return {
        head,
        tip,
        files: await inBatches(paths, PATCH_CONCURRENCY, async (path) =>
          isHidden(path) || paired.has(path)
            ? { path, state: 'missing' as const }
            : readFilePatch(path, full, (options) =>
                readWithWholeConflicts(async (context) => {
                  const command = [...diffTreeOf(tree, head, ['-p', '-U3', ...context]), '--'];
                  const output = await readGit(
                    root,
                    [...command, ...pathspecsOf(path, undefined)],
                    options,
                  );

                  return filePatchOf(output, path, undefined);
                }),
              ),
        ),
      };
    },
    COMPARING,
  );
}

async function comparedBranch(
  engine: SpecFlowEngine,
  ref: BranchRef,
  merged: MergedFacts,
): Promise<{ readonly branch: ComparedBranch; readonly rules: readonly HidingRules[] }> {
  const target = await resolveBranchUpdateTarget(engine, ref);
  const { root } = target;
  if ('missing' in target.integration) {
    throw branchUpdateError('BRANCH_UPDATE_BLOCKED', 'No integration branch is set.', {
      blocker: target.integration.missing,
    });
  }

  // While a rebase stops, HEAD is on commits of the integration branch, and nothing would be missing.
  const [name, { branch, commit }] = await Promise.all([
    currentBranchOf(target),
    resolveIntegrationBranch(root, target.integration, target.policy),
  ]);
  const head =
    name === undefined || target.named
      ? await headOf(target)
      : await resolveCommit(root, `refs/heads/${name}`);
  if (head === undefined || commit === undefined) {
    throw branchUpdateError(
      'BRANCH_UPDATE_BLOCKED',
      target.named
        ? `There is no branch ${branch}.`
        : `There is no branch ${branch}, or the checkout has no commit.`,
    );
  }

  return {
    branch: {
      root,
      head,
      integration: { branch, commit },
      merged,
      recordDirectories: recordDirectoriesOf(target),
      archived: target.occupants.some(
        (entry) => entry.specId === ref && entry.formerDirectory !== undefined,
      ),
    },
    rules: hidingRulesOf(target),
  };
}

/**
 * {@link compareBranch}, once for the same commits and facts, also for several clients at a time: the
 * work goes on while one of them waits for it.
 */
export async function compareOnce(branch: ComparedBranch): Promise<Compared> {
  const { root, merged, ...facts } = branch;
  const start = () =>
    new SharedRead(() =>
      askGitOnce(() => withScratchObjects(root, () => compareBranch(branch), COMPARING)),
    );
  const [repository, settings, heads] = await Promise.all([
    fixedRepositoryIdentity(root),
    mergeInputsOf(root),
    // Read before the work: a commit that arrives meanwhile makes another key and never this answer old.
    merged === 'unknown' ? [] : Promise.all(merged.map((change) => hasHead(root, change))),
  ]);
  if (repository === undefined) {
    return start().result();
  }

  // A result has only ids of commits both branches have, so nothing in it can go missing.
  const key = JSON.stringify([repository, gitExecutableIdentity(), settings, merged, heads, facts]);
  let known = kept.get(key);
  if (known === undefined || known.work.isAbandoned || known.until <= Date.now()) {
    const added: Kept = { work: start(), until: Infinity };
    known = added;
    const forget = () => kept.get(key) === added && kept.delete(key);
    added.work.settled.then((result) => {
      if (hasFailed(result)) {
        added.until = Date.now() + KEPT_FAILURE_MS;
      }
    }, forget);
  }

  kept.delete(key);
  kept.set(key, known);
  if (kept.size > KEPT_MAX) {
    kept.delete(kept.keys().next().value!);
  }

  return known.work.result();
}

const hasFailed = ({ conflicts, integration }: Compared): boolean =>
  ('reason' in conflicts && conflicts.reason === 'failed') ||
  ('reason' in integration && integration.reason === 'failed');

/** Compares two commits. Makes objects: run it in `withScratchObjects` with {@link COMPARING}. */
export async function compareBranch(branch: ComparedBranch): Promise<Compared> {
  const { root, head, integration } = branch;
  const tip = integration.commit;
  const base = await mergeBase(root, head, tip);
  const commits = await countCommits(branch);
  const unknown = (reason: 'failed' | 'merge-program' | 'git-too-old') => ({
    state: 'unknown' as const,
    reason,
  });
  if (base === undefined) {
    return { commits, conflicts: unknown('failed'), integration: unknown('failed') };
  }

  // The tip is in the branch: a merge would bring nothing into it, and all that differs is its own.
  if (base === tip) {
    const isRecord = isRecordIn(branch);
    const paths = (await changedPaths(root, tip, head)).filter((path) => !isRecord(path));

    return { commits, conflicts: { state: 'none' }, integration: integrationOf(tip, paths) };
  }

  // A read starts no program of the repository, and without it the result would be another one.
  if (await hasMergeProgram(root)) {
    return {
      commits,
      conflicts: base === head ? { state: 'none' } : unknown('merge-program'),
      integration: unknown('merge-program'),
    };
  }

  let conflicts: PredictedConflicts = unknown('failed');
  try {
    const merged = await mergedOf(branch);
    const update = merged?.update;
    const merge = await simulateUpdate(branch, update);
    conflicts = conflictsOf(merge);

    return (await canApplyAgain(root, tip))
      ? { commits, conflicts, ...(await readIntegration(branch, base, merged, { update, merge })) }
      : { commits, conflicts, integration: unknown('git-too-old') };
  } catch (error) {
    if (error instanceof GitCapabilityError) {
      return { commits, conflicts, integration: unknown('failed') };
    }

    throw error;
  }
}

/** The commits only the branch has in its history, and which merged change request brought them. */
async function countCommits(branch: ComparedBranch): Promise<BranchHistoryCounts> {
  const { root, head, integration } = branch;
  const count = async (from: string, ...without: readonly string[]) =>
    Number(
      (
        await readFixed(
          root,
          ['rev-list', '--count', from, ...without.map((commit) => `^${commit}`)],
          [from, ...without],
          without,
        )
      ).trim(),
    );
  const total = await count(head, integration.commit);
  const merged: { reference: string; count: number }[] = [];
  const counted = [integration.commit];
  for (const change of total === 0 ? [] : await mergesIn(root, integration, knownOf(branch))) {
    const last = await sharedPart(root, head, change);
    if (last !== undefined) {
      const brought = await count(last, ...counted);
      counted.push(last);
      if (brought > 0) {
        merged.push({ reference: change.reference, count: brought });
      }
    }
  }

  return { total, merged, rest: total - merged.reduce((sum, { count: own }) => sum + own, 0) };
}

/** Whether `tip` has the content of the branch, which does not have all of `tip`. */
async function readIntegration(
  branch: ComparedBranch,
  base: string,
  merged: MergedChanges | undefined,
  ran: { readonly update: MergedUpdate | undefined; readonly merge: Simulated },
): Promise<Pick<Compared, 'integration' | 'changedLater'>> {
  const { root, head, integration } = branch;
  const tip = integration.commit;
  const isRecord = isRecordIn(branch);
  const reason =
    branch.merged === 'unknown'
      ? ('host-unread' as const)
      : (await isWithoutHead(root, head, integration, branch.merged))
        ? ('merged-commits-missing' as const)
        : merged?.unsure === true
          ? ('history-rewritten' as const)
          : undefined;
  // What the merged work hides is known only when all of it is. Without that Git's own merge has to do.
  const update =
    reason === undefined && merged !== undefined
      ? merged.update
      : await updateOf(root, isRecord, base, await treeOf(root, tip));
  const merge = update === ran.update ? ran.merge : await simulateUpdate(branch, update);
  if ('failed' in merge || (!merge.isClean && merge.conflicts.length === 0)) {
    return { integration: { state: 'unknown', reason: 'failed' } };
  }

  const changedBy = async ({ tree, conflicts }: SimulatedMerge) =>
    [...conflicts, ...(await changedPaths(root, tip, tree))].filter((path) => !isRecord(path));
  let changed = await changedBy(merge);
  if (changed.length === 0) {
    // A merge that keeps the lines of both sides changes nothing either where work is missing.
    const byLines = await mergeByLines(root, await sidesOf(branch, update), {
      base: update.base,
      settings: settingsOf(branch),
    });
    if (byLines === undefined || 'failed' in byLines) {
      return {
        integration: { state: 'unknown', reason: byLines ? 'failed' : 'merge-program' },
      };
    }

    changed = await changedBy(byLines);
  }

  // An update that knows some of the merges can stop where Git's own merge does not.
  const stops = 'conflicts' in ran.merge && ran.merge.conflicts.some((path) => !isRecord(path));
  if (reason !== undefined && (changed.length > 0 || stops)) {
    return { integration: { state: 'unknown', reason } };
  }

  // Of the merges the branch has learned of, a merge shows nothing any more.
  const works = await readWorks(branch, merged);
  const gone = works.filter(({ fate }) => fate.gone.size > 0);
  if (changed.length === 0 && gone.length === 0 && (await hasUnnamedWork(branch, works))) {
    return { integration: { state: 'unknown', reason: reason ?? 'merged-without-request' } };
  }

  const takenBack = {
    references: gone.flatMap(({ change }) => change.reference || []),
    base: gone[0]?.start ?? base,
    paths: gone.flatMap(({ fate }) => [...fate.gone]),
  };
  const changedLater = works.flatMap(({ change: { reference }, fate }) =>
    fate.changed.size === 0
      ? []
      : [{ ...(reference === '' ? {} : { reference }), files: fate.changed.size }],
  );

  return {
    integration: integrationOf(update.base, changed, gone.length > 0 ? takenBack : undefined),
    ...(changedLater.length > 0 ? { changedLater } : {}),
  };
}

/** A merge of the branch, and what became of its work. */
interface Work {
  readonly change: MergedChange;
  readonly start: string;
  readonly fate: WorkFate;
}

/** The merges that brought work of this branch to `tip`, oldest first. */
async function readWorks(
  branch: ComparedBranch,
  merged: MergedChanges | undefined,
): Promise<readonly Work[]> {
  const { root, head, integration } = branch;
  const tip = integration.commit;
  // Found by their content when a rebase replaced the commits.
  const learning = new Set(merged?.changes.map(({ mergeCommit }) => mergeCommit));
  const works: Work[] = [];
  const all = [...knownOf(branch), ...(await mergesByGit(branch))];
  for (const change of await mergesIn(root, integration, all)) {
    const { headCommit: last, mergeCommit } = change;
    const before = await resolveCommit(root, `${mergeCommit}^`);
    const isOwn =
      // Else it is of an older branch of the same name.
      learning.has(mergeCommit) || (await sharedPart(root, head, change)) !== undefined;
    const start =
      before !== undefined && isOwn && (await hasHead(root, change))
        ? await mergeBase(root, before, last)
        : undefined;
    if (start !== undefined) {
      const landed = (await mergeOf(root, mergeCommit, tip)) ?? mergeCommit;
      // Without an update in between, the later one starts where the earlier one did.
      const previous = await newestIn(root, works, last);
      const work = { start, last, previous, landed };
      const fate = await readWorkFate(root, { head, tip }, work, isRecordIn(branch));
      works.push({ change, start, fate });
    }
  }

  return works;
}

/** The last commit of the newest of `works` that `last` has. */
async function newestIn(
  root: string,
  works: readonly Work[],
  last: string,
): Promise<string | undefined> {
  for (const { change } of works.toReversed()) {
    if (await isAncestor(root, change.headCommit, last)) {
      return change.headCommit;
    }
  }

  return undefined;
}

/**
 * The merges of the branch that only Git knows: of its own line of commits the ones `tip` has, but not
 * on its own line. A merge commit brought them, and no name of it is known.
 */
async function mergesByGit(branch: ComparedBranch): Promise<readonly MergedChange[]> {
  const { root, head, integration } = branch;
  const known = new Set(knownOf(branch).map(({ mergeCommit }) => mergeCommit));
  const found: MergedChange[] = [];
  let before: string | undefined = integration.commit;
  while (before !== undefined) {
    const shared = await lastSharedOf(root, head, before);
    const merge = shared && (await mergeOf(root, shared, before));
    if (merge === undefined) {
      break;
    }

    if (!known.has(merge)) {
      found.push({
        reference: '',
        headCommit: shared!,
        mergeCommit: merge,
        base: integration.branch,
      });
    }

    before = await resolveCommit(root, `${merge}^`);
  }

  return found;
}

/** The newest commit on the own line of `head` that `other` has. */
async function lastSharedOf(
  root: string,
  head: string,
  other: string,
): Promise<string | undefined> {
  const own = await commitsOf(root, ['--first-parent', head, `^${other}`]);

  return own.length === 0 ? head : resolveCommit(root, `${own.at(-1)!}^`);
}

/**
 * Whether the branch has work of its own that `tip` does not have, in files that no known merge brought.
 * When a merge brings nothing for it, `tip` had that work and the branch learned of it, so it can have
 * been taken back since. Where the branch still stands on the commit it started from, the merge itself
 * is proof.
 */
async function hasUnnamedWork(branch: ComparedBranch, works: readonly Work[]): Promise<boolean> {
  const { root, head, integration } = branch;
  const tip = integration.commit;
  const isRecord = isRecordIn(branch);
  const open = (await changedPaths(root, head, tip)).filter((path) => !isRecord(path));
  if (open.length === 0) {
    return false;
  }

  const lasts = new Set(works.map(({ change }) => change.headCommit));
  const ranges = [{ from: tip, to: head }];
  for (const { change } of works) {
    if (await isAncestor(root, change.headCommit, tip)) {
      ranges.push({ from: `${change.mergeCommit}^`, to: change.headCommit });
    }
  }

  const partly: typeof ranges = [];
  const starts = new Set<string>();
  for (const range of ranges) {
    const { from, to } = range;
    const boundary = (await commitsOf(root, ['--boundary', to, `^${from}`]))
      .filter((line) => line.startsWith('-'))
      .map((line) => line.slice(1));
    const [only] = boundary;
    const isWhole =
      boundary.length === 0 ||
      (boundary.length === 1 &&
        (lasts.has(only!) || (await mergeOf(root, only!, tip)) === undefined));
    if (!isWhole) {
      partly.push(range);
      boundary.forEach((commit) => starts.add(commit));
    }
  }

  if (partly.length === 0) {
    return false;
  }

  const since = (await gitRead(root, ['merge-base', '--octopus', ...starts])).trim();
  const known = new Set(works.flatMap(({ fate }) => [...fate.names]));

  return hasOwnWorkMissing(root, { head, tip, since }, partly, new Set(open), known);
}

/**
 * What the host says was merged, as an update that follows the integration branch takes it into
 * account. Whether work was taken back is decided in `work-fate.ts`, not by the question of Update
 * branch.
 */
const mergedOf = (branch: ComparedBranch): Promise<MergedChanges | undefined> =>
  readMergedChanges(branch.root, {
    head: branch.head,
    integration: branch.integration,
    merged: knownOf(branch),
    isRecord: isRecordIn(branch),
    asksTakenBack: false,
  });

/**
 * The merge that brought `commit` to `tip`: the oldest commit of its first parents that has it.
 * `undefined`: `tip` does not have it, or was itself at `commit`.
 */
export async function mergeOf(
  root: string,
  commit: string,
  tip: string,
): Promise<string | undefined> {
  if (!(await isAncestor(root, commit, tip))) {
    return undefined;
  }

  const [own, descendants] = await Promise.all([
    commitsOf(root, ['--topo-order', '--first-parent', tip, `^${commit}`]),
    commitsOf(root, ['--topo-order', '--ancestry-path', tip, `^${commit}`]),
  ]);
  const has = new Set(descendants);
  const oldest = own.findLast((candidate) => has.has(candidate));
  const before = oldest && (await resolveCommit(root, `${oldest}^`));

  return before === undefined || (await isAncestor(root, commit, before)) ? undefined : oldest;
}

const commitsOf = async (root: string, args: readonly string[]): Promise<readonly string[]> =>
  (await gitRead(root, ['rev-list', ...args], { maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES }))
    .split('\n')
    .filter(Boolean);

/** Merges `update` into the branch as Update branch does; `undefined`: the integration branch as it is. */
const simulateUpdate = async (
  branch: ComparedBranch,
  update: MergedUpdate | undefined,
): Promise<Simulated> =>
  mergeWithoutCheckout(branch.root, await sidesOf(branch, update), settingsOf(branch));

async function sidesOf(
  { root, head, integration }: ComparedBranch,
  update: MergedUpdate | undefined,
): Promise<{ readonly ours: string; readonly theirs: string }> {
  const side = update && (await sideOfUpdate(root, integration.commit, update));

  return {
    ours: head,
    theirs: side === undefined ? integration.commit : await commitOf(root, side),
  };
}

const settingsOf = ({ archived }: ComparedBranch): readonly string[] =>
  archived ? KEEP_ADDED_FILES_IN_PLACE : [];

/** Merges `theirs` into `ours` as in a clean checkout of `ours`; `settings` are options of `git`. */
export async function mergeWithoutCheckout(
  root: string,
  sides: { readonly ours: string; readonly theirs: string },
  settings: readonly string[] = [],
): ReturnType<typeof simulateMerge> {
  // Not the attributes files of the checkout, where somebody can be changing them.
  const attributes = (await supportsAttrSource(root)) ? [`--attr-source=${sides.ours}`] : [];

  return simulateMerge(root, sides, {
    settings: [...attributes, ...settings],
    timeoutMs: SIMULATION_TIMEOUT_MS,
  });
}

type Simulated = Awaited<ReturnType<typeof simulateMerge>>;

const NOBODY = {
  GIT_AUTHOR_NAME: 'SpecFlow',
  GIT_AUTHOR_EMAIL: ENGINE_EMAIL,
  GIT_AUTHOR_DATE: '@0 +0000',
  GIT_COMMITTER_NAME: 'SpecFlow',
  GIT_COMMITTER_EMAIL: ENGINE_EMAIL,
  GIT_COMMITTER_DATE: '@0 +0000',
} as const;

async function commitOf(root: string, { tree, parents }: MergedSide): Promise<string> {
  const written = await executeGit(
    root,
    ['commit-tree', tree, ...parents.flatMap((parent) => ['-p', parent]), '-F', '-'],
    { env: NOBODY, stdin: '', makesObjects: true },
  );
  if (written.exitCode !== 0) {
    throw new GitCapabilityError('GIT_OPERATION_FAILED', 'git commit-tree failed.');
  }

  return written.stdout.trim();
}

function conflictsOf(merge: Simulated): PredictedConflicts {
  if ('failed' in merge) {
    const isOld = merge.failed.exitCode === UNKNOWN_OPTION;

    return { state: 'unknown', reason: isOld ? 'git-too-old' : 'failed' };
  }

  if (merge.isClean) {
    return { state: 'none' };
  }

  return merge.conflicts.length === 0
    ? { state: 'unknown', reason: 'failed' }
    : { state: 'exact', ...listOf(merge.conflicts) };
}

function integrationOf(
  base: string,
  changed: readonly string[],
  takenBack?: {
    readonly references: string[];
    readonly base: string;
    readonly paths: readonly string[];
  },
): BranchIntegration {
  const list = listOf([...changed, ...(takenBack?.paths ?? [])]);

  return list.total === 0
    ? { state: 'integrated' }
    : {
        state: 'changes',
        base,
        ...list,
        ...(takenBack !== undefined
          ? {
              takenBack: {
                references: takenBack.references,
                base: takenBack.base,
                ...listOf(takenBack.paths),
              },
            }
          : {}),
      };
}

function listOf(paths: readonly string[]): ComparedPaths {
  const all = [...new Set(paths)].sort();

  return { paths: all.slice(0, COMPARED_PATHS_MAX), total: all.length };
}

const knownOf = ({ merged }: ComparedBranch): readonly MergedChange[] =>
  merged === 'unknown' ? [] : merged;

const isRecordIn =
  ({ recordDirectories }: ComparedBranch) =>
  (path: string): boolean =>
    recordDirectories.some((directory) => path.startsWith(`${directory}/`));

/**
 * What a merge depends on apart from its commits: the settings as Git gives them
 * (`merge.<name>.<setting>` and its value), and the attributes files outside the commits.
 */
async function mergeInputsOf(root: string): Promise<readonly (string | undefined)[]> {
  const [settings, own, ofUser] = await Promise.all([
    mergeSettings(root),
    gitRead(root, ['rev-parse', '--git-path', 'info/attributes']),
    executeGit(root, ['config', '--type=path', '--get', 'core.attributesFile']),
  ]);
  const shared = process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config');
  const files = [
    resolve(root, own.trim()),
    ofUser.exitCode === 0 ? resolve(root, ofUser.stdout.trim()) : join(shared, 'git', 'attributes'),
  ];

  return [settings, ...(await Promise.all(files.map(readIfThere)))];
}

/** `undefined`: there is none, or nobody can read it, Git included. */
const readIfThere = (path: string): Promise<string | undefined> =>
  readFile(path, 'utf8').catch(() => undefined);
