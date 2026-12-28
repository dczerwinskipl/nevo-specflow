import { ProjectControlLockError } from '../../../project/control-lock';
import { GitOperationInProgressError, SpecificationBusyError, WorkflowError } from '../../errors';
import { assertOwner } from '../../operations/actors';
import { isoNow } from '../../operations/loaded-execution';
import type { PostActionResult } from '../../operations/post-actions';
import type { OwnerActor, WorkflowSubject } from '../../state/model';
import type { AnswerWait } from '../../state/result-answer';
import type { AgentAttemptDependencies } from '../dependencies';
import { failedRecovery } from '../finalize/post-actions';
import {
  ANSWER_REASON_MAX_LENGTH,
  isAttemptJournalSettled,
  type AgentAttemptJournal,
  type SavedOwnerAnswer,
} from '../journal/model';
import { answerPlaceOf, namedResult, openAnswersOf, type JournalWithAnswer } from './answer';
import { applyAnswer, decisionOf, isAnswerRecorded } from './confirmation';

/** What became of one saved answer. */
export type AnswerOutcome =
  /** The run records it; `postActions` is what its commit reported. */
  | { readonly kind: 'applied'; readonly postActions: readonly PostActionResult[] }
  /** It stays saved. `busy`: another SpecFlow operation held the project or the Specification. */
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

/** One run at a time in this process: a second one waits, then finds what is left. */
let running: Promise<unknown> = Promise.resolve();

/**
 * Applies the owner's saved answers in their order (ADR 0049), of the checkout `workspaceId` or, at the
 * start of the host, of every checkout: each by the same Confirm or Reject as in a free checkout, with
 * its own commit, before the next one. What keeps one from being applied leaves it saved; what refuses it
 * makes it `needs-review`. Neither keeps the others from being applied. Call it without the control lock.
 */
export function applySavedAnswers(
  dependencies: AgentAttemptDependencies,
  workspaceId?: string,
): Promise<SavedAnswersRun> {
  const run = running.then(() => applyAll(dependencies, workspaceId));
  running = run.catch(() => undefined);

  return run;
}

async function applyAll(
  dependencies: AgentAttemptDependencies,
  workspaceId: string | undefined,
): Promise<SavedAnswersRun> {
  const listing = await dependencies.journal.listActive();
  const answers: AnsweredAttempt[] = [];
  for (const journal of openAnswersOf(listing.journals, workspaceId)) {
    answers.push({
      attemptId: journal.operationId,
      subject: journal.subject,
      workspaceId: journal.workspaceId,
      decision: journal.confirmation.answer.decision,
      outcome: await applyOne(dependencies, journal),
    });
  }

  return { answers, unreadable: listing.unreadable, truncated: listing.truncated };
}

async function applyOne(
  dependencies: AgentAttemptDependencies,
  journal: JournalWithAnswer,
): Promise<AnswerOutcome> {
  const { answer } = journal.confirmation;
  try {
    const waitsFor = await dependencies.answerWait(answerPlaceOf(journal));
    if (waitsFor !== undefined) {
      return { kind: 'waits', waitsFor };
    }

    const applied = await applyAnswer(dependencies, journal, answer);
    if (applied === undefined) {
      return { kind: 'withdrawn' };
    }

    await removeApplied(dependencies, journal.operationId);

    return { kind: 'applied', postActions: applied.postActions };
  } catch (error) {
    const waitsFor = waitOfRefusal(error);

    if (waitsFor !== undefined) {
      return { kind: 'waits', waitsFor };
    }

    return needsReview(dependencies, journal, answer, error).catch(
      (failure: unknown): AnswerOutcome =>
        waitOfRefusal(failure) !== undefined
          ? { kind: 'waits', waitsFor: 'busy' }
          : { kind: 'failed', reason: reasonOf(journal.operationId, failure) },
    );
  }
}

function reasonOf(attemptId: string, error: unknown) {
  const { code, message } = failedRecovery(attemptId, error);

  return {
    code: code.slice(0, 100),
    message: (message || code).slice(0, ANSWER_REASON_MAX_LENGTH),
  };
}

/** A refusal that passes by itself, or with what the owner does elsewhere; nothing was written. */
function waitOfRefusal(error: unknown): AnswerWait | 'busy' | undefined {
  if (error instanceof GitOperationInProgressError) {
    return 'git-operation';
  }

  if (error instanceof WorkflowError && error.code === 'WORKFLOW_ATTEMPT_COMMIT_REQUIRED') {
    return 'attempt-commit';
  }

  if (error instanceof ProjectControlLockError) {
    return 'busy';
  }

  if (!(error instanceof SpecificationBusyError)) {
    return undefined;
  }

  switch (error.busy.cause) {
    case 'agent-turn':
    case 'agent-turn-unknown':
      return error.busy.cause;
    case 'close':
    case 'create-or-close':
    case 'commit-in-progress':
    case 'queue-full':
    case 'write-in-progress':
    case 'task-resource-change':
      return 'busy';
    default:
      return undefined;
  }
}

/** The answer goes back to the owner with its reason, unless the run records it after all. */
async function needsReview(
  dependencies: AgentAttemptDependencies,
  { operationId }: JournalWithAnswer,
  answer: SavedOwnerAnswer,
  error: unknown,
): Promise<AnswerOutcome> {
  const reason = reasonOf(operationId, error);
  if (answer.state === 'applied') {
    await removeApplied(dependencies, operationId);

    return { kind: 'failed', reason };
  }

  return dependencies.workflow.serialize(async () => {
    const journal = await dependencies.journal.read(operationId);
    const current = journal?.confirmation?.answer;
    if (!journal || current?.requestId !== answer.requestId) {
      return { kind: 'withdrawn' };
    }

    if (current.state !== 'saved' || (await isRecorded(dependencies, journal, current))) {
      // Its change was written: the next run makes its commit.
      return { kind: 'waits', waitsFor: 'busy' };
    }

    await dependencies.journal.publish({
      ...journal,
      confirmation: { state: 'pending', answer: { ...current, state: 'needs-review', reason } },
    });

    return { kind: 'needs-review', reason };
  });
}

/** {@link isAnswerRecorded}; a run that does not read back (a merge with conflicts) tells nothing. */
const isRecorded = (
  dependencies: AgentAttemptDependencies,
  journal: AgentAttemptJournal,
  answer: SavedOwnerAnswer,
): Promise<boolean> => isAnswerRecorded(dependencies, journal, answer).catch(() => false);

/** Its commit was made, or reported why not: the decision in the run is all that is left of it. */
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
}

/**
 * The owner takes a saved answer back: the result waits for them again. It takes the same control lock
 * as applying does, so exactly one of the two happens; too late is `WORKFLOW_ATTEMPT_MISMATCH`, saying
 * what was applied. An answer that is not there any more, with nothing applied, was withdrawn already.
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
    const journal = (await journals.listActive()).journals.find(
      ({ confirmation, subject }) =>
        confirmation?.answer?.requestId === input.requestId &&
        subject.specId === input.subject.specId &&
        (subject.kind === 'task' ? subject.taskId : undefined) === taskId,
    );
    const answer = journal?.confirmation?.answer;
    if (journal && answer && answer.state !== 'applied') {
      if (!(await isRecorded(dependencies, journal, answer))) {
        await journals.publish({ ...journal, confirmation: { state: 'pending' } });

        return withdrawn;
      }
    }

    const decided = await decisionOf(dependencies, input);
    if (decided === undefined) {
      return withdrawn;
    }

    throw new WorkflowError(
      'WORKFLOW_ATTEMPT_MISMATCH',
      `Your answer was applied already and cannot be withdrawn: the result of ${namedResult(input)} was ${decided}.`,
    );
  });
}
