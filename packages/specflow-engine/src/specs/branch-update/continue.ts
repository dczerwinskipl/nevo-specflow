/**
 * Continue (#264): claims the update, stages exactly what the owner reviewed and concludes the merge.
 */
import type { SpecFlowEngine } from '../../application';
import { readUnchangedFiles } from '../../workflow/checkout-git/worktree-changes/git';
import { ownExecutorIdentity } from '../durable';
import {
  gitOperationState,
  readIndexEntries,
  STAGE_TIMEOUT_MS,
  stageExactly,
  treeChanges,
  unmergedPaths,
  writeIndexTree,
} from './git';
import {
  BranchUpdateMovedError,
  readConflictSet,
  transitionBranchUpdateJournal,
} from './journal-store';
import { BRANCH_UPDATE_MAX_INCLUDED, branchUpdateError } from './model';
import {
  assertNoTurn,
  nowIso,
  runConcludeStep,
  settleFromEvidence,
  type BranchUpdateHooks,
} from './steps';
import { type BranchUpdateOperationView, inProcess, openJournal, viewOf } from './operation-view';
import {
  assess,
  reviewedAsItIs,
  workingDigest,
  type ContinueReadiness,
  type ReviewedContent,
  type ReviewedFile,
} from './readiness';
import { findOtherEntry, readStagedEntries } from './staged-entry';

/**
 * Inside the commit-initiated publication: what is staged is what the owner reviewed. The index
 * is still the tree written after staging, the tree differs from the merge's own index only in the
 * staged paths (a path staged in an IDE while the Engine staged would otherwise ride along), and
 * every staged path has the mode and the object the owner confirmed, and so has its working file, with
 * the bytes they were shown (a resolver Turn admitted, or an autosave, between the check and the staging
 * would otherwise be committed unreviewed).
 */
async function assertStagedAsReviewed(
  root: string,
  tree: string,
  mergedIndexTree: string,
  paths: readonly string[],
  reviewed: ReadonlyMap<string, ReviewedContent>,
): Promise<void> {
  const allowed = new Set(paths);
  const unexpected = (await treeChanges(root, mergedIndexTree, tree)).filter(
    (path) => !allowed.has(path),
  );
  if (unexpected.length > 0) {
    throw blockedContinue(
      'index-changed',
      `${String(unexpected.length)} files outside the conflicts were staged while the merge commit was prepared: include them, or unstage them.`,
      unexpected,
    );
  }

  const confirmed = (path: string) => reviewed.get(path)?.entry;
  const other = findOtherEntry(paths, await readIndexEntries(root, paths), confirmed);
  if (other !== undefined) {
    throw blockedContinue(
      'review-stale',
      'Git would commit something else than you reviewed: review it again. If nothing changed, Git may ' +
        'be told to overlook changes of the file (git update-index --no-assume-unchanged ends that).',
      [other],
    );
  }

  const present = paths.filter((path) => !reviewed.get(path)!.takenOut);
  const now = await readStagedEntries(root, present);
  if (now === undefined) {
    throw unstageable();
  }

  let changed = findOtherEntry(present, now, confirmed);
  for (const path of changed === undefined ? present : []) {
    if ((await workingDigest(root, path)) !== reviewed.get(path)!.digest) {
      changed = path;
      break;
    }
  }

  if (changed !== undefined) {
    throw blockedContinue(
      'review-stale',
      'The files changed while they were staged: review them again.',
      [changed],
    );
  }

  if ((await writeIndexTree(root)) !== tree) {
    throw blockedContinue(
      'review-stale',
      'The index changed while the merge commit was prepared: review it again.',
    );
  }
}

export interface ContinueRequest {
  readonly specId: string;
  readonly operationId: string;
  /** Changed paths outside the conflict set the owner includes in the merge commit (ADR 0038 D6). */
  readonly include?: readonly string[];
  /**
   * Conflicts without markers (binary, delete/modify, rename, or a text file Git left unmerged) the
   * owner keeps as Git left them in the working tree (a conflict whose resolution is staged needs none). Recorded in the merge commit.
   */
  readonly acceptedAsIs?: readonly string[];
  /** The owner's confirmation that the resolution is correct: the reviewed state's fingerprint. */
  readonly reviewFingerprint: string;
  /** What the owner was shown of every file of the review, once each. */
  readonly reviewed: readonly ReviewedFile[];
  /** The files whose content the host may not show the owner; absent: none. */
  readonly cannotShow?: (path: string) => boolean;
}

/**
 * The files of which `reviewed` does not say what the commit would take: another content, one left out,
 * named twice or not of the review, and `not-shown` for one that could be shown. The fingerprint does
 * not tell this: a client can read it for content it never showed. Of a file that cannot be shown a
 * digest is refused whatever it is, so nobody can test one here. `unchanged` stands for the content of
 * a file that is as in the last commit: the list of the uncommitted files does not name it.
 */
async function notReviewed(
  root: string,
  readiness: ContinueReadiness,
  { reviewed, cannotShow = () => false }: Pick<ContinueRequest, 'reviewed' | 'cannotShow'>,
): Promise<readonly string[]> {
  const unchanged = reviewed.some(({ shown }) => shown === 'unchanged')
    ? await readUnchangedFiles(root)
    : new Set<string>();
  const awaited = new Map(
    reviewedAsItIs(readiness).map(({ path, shown }) => [
      path,
      shown !== 'absent' && cannotShow(path) ? 'not-shown' : shown,
    ]),
  );
  const wrong = new Set<string>();
  for (const { path, shown } of reviewed) {
    const held = awaited.get(path);
    const isUnchanged = shown === 'unchanged' && held !== 'not-shown' && unchanged.has(path);
    if (held === undefined || (held !== shown && !isUnchanged)) {
      wrong.add(path);
    }

    // Found again, it is named twice; one that is left at the end was left out.
    awaited.delete(path);
  }

  return [...new Set([...wrong, ...awaited.keys()])].sort();
}

/**
 * Concludes the merge on the owner's Continue (ADR 0038 D6): checks the readiness, refuses with a
 * reason (`turn-running`, `markers-remaining`, `choice-required`, `outside-changes`,
 * `index-changed`, `staging-failed`, `unmerged-remaining`, `review-stale`), claims the update exclusively
 * (`staging`) before it stages anything, stages exactly the pinned conflict set and the included
 * paths, and commits.
 */
export async function continueBranchUpdate(
  engine: SpecFlowEngine,
  request: ContinueRequest,
  hooks: BranchUpdateHooks = {},
): Promise<BranchUpdateOperationView> {
  const include = [...new Set(request.include ?? [])];
  const acceptedAsIs = [...new Set(request.acceptedAsIs ?? [])];
  if (include.length > BRANCH_UPDATE_MAX_INCLUDED) {
    throw branchUpdateError('BRANCH_UPDATE_INVALID', 'Too many included paths.');
  }

  const journal = await openJournal(engine, request.specId, request.operationId);
  if (journal.stage !== 'conflicts') {
    throw branchUpdateError(
      journal.stage === 'recovery-required'
        ? 'BRANCH_UPDATE_RECOVERY_REQUIRED'
        : 'BRANCH_UPDATE_STATE_INVALID',
      `The branch update is ${journal.stage}, not waiting for its conflicts.`,
      { stage: journal.stage },
    );
  }

  return inProcess(journal.operationId, async () => {
    // Reconcile first: a merge committed or aborted with plain Git is not continued.
    const reconciled = await settleFromEvidence(engine, journal);
    if (reconciled.stage !== 'conflicts') {
      return viewOf(engine, reconciled);
    }

    await assertNoTurn(engine, journal.plan.workspaceId, 'BRANCH_UPDATE_CONTINUE_BLOCKED');
    if ((await gitOperationState(journal.plan.root)).indexLocked) {
      throw blockedContinue(
        'index-locked',
        'Git holds the index lock of this checkout: retry when it is released.',
      );
    }

    const { readiness, reviewed, kept, isUnstageable } = await assess(engine, journal, {
      include,
      acceptedAsIs,
    });
    if (readiness.invalidInclude.length > 0) {
      throw branchUpdateError(
        'BRANCH_UPDATE_INVALID',
        'Only changed paths outside the conflicts can be included.',
        { paths: readiness.invalidInclude },
      );
    }

    if (readiness.invalidAccept.length > 0) {
      throw branchUpdateError(
        'BRANCH_UPDATE_INVALID',
        'Only conflicts without markers that Git left unresolved can be kept as they are.',
        { paths: readiness.invalidAccept },
      );
    }

    if (readiness.markersRemaining.length > 0) {
      throw blockedContinue(
        'markers-remaining',
        `${String(readiness.markersRemaining.length)} files still contain conflict markers.`,
        readiness.markersRemaining,
      );
    }

    if (readiness.choiceRequired.length > 0) {
      throw blockedContinue(
        'choice-required',
        `${String(readiness.choiceRequired.length)} conflicts have no markers to show them resolved: ` +
          'stage the version to keep, or keep the one Git left.',
        readiness.choiceRequired,
      );
    }

    const staged = readiness.outsideChanges.filter((entry) => entry.change === 'staged');
    const changed = readiness.outsideChanges.filter((entry) => entry.change !== 'staged');
    if (changed.length > 0) {
      throw blockedContinue(
        'outside-changes',
        `${String(changed.length)} files changed outside the conflicts: include them in the merge commit, or undo them.`,
        changed.map((entry) => entry.path),
      );
    }

    if (staged.length > 0) {
      throw blockedContinue(
        'index-changed',
        `${String(staged.length)} files outside the conflicts were staged since the merge: include them, or unstage them.`,
        staged.map((entry) => entry.path),
      );
    }

    if (isUnstageable) {
      throw unstageable();
    }

    const unseen = await notReviewed(journal.plan.root, readiness, request);
    if (unseen.length > 0) {
      throw blockedContinue(
        'review-stale',
        `${String(unseen.length)} files are not what you were shown: review them again.`,
        unseen,
      );
    }

    if (readiness.reviewFingerprint !== request.reviewFingerprint) {
      throw blockedContinue(
        'review-stale',
        'The files or the included paths changed since you reviewed them: review them again.',
      );
    }

    const conflicts = await readConflictSet(engine.context, journal);
    // The exclusive claim first, under the lock that admits a Turn: from here no resolver Turn is
    // admitted and another process sees the update busy. Only then is anything staged.
    const claimed = await transitionBranchUpdateJournal(
      engine.context,
      journal.operationId,
      ['conflicts'],
      'staging',
      { executor: await ownExecutorIdentity() },
      nowIso(),
      {
        guard: (current) => current.updatedAt === journal.updatedAt,
        // Recorded before anything is staged: a staged acceptance no longer looks like one.
        payload: { conflicts, kept },
        beforePublish: () =>
          assertNoTurn(engine, journal.plan.workspaceId, 'BRANCH_UPDATE_CONTINUE_BLOCKED'),
      },
    ).catch((error: unknown) => {
      if (error instanceof BranchUpdateMovedError) {
        throw blockedContinue(
          'review-stale',
          'The branch update changed meanwhile: review it again.',
        );
      }

      throw error;
    });

    // A refusal while staging hands the update back to the owner, who reviews it again.
    const refuse = async (error: unknown): Promise<never> => {
      await transitionBranchUpdateJournal(
        engine.context,
        journal.operationId,
        ['staging'],
        'conflicts',
        { reason: 'staging-refused' },
        nowIso(),
      );

      throw error;
    };

    const staging = [
      ...conflicts.map((entry) => entry.path),
      ...readiness.included.map((entry) => entry.path),
    ];
    await stageExactly(
      journal.plan.root,
      staging.filter((path) => !reviewed.get(path)!.takenOut),
    ).catch(refuse);
    await hooks.afterStaged?.();
    const unmerged = await unmergedPaths(journal.plan.root);
    if (unmerged.length > 0) {
      await refuse(
        blockedContinue(
          'unmerged-remaining',
          `${String(unmerged.length)} paths still have unmerged index entries.`,
          unmerged,
        ),
      );
    }

    const tree = await writeIndexTree(journal.plan.root);
    const committing = await transitionBranchUpdateJournal(
      engine.context,
      journal.operationId,
      ['staging'],
      'commit-initiated',
      { commit: { tree } },
      nowIso(),
      {
        guard: (current) => current.updatedAt === claimed.updatedAt,
        payload: {
          conflicts,
          included: readiness.included.map((entry) => entry.path),
          accepted: readiness.acceptedAsIs,
          kept,
        },
        beforePublish: () =>
          assertStagedAsReviewed(
            journal.plan.root,
            tree,
            journal.mergedIndexTree!,
            staging,
            reviewed,
          ),
      },
    ).catch(refuse);

    return viewOf(engine, await runConcludeStep(engine, committing, hooks));
  });
}

const unstageable = () =>
  blockedContinue(
    'staging-failed',
    'Git could not stage the files of the merge, or not within ' +
      `${String(STAGE_TIMEOUT_MS / 1000)} seconds, so nothing was committed. Run git add on them in the ` +
      'checkout to see why: a clean filter of the Git configuration may fail or hang.',
  );

function blockedContinue(reason: string, message: string, paths?: readonly string[]) {
  return branchUpdateError('BRANCH_UPDATE_CONTINUE_BLOCKED', message, {
    reason,
    ...(paths !== undefined ? { paths } : {}),
  });
}
