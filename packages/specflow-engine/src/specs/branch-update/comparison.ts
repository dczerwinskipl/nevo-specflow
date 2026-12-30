/**
 * What a branch has that its integration branch does not (ADR 0048, decisions 21 and 22). History and
 * content are two answers: the commits are counted, and whether their work is missing is decided by a
 * simulated merge. `unknown` is the answer whenever `integrated` could be wrong.
 */
import type { SpecFlowEngine } from '../../application';
import { askGitOnce } from '../../git/ask-once';
import { runSharedWork } from '../../git/client-read';
import { supportsAttrSource } from '../../git/attr-source';
import { GitCapabilityError } from '../../git/errors';
import { executeGit, PATH_LIST_MAX_OUTPUT_BYTES } from '../../git/process';
import { gitExecutableIdentity } from '../../git/process-shared';
import { withScratchObjects } from '../../git/scratch-objects';
import { ENGINE_EMAIL } from '../../version-control/commits/git-adapter';
import { fixedRepositoryIdentity } from '../../version-control/git/fixed-answers';
import { KEEP_ADDED_FILES_IN_PLACE } from '../../version-control/git/integration-scratch';
import { simulateMerge, UNKNOWN_OPTION } from '../../version-control/git/simulated-merge';
import type { HiddenCommitPaths } from '../../workflow/checkout-git/commit-changes';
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
  currentBranch,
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
  movedSince,
  readLostWork,
  readMergedChanges,
  sharedPart,
  sideOfUpdate,
  SIMULATION_TIMEOUT_MS,
  touchedPaths,
  updateOf,
  type LostWork,
  type MergedChange,
  type MergedChanges,
  type MergedFacts,
  type MergedSide,
  type MergedUpdate,
} from './merged-changes';
import { branchUpdateError } from './model';
import { recordDirectoriesOf, resolveBranchUpdateTarget } from './target';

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

/** Most results kept; the ones not used for longest go first. */
const KEPT_MAX = 50;
const kept = new Map<string, Promise<Compared>>();

/**
 * How the branch of `specId` stands against its integration branch as of the last fetch. `merged`: its
 * merged change requests, as the host process read them. Refuses as the commit list does when there is
 * nothing to compare with. A pure read.
 */
export async function readBranchComparison(
  engine: SpecFlowEngine,
  specId: string,
  merged: MergedFacts,
): Promise<BranchComparison> {
  const branch = await comparedBranch(engine, specId, merged);

  return { head: branch.head, tip: branch.integration.commit, ...(await compareOnce(branch)) };
}

/**
 * The files of the simulated update against the branch, for a client that has read the comparison.
 * `BRANCH_UPDATE_STALE` when one of its two commits is no longer the current one.
 */
export async function readConflictPatches(
  engine: SpecFlowEngine,
  specId: string,
  merged: MergedFacts,
  request: ConflictPatchesRequest,
  hidden: HiddenCommitPaths,
): Promise<ConflictPatches> {
  const { head, tip, paths, full = false } = request;
  if (full && paths.length !== 1) {
    throw branchUpdateError('BRANCH_UPDATE_INVALID', 'Only one file is read in full.');
  }

  const branch = await comparedBranch(engine, specId, merged);
  if (branch.head !== head || branch.integration.commit !== tip) {
    throw branchUpdateError(
      'BRANCH_UPDATE_STALE',
      'The branch or its integration branch moved: compare them again.',
    );
  }

  const { root } = branch;
  const isHidden = await hidden(root);

  return withScratchObjects(root, async () => {
    const merge = (await hasMergeProgram(root))
      ? undefined
      : await simulateUpdate(branch, updateToRun(await mergedInto(branch)));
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
          : readFilePatch(path, full, async (options) => {
              const command = [...diffTreeOf(tree, head, ['-p', '-U3']), '--'];
              const output = await readGit(
                root,
                [...command, ...pathspecsOf(path, undefined)],
                options,
              );

              return filePatchOf(output, path, undefined);
            }),
      ),
    };
  });
}

async function comparedBranch(
  engine: SpecFlowEngine,
  specId: string,
  merged: MergedFacts,
): Promise<ComparedBranch> {
  const target = await resolveBranchUpdateTarget(engine, specId);
  const { root } = target;
  if ('missing' in target.integration) {
    throw branchUpdateError('BRANCH_UPDATE_BLOCKED', 'No integration branch is set.', {
      blocker: target.integration.missing,
    });
  }

  // While a rebase stops, HEAD is on commits of the integration branch, and nothing would be missing.
  const [name, { branch, commit }] = await Promise.all([
    currentBranch(root),
    resolveIntegrationBranch(root, target.integration, target.policy),
  ]);
  const head = await resolveCommit(root, name === undefined ? 'HEAD' : `refs/heads/${name}`);
  if (head === undefined || commit === undefined) {
    throw branchUpdateError(
      'BRANCH_UPDATE_BLOCKED',
      `There is no branch ${branch}, or the checkout has no commit.`,
    );
  }

  return {
    root,
    head,
    integration: { branch, commit },
    merged,
    recordDirectories: recordDirectoriesOf(target),
    archived: target.occupants.some(
      (entry) => entry.specId === specId && entry.formerDirectory !== undefined,
    ),
  };
}

/** {@link compareBranch}, once for the same commits and facts: also for several clients at a time. */
async function compareOnce(branch: ComparedBranch): Promise<Compared> {
  const { root, ...facts } = branch;
  const repository = await fixedRepositoryIdentity(root);
  const compare = () =>
    runSharedWork(() => askGitOnce(() => withScratchObjects(root, () => compareBranch(branch))));
  if (repository === undefined) {
    return compare();
  }

  // A result has only ids of commits both branches have, so nothing in it can go missing.
  const key = JSON.stringify([
    repository,
    gitExecutableIdentity(),
    await mergeSettings(root),
    facts,
  ]);
  const known = kept.get(key);
  kept.delete(key);
  const compared = known ?? compare();
  kept.set(key, compared);
  if (kept.size > KEPT_MAX) {
    kept.delete(kept.keys().next().value!);
  }

  if (known === undefined) {
    const forget = () => kept.get(key) === compared && kept.delete(key);
    // Later another answer is possible: Git may work again, or the missing commits be fetched.
    compared.then(
      async (result) => (isLasting(result) && (await hasAllHeads(branch))) || forget(),
      forget,
    );
  }

  return compared;
}

const isLasting = ({ conflicts, integration }: Compared): boolean =>
  !('reason' in conflicts && conflicts.reason === 'failed') &&
  !('reason' in integration && integration.reason === 'failed');

const hasAllHeads = async ({ root, merged }: ComparedBranch): Promise<boolean> =>
  merged === 'unknown' ||
  (await Promise.all(merged.map((change) => hasHead(root, change)))).every(Boolean);

/** Compares two commits. Makes objects: run it in `withScratchObjects`. */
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

  try {
    const merged = await mergedInto(branch);
    const update = updateToRun(merged);
    const merge = await simulateUpdate(branch, update);

    return {
      commits,
      conflicts: conflictsOf(merge),
      integration: (await canApplyAgain(root, tip))
        ? await readIntegration(branch, base, merged, { update, merge })
        : unknown('git-too-old'),
    };
  } catch (error) {
    if (error instanceof GitCapabilityError) {
      return { commits, conflicts: unknown('failed'), integration: unknown('failed') };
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
): Promise<BranchIntegration> {
  const { root, head, integration } = branch;
  const tip = integration.commit;
  const known = knownOf(branch);
  const isRecord = isRecordIn(branch);
  const reason =
    branch.merged === 'unknown'
      ? ('host-unread' as const)
      : (await isWithoutHead(root, head, integration, known))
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
    return { state: 'unknown', reason: 'failed' };
  }

  const changed = [...merge.conflicts, ...(await changedPaths(root, tip, merge.tree))].filter(
    (path) => !isRecord(path),
  );
  if (reason !== undefined && changed.length > 0) {
    return { state: 'unknown', reason };
  }

  if (
    changed.length === 0 &&
    (await mergesIn(root, integration, known)).length === 0 &&
    !(await isProof(branch))
  ) {
    return { state: 'unknown', reason: reason ?? 'merged-without-request' };
  }

  return integrationOf(update.base, changed, await readTakenBack(branch, merged));
}

/**
 * Whether it is enough that a merge brings nothing, when no change request says what was merged. It is
 * when none of the work was in the merge base already: what `tip` lost of that is not seen. So the branch
 * started on a commit of the integration branch itself and took nothing from it since, or all files it
 * changed are the same there.
 */
async function isProof({ root, head, integration }: ComparedBranch): Promise<boolean> {
  const tip = integration.commit;
  // Of a branch that was merged: as it stood before that merge.
  const own = await mergeOf(root, head, tip);
  if (own === undefined && (await isAncestor(root, head, tip))) {
    return true;
  }

  const before = own === undefined ? tip : (await resolveCommit(root, `${own}^`))!;
  const base = await mergeBase(root, before, head);
  if (base === undefined || (await mergeOf(root, base, before)) !== undefined) {
    return false;
  }

  const listed = await gitRead(root, ['rev-list', '--boundary', head, `^${before}`], {
    maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES,
  });
  const boundary = listed.split('\n').filter((line) => line.startsWith('-'));
  if (boundary.every((line) => line === `-${base}`)) {
    return true;
  }

  const [touched, differs] = await Promise.all([
    touchedPaths(root, before, head),
    changedPaths(root, head, tip),
  ]);

  return !differs.some((path) => touched.has(path));
}

/** Merged work that `tip` no longer has and the branch does. */
async function readTakenBack(
  branch: ComparedBranch,
  merged: MergedChanges | undefined,
): Promise<LostWork | undefined> {
  const { root, head, integration } = branch;
  const commit = integration.commit;
  const learned: MergedChange[] = [];
  for (const change of await mergesIn(root, integration, knownOf(branch))) {
    if (await isAncestor(root, change.mergeCommit, head)) {
      learned.push(change);
    }
  }

  const lost = await readLostWork(root, { head, commit, isRecord: isRecordIn(branch) }, learned);
  const pending = merged?.takenBack;
  const [first] = merged?.changes ?? [];
  if (pending === undefined || first === undefined) {
    return lost;
  }

  const [differs, moved, start] = await Promise.all([
    changedPaths(root, head, commit),
    movedSince(root, merged!.changes, commit),
    mergeBase(root, `${first.mergeCommit}^`, first.headCommit),
  ]);
  // The branch itself can have dropped the work, too.
  const isHere = new Set(differs);
  const paths = pending.paths.filter((path) => isHere.has(path) && !moved.has(path));
  if (paths.length === 0) {
    return lost;
  }

  return {
    // Only Git knows of a merge without a name.
    references: [...(lost?.references ?? []), ...pending.references.filter(Boolean)],
    base: lost?.base ?? start ?? head,
    paths: [...(lost?.paths ?? []), ...paths],
  };
}

/**
 * The merged changes of the branch. Of a branch that `tip` has completely the merge itself is one of
 * them, also when no host knows it: what is reverted after it is not a change for Git any more.
 */
async function mergedInto(branch: ComparedBranch): Promise<MergedChanges | undefined> {
  const { root, head, integration } = branch;
  const known = knownOf(branch);
  const own = await mergeOf(root, head, integration.commit);
  const merged =
    own === undefined || known.some(({ mergeCommit }) => mergeCommit === own)
      ? known
      : [...known, { reference: '', headCommit: head, mergeCommit: own, base: integration.branch }];

  return readMergedChanges(root, { head, integration, merged, isRecord: isRecordIn(branch) });
}

/**
 * The merge that brought `head` to `tip`: the oldest commit of its first parents that has it.
 * `undefined`: `tip` does not have it, or was itself at `head`.
 */
async function mergeOf(root: string, head: string, tip: string): Promise<string | undefined> {
  if (!(await isAncestor(root, head, tip))) {
    return undefined;
  }

  const list = async (option: string) =>
    (
      await gitRead(root, ['rev-list', '--topo-order', option, tip, `^${head}`], {
        maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES,
      })
    )
      .split('\n')
      .filter(Boolean);
  const [own, descendants] = await Promise.all([list('--first-parent'), list('--ancestry-path')]);
  const has = new Set(descendants);
  const oldest = own.findLast((commit) => has.has(commit));
  const before = oldest && (await resolveCommit(root, `${oldest}^`));

  return before === undefined || (await isAncestor(root, head, before)) ? undefined : oldest;
}

/** What Update branch would merge, or for work that was taken back what it offers first. */
const updateToRun = (merged: MergedChanges | undefined): MergedUpdate | undefined =>
  merged?.takenBack?.keep ?? merged?.update;

/** Merges `update` into the branch as Update branch does; `undefined`: the integration branch as it is. */
async function simulateUpdate(
  { root, head, integration, archived }: ComparedBranch,
  update: MergedUpdate | undefined,
): Promise<Simulated> {
  const side = update && (await sideOfUpdate(root, integration.commit, update));
  const theirs = side === undefined ? integration.commit : await commitOf(root, side);
  // Not the attributes files of the checkout, where somebody can be changing them.
  const attributes = (await supportsAttrSource(root)) ? [`--attr-source=${head}`] : [];

  return simulateMerge(
    root,
    { ours: head, theirs },
    {
      settings: [...attributes, ...(archived ? KEEP_ADDED_FILES_IN_PLACE : [])],
      timeoutMs: SIMULATION_TIMEOUT_MS,
    },
  );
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
  takenBack?: LostWork,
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
                references: [...takenBack.references],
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

/** The settings a merge depends on, as Git gives them: `merge.<name>.<setting>` and its value. */
async function mergeSettings(root: string): Promise<string> {
  const listed = await executeGit(root, ['config', '-z', '--get-regexp', '^(merge|diff\\.rename)']);

  return listed.exitCode === 0 ? listed.stdout : '';
}

const hasMergeProgram = async (root: string): Promise<boolean> =>
  (await mergeSettings(root))
    .split('\0')
    .some((setting) => /^merge\..+\.driver(?:\n|$)/u.test(setting));
