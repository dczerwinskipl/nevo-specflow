/**
 * The Git-changing steps of a branch update and the one place that moves its journal from Git
 * evidence (`decideFromEvidence`): after each step, on the owner's recovery and at Runtime start.
 * The journal stage is written before every Git effect; a step's own outcome is never trusted, the
 * evidence read after it decides.
 */
import type { SpecFlowEngine } from '../../application';
import { GitCapabilityError } from '../../git/errors';
import { ownExecutorIdentity } from '../../project/process/executor-identity';
import { KEEP_ADDED_FILES_IN_PLACE } from '../../version-control/git/integration-scratch';
import { disabledIntegrationHooksDirectory } from '../lifecycle/git/scratch-directories';
import { isUnmergedArchive } from '../lifecycle/pending';
import { openVersionControl } from '../../version-control';
import { assertNoForeignExecutionClaim } from '../coordination/resources';
import { SharedResourceError, type ClaimHolder } from '../durable/claims';
import { decideFromEvidence, factsOf } from './evidence';
import {
  gitOperationState,
  indexTreeWithout,
  readConflicts,
  resolveCommit,
  statusEntries,
  readMergeEvidence,
  runMerge,
  runMergeAbort,
  workingFileHash,
} from './git';
import {
  readAcceptedPaths,
  readConflictSet,
  readIncludedPaths,
  readKeptConflicts,
  transitionBranchUpdateJournal,
  type BranchUpdatePayload,
} from './journal-store';
import { branchUpdateMessage } from './message';
import {
  BRANCH_UPDATE_MAX_CONFLICTS,
  branchUpdateError,
  type BranchUpdateJournal,
  type BranchUpdateStage,
  type ConflictEntry,
  type PinnedConflict,
} from './model';

/** Test seams: each runs right after the journal stage it names was written, before Git runs. */
export interface BranchUpdateHooks {
  readonly afterReserved?: () => Promise<void>;
  readonly afterMergeInitiated?: () => Promise<void>;
  /** After `git merge` returned, before its evidence is read. */
  readonly afterMerge?: () => Promise<void>;
  /** Continue: after `staging` was written and the reviewed files were staged. */
  readonly afterStaged?: () => Promise<void>;
  readonly afterCommitInitiated?: () => Promise<void>;
  readonly afterAbortInitiated?: () => Promise<void>;
}

/** Operations this process is running a step of right now (a recovery elsewhere must wait). */
export const runningInProcess = new Set<string>();

export const nowIso = (): string => new Date().toISOString();

/** The agent Turn (or other execution) that holds the checkout, if any. */
export async function turnHolder(
  engine: SpecFlowEngine,
  workspaceId: string,
): Promise<Extract<ClaimHolder, { kind: 'external' }> | undefined> {
  try {
    await assertNoForeignExecutionClaim(engine.context, undefined, [
      'checkout-scoped:' + workspaceId,
    ]);

    return undefined;
  } catch (error) {
    if (
      error instanceof SharedResourceError &&
      error.code === 'RESOURCE_CONFLICT' &&
      error.holder?.kind === 'external'
    ) {
      return error.holder;
    }

    throw error;
  }
}

/** Refuses while an agent Turn holds the checkout (`reason: turn-running`). */
export async function assertNoTurn(
  engine: SpecFlowEngine,
  workspaceId: string,
  code: 'BRANCH_UPDATE_CONTINUE_BLOCKED' | 'BRANCH_UPDATE_ABORT_BLOCKED' | 'BRANCH_UPDATE_BUSY',
): Promise<void> {
  const holder = await turnHolder(engine, workspaceId);
  if (holder !== undefined) {
    throw branchUpdateError(
      code,
      holder.phase === 'unknown'
        ? 'An agent Turn in this checkout ended without a verified outcome: open its Session and use Check outcome first.'
        : 'An agent is still working in this checkout: wait for its Turn to end, or stop it first.',
      { reason: 'turn-running', holder },
    );
  }
}

const pinnedTrees = (journal: BranchUpdateJournal): string[] =>
  [journal.mergedIndexTree, journal.commit?.tree].filter(
    (tree): tree is string => tree !== undefined,
  );

/**
 * The union of the pinned conflict set and the paths Git shows unmerged now (kinds of now win). A
 * path pinned before keeps its pinned file hash; a new one is hashed as it is now.
 */
async function mergeConflictSets(
  root: string,
  pinned: readonly PinnedConflict[],
  current: readonly ConflictEntry[],
): Promise<PinnedConflict[]> {
  const byPath = new Map(pinned.map((entry) => [entry.path, entry]));
  for (const entry of current) {
    const known = byPath.get(entry.path);
    byPath.set(entry.path, {
      ...entry,
      pinned: known !== undefined ? known.pinned : await workingFileHash(root, entry.path),
    });
  }

  return [...byPath.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

async function move(
  engine: SpecFlowEngine,
  journal: BranchUpdateJournal,
  to: BranchUpdateStage,
  patch: Parameters<typeof transitionBranchUpdateJournal>[4],
  options: Parameters<typeof transitionBranchUpdateJournal>[6] = {},
): Promise<BranchUpdateJournal> {
  return transitionBranchUpdateJournal(
    engine.context,
    journal.operationId,
    [journal.stage],
    to,
    patch,
    nowIso(),
    options,
  );
}

/** `merge-initiated`, `git merge`, then the evidence decides. */
export async function runMergeStep(
  engine: SpecFlowEngine,
  reserved: BranchUpdateJournal,
  hooks: BranchUpdateHooks = {},
): Promise<BranchUpdateJournal> {
  const journal = await move(engine, reserved, 'merge-initiated', {
    executor: await ownExecutorIdentity(),
  });
  await hooks.afterMergeInitiated?.();
  // The branch of an archived Specification moved its folder, as in the merge of its Close.
  const archived = await isUnmergedArchive(
    engine,
    await engine.readRegistry(),
    journal.plan.specId,
  );
  const outcome = await runMerge(
    journal.plan.root,
    journal.plan.mergeCommit,
    await disabledIntegrationHooksDirectory(engine),
    archived ? KEEP_ADDED_FILES_IN_PLACE : [],
  );
  await hooks.afterMerge?.();
  // Only a merge Git reported as successful is committed without the owner. A failed one, or one
  // whose status is unknown, waits for the owner even with no unmerged entry left
  // (`rerere.autoupdate` staged a recorded resolution).
  const reported = typeof outcome.exitCode === 'number' && outcome.exitCode !== 0;
  const settled = await settleFromEvidence(
    engine,
    journal,
    hooks,
    reported ? { mergeReported: true } : outcome.exitCode === 0 ? { mergeSucceeded: true } : {},
  );
  if (reported && settled.stage === 'aborted' && settled.outcome === 'not-started') {
    const stderr = outcome.stderr.trim().slice(0, 2000);

    throw branchUpdateError(
      'BRANCH_UPDATE_BLOCKED',
      `Git refused the merge and changed nothing: ${stderr || 'no message'}`,
      { reason: 'merge-refused', stderr },
    );
  }

  return settled;
}

/** Pins the conflict set C and the merged index tree, and waits for the owner. */
async function pinConflicts(
  engine: SpecFlowEngine,
  journal: BranchUpdateJournal,
  reason?: string,
): Promise<BranchUpdateJournal> {
  const root = journal.plan.root;
  const current = await readConflicts(root);
  const conflicts = await mergeConflictSets(
    root,
    await readConflictSet(engine.context, journal),
    current,
  );
  if (conflicts.length > BRANCH_UPDATE_MAX_CONFLICTS) {
    return move(engine, journal, 'recovery-required', {
      reason: 'too-many-conflicts',
      facts: { unmerged: current.length, indexLocked: false },
    });
  }

  // Pinned once, right after the merge: a re-entry (from recovery, or after a refused commit) keeps
  // it, so a change staged since is never absorbed into the baseline Continue compares against.
  const mergedIndexTree =
    journal.mergedIndexTree ??
    (await indexTreeWithout(
      root,
      current.map((entry) => entry.path),
    ));

  return move(
    engine,
    journal,
    'conflicts',
    { mergedIndexTree, ...(reason !== undefined ? { reason } : {}) },
    // What the owner accepted at an interrupted Continue stays recorded (see `journal.kept`).
    { payload: { conflicts, kept: await readKeptConflicts(engine.context, journal) } },
  );
}

/** The message of the merge commit and the Engine's conclusion of the merge. */
export async function runConcludeStep(
  engine: SpecFlowEngine,
  journal: BranchUpdateJournal,
  hooks: BranchUpdateHooks = {},
): Promise<BranchUpdateJournal> {
  const conflicts = await readConflictSet(engine.context, journal);
  const included = await readIncludedPaths(engine.context, journal);
  const accepted = await readAcceptedPaths(engine.context, journal);
  const message = branchUpdateMessage({
    plan: journal.plan,
    conflicts: conflicts.length,
    resolvers: journal.resolvers,
    included: included.length,
    // Each with its kind: an accepted deletion is not a version kept.
    accepted: accepted.map((path) => ({
      path,
      kind: conflicts.find((entry) => entry.path === path)?.kind ?? 'content',
    })),
  });
  await hooks.afterCommitInitiated?.();
  try {
    const result = await openVersionControl(engine).commits.concludeMerge({
      root: journal.plan.root,
      expectedBranch: journal.plan.branch,
      operationId: journal.operationId,
      kind: 'branch-update',
      subject: message.subject,
      body: message.body,
      trailerLines: message.trailers,
      parentHead: journal.plan.head,
      mergeHead: journal.plan.mergeCommit,
      tree: journal.commit!.tree,
    });

    return move(engine, journal, 'completed', { outcome: 'merged', sha: result.sha });
  } catch (error) {
    if (
      error instanceof GitCapabilityError &&
      (error.code === 'COMMIT_BLOCKED' ||
        error.code === 'BRANCH_PROTECTED' ||
        error.code === 'COMMIT_FAILED')
    ) {
      // Somebody else finished the merge first: the update is over, with their commit.
      if (error.reason === 'head-changed' || error.reason === 'merge-head-changed') {
        const { root } = journal.plan;
        const evidence = await readMergeEvidence(root, journal.operationId, pinnedTrees(journal));
        if (decideFromEvidence(journal, evidence).action === 'completed') {
          return settleFromEvidence(engine, journal, hooks, { noRetry: true });
        }
      }

      // Nothing was committed: back to the owner, with the reason.
      const back = await move(
        engine,
        journal,
        'conflicts',
        { reason: kebab(error.reason ?? 'commit-refused') },
        {
          payload: {
            conflicts,
            kept: await readKeptConflicts(engine.context, journal),
          } satisfies BranchUpdatePayload,
        },
      );

      throw branchUpdateError(
        'BRANCH_UPDATE_CONTINUE_BLOCKED',
        `The merge commit was refused before anything was committed: ${error.message}`,
        { reason: 'commit-refused', blockedBy: error.reason ?? error.code, stage: back.stage },
      );
    }

    if (error instanceof GitCapabilityError) {
      return settleFromEvidence(engine, journal, hooks, { noRetry: true });
    }

    throw error;
  }
}

const kebab = (value: string): string =>
  /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/u.test(value) && value.length <= 64 ? value : 'commit-refused';

/** `abort-initiated`, `git merge --abort`, then the evidence decides. */
export async function runAbortStep(
  engine: SpecFlowEngine,
  journal: BranchUpdateJournal,
  hooks: BranchUpdateHooks = {},
): Promise<BranchUpdateJournal> {
  // No agent Turn may hold the checkout when the abort is published: checked under the lock that
  // admits a Turn, as Continue does.
  const started =
    journal.stage === 'abort-initiated'
      ? journal
      : await move(
          engine,
          journal,
          'abort-initiated',
          { executor: await ownExecutorIdentity() },
          {
            guard: (current) => current.updatedAt === journal.updatedAt,
            beforePublish: () =>
              assertNoTurn(engine, journal.plan.workspaceId, 'BRANCH_UPDATE_ABORT_BLOCKED'),
          },
        );
  await hooks.afterAbortInitiated?.();
  const root = started.plan.root;
  const outcome = await runMergeAbort(root, await disabledIntegrationHooksDirectory(engine));
  if (typeof outcome.exitCode === 'number' && outcome.exitCode !== 0) {
    // Git refused and HEAD and MERGE_HEAD are still this update's own: the owner decides.
    const state = await gitOperationState(root);
    if (
      (await resolveCommit(root, 'HEAD')) === started.plan.head &&
      state.mergeHead === started.plan.mergeCommit
    ) {
      const back = await move(engine, started, 'conflicts', { reason: 'abort-refused' });
      const stderr = outcome.stderr.trim().slice(0, 2000);

      throw branchUpdateError(
        'BRANCH_UPDATE_ABORT_BLOCKED',
        `Git refused to abort the merge; HEAD and the merge in progress are as before: ${stderr || 'no message'}`,
        {
          reason: 'abort-refused',
          stderr,
          paths: (await statusEntries(root)).map((entry) => entry.path).slice(0, 200),
          stage: back.stage,
        },
      );
    }
  }

  return settleFromEvidence(engine, started, hooks, { noRetry: true });
}

/**
 * Reads the evidence and moves the journal as {@link decideFromEvidence} says, running the step a
 * decision calls for (pin the conflicts, commit, abort again). `noRetry`: a step that just ran is
 * not run again from its own evidence; the operation needs the owner instead.
 */
export async function settleFromEvidence(
  engine: SpecFlowEngine,
  journal: BranchUpdateJournal,
  hooks: BranchUpdateHooks = {},
  options: {
    readonly noRetry?: boolean;
    /** `git merge` exited non-zero: a merge without unmerged entries still waits for the owner. */
    readonly mergeReported?: boolean;
    /**
     * `git merge` exited zero, just now: the positive evidence of a clean merge. Without it (a
     * recovery after a crash) a merge without unmerged entries is not committed: the owner reviews
     * it, since `rerere.autoupdate` may have staged resolutions of a conflicted one.
     */
    readonly mergeSucceeded?: boolean;
  } = {},
): Promise<BranchUpdateJournal> {
  const evidence = await readMergeEvidence(
    journal.plan.root,
    journal.operationId,
    pinnedTrees(journal),
  );
  const decision = decideFromEvidence(journal, evidence);
  switch (decision.action) {
    case 'stay':
      return journal;
    case 'conflicts':
      return pinConflicts(
        engine,
        journal,
        journal.stage === 'staging' ? 'staging-interrupted' : undefined,
      );
    case 'merged-clean': {
      if (options.mergeSucceeded !== true) {
        return pinConflicts(
          engine,
          journal,
          options.mergeReported === true ? 'merge-reported-conflicts' : 'merge-unconfirmed',
        );
      }

      const tree = await indexTreeWithout(journal.plan.root, []);
      const clean = await move(engine, journal, 'merged-clean', { mergedIndexTree: tree });

      return settleFromEvidence(engine, clean, hooks);
    }

    case 'commit': {
      if (options.noRetry === true && journal.stage === 'commit-initiated') {
        return move(engine, journal, 'recovery-required', {
          reason: 'commit-uncertain',
          facts: factsOf(evidence),
        });
      }

      const committing =
        journal.stage === 'commit-initiated'
          ? journal
          : await move(engine, journal, 'commit-initiated', {
              executor: await ownExecutorIdentity(),
              commit: { tree: journal.mergedIndexTree! },
            });

      return runConcludeStep(engine, committing, hooks);
    }

    case 'abort':
      if (options.noRetry === true) {
        return move(engine, journal, 'recovery-required', {
          reason: 'abort-failed',
          facts: factsOf(evidence),
        });
      }

      return runAbortStep(engine, journal, hooks);
    case 'completed':
      if (decision.merging === true) {
        try {
          await openVersionControl(engine).commits.endMerge(
            journal.plan.root,
            journal.plan.mergeCommit,
          );
        } catch (error) {
          if (!(error instanceof GitCapabilityError)) {
            throw error;
          }

          return move(engine, journal, 'recovery-required', {
            reason: 'merge-not-ended',
            facts: factsOf(evidence),
          });
        }
      }

      return move(engine, journal, 'completed', { outcome: decision.outcome, sha: decision.sha });
    case 'aborted':
      return move(engine, journal, 'aborted', {
        outcome: decision.outcome,
        ...(options.mergeReported === true && decision.outcome === 'not-started'
          ? { reason: 'merge-refused' }
          : {}),
      });
    case 'recovery-required':
      return move(engine, journal, 'recovery-required', {
        reason: decision.reason,
        facts: decision.facts,
      });
  }
}
