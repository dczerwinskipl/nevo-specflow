import { randomUUID } from 'node:crypto';

import { canonicalJson, decide, findStep, type RunPosition } from '@nevo/workflow';

import { sha256Hex } from '../../../hash';
import { SpecificationError } from '../../../specs/model';
import type { ContinuationDecision } from '../../continuation/resolve';
import { assertNoAttemptCommitWait } from '../../attempt-commit-admission';
import { SpecificationBusyError, SpecificationMissingError, WorkflowError } from '../../errors';
import { FEEDBACK_MAX } from '../../limits';
import { assertOwner } from '../../operations/actors';
import { readCompletionNotes, type AdvanceContext } from '../../operations/advance';
import { pendingTaskDecisions } from '../../tasks/tasks';
import { confirmsDigestOf, describeConfirms, resultConfirmsOf } from '../../operations/confirms';
import { completeFinish, recordedContinuation } from '../../operations/finish';
import {
  executionTasks,
  findTask,
  isoNow,
  isRunJustified,
  loadSubject,
  ofSubject,
} from '../../operations/loaded-execution';
import { NO_POST_ACTIONS, type PostActionResult } from '../../operations/post-actions';
import { ExecutionWorkingSet } from '../../operations/working-set';
import {
  agentAttemptBindingOf,
  brokenTask,
  pendingOwnerDecisionsOf,
  type AttemptRecord,
  type OwnerActor,
  type WorkflowSubject,
} from '../../state/model';
import {
  ownOperationIds,
  recoveredOperationIds,
  type ExecutionChange,
  type ExecutionSnapshot,
} from '../../state/store';
import type { SavedAnswer } from '../../state/result-answer';
import type { AgentAttemptDependencies } from '../dependencies';
import { runAgentPostActions } from '../finalize/post-actions';
import {
  isAttemptJournalSettled,
  type AgentAttemptJournal,
  type SavedOwnerAnswer,
} from '../journal/model';
import {
  confirmHeldSuspension,
  decidesHeldSuspension,
  rejectHeldSuspension,
} from '../suspension/decide';
import { namedResult, nextAnswerOrder, resultAnswerOf } from './answer';

/**
 * The owner's decision on an agent's result held for confirmation (D17): an agent proposal that
 * takes a decision only the owner takes (an owner-authority effect such as `approve-draft-tasks`, a
 * `confirmation: owner` transition, or Task status decisions) ends its attempt and leaves the run
 * `awaiting-confirmation`. The attempt's commit (D15) ran when the attempt finished (owner decision
 * 2026-11-21: commit at finish), so the owner decides on committed work. **Confirm** takes the
 * transition with the owner as actor, as an owner's own finish would (the Task decisions, the
 * effects, the gates and what follows): an ordinary owner write, committed by the owner's post
 * action like an owner's finish (never attributed to the agent's Turns). **Reject** does not take
 * it: the step is ready to start again with the owner's feedback as its handoff; the agent's work
 * was committed with its attempt and the Reject is committed by the owner's commit, so the next
 * attempt starts from a clean checkout.
 *
 * While an agent Turn holds the checkout neither is applied: it is saved in the attempt's journal and
 * applied once that Turn settled (ADR 0049, `saved-answers.ts`). Which of the two happens is decided
 * in the control-lock section that also admits the Turns.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

export interface AgentResultDecisionInput {
  readonly subject: WorkflowSubject;
  /** The attempt whose result the owner was shown. */
  readonly step: string;
  readonly attempt: number;
  /** Only the owner decides, from trusted Runtime/CLI context. */
  readonly actor: OwnerActor;
  /** The idempotency key: the same request again returns the recorded decision (`replayed`). */
  readonly requestId: string;
}

export interface ConfirmAgentResultInput extends AgentResultDecisionInput {
  /**
   * The projection's `confirmsDigest` the owner was shown: what Confirm applies besides the
   * transition (the drafts it approves with their content revisions, the Task decisions).
   */
  readonly confirmsDigest: string;
  /**
   * A held suspension's work (ADR 0037): `commit` (default) or `discard`, which needs
   * `confirmDestructive`. A result that waits for confirmation (D17) has its work committed already.
   */
  readonly work?: 'commit' | 'set-aside' | 'discard';
  readonly confirmDestructive?: boolean;
}

export interface RejectAgentResultInput extends AgentResultDecisionInput {
  /** What should change; the step's next attempt reads it first (its handoff). Required. */
  readonly feedback: string;
  /**
   * A held suspension's digest as shown (`heldSuspension.confirmsDigest`): required to reject a
   * held suspension, ignored for a result that waits for confirmation (D17).
   */
  readonly rejectsDigest?: string;
}

export interface ConfirmAgentResultResult {
  readonly subject: WorkflowSubject;
  readonly transition: string;
  readonly position: RunPosition;
  readonly continuation: ContinuationDecision;
  /** After a Task's confirmation, what the Specification needs (as after a Task's finish). */
  readonly specification?: ContinuationDecision;
  readonly replayed?: true;
  /**
   * What the owner's post actions reported after the confirmation, as after an owner's finish (the
   * commit of the workflow state with automatic commits off); a replay runs them again.
   */
  readonly postActions: readonly PostActionResult[];
}

export interface RejectAgentResultResult {
  readonly subject: WorkflowSubject;
  readonly position: RunPosition;
  /** What follows a D17 Reject; absent for a rejected suspension (`continues`). */
  readonly continuation?: ContinuationDecision;
  /**
   * A rejected suspension (#328 S3a): the attempt `step#attempt` stays open and its agent continues
   * it (Continue); the owner's feedback is queued for that Turn.
   */
  readonly continues?: { readonly step: string; readonly attempt: number };
  readonly replayed?: true;
  /**
   * What the owner's commit of the Reject reported (`commit-execution-state` with automatic commits
   * off), so the next attempt starts from a checkout where the owner's run write is committed; a
   * replay runs it again.
   */
  readonly postActions: readonly PostActionResult[];
}

/** The answer was saved, not applied: an agent works in the checkout (ADR 0049). */
export interface SavedAnswerResult {
  readonly subject: WorkflowSubject;
  readonly answer: SavedAnswer;
  /** The same request had saved it already. */
  readonly replayed?: true;
}

function mismatch(message: string): never {
  throw new WorkflowError('WORKFLOW_ATTEMPT_MISMATCH', message);
}

function assertRequest(input: AgentResultDecisionInput, action: string): void {
  assertOwner(input.actor, action);
  if (!UUID.test(input.requestId)) {
    throw new WorkflowError('WORKFLOW_INPUT_INVALID', 'The request id is a UUID.');
  }
}

/**
 * The digest a confirm or reject records, so its retry is recognized: the same request id again
 * replays. A confirm's `confirmsDigest` is judged only when it applies, so a replay needs only the
 * request id (the CLI prints it before it runs).
 */
function requestDigest(
  kind: 'confirm' | 'reject',
  input: Pick<AgentResultDecisionInput, 'step' | 'attempt' | 'requestId'> & {
    readonly feedback?: string;
  },
): string {
  return sha256Hex(
    canonicalJson({
      kind,
      step: input.step,
      attempt: input.attempt,
      requestId: input.requestId,
      ...(input.feedback !== undefined ? { feedback: input.feedback } : {}),
    }),
  );
}

/** {@link requestDigest} of the request that gave a saved answer. */
const answerDigest = (journal: AgentAttemptJournal, answer: SavedOwnerAnswer): string =>
  requestDigest(answer.decision, {
    step: journal.step,
    attempt: journal.attempt,
    requestId: answer.requestId,
    ...(answer.feedback !== undefined ? { feedback: answer.feedback } : {}),
  });

/** Whether the owner's decision the run records is this answer. */
const isDecidedBy = (
  { confirmation }: AttemptRecord,
  journal: AgentAttemptJournal,
  answer: SavedOwnerAnswer,
): boolean =>
  confirmation !== undefined &&
  confirmation.state !== 'pending' &&
  confirmation.requestDigest === answerDigest(journal, answer);

/**
 * A confirm or reject of an attempt another request decided already: refused, saying what was
 * decided and what is left to do. The same request again (its `requestId`) is a replay instead.
 */
function assertNotDecidedByAnother(
  record: AttemptRecord,
  kind: 'confirm' | 'reject',
  digest: string,
): void {
  const decided = record.confirmation;
  if (decided === undefined || decided.state === 'pending' || decided.requestDigest === digest) {
    return;
  }

  const named = `${record.step}#${String(record.attempt)}`;
  const remedy =
    decided.state === 'confirmed'
      ? 'If its commit did not run (an interruption), repeat that confirm with its request id, or run `nevo-specflow workflow retry-commit` for this attempt.'
      : 'Its step is ready again: start it, or run it with an agent.';

  throw new WorkflowError(
    'WORKFLOW_ATTEMPT_MISMATCH',
    `The result of ${named} was ${decided.state} already by another request; this ${kind} changes nothing. ${remedy}`,
  );
}

function attemptRecordOf(
  dependencies: AgentAttemptDependencies,
  snapshot: ExecutionSnapshot,
  input: Pick<AgentResultDecisionInput, 'subject' | 'step' | 'attempt'>,
): AttemptRecord | undefined {
  return loadSubject(dependencies.workflow.catalogue, snapshot, input.subject).run.attempts.find(
    (attempt) => attempt.step === input.step && attempt.attempt === input.attempt,
  );
}

/** The attempt named and its local journal: only an agent attempt (started with an agent) has a result to decide. */
async function agentAttemptOf(
  dependencies: AgentAttemptDependencies,
  snapshot: ExecutionSnapshot,
  input: AgentResultDecisionInput,
): Promise<{ readonly journal: AgentAttemptJournal; readonly record: AttemptRecord }> {
  const record = attemptRecordOf(dependencies, snapshot, input);
  const attemptId = agentAttemptBindingOf(record)?.attemptId;
  const journal = attemptId !== undefined ? await dependencies.journal.read(attemptId) : undefined;
  if (!record || !journal?.confirmation) {
    mismatch(
      `${input.step}#${String(input.attempt)} is not an agent attempt whose result waits for the owner.`,
    );
  }

  return { journal, record };
}

/**
 * The attempt's journal as the run's record says the owner decided: confirmed or rejected; once
 * nothing of the attempt is left to run (its attempt commit ran at the finalize), the journal
 * settles. Written after the store change in the same section; run again before every decision, so
 * a crash between the two is repaired by the next confirm or reject of the attempt. A saved answer
 * that decided it stays, `applied`, until its commit was made.
 */
async function recordDecision(
  dependencies: AgentAttemptDependencies,
  journal: AgentAttemptJournal,
  record: AttemptRecord,
  operationIds: readonly string[] = [],
): Promise<AgentAttemptJournal> {
  const decided = record.confirmation?.state;
  if (journal.confirmation?.state !== 'pending' || decided === undefined || decided === 'pending') {
    return journal;
  }

  const { answer } = journal.confirmation;
  const applied =
    answer?.state === 'saved' && isDecidedBy(record, journal, answer) ? answer : undefined;
  const ids = applied ? [applied.operationId] : operationIds;
  const next: AgentAttemptJournal = {
    ...journal,
    confirmation: {
      state: decided,
      ...(ids.length > 0 ? { operationIds: ids } : {}),
      ...(applied ? { answer: { ...applied, state: 'applied' } } : {}),
    },
  };
  await dependencies.admission(undefined).admitWrite({ specId: journal.subject.specId });
  await dependencies.journal.publish(next);
  if (isAttemptJournalSettled(next)) {
    await dependencies.journal.settle(next.operationId);
  }

  return next;
}

interface DecisionPlan<TResult> {
  readonly change: ExecutionChange;
  readonly result: TResult;
}

/**
 * The summaries of the owner's decision on an attempt's result: its Confirm and its Reject (an
 * attempt's result is decided once).
 */
function decisionSummaries(
  input: Pick<AgentResultDecisionInput, 'subject' | 'step' | 'attempt'>,
): [string, string] {
  const of = `the result of step ${input.step}${ofSubject(input.subject)} (attempt ${input.attempt})`;

  return [`confirm ${of}`, `reject ${of}`];
}

/** Who decides: the owner's request now, or the answer they saved, applied for them. */
type DecisionSource = 'request' | 'saved-answer';

type SectionOutcome<TResult> =
  | {
      readonly kind: 'decided';
      readonly result: TResult;
      readonly attemptId: string;
      /** The decision's commit operation ids: its change's own, or for a replay the recorded ones. */
      readonly operationIds: readonly string[];
    }
  | { readonly kind: 'saved'; readonly saved: SavedAnswerResult }
  /** `saved-answer`: it was withdrawn, needs another look, or was applied and undone in Git. */
  | { readonly kind: 'gone' };

/** The agent Turn that holds the Specification's checkout, as the refusal of a write names it. */
async function agentTurnHolding(
  dependencies: AgentAttemptDependencies,
  specId: string,
): Promise<SpecificationBusyError | undefined> {
  try {
    await dependencies.admission(undefined).admitWrite({ specId });

    return undefined;
  } catch (error) {
    if (
      error instanceof SpecificationBusyError &&
      (error.busy.cause === 'agent-turn' || error.busy.cause === 'agent-turn-unknown')
    ) {
      return error;
    }

    throw error;
  }
}

/** The owner answered already: the same request again replays, another one is refused. */
async function answeredAlready(
  dependencies: AgentAttemptDependencies,
  journal: AgentAttemptJournal,
  answer: SavedOwnerAnswer,
  digest: string,
): Promise<SavedAnswerResult> {
  if (answerDigest(journal, answer) !== digest) {
    throw new WorkflowError(
      'WORKFLOW_ANSWER_SAVED',
      `Your ${answer.decision === 'confirm' ? 'Confirm' : 'Reject'} of the result of ${namedResult(journal)} is saved and waits to be applied. Withdraw it to answer differently.`,
    );
  }

  return { ...(await savedResultOf(dependencies, journal)), replayed: true };
}

async function savedResultOf(
  dependencies: AgentAttemptDependencies,
  journal: AgentAttemptJournal,
): Promise<SavedAnswerResult> {
  const answer = await resultAnswerOf(journal, dependencies.answerWait);
  if (answer?.state !== 'saved') {
    throw new WorkflowError('WORKFLOW_STATE_CORRUPT', 'The saved answer is not in the journal.');
  }

  return { subject: journal.subject, answer };
}

/**
 * The section shared by Confirm and Reject: repair, plan, publish (an ordinary owner write through
 * the workflow store, never attributed to the agent's Turns), record. While an agent Turn holds the
 * checkout nothing of the run is written: an answer that could be applied now is saved instead.
 */
async function decideInSection<TResult>(
  dependencies: AgentAttemptDependencies,
  input: AgentResultDecisionInput,
  answer: Pick<SavedOwnerAnswer, 'decision' | 'confirmsDigest' | 'feedback'>,
  source: DecisionSource,
  plan: (snapshot: ExecutionSnapshot, record: AttemptRecord) => Promise<DecisionPlan<TResult>>,
): Promise<SectionOutcome<TResult>> {
  const { workflow } = dependencies;
  const digest = requestDigest(answer.decision, {
    ...input,
    ...(answer.feedback !== undefined ? { feedback: answer.feedback } : {}),
  });

  return workflow.serialize(async () => {
    const snapshot = await workflow.store.read(input.subject.specId);
    const found = await agentAttemptOf(dependencies, snapshot, input);
    const working = await agentTurnHolding(dependencies, input.subject.specId);
    if (working && source === 'saved-answer') {
      throw working;
    }

    const journal = working
      ? found.journal
      : await recordDecision(dependencies, found.journal, found.record);
    const saved = journal.confirmation?.answer;
    if (
      source === 'saved-answer' &&
      (saved === undefined || saved.state === 'needs-review' || saved.requestId !== input.requestId)
    ) {
      return { kind: 'gone' };
    }

    // Its change is made once: when Git took it away again (a stash, another branch), it stays away.
    if (
      source === 'saved-answer' &&
      saved?.state === 'applied' &&
      !isDecidedBy(found.record, journal, saved)
    ) {
      return { kind: 'gone' };
    }

    if (source === 'request' && saved?.state === 'saved') {
      return {
        kind: 'saved',
        saved: await answeredAlready(dependencies, journal, saved, digest),
      };
    }

    const planned = await plan(snapshot, found.record);
    if (working) {
      // Decided already: the plan is its replay, and what is left of it waits for the Turn's end.
      if (found.record.confirmation?.state !== 'pending') {
        return {
          kind: 'decided',
          result: planned.result,
          attemptId: journal.operationId,
          operationIds: [],
        };
      }

      const next: AgentAttemptJournal = {
        ...journal,
        confirmation: {
          state: 'pending',
          answer: {
            ...answer,
            state: 'saved',
            requestId: input.requestId,
            actor: input.actor,
            savedAt: isoNow(workflow),
            order: nextAnswerOrder(await dependencies.journal.listActive()),
            operationId: randomUUID(),
          },
        },
      };
      await dependencies.journal.publish(next);

      return { kind: 'saved', saved: await savedResultOf(dependencies, next) };
    }

    const applied = await workflow.store.apply(input.subject.specId, {
      ...planned.change,
      ...(source === 'saved-answer' && saved && planned.change.summary !== undefined
        ? { operationId: saved.operationId }
        : {}),
    });
    const own = ownOperationIds(applied);
    const decided = attemptRecordOf(
      dependencies,
      await workflow.store.read(input.subject.specId),
      input,
    );
    if (decided) {
      await recordDecision(dependencies, journal, decided, own);
    }

    // A replay writes nothing: its decision's change is the one the journal recorded, else (its
    // publication crashed before the journal recorded it) the pending change the replay published,
    // only when that change provably was this decision's (its summary names it); another
    // operation's pending change names nothing (#259).
    const replayed =
      journal.confirmation?.operationIds ??
      recoveredOperationIds(applied, decisionSummaries(input));

    return {
      kind: 'decided',
      result: planned.result,
      attemptId: journal.operationId,
      operationIds: own.length > 0 ? own : replayed,
    };
  });
}

/**
 * The owner's **Confirm** of an agent's result that waits for them (D17): the held transition is
 * taken with the owner as actor, with its Task decisions and effects (for example `approve-draft-tasks`
 * approves the drafts), judged again by every rule of a finish on the state as it is now (open
 * Tasks, exit gates: a refusal leaves the result waiting). A Task decision the owner already took
 * on the Task is done, not refused, and one about an earlier hold of the Task is refused
 * (`pendingTaskDecisions`). It applies exactly what the owner was
 * shown: `confirmsDigest` must be the projection's digest of it now, else
 * `WORKFLOW_CONFIRMATION_CHANGED` names what Confirm would apply instead. Its change is an ordinary
 * owner write; the owner's post actions commit it as after an owner's finish (the agent's own work
 * was committed when its attempt finished).
 *
 * Refused `WORKFLOW_ATTEMPT_MISMATCH` for an attempt that is not an agent attempt waiting for the
 * owner or was decided by another request (saying so, and how to finish an interrupted commit),
 * `WORKFLOW_POSITION_INVALID` when nothing waits, and, with Git on, `WORKFLOW_ATTEMPT_COMMIT_REQUIRED`
 * while the attempt's own commit has not run or failed (the agent's work is committed on its own
 * first, never by the owner's commit). The same request (`requestId`) again is replayed:
 * nothing changes, and the post actions run again (an interruption before its commit is completed).
 *
 * While an agent Turn holds the checkout the Confirm is judged the same way and saved
 * ({@link SavedAnswerResult}); another answer is then `WORKFLOW_ANSWER_SAVED` until it is withdrawn.
 */
export async function confirmAgentResult(
  dependencies: AgentAttemptDependencies,
  input: ConfirmAgentResultInput,
): Promise<ConfirmAgentResultResult | SavedAnswerResult> {
  assertRequest(input, 'confirms an agent’s result');
  // An agent's suspension held inside its open attempt (#328 S3a) is decided there.
  if (await decidesHeldSuspension(dependencies, input, 'confirm')) {
    return confirmHeldSuspension(dependencies, input);
  }

  if (input.work === 'set-aside' || input.work === 'discard') {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      "Only the work of a suspension held for you can be set aside or discarded; this result's work was committed when the agent finished.",
    );
  }

  if (!/^[0-9a-f]{64}$/u.test(input.confirmsDigest)) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      'The confirms digest is the `confirmsDigest` of the result as shown (64 hex digits).',
    );
  }

  return answered(await confirmResult(dependencies, input, 'request'));
}

/** An answer of the owner's request is applied or saved; only a saved one can be `gone`. */
function answered<TResult>(result: TResult | undefined): TResult {
  if (result === undefined) {
    throw new WorkflowError('WORKFLOW_STATE_CORRUPT', 'The answer was neither applied nor saved.');
  }

  return result;
}

async function confirmResult(
  dependencies: AgentAttemptDependencies,
  input: ConfirmAgentResultInput,
  source: DecisionSource,
): Promise<ConfirmAgentResultResult | SavedAnswerResult | undefined> {
  const { workflow } = dependencies;
  const operation = workflow.operation ?? ((work) => work());

  return operation(async () => {
    const decided = await decideInSection(
      dependencies,
      input,
      { decision: 'confirm', confirmsDigest: input.confirmsDigest },
      source,
      (snapshot, record) => planConfirm(dependencies, snapshot, record, input),
    );
    if (decided.kind !== 'decided') {
      return decided.kind === 'saved' ? decided.saved : undefined;
    }

    const { result, attemptId, operationIds } = decided;
    // With Git on, Confirm applied only after the attempt commit ran (`assertNoAttemptCommitWait`).
    // With Git off an attempt commit a crash left pending is run first all the same (it records
    // nothing); then the owner's own post actions, as after an owner's finish.
    await runAgentPostActions(dependencies, attemptId);
    const { stepTitle, ...confirmed } = result;
    const postActions = await (workflow.postActions ?? NO_POST_ACTIONS).afterStepFinished({
      subject: input.subject,
      step: input.step,
      stepTitle,
      attempt: input.attempt,
      actor: input.actor,
      replayed: confirmed.replayed === true,
      operationIds,
    });

    return { ...confirmed, postActions };
  });
}

type PlannedConfirm = Omit<ConfirmAgentResultResult, 'postActions'> & {
  readonly stepTitle: string;
};

async function planConfirm(
  dependencies: AgentAttemptDependencies,
  snapshot: ExecutionSnapshot,
  record: AttemptRecord,
  input: ConfirmAgentResultInput,
): Promise<DecisionPlan<PlannedConfirm>> {
  const { workflow } = dependencies;
  const { subject } = input;
  const { confirmsDigest: _shown, ...request } = input;
  const digest = requestDigest('confirm', request);
  assertNotDecidedByAnother(record, 'confirm', digest);
  const loaded = loadSubject(workflow.catalogue, snapshot, subject);
  const stepTitle = findStep(loaded.definition, input.step)?.title ?? input.step;
  const completionNotes = await readCompletionNotes(workflow.store, workflow.catalogue, snapshot);
  const context: AdvanceContext = {
    set: new ExecutionWorkingSet(snapshot, workflow.catalogue),
    catalogue: workflow.catalogue,
    at: isoNow(workflow),
    ...(completionNotes !== undefined ? { completionNotes } : {}),
  };
  const decision = decide(loaded.definition, loaded.run, {
    kind: 'confirm',
    at: context.at,
    step: input.step,
    attempt: input.attempt,
    actor: input.actor,
    requestDigest: digest,
  });
  const finished = decision.finished;
  const outcome = finished?.outcome;
  if (outcome?.kind !== 'transition') {
    throw new WorkflowError('WORKFLOW_STATE_CORRUPT', 'A confirmed result takes no transition.');
  }

  if (decision.replayed) {
    return {
      change: {},
      result: {
        subject,
        transition: outcome.transition,
        position: decision.nextRun.position,
        continuation: recordedContinuation(context, loaded, decision),
        replayed: true,
        stepTitle,
      },
    };
  }

  // With Git on, only once the attempt's own commit ran (D15): the shared admission of every
  // workflow write (`attempt-commit-admission.ts`), asked before the decision is planned.
  await assertNoAttemptCommitWait(workflow.holds, subject.specId);
  const [taken] = decision.declaredEffects;
  const step = findStep(loaded.definition, input.step);
  if (taken?.source !== 'transition' || step?.kind !== 'work') {
    throw new WorkflowError('WORKFLOW_STATE_CORRUPT', 'A confirmed result took no transition.');
  }

  // Exactly what the owner was shown: the drafts it approves (with their content) and the decisions.
  const confirms = await resultConfirmsOf(
    taken.transition.annotations.effects,
    executionTasks(workflow.catalogue, snapshot).tasks,
    snapshot,
    record,
    workflow.references,
  );
  if (confirmsDigestOf(confirms) !== input.confirmsDigest) {
    throw new WorkflowError(
      'WORKFLOW_CONFIRMATION_CHANGED',
      `The result of ${input.step}#${String(input.attempt)} changed since you were shown it: now ${describeConfirms(confirms)}. Read it again and confirm what you see.`,
    );
  }

  const { open, conflicts } = pendingTaskDecisions(
    context.set.tasks(),
    pendingOwnerDecisionsOf(finished),
  );
  const heldAgain = conflicts.filter((conflict) => conflict.cause === 'held-again');
  if (heldAgain.length > 0) {
    throw new WorkflowError(
      'WORKFLOW_CONFIRMATION_CHANGED',
      `The result of ${input.step}#${String(input.attempt)} cannot be confirmed: ${heldAgain.map(({ taskId }) => `"${taskId}" was put on hold again after it`).join(', ')}, and its decision is about the earlier hold. Reject the result.`,
    );
  }

  context.set.setRun(subject, decision.nextRun);
  const { continuation, specification } = await completeFinish(workflow, context, {
    loaded,
    step,
    transition: taken.transition,
    decision,
    taskDecisions: open,
    ...(outcome.feedback !== undefined ? { feedback: outcome.feedback } : {}),
    advice: 'owner',
  });

  return {
    change: {
      ...context.set.change(),
      summary: decisionSummaries(input)[0],
    },
    result: {
      subject,
      transition: taken.transition.id,
      position: context.set.run(subject).position,
      continuation,
      ...(specification && specification.kind !== 'none' ? { specification } : {}),
      stepTitle,
    },
  };
}

/**
 * The owner's **Reject** of an agent's result that waits for them (D17, owner decision 2026-11-20):
 * the transition is not taken, and the step is ready to start again with the owner's `feedback` as
 * its handoff (whether the owner then starts it or runs it with an agent). Nothing the agent wrote is
 * undone: its drafts, documents and files were committed with its attempt (owner decision
 * 2026-11-21), and the owner's commit (`afterOwnerChange`, `commit-execution-state`) commits the
 * Reject itself, so the next attempt starts from a clean checkout. Refusals and replay as
 * {@link confirmAgentResult} (with Git on, `WORKFLOW_ATTEMPT_COMMIT_REQUIRED` too while the
 * attempt's own commit has not run or failed); empty feedback is `WORKFLOW_INPUT_INVALID`. Saved while
 * an agent Turn holds the checkout, as a Confirm is.
 */
export async function rejectAgentResult(
  dependencies: AgentAttemptDependencies,
  input: RejectAgentResultInput,
): Promise<RejectAgentResultResult | SavedAnswerResult> {
  assertRequest(input, 'rejects an agent’s result');
  if (await decidesHeldSuspension(dependencies, input, 'reject')) {
    return rejectHeldSuspension(dependencies, input);
  }

  if (input.feedback.length > FEEDBACK_MAX) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      `The feedback is longer than ${String(FEEDBACK_MAX)} characters.`,
    );
  }

  return answered(await rejectResult(dependencies, input, 'request'));
}

async function rejectResult(
  dependencies: AgentAttemptDependencies,
  input: RejectAgentResultInput,
  source: DecisionSource,
): Promise<RejectAgentResultResult | SavedAnswerResult | undefined> {
  const { workflow } = dependencies;
  const operation = workflow.operation ?? ((work) => work());

  return operation(async () => {
    const decided = await decideInSection(
      dependencies,
      input,
      { decision: 'reject', feedback: input.feedback },
      source,
      (snapshot, record) => planReject(dependencies, snapshot, record, input),
    );
    if (decided.kind !== 'decided') {
      return decided.kind === 'saved' ? decided.saved : undefined;
    }

    const { result, stepTitle } = decided.result;
    // The owner's run write is an owner change: committed by the owner's commit at once, never left
    // for the next attempt to build on (its commit would then refuse it as mixed).
    const postActions =
      (await workflow.postActions?.afterOwnerChange?.({
        subject: input.subject,
        operationIds: decided.operationIds,
        phrase: `reject the result of "${stepTitle}"${ofSubject(input.subject)}`,
        details: [`Step ${input.step}, attempt ${input.attempt}.`],
      })) ?? [];

    return { ...result, postActions };
  });
}

async function planReject(
  dependencies: AgentAttemptDependencies,
  snapshot: ExecutionSnapshot,
  record: AttemptRecord,
  input: RejectAgentResultInput,
): Promise<
  DecisionPlan<{
    readonly result: Omit<RejectAgentResultResult, 'postActions'>;
    readonly stepTitle: string;
  }>
> {
  const { workflow } = dependencies;
  const { subject } = input;
  const digest = requestDigest('reject', input);
  assertNotDecidedByAnother(record, 'reject', digest);
  const loaded = loadSubject(workflow.catalogue, snapshot, subject);
  const context: AdvanceContext = {
    set: new ExecutionWorkingSet(snapshot, workflow.catalogue),
    catalogue: workflow.catalogue,
    at: isoNow(workflow),
  };
  const decision = decide(loaded.definition, loaded.run, {
    kind: 'reject',
    at: context.at,
    step: input.step,
    attempt: input.attempt,
    actor: input.actor,
    feedback: input.feedback,
    requestDigest: digest,
  });
  if (!decision.replayed) {
    await assertNoAttemptCommitWait(workflow.holds, subject.specId);
    context.set.setRun(subject, decision.nextRun);
  }

  return {
    change: decision.replayed
      ? {}
      : {
          ...context.set.change(),
          summary: decisionSummaries(input)[1],
        },
    result: {
      result: {
        subject,
        position: decision.nextRun.position,
        continuation: recordedContinuation(context, loaded, decision),
        ...(decision.replayed ? { replayed: true as const } : {}),
      },
      stepTitle: findStep(loaded.definition, input.step)?.title ?? input.step,
    },
  };
}

/**
 * Applies the answer the journal holds, as the owner's own Confirm or Reject would now: with the same
 * request id, so an answer the run records already is a replay. `undefined`: nothing was written, because it
 * was withdrawn meanwhile, or was applied before and the run does not record it any more.
 */
export async function applyAnswer(
  dependencies: AgentAttemptDependencies,
  journal: AgentAttemptJournal,
  answer: SavedOwnerAnswer,
): Promise<{ readonly postActions: readonly PostActionResult[] } | undefined> {
  const input = {
    subject: journal.subject,
    step: journal.step,
    attempt: journal.attempt,
    actor: answer.actor,
    requestId: answer.requestId,
  };
  const applied =
    answer.decision === 'confirm'
      ? await confirmResult(
          dependencies,
          { ...input, confirmsDigest: answer.confirmsDigest! },
          'saved-answer',
        )
      : await rejectResult(dependencies, { ...input, feedback: answer.feedback! }, 'saved-answer');

  return applied && 'postActions' in applied ? applied : undefined;
}

/**
 * The attempt as its run records it now, whatever its Task's manifest says. `undefined`: the state reads and
 * holds no such Specification, run or attempt, as on another branch of the checkout. It rejects while the
 * state does not read, or the run is broken and says nothing of a decision.
 */
async function recordedAttemptOf(
  { workflow }: AgentAttemptDependencies,
  { subject, step, attempt }: Pick<AgentResultDecisionInput, 'subject' | 'step' | 'attempt'>,
): Promise<AttemptRecord | undefined> {
  let snapshot: ExecutionSnapshot;
  try {
    snapshot = await workflow.store.read(subject.specId);
  } catch (error) {
    if (
      error instanceof SpecificationMissingError ||
      (error instanceof SpecificationError && error.code === 'SPEC_NOT_FOUND')
    ) {
      return undefined;
    }

    throw error;
  }

  const run =
    subject.kind === 'task'
      ? findTask(snapshot, subject.taskId).run?.value.run
      : snapshot.specification?.value.run;
  const record = run?.attempts.find((entry) => entry.step === step && entry.attempt === attempt);
  const decided = record?.confirmation !== undefined && record.confirmation.state !== 'pending';
  if (subject.kind === 'task' && run && !decided && !isRunJustified(workflow.catalogue, run)) {
    brokenTask(subject.taskId);
  }

  return record;
}

/**
 * How the owner decided the result of an attempt, `undefined` while it waits. `known` is the attempt's
 * journal: it says so too when the run is not in the checkout. Without one the attempt has to be there.
 */
export async function decisionOf(
  dependencies: AgentAttemptDependencies,
  input: Pick<AgentResultDecisionInput, 'subject' | 'step' | 'attempt'>,
  known: AgentAttemptJournal | undefined,
): Promise<'confirmed' | 'rejected' | undefined> {
  const record = known
    ? await recordedAttemptOf(dependencies, input)
    : attemptRecordOf(
        dependencies,
        await dependencies.workflow.store.read(input.subject.specId),
        input,
      );
  const state = (record ?? known)?.confirmation?.state;

  return state === 'pending' ? undefined : state;
}

/**
 * Whether the run records the answer as the owner's decision already; not when there is no such run. It
 * rejects while the state does not read (a merge with conflicts): then nothing tells.
 */
export async function isAnswerRecorded(
  dependencies: AgentAttemptDependencies,
  journal: AgentAttemptJournal,
  answer: SavedOwnerAnswer,
): Promise<boolean> {
  const record = await recordedAttemptOf(dependencies, journal);

  return record !== undefined && isDecidedBy(record, journal, answer);
}
