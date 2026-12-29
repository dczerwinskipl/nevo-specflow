import { ProjectControlLockError } from '../../../project/control-lock';
import { DocumentError } from '../../../specs/document-rules/errors';
import { SpecificationError } from '../../../specs/model';
import { isAnotherCommitRunning, waitWhileRefused } from '../../../specs/manual-commit/wait';
import { isBlockedBeforeCommit } from '../../../version-control/commits/failure-class';
import { ResultDecidedError, TaskBusyError, WorkflowError } from '../../errors';
import { assertOwner } from '../../operations/actors';
import { isoNow } from '../../operations/loaded-execution';
import type { PostActionResult } from '../../operations/post-actions';
import type { OwnerActor, WorkflowSubject } from '../../state/model';
import type { AnswerWait } from '../../state/result-answer';
import { assertNoGitOperation } from '../boundary/git-operation';
import type { AgentAttemptDependencies } from '../dependencies';
import { failedRecovery } from '../finalize/post-actions';
import { PASSING_REFUSALS } from '../finalize/refusal';
import {
  ANSWER_REASON_MAX_LENGTH,
  isAttemptJournalSettled,
  type AgentAttemptJournal,
  type SavedOwnerAnswer,
} from '../journal/model';
import {
  answerPlaceOf,
  assertAnswersReadable,
  namedResult,
  openAnswersOf,
  type JournalWithAnswer,
} from './answer';
import { applyAnswer, decisionOf, isAnswerRecorded } from './confirmation';

/** What became of one saved answer. */
export type AnswerOutcome =
  /**
   * The run records it; `postActions` is what its commit reported. While that failed, the answer is kept
   * and each run tries the commit again.
   */
  | { readonly kind: 'applied'; readonly postActions: readonly PostActionResult[] }
  /**
   * It stays saved. `busy`: another SpecFlow operation held the project or the Specification, and the
   * saved answer says which (`reason`) once it was more than the project's lock.
   */
  | { readonly kind: 'waits'; readonly waitsFor: AnswerWait | 'busy' }
  | {
      readonly kind: 'needs-review';
      readonly reason: { readonly code: string; readonly message: string };
    }
  /** Withdrawn before it was its turn. */
  | { readonly kind: 'withdrawn' }
  /** What refused it could not be recorded, or its commit could not be asked for. */
  | {
      readonly kind: 'failed';
      readonly reason: { readonly code: string; readonly message: string };
    };

export interface AnsweredAttempt {
  readonly attemptId: string;
  readonly subject: WorkflowSubject;
  readonly workspaceId: string;
  readonly decision: 'confirm' | 'reject';
  readonly outcome: AnswerOutcome;
}

export interface SavedAnswersRun {
  readonly answers: readonly AnsweredAttempt[];
  /** Attempts whose journal cannot be read: they may hold an answer. */
  readonly unreadable: readonly string[];
  readonly truncated: boolean;
}

/**
 * How long one run waits for commits that are in its way: the start of an agent waits for the run. What
 * is left stays saved with its reason, and the host tries it again.
 */
const RUN_COMMIT_WAIT_MS = 10_000;

/** One run of a checkout at a time in this process: a second one waits, then finds what is left. */
const running = new Map<string, Promise<unknown>>();

function inTurn<T>(workspaceId: string, work: () => Promise<T>): Promise<T> {
  const run = (running.get(workspaceId) ?? Promise.resolve()).then(work);
  const settled = run
    .catch(() => undefined)
    .then(() => {
      if (running.get(workspaceId) === settled) {
        running.delete(workspaceId);
      }
    });
  running.set(workspaceId, settled);

  return run;
}

/**
 * Applies the owner's saved answers in their order (ADR 0049), of the checkout `workspaceId` or, at the
 * start of the host, of every checkout: each by the same Confirm or Reject as in a free checkout, with
 * its own commit, before the next one. What keeps one from being applied leaves it saved; what refuses it
 * makes it `needs-review`. Neither keeps the others from being applied, and no checkout waits for
 * another: only their sections under the control lock take turns. Call it without that lock.
 */
export async function applySavedAnswers(
  dependencies: AgentAttemptDependencies,
  workspaceId?: string,
): Promise<SavedAnswersRun> {
  if (workspaceId !== undefined) {
    return inTurn(workspaceId, () => applyIn(dependencies, workspaceId));
  }

  const { journals, unreadable, truncated } = await dependencies.journal.listActive();
  const checkouts = Map.groupBy(openAnswersOf(journals), (journal) => journal.workspaceId);
  const answers = await Promise.all(
    [...checkouts].map(([checkout, saved]) =>
      applySavedAnswers(dependencies, checkout).then(
        (run) => run.answers,
        // What became of the others stays known, and the host tries these again.
        (error: unknown) =>
          saved.map((journal) => {
            const reason = reasonOf(journal.operationId, error);

            return answered(journal, { kind: 'failed', reason });
          }),
      ),
    ),
  );

  return { answers: answers.flat(), unreadable, truncated };
}

async function applyIn(
  dependencies: AgentAttemptDependencies,
  workspaceId: string,
): Promise<SavedAnswersRun> {
  const until = Date.now() + RUN_COMMIT_WAIT_MS;
  const listing = await dependencies.journal.listActive();
  const answers: AnsweredAttempt[] = [];
  for (const journal of openAnswersOf(listing.journals, workspaceId)) {
    answers.push(answered(journal, await applyOne(dependencies, journal, until)));
  }

  return { answers, unreadable: listing.unreadable, truncated: listing.truncated };
}

const answered = (journal: JournalWithAnswer, outcome: AnswerOutcome): AnsweredAttempt => ({
  attemptId: journal.operationId,
  subject: journal.subject,
  workspaceId: journal.workspaceId,
  decision: journal.confirmation.answer.decision,
  outcome,
});

async function applyOne(
  dependencies: AgentAttemptDependencies,
  journal: JournalWithAnswer,
  until: number,
): Promise<AnswerOutcome> {
  const { answer } = journal.confirmation;
  try {
    const waitsFor = await dependencies.answerWait(answerPlaceOf(journal));
    if (waitsFor !== undefined) {
      return { kind: 'waits', waitsFor };
    }

    // A commit that runs in the checkout ends in a moment; it left nothing of the refused change.
    const applied = await waitWhileRefused(
      () => applyAnswer(dependencies, journal, answer),
      isAnotherCommitRunning,
      until - Date.now(),
    );
    if (applied === undefined) {
      return { kind: 'withdrawn' };
    }

    const { postActions } = applied;
    const failed = postActions.find((action) => action.status === 'failed');
    if (failed === undefined) {
      await removeApplied(dependencies, journal.operationId);
    } else if (answer.state === 'applied') {
      // Tried before: what refused it does not pass at once, so the owner is told (`answersToCommit`).
      await keepToCommit(dependencies, journal.operationId, failed);
    }

    return { kind: 'applied', postActions };
  } catch (error) {
    return leave(dependencies, journal, error).catch((failure: unknown): AnswerOutcome =>
      failure instanceof ProjectControlLockError
        ? { kind: 'waits', waitsFor: 'busy' }
        : { kind: 'failed', reason: reasonOf(journal.operationId, failure) },
    );
  }
}

function reasonOf(attemptId: string, error: unknown) {
  const { code, message } = failedRecovery(attemptId, error);
  const blockedBy = error instanceof DocumentError ? error.details?.blockedBy : undefined;

  return {
    code: code.slice(0, 100),
    message: `${message || code}${blockedBy ? ` (${blockedBy})` : ''}`.slice(
      0,
      ANSWER_REASON_MAX_LENGTH,
    ),
  };
}

const PASSING: ReadonlySet<string> = new Set([
  ...PASSING_REFUSALS,
  'WORKFLOW_ATTEMPT_COMMIT_REQUIRED',
  'WORKFLOW_GIT_OPERATION_IN_PROGRESS',
  'WORKFLOW_TASK_BUSY',
]);

/** Document commits that only the owner gets going again, unlike the other `SPEC_BUSY` causes. */
const OWNER_CLEARS: ReadonlySet<string> = new Set(['held-limit', 'recovery-required']);

/** The refusal is no verdict on the answer: it is tried again. */
function passesByItself(error: unknown): boolean {
  if (error instanceof TaskBusyError) {
    return !error.ownerClears;
  }

  if (!(error instanceof DocumentError)) {
    return error instanceof WorkflowError && PASSING.has(error.code);
  }

  const { cause = '', blockedBy = '' } = error.details ?? {};

  // Git that holds the index, for example, as the commit queue tells it too.
  return error.code === 'COMMIT_BLOCKED'
    ? blockedBy === 'git-unavailable' || isBlockedBeforeCommit(blockedBy)
    : PASSING.has(error.code) && !OWNER_CLEARS.has(cause);
}

/**
 * An answer that was not applied stays saved while something keeps it, with what refused it unless its
 * wait says so; any other refusal gives it back to the owner. One the run records after all is kept for
 * its commit, and so is one of which the run does not tell: it stays as it is until the run reads again.
 */
async function leave(
  dependencies: AgentAttemptDependencies,
  applying: JournalWithAnswer,
  error: unknown,
): Promise<AnswerOutcome> {
  const {
    operationId,
    confirmation: { answer },
  } = applying;
  if (error instanceof ProjectControlLockError) {
    return { kind: 'waits', waitsFor: 'busy' };
  }

  if (answer.state === 'applied' && !passesByItself(error)) {
    const told = await isRecordedOrGone(dependencies, applying, answer).then(
      () => true,
      () => false,
    );
    if (!told) {
      // Its commit is still to be made, once the run reads again.
      return { kind: 'waits', waitsFor: 'busy' };
    }

    await removeApplied(dependencies, operationId);

    return { kind: 'failed', reason: reasonOf(operationId, error) };
  }

  return dependencies.workflow.serialize(async () => {
    const journal = await dependencies.journal.read(operationId);
    const current = journal?.confirmation?.answer;
    if (!journal || current?.requestId !== answer.requestId) {
      return { kind: 'withdrawn' };
    }

    let [refusal, passes] = [error, passesByItself(error)];
    try {
      // What began since the answer was tried, a merge for example, is what refused it.
      const waitsFor = await dependencies.answerWait(answerPlaceOf(journal));
      if (waitsFor !== undefined) {
        return { kind: 'waits', waitsFor };
      }

      if (current.state !== 'saved' || (await isRecordedOrGone(dependencies, journal, current))) {
        // Its change was written: the next run makes its commit.
        return { kind: 'waits', waitsFor: 'busy' };
      }
    } catch (unread) {
      // Whether it was applied is not known: no verdict on it.
      [refusal, passes] = [unread, true];
    }

    const reason = reasonOf(operationId, refusal);
    const state = passes ? 'saved' : 'needs-review';
    if (state !== current.state || reason.message !== current.reason?.message) {
      await dependencies.journal.publish({
        ...journal,
        confirmation: { state: 'pending', answer: { ...current, state, reason } },
      });
    }

    return passes ? { kind: 'waits', waitsFor: 'busy' } : { kind: 'needs-review', reason };
  });
}

/**
 * {@link isAnswerRecorded}, and `false` when the Specification is gone from the project: nothing is left
 * that the answer could be applied to. It rejects while the run does not read back (a merge with
 * conflicts): then nothing tells whether the answer was applied.
 */
const isRecordedOrGone = (
  dependencies: AgentAttemptDependencies,
  journal: AgentAttemptJournal,
  answer: SavedOwnerAnswer,
): Promise<boolean> =>
  isAnswerRecorded(dependencies, journal, answer).catch((error: unknown) => {
    if (error instanceof SpecificationError && error.code === 'SPEC_NOT_FOUND') {
      return false;
    }

    throw error;
  });

/** Keeps why the commit of an applied answer failed. */
async function keepToCommit(
  { workflow, journal }: AgentAttemptDependencies,
  attemptId: string,
  failed: { readonly code: string; readonly message: string },
): Promise<void> {
  await workflow.serialize(async () => {
    const current = await journal.read(attemptId);
    const answer = current?.confirmation?.answer;
    if (current?.confirmation === undefined || answer?.state !== 'applied') {
      return;
    }

    const reason = {
      code: failed.code.slice(0, 100),
      message: (failed.message || failed.code).slice(0, ANSWER_REASON_MAX_LENGTH),
    };
    if (reason.code !== answer.reason?.code || reason.message !== answer.reason.message) {
      await journal.publish({
        ...current,
        confirmation: { ...current.confirmation, answer: { ...answer, reason } },
      });
    }
  });
}

/** Its commit was made, or cannot be made any more: the decision in the run is all that is left of it. */
async function removeApplied(
  { workflow, journal }: AgentAttemptDependencies,
  attemptId: string,
): Promise<void> {
  await workflow.serialize(async () => {
    const current = await journal.read(attemptId);
    if (current?.confirmation?.answer?.state !== 'applied') {
      return;
    }

    const { answer: _applied, ...confirmation } = current.confirmation;
    const next: AgentAttemptJournal = { ...current, confirmation };
    await journal.publish(next);
    if (isAttemptJournalSettled(next)) {
      await journal.settle(attemptId);
    }
  });
}

export interface WithdrawAnswerInput {
  readonly subject: WorkflowSubject;
  readonly step: string;
  readonly attempt: number;
  /** Only the owner withdraws, from trusted Runtime/CLI context. */
  readonly actor: OwnerActor;
  /** The `requestId` of the answer the owner was shown. */
  readonly requestId: string;
}

export interface WithdrawAnswerResult {
  readonly subject: WorkflowSubject;
  readonly withdrawnAt: string;
  /** What was taken back, returned once and kept nowhere; absent when it was withdrawn before. */
  readonly answer?: Pick<SavedOwnerAnswer, 'decision' | 'feedback'>;
}

/**
 * The owner takes a saved answer back: the result waits for them again. It takes the same control lock
 * as applying does, so exactly one of the two happens; once the result is decided it is
 * `WORKFLOW_ATTEMPT_MISMATCH` ({@link ResultDecidedError}), saying how. Only the answer the request names is taken back: while another
 * one is saved it is `WORKFLOW_ANSWER_SAVED`. With no answer saved and nothing decided it was withdrawn
 * already. While the run does not read back nobody can tell whether the answer was applied, so nothing is
 * withdrawn: `WORKFLOW_GIT_OPERATION_IN_PROGRESS` while an unfinished Git operation keeps it from reading,
 * else `WORKFLOW_STATE_CORRUPT`.
 */
export async function withdrawSavedAnswer(
  dependencies: AgentAttemptDependencies,
  input: WithdrawAnswerInput,
): Promise<WithdrawAnswerResult> {
  assertOwner(input.actor, 'withdraws an answer');
  const { workflow, journal: journals } = dependencies;

  return workflow.serialize(async () => {
    const withdrawn = { subject: input.subject, withdrawnAt: isoNow(workflow) };
    const { taskId } = input.subject.kind === 'task' ? input.subject : {};
    // Found by its journal: the run may not read back while a Git operation is unfinished.
    const listing = await journals.listActive();
    const answered = listing.journals.filter(
      ({ confirmation, subject, step, attempt }) =>
        confirmation?.answer !== undefined &&
        subject.specId === input.subject.specId &&
        (subject.kind === 'task' ? subject.taskId : undefined) === taskId &&
        step === input.step &&
        attempt === input.attempt,
    );
    const journal = answered.find(
      ({ confirmation }) => confirmation?.answer?.requestId === input.requestId,
    );
    const answer = journal?.confirmation?.answer;
    if (journal && answer && answer.state !== 'applied') {
      const recorded = await isAnswerRecorded(dependencies, journal, answer).catch(
        (error: unknown) => refuseUntold(dependencies, journal, answer, error),
      );
      if (!recorded) {
        await journals.publish({ ...journal, confirmation: { state: 'pending' } });
        const { decision, feedback } = answer;

        return {
          ...withdrawn,
          answer: { decision, ...(feedback !== undefined ? { feedback } : {}) },
        };
      }
    }

    const other = answered.find(({ confirmation }) => confirmation?.answer?.state === 'saved');
    if (!journal && other) {
      throw new WorkflowError(
        'WORKFLOW_ANSWER_SAVED',
        `Nothing was withdrawn: another answer to the result of ${namedResult(input)} is saved ` +
          `(${other.confirmation!.answer!.decision === 'confirm' ? 'Confirm' : 'Reject'}), not the one you named. Read the result again to withdraw it.`,
      );
    }

    const decided = await decisionOf(dependencies, input).catch((error: unknown) => {
      if (journal && answer) {
        return refuseUntold(dependencies, journal, answer, error);
      }

      throw error;
    });
    if (decided === undefined) {
      if (!journal) {
        assertAnswersReadable(listing, 'Nothing was withdrawn');
      }

      return withdrawn;
    }

    throw new ResultDecidedError(
      `Nothing was withdrawn: the result of ${namedResult(input)} is ${decided} already.`,
      decided === 'confirmed' ? 'confirm' : 'reject',
    );
  });
}

/** Refuses a withdrawal while the run does not read back, saying what to do first. */
async function refuseUntold(
  dependencies: AgentAttemptDependencies,
  journal: AgentAttemptJournal,
  { decision }: SavedOwnerAnswer,
  error: unknown,
): Promise<never> {
  const untold =
    `Nothing was withdrawn: SpecFlow cannot tell whether your ${decision === 'confirm' ? 'Confirm' : 'Reject'} ` +
    `of the result of ${namedResult(journal)} was applied already, because its workflow cannot be read ` +
    `(${reasonOf(journal.operationId, error).message.replace(/\.$/u, '')})`;
  await assertNoGitOperation(dependencies, journal.workspaceId, untold);

  throw new WorkflowError('WORKFLOW_STATE_CORRUPT', `${untold}. Repair it, then withdraw again.`);
}
