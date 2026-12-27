import { findStep } from '@nevo/workflow';

import { GIT_MESSAGE_MAX } from '../../../version-control/commits/git-message';
import { SpecificationBusyError, WorkflowError } from '../../errors';
import { isoNow, loadSubject } from '../../operations/loaded-execution';
import { NO_POST_ACTIONS, type PostActionResult } from '../../operations/post-actions';
import { agentAttemptBindingOf, type OwnerActor, type WorkflowSubject } from '../../state/model';
import { assertNoGitOperation } from '../boundary/git-operation';
import type { AgentAttemptDependencies } from '../dependencies';
import {
  AGENT_COMMITTED_PATHS_CHARACTERS_MAX,
  AGENT_COMMITTED_PATHS_MAX,
  AGENT_DIRTY_PATH_LENGTH_MAX,
  currentPostActionOf,
  isAttemptJournalSettled,
  isAttemptResolved,
  type AgentAttemptJournal,
  type AgentWaitedCommit,
  type AgentPostActionOutcome,
  type AgentPostActionRecord,
} from '../journal/model';

export type { AgentPostActionRunner } from './ports';

/**
 * The paths a commit summary names: sorted, within {@link AGENT_COMMITTED_PATHS_MAX} paths and
 * {@link AGENT_COMMITTED_PATHS_CHARACTERS_MAX} characters; `truncated` when some are left out.
 */
export function committedPathsOf(paths: readonly string[]): {
  readonly paths: readonly string[];
  readonly truncated?: true;
} {
  const sorted = [...new Set(paths)].sort();
  const kept: string[] = [];
  let characters = 0;
  for (const path of sorted) {
    if (
      path === '' ||
      path.length > AGENT_DIRTY_PATH_LENGTH_MAX ||
      kept.length === AGENT_COMMITTED_PATHS_MAX ||
      characters + path.length > AGENT_COMMITTED_PATHS_CHARACTERS_MAX
    ) {
      continue;
    }

    kept.push(path);
    characters += path.length;
  }

  return { paths: kept, ...(kept.length < sorted.length ? { truncated: true as const } : {}) };
}

/**
 * What a run reported, as the journal keeps it. A commit's paths are counted (those the agent
 * declared, `files`, and the rest, which SpecFlow wrote, `documents`) and named, within a bound, so
 * the history can tell what the commit held once the ledger was pruned.
 */
function outcomesOf(
  results: readonly PostActionResult[],
  action: AgentPostActionRecord,
): readonly AgentPostActionOutcome[] {
  const declared = new Set((action.declared ?? []).map((entry) => entry.path));

  return results.slice(0, 20).map((result) => {
    const commit = result.status === 'completed' ? result.commit : undefined;
    const files = commit ? commit.paths.filter((path) => declared.has(path)).length : 0;

    return {
      action: result.action,
      status: result.status,
      ...(result.status === 'failed' ? { code: result.code.slice(0, 100) } : {}),
      ...(result.status === 'failed' && result.gitMessage !== undefined
        ? { gitMessage: result.gitMessage.slice(0, GIT_MESSAGE_MAX) }
        : {}),
      ...(result.status === 'completed' && result.snapshot !== undefined
        ? { snapshot: result.snapshot }
        : {}),
      ...(commit
        ? {
            commit: {
              ...(commit.sha !== undefined ? { sha: commit.sha } : {}),
              documents: commit.paths.length - files,
              files,
              ...committedPathsOf(commit.paths),
            },
          }
        : {}),
    };
  });
}

/**
 * The post-action runs in this process, by attempt: a run reads the journal, runs what is left and
 * records it as one unit, and a second caller (the finalize and a reconcile at once) waits for the
 * running one, then reads the journal afresh, so nothing is run twice. Across processes the
 * operation id of each action is the guard: a post action keeps its own journal under that id.
 */
const inFlight = new Map<string, Promise<unknown>>();

async function singleFlight<T>(attemptId: string, run: () => Promise<T>): Promise<T> {
  for (let running = inFlight.get(attemptId); running; running = inFlight.get(attemptId)) {
    await running.catch(() => undefined);
  }

  const result = run().finally(() => inFlight.delete(attemptId));
  inFlight.set(attemptId, result);

  return result;
}

/**
 * Runs `work` while no post action of the attempts `attemptIds` runs in this process (nor another
 * such section of them): the owner's commit of a failed attempt's work (ADR 0029) and the attempt's
 * Retry commit never interleave their records.
 */
export async function exclusiveOfPostActions<T>(
  attemptIds: readonly string[],
  work: () => Promise<T>,
): Promise<T> {
  const [first, ...rest] = [...new Set(attemptIds)].sort();
  if (first === undefined) {
    return work();
  }

  return singleFlight(first, () => exclusiveOfPostActions(rest, work));
}

/** Which post actions a run takes: those never run, or (an owner's retry) the failed ones too. */
type PostActionSelection = 'pending' | 'pending-and-failed';

function runSelected(
  dependencies: AgentAttemptDependencies,
  attemptId: string,
  selection: PostActionSelection,
): Promise<readonly PostActionResult[]> {
  return singleFlight(attemptId, () => runSelectedNow(dependencies, attemptId, selection));
}

/**
 * Whether the attempt's last Turn is proven ended, so its commit may run: its claim settled by the
 * finalize section, or, for an attempt the owner interrupted (ADR 0036), no claim at all (a Turn
 * whose process never started; the interrupt refuses an unsettled one).
 */
async function isLastTurnSettled(
  dependencies: AgentAttemptDependencies,
  journal: AgentAttemptJournal,
): Promise<boolean> {
  const phase = (await dependencies.finalize.claim(journal.turns.at(-1)!.invocationId))?.phase;

  return phase === 'settled' || (phase === undefined && journal.interruption !== undefined);
}

async function runSelectedNow(
  dependencies: AgentAttemptDependencies,
  attemptId: string,
  selection: PostActionSelection,
): Promise<readonly PostActionResult[]> {
  const results: PostActionResult[] = [];
  const ran = new Set<string>();
  // In order: an action runs only once every one before it is done (a set-aside's or discard's snapshot before its
  // commit, ADR 0037), and each run is recorded before the next one starts.
  for (;;) {
    const journal = await dependencies.journal.read(attemptId);
    // Only after the finalize section settled the claim: a crash inside it left the claim held, and
    // the Runtime's finalize with the native-stop evidence completes the section first.
    if (
      !journal ||
      !isAttemptResolved(journal) ||
      !(await isLastTurnSettled(dependencies, journal))
    ) {
      return results;
    }

    const action = currentPostActionOf(journal);
    if (
      action === undefined ||
      ran.has(action.operationId) ||
      (action.state === 'failed' && selection !== 'pending-and-failed')
    ) {
      await settleIfDone(dependencies, attemptId);

      return results;
    }

    const waited = await dependencies.finalize.postActions.waits?.(journal, action);
    if (waited !== undefined) {
      await recordWait(dependencies, attemptId, action.operationId, waited);
      dependencies.finalize.commitWaits?.(attemptId);

      return results;
    }

    ran.add(action.operationId);
    const reported = await dependencies.finalize.postActions.run(journal, action);
    results.push(...reported);
    const outcomes = outcomesOf(reported, action);
    const settled = await dependencies.workflow.serialize(async () => {
      const current = await dependencies.journal.read(attemptId);
      const recorded = current?.postActions?.find(
        (entry) => entry.operationId === action.operationId,
      );
      if (!current || recorded === undefined || recorded.state === 'done') {
        return true;
      }

      const failed = outcomes.some((outcome) => outcome.status === 'failed');
      const ranAt = isoNow(dependencies.workflow);
      const next: AgentAttemptJournal = {
        ...current,
        postActions: current.postActions!.map((entry) =>
          entry === recorded
            ? {
                ...entry,
                state: failed ? ('failed' as const) : ('done' as const),
                outcomes,
                ranAt,
                runs: (entry.runs ?? 0) + 1,
              }
            : entry,
        ),
      };
      await dependencies.journal.publish(next);
      if (isAttemptJournalSettled(next)) {
        await dependencies.journal.settle(attemptId);

        return true;
      }

      // A failed action stops the run: nothing after it runs.
      return failed;
    });
    if (settled) {
      return results;
    }
  }
}

/** Keeps what the pending action commits, once: a second operation changes nothing of it. */
async function recordWait(
  dependencies: AgentAttemptDependencies,
  attemptId: string,
  operationId: string,
  waited: AgentWaitedCommit,
): Promise<void> {
  await dependencies.workflow.serialize(async () => {
    const current = await dependencies.journal.read(attemptId);
    const recorded = current?.postActions?.find((entry) => entry.operationId === operationId);
    if (!current || recorded?.state !== 'pending' || recorded.waited !== undefined) {
      return;
    }

    await dependencies.journal.publish({
      ...current,
      postActions: current.postActions!.map((entry) =>
        entry === recorded ? { ...entry, waited } : entry,
      ),
    });
  });
}

/** Moves the journal of an attempt with nothing left to run to `settled/`. */
async function settleIfDone(
  dependencies: AgentAttemptDependencies,
  attemptId: string,
): Promise<void> {
  await dependencies.workflow.serialize(async () => {
    const current = await dependencies.journal.read(attemptId);
    if (current && isAttemptJournalSettled(current)) {
      await dependencies.journal.settle(attemptId);
    }
  });
}

/**
 * Run the pending post actions of a finalized attempt, outside any lock section, then record what
 * they did in a short section of its own: `done`, or `failed` (kept, with its outcomes, for a retry;
 * the journal stays active and visible to recovery). Once nothing of an ended attempt is left to
 * run, its journal moves to `settled/`. Nothing to do for an attempt that has not ended, or whose
 * last Turn's claim is not settled yet. What each action reported is returned.
 *
 * Called by the finalize after its section, and by recovery for every ended attempt whose post
 * actions a crash left pending ({@link recoverAgentPostActions}).
 */
export function runAgentPostActions(
  dependencies: AgentAttemptDependencies,
  attemptId: string,
): Promise<readonly PostActionResult[]> {
  return runSelected(dependencies, attemptId, 'pending');
}

/**
 * The owner's retry of a finalized attempt's post actions (Retry commit): runs every one that failed
 * or never ran, with the same operation ids. Recovery never retries a failed action by itself.
 */
export function retryAgentPostActions(
  dependencies: AgentAttemptDependencies,
  attemptId: string,
): Promise<readonly PostActionResult[]> {
  return runSelected(dependencies, attemptId, 'pending-and-failed');
}

export interface AgentAttemptRecovery {
  /** The ended attempts whose pending post actions ran, with what they reported. */
  readonly recovered: readonly {
    readonly attemptId: string;
    readonly postActions: readonly PostActionResult[];
  }[];
  /** Attempts whose recovery failed; the others still ran. */
  readonly failed: readonly {
    readonly attemptId: string;
    readonly code: string;
    readonly message: string;
  }[];
  /** Journal files that cannot be read (skipped, for the operator). */
  readonly unreadable: readonly string[];
  /** More journals exist than one listing reads; a later recovery sees the rest. */
  readonly truncated: boolean;
}

/**
 * A recovery of one journal that another capability owns (a held suspension's interrupted Confirm):
 * `undefined` when it is not one of its journals, else what it ran. Passed in by
 * `../recovery.ts`, so this module never depends on the capabilities built on it.
 */
export type AgentJournalRecovery = (
  journal: AgentAttemptJournal,
) => Promise<readonly PostActionResult[]> | undefined;

/** How the recovery of one attempt failed. */
export const failedRecovery = (
  attemptId: string,
  error: unknown,
): AgentAttemptRecovery['failed'][number] => ({
  attemptId,
  code:
    error instanceof Error && 'code' in error && typeof error.code === 'string'
      ? error.code
      : 'RECOVERY_FAILED',
  message: error instanceof Error ? error.message : 'Recovery failed.',
});

/**
 * Startup and reconcile recovery of the attempts' own work: resumes the post actions every ended
 * attempt left pending (a crash after its finalize section) and settles its journal. An attempt
 * whose Turn has not been finalized, or whose finalize section a crash interrupted (its claim is
 * still held), is not touched: only the Runtime holds the native-stop evidence that
 * `finalizeAgentAttempt` needs, and it runs that same operation again. A failed post action waits for
 * the owner's retry. One attempt or journal that fails is reported and does not stop the others.
 * A journal `owned` recovers (it returns a promise for it) is recovered by it instead.
 */
export async function recoverAgentPostActions(
  dependencies: AgentAttemptDependencies,
  owned: AgentJournalRecovery = () => undefined,
): Promise<AgentAttemptRecovery> {
  const listing = await dependencies.journal.listActive();
  const recovered: AgentAttemptRecovery['recovered'][number][] = [];
  const failed: AgentAttemptRecovery['failed'][number][] = [];
  for (const journal of listing.journals) {
    const recovery = owned(journal);
    if (recovery !== undefined) {
      try {
        recovered.push({ attemptId: journal.operationId, postActions: await recovery });
      } catch (error) {
        failed.push(failedRecovery(journal.operationId, error));
      }

      continue;
    }

    // Pending post actions to resume, or an ended attempt with nothing left whose journal a crash
    // left in the active directory; a failed action alone waits for the owner.
    const pending = (journal.postActions ?? []).some((action) => action.state === 'pending');
    if (!isAttemptResolved(journal) || (!pending && !isAttemptJournalSettled(journal))) {
      continue;
    }

    try {
      if (!(await isLastTurnSettled(dependencies, journal))) {
        continue;
      }

      recovered.push({
        attemptId: journal.operationId,
        postActions: await runAgentPostActions(dependencies, journal.operationId),
      });
    } catch (error) {
      failed.push(failedRecovery(journal.operationId, error));
    }
  }

  return { recovered, failed, unreadable: listing.unreadable, truncated: listing.truncated };
}

export interface RetryAgentAttemptCommitInput {
  readonly subject: WorkflowSubject;
  readonly step: string;
  readonly attempt: number;
  /** Only the owner retries (Retry commit); the agent has no route to it. */
  readonly actor: OwnerActor;
}

export interface RetryAgentAttemptCommitResult {
  /** What the post actions reported: the attempt commit's result. */
  readonly postActions: readonly PostActionResult[];
}

/**
 * The owner's **Retry commit** of a finished agent attempt `step#attempt` of `subject` (D15): runs
 * its attempt commit that failed, or that is still pending and not running (a crash after the
 * finalize section left it so; without this, only a restart's recovery would run it), once
 * (`retryAgentPostActions`: the same operation id, the same locks as every run, and a retry while
 * another runs waits for it and then finds nothing left to run). For an attempt whose result the
 * owner confirmed (D17) and whose attempt commit ran, it runs the owner's post actions of that
 * confirmation again instead (the commit an interruption after the Confirm left undone; nothing to
 * commit otherwise). Refused `WORKFLOW_ATTEMPT_MISMATCH` when the attempt is not a finished agent
 * attempt, `WORKFLOW_SPECIFICATION_BUSY` (`commit-in-progress`) while its commit is running in this
 * process, (`agent-turn`) while its last Turn is still being finalized,
 * `WORKFLOW_GIT_OPERATION_IN_PROGRESS` while its commit waits for an unfinished Git operation, and
 * `WORKFLOW_POSITION_INVALID` when its commit ran (there is nothing to retry).
 */
export async function retryAgentAttemptCommit(
  dependencies: AgentAttemptDependencies,
  input: RetryAgentAttemptCommitInput,
): Promise<RetryAgentAttemptCommitResult> {
  if (input.actor.class !== 'human') {
    throw new WorkflowError('WORKFLOW_EXECUTOR_NOT_ALLOWED', 'Only the owner retries a commit.');
  }

  const { workflow } = dependencies;
  const snapshot = await workflow.store.read(input.subject.specId);
  const record = loadSubject(workflow.catalogue, snapshot, input.subject).run.attempts.find(
    (attempt) => attempt.step === input.step && attempt.attempt === input.attempt,
  );
  const attemptId = record ? agentAttemptBindingOf(record)?.attemptId : undefined;
  const journal = attemptId !== undefined ? await dependencies.journal.read(attemptId) : undefined;
  if (attemptId === undefined || !journal || !isAttemptResolved(journal)) {
    throw new WorkflowError(
      'WORKFLOW_ATTEMPT_MISMATCH',
      `${input.step}#${String(input.attempt)} is not a finished agent attempt.`,
    );
  }

  const waiting = (journal.postActions ?? []).some((action) => action.state !== 'done');
  if (waiting) {
    if (inFlight.has(attemptId)) {
      throw new SpecificationBusyError(
        `The commit of ${input.step}#${String(input.attempt)} is in progress; wait for it to end.`,
        { cause: 'commit-in-progress' },
      );
    }

    // The commit runs only once the finalize section settled the last Turn's claim.
    if (!(await isLastTurnSettled(dependencies, journal))) {
      throw new SpecificationBusyError(
        `The agent's Turn of ${input.step}#${String(input.attempt)} is still being finalized; its commit runs once it is.`,
        { cause: 'agent-turn' },
      );
    }

    // Another failure would only be recorded; a snapshot of secured work is no commit on the branch.
    if (currentPostActionOf(journal)?.kind === 'attempt-commit') {
      await assertNoGitOperation(dependencies, journal.workspaceId, 'Nothing was committed');
    }
  }

  if (!waiting) {
    if (record?.confirmation?.state === 'confirmed') {
      const definition = loadSubject(workflow.catalogue, snapshot, input.subject).definition;

      return {
        postActions: await (workflow.postActions ?? NO_POST_ACTIONS).afterStepFinished({
          subject: input.subject,
          step: input.step,
          stepTitle: findStep(definition, input.step)?.title ?? input.step,
          attempt: input.attempt,
          actor: input.actor,
          replayed: true,
          // The Confirm's own change, as its journal recorded it.
          operationIds: journal.confirmation?.operationIds ?? [],
        }),
      };
    }

    throw new WorkflowError(
      'WORKFLOW_POSITION_INVALID',
      `The commit of ${input.step}#${String(input.attempt)} ran; there is nothing to retry.`,
    );
  }

  return { postActions: await retryAgentPostActions(dependencies, attemptId) };
}
