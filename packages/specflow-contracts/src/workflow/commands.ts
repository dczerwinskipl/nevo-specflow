import { Type, type Static } from 'typebox';

import {
  TASK_STATUS_REASON_MAX_LENGTH,
  TASKS_PER_SPECIFICATION_MAX,
} from '../documents/task-resource-files';
import { GitOperationSchema } from '../documents/checkout-git';
import { SpecIdSchema, TaskIdSchema } from '../identifiers';
import { WorkflowActorSchema } from './actor';
import {
  ATTENTION_REASONS,
  AgentAttemptWorkSchema,
  AgentOptionSchema,
  AgentUnavailableOptionSchema,
  AGENT_INTERRUPT_UNAVAILABLE_REASONS,
  StartBlockerSchema,
  BlockingTaskSchema,
  ExitBlockerSchema,
  LAUNCH_BLOCKERS,
  LaunchSchema,
  SessionSelectionSchema,
  GateStatusSchema,
  OpenTaskSchema,
  UndecidedTaskSchema,
  OpenDecisionSchema,
  OpenNoteSchema,
  SavedAnswerSchema,
  WorkflowAttemptRefSchema,
  WorkflowRunPositionSchema,
  WorkflowStepSchema,
  WorkflowSubjectSchema,
  TERMINAL_OUTCOMES,
} from './projection';
import { SESSION_POLICIES, TransitionVerdictSchema } from '../documents/workflow-definition-files';
import {
  FINDING_TEXT_MAX_LENGTH,
  FindingEntriesSchema,
  FindingIdSchema,
} from '../documents/review-findings';
import { FindingChangeSchema, FindingSchema } from './findings';
import { AGENT_OWNER_NOTE_MAX_LENGTH } from '../documents/agent-commands';
import { AgentTaskChangeSchema } from '../sessions/model';

/**
 * The owner commands on a workflow subject and their results. The actor is never part of a request:
 * the Runtime derives it from the authenticated caller.
 */

export const WorkflowSpecParamsSchema = Type.Object(
  { specId: SpecIdSchema },
  { additionalProperties: false },
);
export const WorkflowTaskParamsSchema = Type.Object(
  { specId: SpecIdSchema, taskId: TaskIdSchema },
  { additionalProperties: false },
);

const literals = <const T extends readonly string[]>(values: T) =>
  Type.Unsafe<T[number]>(Type.Union(values.map((value) => Type.Literal(value))));

const StepId = Type.String({ minLength: 1, maxLength: 200 });

/** The idempotency key of an owner request (a UUID): a repeat returns the same outcome. */
const RequestIdSchema = Type.String({
  pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
});

/** Start (or resume) the next step of the owner. */
export const StartWorkflowRequestSchema = Type.Object(
  {
    /**
     * Task first start: the workflow revision the owner confirmed (`actions.start.expectedWorkflowRevision`
     * of the projection). When the live workflow is another revision the start is refused with
     * `WORKFLOW_DEFINITION_CHANGED`.
     */
    expectedWorkflowRevision: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 128,
        description:
          'Revision confirmed in the workflow projection before first Task start; a mismatch refuses WORKFLOW_DEFINITION_CHANGED.',
      }),
    ),
  },
  { additionalProperties: false },
);
export type StartWorkflowRequest = Static<typeof StartWorkflowRequestSchema>;

export const ReevaluateWaitRequestSchema = WorkflowAttemptRefSchema;
export type ReevaluateWaitRequest = Static<typeof ReevaluateWaitRequestSchema>;
/** Notes a completed Specification left open; only a workflow with `openNotesAtCompletion` does. */
const OpenNotesLeftSchema = Type.Integer({
  minimum: 1,
  description:
    'The Specification completed with this many agent notes open, which its workflow allows; they stay open and readable.',
});

export const ReevaluateWaitResultSchema = Type.Object({
  ...WorkflowAttemptRefSchema.properties,
  status: literals(['settled', 'already-settled'] as const),
  openNotesLeft: Type.Optional(OpenNotesLeftSchema),
});
export type ReevaluateWaitResult = Static<typeof ReevaluateWaitResultSchema>;

/** A draft Task a step that produces Tasks proposes (`TaskProposal` of the Engine). */
export const TaskProposalSchema = Type.Object(
  {
    id: TaskIdSchema,
    title: Type.String({ minLength: 1, maxLength: 200 }),
    summary: Type.Optional(Type.String({ maxLength: 2000 })),
    type: Type.String({ minLength: 1, maxLength: 200 }),
    dependsOn: Type.Optional(Type.Array(TaskIdSchema, { maxItems: 100 })),
  },
  { additionalProperties: false },
);
export type TaskProposal = Static<typeof TaskProposalSchema>;

/**
 * An explicit status decision of a Specification finish (`TaskDecision` of the Engine; the CLI's
 * `--task-decisions-file`), applied after `tasks` and before the transition's effects.
 */
export const TaskDecisionSchema = Type.Object(
  {
    taskId: TaskIdSchema,
    status: Type.Union([Type.Literal('ready'), Type.Literal('on-hold'), Type.Literal('cancelled')]),
    reason: Type.Optional(Type.String({ maxLength: TASK_STATUS_REASON_MAX_LENGTH })),
  },
  { additionalProperties: false },
);
export type TaskDecision = Static<typeof TaskDecisionSchema>;

/**
 * Finish the active attempt of the owner. Repeating the same request returns the recorded result
 * with `replayed: true`; another request for that attempt is `WORKFLOW_ATTEMPT_MISMATCH`.
 */
export const FinishWorkflowRequestSchema = Type.Object(
  {
    step: StepId,
    attempt: Type.Integer({ minimum: 1 }),
    /** The result that selects the transition (`actions.finish.transitions[].result`). */
    result: Type.Optional(Type.String({ maxLength: 200 })),
    feedback: Type.Optional(Type.String({ maxLength: 20_000 })),
    artifacts: Type.Optional(Type.Array(Type.String({ maxLength: 1000 }), { maxItems: 100 })),
    /**
     * The findings this finish raises, and what it says about the run's findings. They are recorded
     * with the result and take effect with it. An entry that does not hold refuses the finish.
     */
    findings: Type.Optional(FindingEntriesSchema),
    /**
     * Required by, and only allowed for, a step that produces Tasks (`produces: tasks` in the
     * projection): the complete list of the Specification's draft Tasks after the finish, possibly
     * empty. A listed draft is revised, an unlisted one cancelled.
     */
    tasks: Type.Optional(
      Type.Array(TaskProposalSchema, {
        maxItems: 100,
        description:
          'Complete list of draft Tasks owned by this producing step; omitted owned drafts are cancelled, unrelated drafts unaffected.',
      }),
    ),
    /**
     * Only for a Specification step: status decisions on its Tasks, applied after `tasks` and
     * before the transition's effects; one decision that is not allowed rejects the whole finish. A
     * finish to `terminal completed` is judged after them, so it may cancel the open Tasks
     * (`resolvableByFinish` in the projection).
     */
    taskDecisions: Type.Optional(
      Type.Array(TaskDecisionSchema, {
        maxItems: TASKS_PER_SPECIFICATION_MAX,
        description:
          'Specification-only Task status decisions, applied after tasks and before transition effects; a Task finish rejects this field.',
      }),
    ),
  },
  { additionalProperties: false },
);
export type FinishWorkflowRequest = Static<typeof FinishWorkflowRequestSchema>;

/** The changed files one agent finish proposal declares at most (the dirty set's bound). */
export const AGENT_CHANGED_PATHS_MAX = 500;
/** The longest checkout-relative path a finish proposal declares. */
export const AGENT_CHANGED_PATH_LENGTH_MAX = 1024;

/**
 * An agent's finish proposal for its own attempt (agent step execution, D12): the owner's finish input and the
 * files outside SpecFlow's own folders the attempt changed (`changes.paths`, B3). Absent `changes`:
 * SpecFlow takes the changed files it detects (what is uncommitted outside the Specification
 * directories and SpecFlow's namespace and not its own write). Present, the declared set must equal
 * that set: an undeclared changed file or a declared file that is not changed refuses the proposal
 * (`WORKFLOW_UNDECLARED_CHANGES`); `paths: []` declares that the attempt changed no file. With Git
 * off nothing is detected or checked, so absent `changes` carries no file.
 */
/**
 * What an agent proposes for its uncommitted work when it suspends the step with an escalating
 * result (#328): `commit` as work in progress, `set-aside` or `discard` (secured on a private ref
 * and cleaned from the checkout, recoverable). Applied without the owner only when the transition
 * delegates it (`work.delegated`); otherwise the owner's Confirm starts from it.
 */
export const AgentFinishWorkSchema = Type.Union([
  Type.Literal('commit'),
  Type.Literal('set-aside'),
  Type.Literal('discard'),
]);
export type AgentFinishWork = Static<typeof AgentFinishWorkSchema>;

export const AgentFinishProposalRequestSchema = Type.Object(
  {
    ...FinishWorkflowRequestSchema.properties,
    /** An escalating result only: what the agent proposes for its uncommitted work. */
    work: Type.Optional(AgentFinishWorkSchema),
    changes: Type.Optional(
      Type.Object(
        {
          /**
           * Checkout-relative paths with `/` separators, as `git status` names them; each once. An
           * empty list declares no changed file.
           */
          paths: Type.Array(
            Type.String({ minLength: 1, maxLength: AGENT_CHANGED_PATH_LENGTH_MAX }),
            { maxItems: AGENT_CHANGED_PATHS_MAX },
          ),
        },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);
export type AgentFinishProposalRequest = Static<typeof AgentFinishProposalRequestSchema>;

/** Send the run back to a declared step it already reached. */
export const ReturnWorkflowRequestSchema = Type.Object(
  {
    step: StepId,
    /** Why; carried to the step as its handoff feedback. Required by some returns. */
    reason: Type.Optional(Type.String({ maxLength: 20_000 })),
  },
  { additionalProperties: false },
);
export type ReturnWorkflowRequest = Static<typeof ReturnWorkflowRequestSchema>;

/** End a Specification without realizing it. Final. */
export const AbandonSpecificationRequestSchema = Type.Object(
  { reason: Type.String({ minLength: 1, maxLength: 2000 }) },
  { additionalProperties: false },
);
export type AbandonSpecificationRequest = Static<typeof AbandonSpecificationRequestSchema>;

export const WorkflowContinuationSchema = Type.Union([
  Type.Object({
    kind: Type.Literal('none'),
    reason: Type.Union([
      Type.Literal('terminal'),
      Type.Literal('waiting-for-tasks'),
      Type.Literal('on-hold'),
      /** An agent's result waits for the owner's Confirm or Reject (D17). */
      Type.Literal('awaiting-confirmation'),
      /**
       * Every Task is closed, but the wait step would complete the Specification while decision
       * requests are open (#328 S2): it stays on the wait step until they are settled.
       */
      Type.Literal('decisions-open'),
      /** The same while files of the agent notes do not read back. */
      Type.Literal('notes-unreadable'),
      /** The same while notes nobody accounted for are open. */
      Type.Literal('notes-open'),
    ]),
  }),
  Type.Object({
    kind: Type.Literal('continue'),
    step: StepId,
    launch: LaunchSchema,
  }),
  Type.Object({
    kind: Type.Literal('attention'),
    step: StepId,
    reason: literals(ATTENTION_REASONS),
    taskIds: Type.Optional(Type.Array(TaskIdSchema)),
    /** For `tasks-stuck`: each Task of `taskIds` with why it blocks. */
    blocking: Type.Optional(Type.Array(BlockingTaskSchema)),
    archetype: Type.Optional(Type.String()),
    provider: Type.Optional(Type.String()),
    suggestion: Type.Optional(LaunchSchema),
    blocker: Type.Optional(literals(LAUNCH_BLOCKERS)),
  }),
]);

export const StartWorkflowResultSchema = Type.Object({
  kind: Type.Union([Type.Literal('started'), Type.Literal('resumed'), Type.Literal('terminal')]),
  subject: WorkflowSubjectSchema,
  /** The step and attempt now active; absent for `terminal`. */
  step: Type.Optional(WorkflowStepSchema),
  attempt: Type.Optional(Type.Integer({ minimum: 1 })),
});
export type StartWorkflowResult = Static<typeof StartWorkflowResultSchema>;

/**
 * What the host did once the finish was recorded (`commit-execution-state`: commit the
 * Specification's execution state when auto-commit is off; `attempt-commit`: the one commit of an
 * agent attempt, D15, its documents, Tasks, execution state and declared files, whatever the commit
 * policy). A failed post action does not fail the finish; its `message` is display-only.
 */
const PostActionName = Type.Union([
  Type.Literal('commit-execution-state'),
  Type.Literal('attempt-commit'),
  Type.Literal('work-snapshot'),
]);

const HeldPathsSchema = Type.Object({
  edited: Type.Array(Type.String()),
  paths: Type.Array(Type.String()),
  shared: Type.Optional(Type.Array(Type.String())),
  /**
   * Files of earlier uncommitted operations that cannot be separated from this change (they wrote
   * its files and others): the whole change is held, nothing of it committed.
   */
  inseparable: Type.Optional(Type.Array(Type.String())),
});

export const PostActionResultSchema = Type.Union([
  Type.Object({
    action: PostActionName,
    status: Type.Literal('completed'),
    commit: Type.Optional(
      Type.Object({ sha: Type.Optional(Type.String()), paths: Type.Array(Type.String()) }),
    ),
    /**
     * Execution state left uncommitted: because someone edited it since the Engine wrote it
     * (`edited`), or a shared file (`tasks/index.yaml`, `.execution/specification.yaml`) the
     * operation wrote that also holds another uncommitted operation's change (`shared`, the owner
     * commits it from Repository); `paths` everything held, with what travels with them (an
     * operation is never split).
     */
    held: Type.Optional(HeldPathsSchema),
    /**
     * `work-snapshot` (ADR 0037): the commit that secures the agent's set-aside or discarded files (`sha`, on
     * top of `base`) and how many files it holds; absent when none differed from HEAD.
     */
    snapshot: Type.Optional(
      Type.Object({ sha: Type.String(), base: Type.String(), files: Type.Integer({ minimum: 0 }) }),
    ),
  }),
  /**
   * `reason`: `git-disabled`, `auto-commit-on`, `nothing-to-commit`, or `no-operation` (the change
   * names no operation to commit, a replayed finish: nothing was committed now, and files it left
   * uncommitted are the owner's to commit from Repository), or `agent-working` (a decision made while
   * an agent works: it is committed once that agent's Turn ended).
   */
  Type.Object({ action: PostActionName, status: Type.Literal('skipped'), reason: Type.String() }),
  Type.Object({
    action: PostActionName,
    status: Type.Literal('failed'),
    code: Type.String(),
    message: Type.String(),
    /** What Git itself said, cleaned and bounded, when it refused the commit. */
    gitMessage: Type.Optional(Type.String()),
    /**
     * `commit-execution-state`: the workflow state it left uncommitted (`WORKFLOW_ATTEMPT_COMMIT_REQUIRED`:
     * tied to an agent attempt whose commit waits; `WORKFLOW_STATE_CORRUPT`: an agent attempt's
     * record cannot be read), with the hand-edited ones in `edited` and the held shared files in
     * `shared`.
     */
    held: Type.Optional(HeldPathsSchema),
  }),
]);
export type PostActionResult = Static<typeof PostActionResultSchema>;

export const FinishWorkflowResultSchema = Type.Object({
  subject: WorkflowSubjectSchema,
  transition: Type.String(),
  position: WorkflowRunPositionSchema,
  continuation: WorkflowContinuationSchema,
  createdTasks: Type.Array(TaskIdSchema),
  specification: Type.Optional(WorkflowContinuationSchema),
  openNotesLeft: Type.Optional(OpenNotesLeftSchema),
  /** The request repeated the last finish: nothing changed, the result is the recorded one. */
  replayed: Type.Optional(
    Type.Literal(true, {
      description: 'Same successful finish was replayed; no workflow state transition was rerun.',
    }),
  ),
  /** The post actions that ran after the finish; absent when none ran. */
  postActions: Type.Optional(
    Type.Array(PostActionResultSchema, {
      description:
        'Effects attempted after the finish was recorded; their failure does not undo the successful finish.',
    }),
  ),
});
export type FinishWorkflowResult = Static<typeof FinishWorkflowResultSchema>;

/**
 * The owner's **Retry commit** of a finished agent attempt whose commit failed (D15): the attempt
 * `step#attempt` of the subject, as the Now block and Close name it.
 */
export const RetryAttemptCommitRequestSchema = Type.Object(
  { step: StepId, attempt: Type.Integer({ minimum: 1 }) },
  { additionalProperties: false },
);
export type RetryAttemptCommitRequest = Static<typeof RetryAttemptCommitRequestSchema>;

/** What the retried attempt commit reported (`attempt-commit`: completed, skipped or failed). */
export const RetryAttemptCommitResultSchema = Type.Object({
  postActions: Type.Array(PostActionResultSchema),
});
export type RetryAttemptCommitResult = Static<typeof RetryAttemptCommitResultSchema>;

/**
 * The owner's **Confirm** of an agent's result that waits for them (D17, `actions.confirm`): the
 * attempt `step#attempt` the owner was shown. `requestId` is the idempotency key: the same request
 * again returns the recorded decision with `replayed: true`; a confirm or reject of an attempt
 * another request decided is `WORKFLOW_ATTEMPT_MISMATCH`.
 */
export const ConfirmWorkflowRequestSchema = Type.Object(
  {
    requestId: RequestIdSchema,
    step: StepId,
    attempt: Type.Integer({ minimum: 1 }),
    /**
     * The projection's `confirmsDigest` the owner was shown: Confirm applies exactly that, and is
     * refused `WORKFLOW_CONFIRMATION_CHANGED` (naming what it would apply now) when it changed.
     */
    confirmsDigest: Type.String({ pattern: '^[0-9a-f]{64}$' }),
    /**
     * A held suspension's work (ADR 0037): `commit` (default) as work in progress, `set-aside` or
     * `discard`: its files are secured on a private ref and cleaned from the checkout (Restore
     * brings them back at the next start of the step). `discard` needs `confirmDestructive`.
     */
    work: Type.Optional(literals(['commit', 'set-aside', 'discard'] as const)),
    confirmDestructive: Type.Optional(Type.Literal(true)),
  },
  { additionalProperties: false },
);
export type ConfirmWorkflowRequest = Static<typeof ConfirmWorkflowRequestSchema>;

/**
 * The owner's **Reject** of that result (`actions.reject`): the step goes back to ready to start
 * with `feedback` (required) as its handoff; nothing the agent wrote is undone (it was committed
 * with its attempt when the attempt finished).
 */
export const RejectWorkflowRequestSchema = Type.Object(
  {
    requestId: RequestIdSchema,
    step: StepId,
    attempt: Type.Integer({ minimum: 1 }),
    feedback: Type.String({ minLength: 1, maxLength: 20_000 }),
    /**
     * A held suspension's `heldSuspension.confirmsDigest` as shown: required to reject a held
     * suspension (a retried Reject then never rejects a later suspension of the attempt); not
     * sent for a result that waits for confirmation.
     */
    rejectsDigest: Type.Optional(Type.String({ pattern: '^[0-9a-f]{64}$' })),
  },
  { additionalProperties: false },
);
export type RejectWorkflowRequest = Static<typeof RejectWorkflowRequestSchema>;

/**
 * Confirm or Reject while an agent works in the checkout: the answer is saved and applied after that
 * agent, before any other one starts (ADR 0049). It is judged like one that is applied at once, so the
 * same refusals come now. The same request again returns it with `replayed: true`; another one is
 * refused `WORKFLOW_ANSWER_SAVED` until this one is withdrawn.
 */
export const SavedAnswerResultSchema = Type.Object({
  subject: WorkflowSubjectSchema,
  answer: SavedAnswerSchema,
  replayed: Type.Optional(Type.Literal(true)),
});
export type SavedAnswerResult = Static<typeof SavedAnswerResultSchema>;

/**
 * The owner takes a saved answer back (`actions.withdrawAnswer`): the result waits for them again.
 * With no answer saved and nothing decided it was withdrawn already. Refused `WORKFLOW_ANSWER_SAVED`
 * while another answer than the named one is saved, and `WORKFLOW_ATTEMPT_MISMATCH` once the result is
 * decided (`details.resultDecision`).
 */
export const WithdrawAnswerRequestSchema = Type.Object(
  {
    /** The `requestId` of the answer the owner was shown. */
    requestId: RequestIdSchema,
    step: StepId,
    attempt: Type.Integer({ minimum: 1 }),
  },
  { additionalProperties: false },
);
export type WithdrawAnswerRequest = Static<typeof WithdrawAnswerRequestSchema>;

export const WithdrawAnswerResultSchema = Type.Object({
  subject: WorkflowSubjectSchema,
  withdrawnAt: Type.String(),
  /**
   * What was taken back, to show it once more. SpecFlow does not keep it, and a repeated withdrawal has
   * none: a client that needs the feedback takes it from `position.answer` before it withdraws.
   */
  answer: Type.Optional(
    Type.Object({
      decision: SavedAnswerSchema.properties.decision,
      feedback: SavedAnswerSchema.properties.feedback,
    }),
  ),
});
export type WithdrawAnswerResult = Static<typeof WithdrawAnswerResultSchema>;

/**
 * The confirmed result: the transition taken and what follows, as after a finish, and what the
 * owner's post actions reported (`postActions`: the commit of the workflow state, as after an
 * owner's finish; a replay runs them again). The agent's attempt commit ran when it finished.
 */
const ConfirmedResultSchema = Type.Object({
  subject: WorkflowSubjectSchema,
  transition: Type.String(),
  position: WorkflowRunPositionSchema,
  continuation: WorkflowContinuationSchema,
  specification: Type.Optional(WorkflowContinuationSchema),
  replayed: Type.Optional(Type.Literal(true)),
  postActions: Type.Array(PostActionResultSchema),
});
/** Applied, or saved (`answer`) while an agent works in the checkout. */
export const ConfirmWorkflowResultSchema = Type.Union([
  ConfirmedResultSchema,
  SavedAnswerResultSchema,
]);
export type ConfirmWorkflowResult = Static<typeof ConfirmWorkflowResultSchema>;

const RejectedResultSchema = Type.Object({
  subject: WorkflowSubjectSchema,
  position: WorkflowRunPositionSchema,
  /** What follows a rejected result; absent for a rejected suspension (`continues`). */
  continuation: Type.Optional(WorkflowContinuationSchema),
  /**
   * A rejected suspension (#328): the attempt `step#attempt` stays open and its agent continues it
   * (Continue); the owner's feedback is queued for that Turn. Nothing was committed.
   */
  continues: Type.Optional(Type.Object({ step: StepId, attempt: Type.Integer({ minimum: 1 }) })),
  replayed: Type.Optional(Type.Literal(true)),
  /** The owner's commit of the Reject (`commit-execution-state`), as after Confirm. */
  postActions: Type.Array(PostActionResultSchema),
});
/** Applied, or saved (`answer`) while an agent works in the checkout. */
export const RejectWorkflowResultSchema = Type.Union([
  RejectedResultSchema,
  SavedAnswerResultSchema,
]);
export type RejectWorkflowResult = Static<typeof RejectWorkflowResultSchema>;

/**
 * The owner decides an open finding of the subject's run outside a finish (ADR 0040): it is not a
 * problem (`rejected`), or its risk is accepted. Either closes the finding for good.
 */
export const DecideFindingRequestSchema = Type.Object(
  {
    finding: FindingIdSchema,
    state: Type.Union([Type.Literal('rejected'), Type.Literal('risk-accepted')]),
    reason: Type.String({ minLength: 1, maxLength: FINDING_TEXT_MAX_LENGTH }),
  },
  { additionalProperties: false },
);
export type DecideFindingRequest = Static<typeof DecideFindingRequestSchema>;

export const DecideFindingResultSchema = Type.Object({
  subject: WorkflowSubjectSchema,
  finding: FindingSchema,
  /** The same decision was recorded already; nothing changed. */
  replayed: Type.Optional(Type.Literal(true)),
  /** The owner's commit of the decision (`commit-execution-state`); absent where none runs. */
  postActions: Type.Optional(Type.Array(PostActionResultSchema)),
});
export type DecideFindingResult = Static<typeof DecideFindingResultSchema>;

/**
 * A person answers an open finding of another step in the attempt they work on, before they finish it:
 * they fixed it (the text is optional), or they dispute it with a reason. `answer: null` removes their
 * own answer. The answer closes nothing and stays however the attempt ends.
 */
export const AnswerFindingRequestSchema = Type.Object(
  {
    step: StepId,
    attempt: Type.Integer({ minimum: 1 }),
    finding: FindingIdSchema,
    answer: Type.Union([
      Type.Object(
        {
          kind: Type.Literal('addressed'),
          text: Type.Optional(Type.String({ maxLength: FINDING_TEXT_MAX_LENGTH })),
        },
        { additionalProperties: false },
      ),
      Type.Object(
        {
          kind: Type.Literal('disputed'),
          text: Type.String({ minLength: 1, maxLength: FINDING_TEXT_MAX_LENGTH }),
        },
        { additionalProperties: false },
      ),
      Type.Null(),
    ]),
    /**
     * The `at` of the finding's latest answer of this attempt as the client shows it, `null` when it
     * shows none. Another one is refused (`WORKFLOW_STATE_CONFLICT`): it was saved elsewhere since.
     */
    expectedAt: Type.Union([Type.String({ maxLength: 40 }), Type.Null()]),
  },
  { additionalProperties: false },
);
export type AnswerFindingRequest = Static<typeof AnswerFindingRequestSchema>;

export const AnswerFindingResultSchema = Type.Object({
  subject: WorkflowSubjectSchema,
  finding: FindingSchema,
  /** The answer was saved, or removed, already; nothing changed. */
  replayed: Type.Optional(Type.Literal(true)),
});
export type AnswerFindingResult = Static<typeof AnswerFindingResultSchema>;

/** Every finding of a subject's run, the closed ones included, in the order it was raised. */
export const FindingListSchema = Type.Object({
  subject: WorkflowSubjectSchema,
  findings: Type.Array(FindingSchema),
  /** What a result waiting for the owner's confirmation says about findings. */
  pending: Type.Array(FindingChangeSchema),
});
export type FindingList = Static<typeof FindingListSchema>;

/**
 * What the owner's Return did (D19): `returned`, the run moved back now; `return-requested`, an
 * agent's Turn of the active attempt may still run: the return is recorded on the attempt, the
 * Runtime stopped the Turn, and the return applies once the agent's process is proven stopped (the
 * projection shows it as `agentAttempt.returnRequest` until then).
 */
export const ReturnWorkflowResultSchema = Type.Union([
  Type.Object({
    kind: Type.Literal('returned'),
    subject: WorkflowSubjectSchema,
    position: WorkflowRunPositionSchema,
    continuation: WorkflowContinuationSchema,
    /** The owner's commit of the return (`commit-execution-state`); absent where none runs. */
    postActions: Type.Optional(Type.Array(PostActionResultSchema)),
  }),
  Type.Object({
    kind: Type.Literal('return-requested'),
    subject: WorkflowSubjectSchema,
    /** The return target. */
    to: StepId,
    attemptId: Type.String(),
    step: StepId,
    attempt: Type.Integer({ minimum: 1 }),
    sessionId: Type.String(),
    turnId: Type.String(),
    requestedAt: Type.String(),
    /** The Runtime's stop of the Turn was sent, or failed (Stop again); absent offline. */
    stop: Type.Optional(literals(['sent', 'failed'] as const)),
  }),
]);
export type ReturnWorkflowResult = Static<typeof ReturnWorkflowResultSchema>;

export const AbandonSpecificationResultSchema = Type.Object({
  specId: SpecIdSchema,
  abandonment: Type.Object({
    sequence: Type.Integer({ minimum: 1 }),
    at: Type.String(),
    reason: Type.String(),
    actor: WorkflowActorSchema,
    from: WorkflowRunPositionSchema,
  }),
  /** The Tasks this abandon cancelled and the Task runs it ended, in id order. */
  cancelledTasks: Type.Array(TaskIdSchema),
  abandonedTaskRuns: Type.Array(TaskIdSchema),
});
export type AbandonSpecificationResult = Static<typeof AbandonSpecificationResultSchema>;

/**
 * Stable refusal codes. They mirror the Engine's workflow error codes; the contract test of the
 * Runtime keeps the two lists equal. `WORKFLOW_UNAVAILABLE` is the Runtime's own (no Engine); the `CONTROL_LOCK_*` codes are the project lock's and `PROJECT_HOME_MISMATCH` is the Project Home's.
 */
export const WORKFLOW_ERROR_CODES = [
  'WORKFLOW_DEFINITION_CHANGED',
  'WORKFLOW_ATTEMPT_MISMATCH',
  'WORKFLOW_POSITION_INVALID',
  'WORKFLOW_INPUT_INVALID',
  'WORKFLOW_RETURN_NOT_ALLOWED',
  'WORKFLOW_EXECUTOR_NOT_ALLOWED',
  'WORKFLOW_STATE_CORRUPT',
  'WORKFLOW_NOT_CONFIGURED',
  'WORKFLOW_SUBJECT_NOT_FOUND',
  'WORKFLOW_SPECIFICATION_NOT_STARTED',
  'WORKFLOW_TASK_BLOCKED',
  'WORKFLOW_DEPENDENCY_UNSATISFIED',
  'WORKFLOW_STATE_CONFLICT',
  'WORKFLOW_TASK_EXISTS',
  /**
   * Another agent note, or another change of a note, has the id of the one being made (the same
   * request with other content).
   */
  'WORKFLOW_NOTE_EXISTS',
  /** The note's effective status does not allow the change (resolve or reject an open note, reopen a closed one). */
  'WORKFLOW_NOTE_STATE_INVALID',
  /** The note changed since the caller read it (another revision); nothing of it was changed. */
  'WORKFLOW_NOTE_CHANGED',
  /** A Task attempt's Turn changes only the notes about its own Task. */
  'WORKFLOW_NOTE_OUT_OF_SCOPE',
  'WORKFLOW_TASK_TYPE_NOT_ALLOWED',
  'WORKFLOW_TASK_TYPE_IMMUTABLE',
  'WORKFLOW_DEFINITION_MISSING',
  'WORKFLOW_TASK_CONTEXT_UNRESOLVED',
  'WORKFLOW_TASK_REVISION_CONFLICT',
  'WORKFLOW_TASK_NOT_REMOVABLE',
  'WORKFLOW_TASK_BUSY',
  'WORKFLOW_SPECIFICATION_ENDED',
  'WORKFLOW_SPECIFICATION_BUSY',
  'WORKFLOW_EXIT_BLOCKED',
  'WORKFLOW_GATE_UNSATISFIED',
  'WORKFLOW_TASKS_OPEN',
  /** A Specification cannot enter a wait step while Tasks are drafts or escalated: `undecidedTasks`. */
  'WORKFLOW_TASKS_UNDECIDED',
  /** A Specification cannot complete while decision requests are open (#328 S2): `openDecisions`. */
  'WORKFLOW_DECISIONS_OPEN',
  /** A Specification cannot complete while notes nobody accounted for are open: `openNotes`. */
  'WORKFLOW_NOTES_OPEN',
  /** An agent's finish completes its Task without saying what happened to a note given to it. */
  'WORKFLOW_NOTES_UNACCOUNTED',
  'WORKFLOW_FINDINGS_OPEN',
  'WORKFLOW_FINDING_STATE_INVALID',
  'WORKFLOW_OWNER_DECISION_REQUIRED',
  /**
   * What the owner's Confirm of an agent's result would apply (the drafts it approves, their content,
   * the Task decisions) is not what they were shown (`confirmsDigest`): read the result again.
   */
  'WORKFLOW_CONFIRMATION_CHANGED',
  /**
   * The owner's answer to an agent's result is saved and not applied yet: another answer needs its
   * withdrawal first, and no agent starts before it was applied.
   */
  'WORKFLOW_ANSWER_SAVED',
  /**
   * With Git on, the owner's Confirm or Reject of an agent's result while its attempt commit has not
   * run or failed: the agent's work is committed on its own first (retry the attempt commit), then
   * Confirm or Reject applies.
   */
  'WORKFLOW_ATTEMPT_COMMIT_REQUIRED',
  /**
   * An agent's suspension of its step with uncommitted work waits for the owner's Confirm or Reject:
   * a new attempt in that checkout, a Continue or Return of that attempt and an abandon of its
   * Specification are refused until then (or until the owner took the attempt over).
   */
  'WORKFLOW_SUSPENSION_HELD',
  /**
   * Confirm of a held suspension: files of the agent's work changed since it stopped, or cannot be
   * verified; nothing was committed. The message names them.
   */
  'WORKFLOW_SUSPENDED_WORK_CHANGED',
  /**
   * The owner interrupted the agent attempt (ADR 0036): no Turn, Continue, Take over, Return or
   * owner message of it is accepted any more. Repeat the interrupt request to complete it, retry
   * its commit, or run the step with an agent.
   */
  'WORKFLOW_ATTEMPT_INTERRUPTED',
  /**
   * The interrupt of an agent attempt: its work cannot be attributed to it now (changed since it
   * stopped, mixed with another author's change, too large to verify, partially staged, an
   * unregistered or hand-edited SpecFlow file, a nested repository); `details.attribution` names the
   * paths. Nothing was written: undo the edit and interrupt again, or take the attempt over.
   */
  'WORKFLOW_INTERRUPT_WORK_CHANGED',
  /**
   * Set-aside or discard of an agent's work: a file of it cannot be secured exactly (a symbolic link, a submodule,
   * a Git filter such as LFS, unmerged, partially staged, too large, changed since it was judged), or
   * a secured file cannot be cleaned; `details.attribution` names the paths. Nothing is lost.
   */
  'WORKFLOW_WORK_UNSUPPORTED',
  /**
   * Restore of set-aside or discarded work: a file of it changed in the commits since, has uncommitted changes
   * now, or collides by case; `details.attribution` names the paths. Nothing was written and the
   * work stays secured: Drop it, or undo the listed changes.
   */
  'WORKFLOW_WORK_RESTORE_REFUSED',
  /** Restore or Drop of secured work that is not there any more (already restored or dropped). */
  'WORKFLOW_WORK_NOT_FOUND',
  /**
   * Agent step execution attribution (B3, B6): the checkout has uncommitted changes SpecFlow cannot attribute
   * (`WORKFLOW_DIRTY_BASELINE`, at the start), files changed since the agent's last Turn ended
   * (`WORKFLOW_BASELINE_CHANGED`, at Continue), new files in a Specification directory without a
   * document type (`WORKFLOW_UNREGISTERED_DOCUMENTS`), SpecFlow's own files edited past it
   * (`WORKFLOW_ENGINE_FILE_EDITED`), or changed files the finish proposal does not declare exactly
   * (`WORKFLOW_UNDECLARED_CHANGES`), or an untracked Git repository inside the checkout
   * (`WORKFLOW_NESTED_REPOSITORY`); `details.attribution` names the paths.
   */
  'WORKFLOW_DIRTY_BASELINE',
  'WORKFLOW_BASELINE_CHANGED',
  'WORKFLOW_UNREGISTERED_DOCUMENTS',
  'WORKFLOW_ENGINE_FILE_EDITED',
  /** An agent finish: project files that control agents (instructions, profiles, definitions, configuration) were changed. */
  'WORKFLOW_PROJECT_CONFIG_EDITED',
  'WORKFLOW_UNDECLARED_CHANGES',
  'WORKFLOW_NESTED_REPOSITORY',
  /**
   * Hand to agent: the checkout has uncommitted changes besides the owner's workflow state the hand
   * commits (the owner's own work in the step, or what an earlier attempt left); the agent's attempt
   * would take them as its own. `details.attribution` names them: commit or undo them first.
   */
  'WORKFLOW_OWNER_WORK_UNCOMMITTED',
  /**
   * A new agent attempt: SpecFlow's workflow state of the Specification holds uncommitted changes
   * the start does not commit (it commits only the owner's own workflow state of the subject);
   * `details.attribution` names them: commit them from Repository first.
   */
  'WORKFLOW_OWNER_STATE_UNCOMMITTED',
  /**
   * The checkout is in the middle of a Git operation (`details.gitOperation`): no agent started and
   * no decision that commits its work was recorded. It can be tried again once the operation ended.
   */
  'WORKFLOW_GIT_OPERATION_IN_PROGRESS',
  /**
   * Agent step execution cannot start or continue now; `details.agent` is the unavailable agent option with its
   * reason (the projection's `agent`, or `agentAttempt.continue`), so the form can explain it.
   */
  'WORKFLOW_AGENT_UNAVAILABLE',
  'WORKFLOW_UNAVAILABLE',
  /**
   * The Runtime's own: the commit policy of the workflow state refused the change before anything
   * was written (a protected branch, Git unavailable, too many uncommitted paths, a journal to
   * recover); `details.commit` names the refusal in the documents' vocabulary.
   */
  'WORKFLOW_COMMIT_REFUSED',
  /** The project control lock (as in Close): only `CONTROL_LOCK_BUSY` is worth a retry. */
  'CONTROL_LOCK_BUSY',
  /**
   * The lock is held by an owner SpecFlow cannot prove stopped: stop every SpecFlow process of the
   * project, then run `nevo-specflow specs documents recover --confirmed-stopped`.
   */
  'CONTROL_LOCK_RECOVERY_REQUIRED',
  'CONTROL_LOCK_CORRUPT',
  'CONTROL_LOCK_OWNERSHIP_LOST',
  'CONTROL_LOCK_INVALID_HOME',
  /** The Git repository of the project was replaced: SpecFlow uses it again after a restart. */
  'PROJECT_HOME_MISMATCH',
] as const;
export type WorkflowErrorCode = (typeof WORKFLOW_ERROR_CODES)[number];

const codes = Type.Unsafe<WorkflowErrorCode>(
  Type.Union(WORKFLOW_ERROR_CODES.map((code) => Type.Literal(code))),
);

/**
 * What holds a Specification whose workflow cannot change now (`WORKFLOW_SPECIFICATION_BUSY`):
 * `agent-turn` an agent Session Turn holds the write claim of the Specification's checkout (retry once it ends, or stop
 * it); `agent-turn-unknown` that Turn ended without a verified outcome (resolve the Session: Check
 * outcome, or its recovery); `claim-not-held` a write of an agent execution whose claim is no
 * longer held (its Turn settled: start a new one); `close` a Close of the Specification is unsettled. The other values are
 * the busy causes of the commit admission of the workflow state, as in the documents' `SPEC_BUSY`;
 * `other` a busy refusal whose cause is not one of these (still a refusal: retry later).
 */
export const SPECIFICATION_BUSY_CAUSES = [
  'agent-turn',
  'agent-turn-unknown',
  'claim-not-held',
  'close',
  'create-or-close',
  'commit-in-progress',
  'queue-full',
  'held-limit',
  'recovery-required',
  'manifest-changed',
  'source-changed',
  'write-in-progress',
  'task-resource-change',
  'other',
] as const;
export type SpecificationBusyCause = (typeof SPECIFICATION_BUSY_CAUSES)[number];

/**
 * The document refusals of the workflow state's commit admission that a workflow command answers as
 * `WORKFLOW_COMMIT_REFUSED` (the same codes, reasons and causes as a document write's refusal).
 */
export const WORKFLOW_COMMIT_REFUSAL_CODES = [
  'BRANCH_PROTECTED',
  'COMMIT_BLOCKED',
  'GIT_POLICY_INVALID',
  'DOCUMENT_UNCOMMITTED_LIMIT',
  'DOCUMENT_OPERATION_INVALID',
  'DOCUMENT_RECOVERY_REQUIRED',
] as const;
export type WorkflowCommitRefusalCode = (typeof WORKFLOW_COMMIT_REFUSAL_CODES)[number];

/**
 * The paths of an agent step execution attribution refusal (`WORKFLOW_DIRTY_BASELINE`,
 * `WORKFLOW_BASELINE_CHANGED`, `WORKFLOW_UNREGISTERED_DOCUMENTS`, `WORKFLOW_ENGINE_FILE_EDITED`,
 * `WORKFLOW_PROJECT_CONFIG_EDITED`, `WORKFLOW_UNDECLARED_CHANGES`): the first of them (`paths`, sorted) of `count`. For
 * `WORKFLOW_UNDECLARED_CHANGES`, `undeclared` are changed files the proposal does not declare and
 * `unchanged` declared files that are not changed files of the attempt (`paths` holds both).
 * `remedies` (`WORKFLOW_UNREGISTERED_DOCUMENTS`): give each file a document type, or delete a new
 * one, or restore a changed one.
 * `incomplete`: what is uncommitted cannot be read in full (more changed files than SpecFlow names,
 * an unreadable record of its own writes, no record of the last Turn), so nothing is attributed.
 */
export const WorkflowAttributionSchema = Type.Object({
  paths: Type.Array(Type.String()),
  count: Type.Integer({ minimum: 0 }),
  undeclared: Type.Optional(Type.Array(Type.String())),
  unchanged: Type.Optional(Type.Array(Type.String())),
  remedies: Type.Optional(
    Type.Array(
      Type.Union([Type.Literal('classify'), Type.Literal('delete'), Type.Literal('restore')]),
    ),
  ),
  incomplete: Type.Optional(Type.Literal(true)),
});
export type WorkflowAttribution = Static<typeof WorkflowAttributionSchema>;

/**
 * A refused workflow command. `code` is the stable value clients branch on (`error` repeats it);
 * `message` is display-only text and may change. `details.blockers` lists what holds a Specification
 * (`WORKFLOW_EXIT_BLOCKED`), `details.openTasks` the Tasks a completion waits for
 * (`WORKFLOW_TASKS_OPEN`), `details.undecidedTasks` the Tasks a wait step waits to be decided
 * (`WORKFLOW_TASKS_UNDECIDED`), `details.openDecisions` the decision requests it waits for
 * (`WORKFLOW_DECISIONS_OPEN`), `details.openNotes` the open notes it waits for
 * (`WORKFLOW_NOTES_OPEN`), `details.cause` (and `sessionId`) what holds a busy Specification
 * (`WORKFLOW_SPECIFICATION_BUSY`).
 */
export const WorkflowErrorSchema = Type.Object(
  {
    error: codes,
    code: codes,
    message: Type.String({ description: 'Display-only; do not parse.' }),
    details: Type.Optional(
      Type.Object({
        blockers: Type.Optional(Type.Array(ExitBlockerSchema)),
        /**
         * `WORKFLOW_TASK_CONTEXT_UNRESOLVED`: each context entry that does not resolve, by its
         * position (from 0), its key (`<kind>:<id>[#<section>]` or `path:<path>`) and why. A section
         * that does not resolve names the section ids it could mean (`candidates`, document order).
         */
        unresolved: Type.Optional(
          Type.Array(
            Type.Object({
              index: Type.Integer({ minimum: 0 }),
              key: Type.String(),
              reason: Type.Union([
                Type.Literal('not-registered'),
                Type.Literal('not-found'),
                Type.Literal('section-not-found'),
                Type.Literal('section-ambiguous'),
              ]),
              candidates: Type.Optional(Type.Array(Type.String())),
            }),
          ),
        ),
        /**
         * `WORKFLOW_TASK_CONTEXT_UNRESOLVED`: the required process artifacts (`artifact: true`) that
         * do not exist yet, apart from the stale references.
         */
        /**
         * `WORKFLOW_INPUT_INVALID` of a Task create or edit: context entries that can never hold.
         * `required-own-artifact`: a required artifact of the Task's own documents; what a Task
         * produces is an exit gate on the producing step and an entry gate on the consuming step.
         */
        invalidContext: Type.Optional(
          Type.Array(
            Type.Object({
              index: Type.Integer({ minimum: 0 }),
              key: Type.String(),
              reason: Type.Literal('required-own-artifact'),
            }),
          ),
        ),
        /**
         * `WORKFLOW_INPUT_INVALID` of a producing finish: kept drafts that depend on drafts the
         * same finish cancels (left out of `tasks`). Keep both, or cancel both.
         */
        draftConflicts: Type.Optional(
          Type.Array(Type.Object({ kept: Type.String(), dependsOnCancelled: Type.String() })),
        ),
        awaited: Type.Optional(
          Type.Array(Type.Object({ index: Type.Integer({ minimum: 0 }), key: Type.String() })),
        ),
        /**
         * `WORKFLOW_GATE_UNSATISFIED`: whether the step's entry gates refused a start or its exit
         * gates a finish, the step, and every unsatisfied gate.
         */
        gate: Type.Optional(
          Type.Object({
            phase: Type.Union([Type.Literal('entry'), Type.Literal('exit')]),
            step: Type.String(),
            stepTitle: Type.String(),
            gates: Type.Array(GateStatusSchema),
          }),
        ),
        /**
         * `WORKFLOW_TASKS_OPEN`: a Specification transition to `terminal completed` refused while
         * Tasks are open; every open Task and why it is open, in id order.
         */
        openTasks: Type.Optional(Type.Array(OpenTaskSchema)),
        /**
         * `WORKFLOW_TASKS_UNDECIDED`: a Specification change into a wait step refused while Tasks
         * are drafts or escalated; every one of them and what decides it, in id order.
         */
        undecidedTasks: Type.Optional(Type.Array(UndecidedTaskSchema)),
        /**
         * `WORKFLOW_DECISIONS_OPEN`: a Specification transition to `terminal completed` refused
         * while decision requests are open; every one of them (waiting for the owner first).
         */
        openDecisions: Type.Optional(Type.Array(OpenDecisionSchema)),
        /**
         * `WORKFLOW_NOTES_OPEN`: a Specification transition to `terminal completed` refused
         * while notes nobody accounted for are open; every one of them, oldest first.
         */
        openNotes: Type.Optional(Type.Array(OpenNoteSchema)),
        /** An agent step execution attribution refusal: the paths it names ({@link WorkflowAttributionSchema}). */
        attribution: Type.Optional(WorkflowAttributionSchema),
        /** `WORKFLOW_AGENT_UNAVAILABLE`: why an agent cannot do the step now. */
        agent: Type.Optional(AgentOptionSchema),
        /** `WORKFLOW_GIT_OPERATION_IN_PROGRESS`: the operation the checkout is in the middle of. */
        gitOperation: Type.Optional(GitOperationSchema),
        /** `WORKFLOW_ATTEMPT_MISMATCH` of a withdrawal that came too late: how the result was decided. */
        resultDecision: Type.Optional(SavedAnswerSchema.properties.decision),
        /** `WORKFLOW_SPECIFICATION_BUSY`: what holds the Specification ({@link SPECIFICATION_BUSY_CAUSES}). */
        cause: Type.Optional(
          Type.Unsafe<SpecificationBusyCause>(
            Type.Union(SPECIFICATION_BUSY_CAUSES.map((cause) => Type.Literal(cause))),
          ),
        ),
        /** `WORKFLOW_SPECIFICATION_BUSY` of `agent-turn` / `agent-turn-unknown`: the Session holding the claim. */
        sessionId: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
        /** `WORKFLOW_COMMIT_REFUSED`: the document refusal, with its `reason`, `cause` and `blockedBy`. */
        commit: Type.Optional(
          Type.Object(
            {
              code: Type.Unsafe<WorkflowCommitRefusalCode>(
                Type.Union(WORKFLOW_COMMIT_REFUSAL_CODES.map((code) => Type.Literal(code))),
              ),
              reason: Type.Optional(Type.String({ maxLength: 64 })),
              cause: Type.Optional(Type.String({ maxLength: 64 })),
              blockedBy: Type.Optional(Type.String({ maxLength: 64 })),
            },
            { additionalProperties: false },
          ),
        ),
      }),
    ),
  },
  { $id: 'WorkflowError', additionalProperties: false },
);
export type WorkflowError = Static<typeof WorkflowErrorSchema>;

/**
 * Agent step execution (D12, D18): an agent attempt of the step the owner was shown. Without `expected.attempt`
 * a new attempt of `expected.step`; with it (Continue) a new Turn of that active agent attempt in
 * its own Session. With `expected.handOver` (Hand to agent, `actions.handToAgent`), `expected.attempt`
 * is the owner's active attempt: it ends handed to the agent and the agent's next attempt of the
 * step starts, like a new attempt. `session` chooses where a new attempt works: a new Session or an
 * existing one the projection offers; it is part of the request's content, so the same `requestId`
 * with another `session` is a conflict. `provider`, `model` and `effort` choose the agent of a new
 * Session only (the projection's `agent.launch` is the default); a continued Session keeps its own,
 * and naming them then is refused. `message` is the owner's note to the agent, after the brief. The actor is the
 * authenticated caller; the agent's actor comes from the Session, never from the body.
 */
export { AGENT_OWNER_NOTE_MAX_LENGTH };

export const AgentStepExecutionRequestSchema = Type.Object(
  {
    /** The idempotency key of this request: a repeat returns the same attempt and Turn. */
    requestId: RequestIdSchema,
    expected: Type.Object(
      {
        step: StepId,
        attempt: Type.Optional(Type.Integer({ minimum: 1 })),
        handOver: Type.Optional(Type.Literal(true)),
      },
      { additionalProperties: false },
    ),
    /**
     * Where a new attempt works (required for a new attempt, refused with Continue): a new Session,
     * or an existing one the projection's `agent.session.reuse` offers as available. Never replaced
     * by another: a Session that cannot be continued refuses the start.
     */
    session: Type.Optional(SessionSelectionSchema),
    provider: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
    model: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
    effort: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
    /**
     * The owner accepts the default they were shown (its Session, provider, model and effort) and
     * chose nothing else: the start is refused when the default is another one by now. Absent: the
     * owner's own choice, which no changed default refuses. For a new Session, `provider` and `model`
     * name what was shown (and `effort`, when one was). The object form when `effort` is not the
     * default's but one the client took over from earlier work without the owner choosing it: it names
     * the default's own effort (none: the default names none), which is compared instead. The refusal is `WORKFLOW_AGENT_UNAVAILABLE`
     * with reason `recommendation-changed` and the default of now; nothing was started. Refused with
     * Continue, which has no default.
     */
    asRecommended: Type.Optional(
      Type.Union([
        Type.Literal(true),
        Type.Object({ effort: Type.Optional(Type.String()) }, { additionalProperties: false }),
      ]),
    ),
    /**
     * The owner's note to the agent, sent after the brief in the same Turn (a Continue's note goes
     * into the attempt's own Turn, with its scope; it never widens it) and recorded on the Turn in
     * the attempt journal.
     */
    message: Type.Optional(Type.String({ minLength: 1, maxLength: AGENT_OWNER_NOTE_MAX_LENGTH })),
  },
  { additionalProperties: false },
);
export type AgentStepExecutionRequest = Static<typeof AgentStepExecutionRequestSchema>;

/** The agent attempt that runs, and the Turn just dispatched in its Session. */
export const AgentStepExecutionResultSchema = Type.Object(
  {
    kind: Type.Union([Type.Literal('started'), Type.Literal('continued')]),
    subject: WorkflowSubjectSchema,
    attemptId: Type.String(),
    step: StepId,
    attempt: Type.Integer({ minimum: 1 }),
    sessionId: Type.String(),
    turnId: Type.String(),
    /** The Session was created for this attempt (`fresh`) or continued (`reuse`). */
    session: Type.Union([Type.Literal('fresh'), Type.Literal('reuse')]),
  },
  { additionalProperties: false },
);
export type AgentStepExecutionResult = Static<typeof AgentStepExecutionResultSchema>;

/**
 * Stop the agent of the active agent attempt (D19): its running Turn is cancelled; the step stays
 * locked until SpecFlow sees the agent's process has ended, then the attempt waits for Continue,
 * Take over or Return.
 */
export const StopAgentStepExecutionRequestSchema = Type.Object(
  {
    requestId: RequestIdSchema,
    /** The attempt the owner was shown; another one refuses (`WORKFLOW_ATTEMPT_MISMATCH`). */
    attemptId: Type.String({ minLength: 1, maxLength: 64 }),
  },
  { additionalProperties: false },
);
export type StopAgentStepExecutionRequest = Static<typeof StopAgentStepExecutionRequestSchema>;

export const StopAgentStepExecutionResultSchema = Type.Object(
  { attemptId: Type.String(), sessionId: Type.String(), turnId: Type.String() },
  { additionalProperties: false },
);
export type StopAgentStepExecutionResult = Static<typeof StopAgentStepExecutionResultSchema>;

/** `GET .../workflow/agent-execution/task-changes`: one proposed change of an attempt, by its id. */
export const AgentTaskChangeQuerySchema = Type.Object(
  {
    attemptId: Type.String({ minLength: 1, maxLength: 64 }),
    proposalId: Type.String({ minLength: 1, maxLength: 64 }),
  },
  { additionalProperties: false },
);

/**
 * The proposed change with its texts: `before` is `task.md` as it was when the agent proposed,
 * `after` the whole text the agent proposes.
 */
export const AgentTaskChangeDetailsSchema = Type.Object(
  { change: AgentTaskChangeSchema, before: Type.String(), after: Type.String() },
  { additionalProperties: false },
);
export type AgentTaskChangeDetails = Static<typeof AgentTaskChangeDetailsSchema>;

/**
 * `POST .../workflow/agent-execution/task-changes/answer`: the owner allows or denies the open
 * change (`spec.manage`; no work mode, command list or automation answers it). Repeating the same
 * answer replays it.
 */
export const AnswerAgentTaskChangeRequestSchema = Type.Object(
  {
    /** The attempt and the change the owner was shown. */
    attemptId: Type.String({ minLength: 1, maxLength: 64 }),
    proposalId: Type.String({ minLength: 1, maxLength: 64 }),
    answer: Type.Union([Type.Literal('allow'), Type.Literal('deny')]),
  },
  { additionalProperties: false },
);
export type AnswerAgentTaskChangeRequest = Static<typeof AnswerAgentTaskChangeRequestSchema>;

/**
 * `change.state` says what happened (`allowed`, `denied`, or `outdated`: nothing was written). How
 * the agent hears it, `delivery`: `delivered` into its running Turn, `queued` until that Turn ends
 * (then it continues by itself), `continued` in a new Turn just started, `on-continue`: its Turn was
 * stopped or interrupted, or it could not continue now, so the owner continues it.
 */
export const AnswerAgentTaskChangeResultSchema = Type.Object(
  {
    change: AgentTaskChangeSchema,
    delivery: Type.Union([
      Type.Literal('delivered'),
      Type.Literal('queued'),
      Type.Literal('continued'),
      Type.Literal('on-continue'),
    ]),
  },
  { additionalProperties: false },
);
export type AnswerAgentTaskChangeResult = Static<typeof AnswerAgentTaskChangeResultSchema>;

/**
 * `GET .../workflow/agent-execution/check`: whether an agent can run the step now, with every reason
 * the start would refuse with, the checkout's baseline included (explain before action: the dialog
 * calls it when it opens). `position` is what a start would work on: the next step (a new attempt),
 * the active agent attempt (Continue, with `attempt`), or the owner's active attempt the agent would
 * be handed (Hand to agent, with `attempt` and `handOver`); send it back as `expected`.
 */
export const AgentStepExecutionCheckSchema = Type.Object(
  {
    position: Type.Object(
      {
        step: StepId,
        attempt: Type.Optional(Type.Integer({ minimum: 1 })),
        handOver: Type.Optional(Type.Literal(true)),
      },
      { additionalProperties: false },
    ),
    agent: AgentOptionSchema,
  },
  { additionalProperties: false },
);
export type AgentStepExecutionCheck = Static<typeof AgentStepExecutionCheckSchema>;

/**
 * `GET /api/agent-execution/check`: whether a new agent could start in this project now, before
 * anything is created for it (Create with an agent explains it before submit). `blocker`: the
 * project's reason, the same option Run with agent shows: `agent-limit` while as many agents as
 * `sessions.maxConcurrentAgents` allows work. Absent: nothing project-wide blocks a start (the
 * provider, the checkout and the step are judged by the start itself).
 */
export const AgentAdmissionCheckSchema = Type.Object(
  { blocker: Type.Optional(AgentUnavailableOptionSchema) },
  { additionalProperties: false },
);
export type AgentAdmissionCheck = Static<typeof AgentAdmissionCheckSchema>;

/**
 * Take over (F17, D19): the owner ends the active agent attempt `step#attempt` the owner was shown
 * (`taken-over`) and starts their own attempt of the step, once the agent's process is proven ended
 * (`WORKFLOW_SPECIFICATION_BUSY` while it may still run). Nothing the agent wrote is undone or
 * committed; Close lists what stays uncommitted.
 */
export const TakeOverAgentStepExecutionRequestSchema = Type.Object(
  { step: StepId, attempt: Type.Integer({ minimum: 1 }) },
  { additionalProperties: false },
);
export type TakeOverAgentStepExecutionRequest = Static<
  typeof TakeOverAgentStepExecutionRequestSchema
>;

export const TakeOverAgentStepExecutionResultSchema = Type.Object(
  {
    subject: WorkflowSubjectSchema,
    /** The agent attempt that ended `taken-over`. */
    takenOver: Type.Object({
      attemptId: Type.String(),
      step: StepId,
      attempt: Type.Integer({ minimum: 1 }),
    }),
    /** The owner's attempt that started. */
    step: WorkflowStepSchema,
    attempt: Type.Integer({ minimum: 1 }),
  },
  { additionalProperties: false },
);
export type TakeOverAgentStepExecutionResult = Static<
  typeof TakeOverAgentStepExecutionResultSchema
>;

/**
 * The owner's interrupt of the active agent attempt `step#attempt` (ADR 0036, Switch agent): it ends
 * without a result, the run rests ready at the same step, and its work (`work: commit`) is committed
 * as work in progress under the attempt's own attribution; `none` only when it left nothing of its
 * own. `interruptsDigest` is the digest the owner was shown (`agentAttempt.interrupt.digest`, or the
 * check's): a changed attempt is refused `WORKFLOW_CONFIRMATION_CHANGED`. `requestId` is the
 * idempotency key: the same request again completes or replays it.
 */
export const InterruptAgentStepExecutionRequestSchema = Type.Object(
  {
    requestId: RequestIdSchema,
    step: StepId,
    attempt: Type.Integer({ minimum: 1 }),
    /**
     * `commit`: the work is committed as work in progress; `set-aside` or `discard` (ADR 0037): the
     * agent's files are secured on a private ref and cleaned from the checkout, recoverable
     * (Restore) until dropped or the Specification closes; SpecFlow's records and documents are
     * committed either way.
     */
    work: literals(['none', 'commit', 'set-aside', 'discard'] as const),
    /** Required with `discard`: the owner confirmed it. */
    confirmDestructive: Type.Optional(Type.Literal(true)),
    interruptsDigest: Type.String({ pattern: '^[0-9a-f]{64}$' }),
  },
  { additionalProperties: false },
);
export type InterruptAgentStepExecutionRequest = Static<
  typeof InterruptAgentStepExecutionRequestSchema
>;

export const InterruptAgentStepExecutionResultSchema = Type.Object(
  {
    subject: WorkflowSubjectSchema,
    /** The agent attempt that ended `interrupted`. */
    interrupted: Type.Object({
      attemptId: Type.String(),
      step: StepId,
      attempt: Type.Integer({ minimum: 1 }),
    }),
    position: WorkflowRunPositionSchema,
    /** What the commit of its work reported (`attempt-commit`). */
    postActions: Type.Array(PostActionResultSchema),
    replayed: Type.Optional(Type.Literal(true)),
  },
  { additionalProperties: false },
);
export type InterruptAgentStepExecutionResult = Static<
  typeof InterruptAgentStepExecutionResultSchema
>;

/** Most paths an interrupt check names (`count` is their total). */
export const AGENT_INTERRUPT_PATHS_MAX = 50;

/**
 * Whether an agent's work can be secured now (ADR 0037), set aside or discarded alike, before the
 * click: `available` with the
 * agent's files it secures and cleans (`count`; SpecFlow's documents are committed anyway), or
 * `unavailable` with the refusal: Git off, no file of the agent's, or a file Git cannot secure
 * exactly (`paths`).
 */
export const WorkSecureOptionSchema = Type.Union([
  Type.Object({
    kind: Type.Literal('available'),
    count: Type.Integer({ minimum: 0 }),
    /** The first files (sorted) it secures and sets back: the agent's declared work, never SpecFlow's documents. */
    paths: Type.Array(Type.String(), { maxItems: AGENT_INTERRUPT_PATHS_MAX }),
  }),
  Type.Object({
    kind: Type.Literal('unavailable'),
    code: Type.String(),
    message: Type.String(),
    paths: Type.Optional(Type.Array(Type.String(), { maxItems: AGENT_INTERRUPT_PATHS_MAX })),
  }),
]);
export type WorkSecureOption = Static<typeof WorkSecureOptionSchema>;

/**
 * Work an agent left that the owner set aside or discarded (`disposition`, ADR 0037), kept on a
 * private ref of the repository until it is dropped or the Specification closes: whose it was
 * (`attemptId`, `step#attempt`, how the attempt `ended`), when it was secured (`at`), the snapshot commit (`sha`, on `base`), its first
 * `paths` of `count`, and whether **Restore** can apply now (`restore`: `available` with how the
 * files would come back (both with their staged state): `A` onto the same commit, `B` onto a later
 * commit that changed none of them; `requested`: they come back at the
 * next start of the step; `unavailable` with why, naming the paths).
 */
const securedWorkFields = {
  disposition: literals(['set-aside', 'discard'] as const),
  attemptId: Type.String(),
  subject: WorkflowSubjectSchema,
  step: StepId,
  stepTitle: Type.String(),
  attempt: Type.Integer({ minimum: 1 }),
  ended: literals(['suspended', 'interrupted'] as const),
  at: Type.String(),
  sha: Type.String(),
  base: Type.String(),
  paths: Type.Array(Type.String(), { maxItems: AGENT_INTERRUPT_PATHS_MAX }),
  count: Type.Integer({ minimum: 0 }),
};

export const SecuredWorkSchema = Type.Object(
  {
    ...securedWorkFields,
    restore: Type.Union([
      Type.Object({ kind: Type.Literal('available'), tier: literals(['A', 'B'] as const) }),
      Type.Object({ kind: Type.Literal('requested') }),
      Type.Object({
        kind: Type.Literal('unavailable'),
        reason: literals(['not-next-step', 'run-unreadable', 'restore-waiting', 'files'] as const),
        code: Type.String(),
        message: Type.String(),
        paths: Type.Optional(Type.Array(Type.String())),
      }),
    ]),
  },
  { additionalProperties: false },
);
export type SecuredWork = Static<typeof SecuredWorkSchema>;

/**
 * Secured work as a Specification's Close preview names it (ADR 0037): {@link SecuredWorkSchema}
 * without `restore`, with its `ref`. The Close confirms `ref` and `sha` of the discarded work it
 * deletes; set-aside work blocks the Close instead.
 */
export const SecuredWorkSummarySchema = Type.Object(
  { ref: Type.String(), ...securedWorkFields },
  { additionalProperties: false },
);
export type SecuredWorkSummary = Static<typeof SecuredWorkSummarySchema>;

/**
 * Set-aside work that blocks a Specification's Close (ADR 0037): finished set-aside work, a restore
 * requested included, or a `set-aside` ref no attempt record names (`unreadable`: only its ref).
 */
export const SetAsideBlockerSchema = Type.Union([
  Type.Object(
    { kind: Type.Literal('set-aside'), work: SecuredWorkSummarySchema },
    { additionalProperties: false },
  ),
  Type.Object(
    { kind: Type.Literal('unreadable'), ref: Type.String() },
    { additionalProperties: false },
  ),
]);
export type SetAsideBlocker = Static<typeof SetAsideBlockerSchema>;

/**
 * `GET .../agent-execution/secured-work`: the subject's set-aside and discarded work, newest first.
 * `unreadable`: `items` is not all, because some of the work cannot be read. It is kept.
 */
export const SecuredWorkListSchema = Type.Object(
  { items: Type.Array(SecuredWorkSchema), unreadable: Type.Optional(Type.Literal(true)) },
  { additionalProperties: false },
);
export type SecuredWorkList = Static<typeof SecuredWorkListSchema>;

/**
 * `POST .../agent-execution/secured-work/restore`: **Restore**: the work comes back at the next
 * start of its step, before the agent runs (refused `WORKFLOW_WORK_RESTORE_REFUSED` when it cannot
 * apply without a merge, naming the paths; nothing changes in the checkout now). `.../drop`:
 * **Drop**: it is deleted and cannot be restored any more (`confirmDestructive` required).
 */
export const RestoreSecuredWorkRequestSchema = Type.Object(
  { attemptId: Type.String({ minLength: 1 }) },
  { additionalProperties: false },
);
export type RestoreSecuredWorkRequest = Static<typeof RestoreSecuredWorkRequestSchema>;

export const RestoreSecuredWorkResultSchema = Type.Object(
  {
    attemptId: Type.String(),
    step: StepId,
    tier: literals(['A', 'B'] as const),
    replayed: Type.Optional(Type.Literal(true)),
  },
  { additionalProperties: false },
);
export type RestoreSecuredWorkResult = Static<typeof RestoreSecuredWorkResultSchema>;

export const DropSecuredWorkRequestSchema = Type.Object(
  { attemptId: Type.String({ minLength: 1 }), confirmDestructive: Type.Literal(true) },
  { additionalProperties: false },
);
export type DropSecuredWorkRequest = Static<typeof DropSecuredWorkRequestSchema>;

export const DropSecuredWorkResultSchema = Type.Object(
  { attemptId: Type.String(), sha: Type.String() },
  { additionalProperties: false },
);
export type DropSecuredWorkResult = Static<typeof DropSecuredWorkResultSchema>;

/**
 * `GET .../workflow/agent-execution/interrupt/check?step&attempt`: whether the interrupt of that
 * agent attempt can run now, with the checkout read (explain before action).
 *
 * - `interrupt`: `available` with the work it commits (`work`, the first `paths` of `count`, sorted)
 *   and the `digest` to send; or `unavailable` with the refusal's `code`, the projection's `reason`
 *   when it has one, the `message` and the `paths` it names.
 * - `successor`: the next attempt of the step as it would be judged once the attempt is interrupted
 *   and its work committed: its readiness and entry gates (`blockers`), and the agent option of a new
 *   Session (Session reuse is not offered to a continuation). A refusal here does not refuse the
 *   interrupt; it says the next agent will not start until it is fixed.
 */
export const AgentInterruptCheckSchema = Type.Object(
  {
    interrupt: Type.Union([
      Type.Object({
        kind: Type.Literal('available'),
        work: literals(['none', 'commit'] as const),
        paths: Type.Array(Type.String(), { maxItems: AGENT_INTERRUPT_PATHS_MAX }),
        count: Type.Integer({ minimum: 0 }),
        digest: Type.String({ pattern: '^[0-9a-f]{64}$' }),
        /**
         * Whether the work can be set aside or discarded instead of committed (ADR 0037):
         * `available` with the agent's files it would secure and clean (`count`; SpecFlow's
         * documents are committed anyway), or `unavailable` with the refusal (Git off, no file of
         * the agent's, a file Git cannot secure exactly: `paths`). Absent when the attempt left no
         * work.
         */
        secure: Type.Optional(WorkSecureOptionSchema),
      }),
      Type.Object({
        kind: Type.Literal('unavailable'),
        code: Type.String(),
        reason: Type.Optional(literals(AGENT_INTERRUPT_UNAVAILABLE_REASONS)),
        message: Type.String(),
        paths: Type.Optional(Type.Array(Type.String(), { maxItems: AGENT_INTERRUPT_PATHS_MAX })),
      }),
    ]),
    successor: Type.Optional(
      Type.Object({
        step: StepId,
        agent: AgentOptionSchema,
        blockers: Type.Optional(Type.Array(StartBlockerSchema, { maxItems: 100 })),
      }),
    ),
  },
  { additionalProperties: false },
);
export type AgentInterruptCheck = Static<typeof AgentInterruptCheckSchema>;

const AttemptOutcomeSchema = Type.Union([
  Type.Object({
    kind: Type.Literal('transition'),
    transition: Type.String(),
    result: Type.Optional(Type.String()),
    feedback: Type.Optional(Type.String()),
    artifacts: Type.Array(Type.String(), { maxItems: 1000 }),
  }),
  Type.Object({
    kind: Type.Literal('returned'),
    to: Type.String(),
    feedback: Type.Optional(Type.String()),
  }),
  Type.Object({ kind: Type.Literal('abandoned') }),
  Type.Object({ kind: Type.Literal('taken-over') }),
  /** The owner interrupted the attempt (ADR 0036); the next attempt of its step continues it. */
  Type.Object({ kind: Type.Literal('interrupted') }),
]);

export const AGENT_ATTEMPT_EVENT_KINDS = [
  'started',
  /** The attempt started when the owner handed their attempt of the step to the agent. */
  'handed-over',
  'turn-started',
  /** A message the owner wrote to the agent during the attempt (the Session's Composer). */
  'owner-message',
  'turn-ended',
  'proposal-refused',
  'return-requested',
  'returned',
  'finished',
  'committed',
  'commit-failed',
  'taken-over',
  'abandoned',
  'awaiting-confirmation',
  'confirmed',
  'rejected',
  /**
   * The agent proposed to suspend the step with uncommitted work (#328): held for the owner inside
   * the open attempt, nothing committed; then `suspension-confirmed` (committed as work in progress,
   * the Task on hold) or `suspension-rejected` (the agent continues the same attempt).
   */
  'suspension-held',
  'suspension-confirmed',
  'suspension-rejected',
  /** The owner interrupted the attempt (ADR 0036): it ended without a result. */
  'interrupted',
] as const;

/**
 * The agent detail of one attempt in the Workflow history: who worked on it, how it ended, its step
 * events (oldest first; `turn` numbers a Turn event, `code` names a refusal or a commit failure,
 * `runs` how often the commit ran) and the work it left.
 */
export const AgentAttemptHistorySchema = Type.Object({
  attemptId: Type.String(),
  provider: Type.String(),
  model: Type.Optional(Type.String()),
  sessionId: Type.String(),
  turns: Type.Integer({ minimum: 0 }),
  ended: literals([
    'active',
    'finished',
    'returned',
    'taken-over',
    'abandoned',
    'interrupted',
  ] as const),
  takenOverBy: Type.Optional(Type.Object({ attempt: Type.Integer({ minimum: 1 }) })),
  /**
   * The attempt continues the step's previous attempt, which the owner interrupted (ADR 0036),
   * derived from the run's records.
   */
  continues: Type.Optional(
    Type.Object({
      attemptId: Type.Optional(Type.String()),
      step: StepId,
      attempt: Type.Integer({ minimum: 1 }),
    }),
  ),
  /**
   * The owner's interrupt of the attempt (ADR 0036): when, whether it committed the agent's work
   * (`work`) and the owner messages not confirmed as read then (`undelivered`, their texts).
   */
  interruption: Type.Optional(
    Type.Object({
      state: literals(['interrupting', 'interrupted'] as const),
      at: Type.String(),
      work: literals(['none', 'commit', 'set-aside', 'discard'] as const),
      undelivered: Type.Array(Type.String(), { maxItems: 50 }),
    }),
  ),
  /** The owner's attempt that handed the step to the agent (Hand to agent). */
  handedOverFrom: Type.Optional(Type.Object({ attempt: Type.Integer({ minimum: 1 }) })),
  returnRequest: Type.Optional(
    Type.Object({
      to: Type.String(),
      requestedAt: Type.String(),
      state: Type.Union([
        Type.Literal('requested'),
        Type.Literal('applied'),
        Type.Literal('refused'),
      ]),
      refusal: Type.Optional(Type.Object({ code: Type.String(), message: Type.String() })),
    }),
  ),
  proposal: Type.Optional(
    Type.Object({
      transition: Type.String(),
      state: Type.Union([
        Type.Literal('pending'),
        Type.Literal('refused'),
        Type.Literal('held'),
        Type.Literal('finalized'),
      ]),
      submittedAt: Type.String(),
      refusal: Type.Optional(
        Type.Object({
          code: Type.String(),
          message: Type.String(),
          paths: Type.Optional(Type.Array(Type.String(), { maxItems: 1000 })),
        }),
      ),
    }),
  ),
  events: Type.Array(
    Type.Object({
      kind: literals(AGENT_ATTEMPT_EVENT_KINDS),
      at: Type.Optional(Type.String()),
      turn: Type.Optional(Type.Integer({ minimum: 1 })),
      code: Type.Optional(Type.String()),
      runs: Type.Optional(Type.Integer({ minimum: 1 })),
      /**
       * A `turn-started` the owner sent a note with: the note (a Continue's note for the agent); an
       * `owner-message`: the owner's message.
       */
      note: Type.Optional(Type.String({ maxLength: AGENT_OWNER_NOTE_MAX_LENGTH })),
      /**
       * An `owner-message` not delivered to the agent: `queued` while the attempt is open (its next
       * Turn carries it), `not-delivered` once the attempt ended without it. Absent: delivered.
       */
      delivery: Type.Optional(literals(['queued', 'not-delivered'] as const)),
    }),
    { maxItems: 1000 },
  ),
  work: AgentAttemptWorkSchema,
});
export type AgentAttemptHistory = Static<typeof AgentAttemptHistorySchema>;

const turnConfiguration = {
  /** The agent role (agent archetype) with the title it had. */
  archetype: Type.Optional(Type.Object({ id: Type.String(), title: Type.String() })),
  /** The role's own instructions given in the brief. */
  instructions: Type.Optional(
    Type.Object({
      sha256: Type.String(),
      text: Type.Optional(Type.String()),
      /** The text was not committed where it comes from, so the run does not hold it. */
      textLeftOut: Type.Optional(Type.Literal(true)),
    }),
  ),
  /**
   * The agent profile the brief named: its path, the digest of its text (LF line ends) and the text
   * itself, absent when it was left out on purpose (`textLeftOut`: it was not committed) or the run no
   * longer holds it.
   */
  profile: Type.Optional(
    Type.Object({
      path: Type.String(),
      sha256: Type.String(),
      text: Type.Optional(Type.String()),
      textLeftOut: Type.Optional(Type.Literal(true)),
    }),
  ),
  /** The tool rules allowed without a prompt, from the role's definition or the product's default. */
  permissions: Type.Optional(
    Type.Object({
      source: literals(['archetype', 'default'] as const),
      allow: Type.Array(Type.String()),
    }),
  ),
  /** The mode the Session worked in, with the provider's own mode and its title. */
  workMode: Type.Optional(
    Type.Object({
      mode: literals(['read-only', 'workspace-write', 'unrestricted'] as const),
      providerModeId: Type.Optional(Type.String()),
      title: Type.Optional(Type.String()),
    }),
  ),
  /** Which Sessions the role could work in. */
  sessionPolicy: Type.Optional(literals(SESSION_POLICIES)),
};

/**
 * What an agent attempt worked with, recorded when it started and never read from the definitions
 * again: the instructions and settings of its agent role as they were then. The provider, the model
 * and the Session are the attempt's `actor`. SpecFlow puts no secret and no environment
 * value in it; a text of the role or its profile is there only when it was committed already.
 */
export const AgentAttemptConfigurationSchema = Type.Object({
  ...turnConfiguration,
  /** The effort chosen for the attempt. */
  effort: Type.Optional(Type.String()),
  /**
   * What later Turns of the attempt were started with instead, oldest first: each names only what
   * differs from the record before it, and in `removed` what that Turn no longer had.
   */
  changes: Type.Optional(
    Type.Array(
      Type.Object({
        at: Type.String(),
        ...turnConfiguration,
        removed: Type.Optional(
          Type.Array(literals(['archetype', 'instructions', 'profile', 'sessionPolicy'] as const)),
        ),
      }),
    ),
  ),
});

/** The query of `GET .../workflow/history`. */
export const WorkflowHistoryQuerySchema = Type.Object(
  {
    /** `true`: each agent attempt with the configuration it worked with (`configuration`). */
    configuration: Type.Optional(
      Type.Literal('true', {
        description:
          'Include the configuration each agent attempt worked with (instructions, profile text, permissions, session policy, work mode).',
      }),
    ),
  },
  { additionalProperties: false },
);
export type WorkflowHistoryQuery = Static<typeof WorkflowHistoryQuerySchema>;

/**
 * `GET .../workflow/history`: every attempt and return of the subject's run, newest first (empty
 * before it started); an agent attempt with its step events and the work it left (`agent`).
 */
export const WorkflowHistorySchema = Type.Object(
  {
    subject: WorkflowSubjectSchema,
    items: Type.Array(
      Type.Union([
        Type.Object({
          kind: Type.Literal('attempt'),
          sequence: Type.Integer({ minimum: 1 }),
          step: StepId,
          stepTitle: Type.String(),
          attempt: Type.Integer({ minimum: 1 }),
          startedAt: Type.String(),
          endedAt: Type.Optional(Type.String()),
          actor: Type.Optional(WorkflowActorSchema),
          /**
           * The model the agent's provider said the attempt ran on, beside the configured one of the
           * actor (an alias names another version over time); absent when it said none.
           */
          reportedModel: Type.Optional(Type.String()),
          outcome: Type.Optional(AttemptOutcomeSchema),
          /** The workflow's label of the transition the attempt took ("Breakdown approved"). */
          transitionLabel: Type.Optional(Type.String()),
          /** What the result taken said about the work the step judged; absent when nothing. */
          transitionVerdict: TransitionVerdictSchema,
          /**
           * Where the transition the attempt took handed the work, from the definition the run is
           * pinned to: the step it went to, or the end of the workflow. Only for a performed
           * transition: a result held for confirmation has none until it is confirmed.
           */
          transitionTarget: Type.Optional(
            Type.Union([
              Type.Object({
                kind: Type.Literal('step'),
                step: StepId,
                stepTitle: Type.String(),
              }),
              Type.Object({
                kind: Type.Literal('terminal'),
                outcome: literals(TERMINAL_OUTCOMES),
              }),
            ]),
          ),
          /** The owner's decision on a result held for confirmation (absent while it waits). */
          confirmation: Type.Optional(
            Type.Object({
              state: literals(['confirmed', 'rejected'] as const),
              at: Type.String(),
              actor: WorkflowActorSchema,
              /** The feedback of a Reject. */
              feedback: Type.Optional(Type.String()),
            }),
          ),
          agent: Type.Optional(AgentAttemptHistorySchema),
          /**
           * Only when the query asks for it, on an agent attempt; absent for one started before it was
           * recorded.
           */
          configuration: Type.Optional(AgentAttemptConfigurationSchema),
        }),
        Type.Object({
          kind: Type.Literal('return'),
          sequence: Type.Integer({ minimum: 1 }),
          at: Type.String(),
          to: StepId,
          feedback: Type.Optional(Type.String()),
        }),
      ]),
    ),
    /** Older records were left out (the newest 200 are returned). */
    truncated: Type.Optional(Type.Literal(true)),
    /** The steps with a finished attempt among the records left out; absent when none were. */
    finishedEarlier: Type.Optional(Type.Array(StepId)),
  },
  { $id: 'WorkflowHistory' },
);
export type WorkflowHistory = Static<typeof WorkflowHistorySchema>;
