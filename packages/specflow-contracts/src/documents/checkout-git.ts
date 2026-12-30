import { Type, type Static } from 'typebox';

import { CommitInfoSchema } from './operations';
import { UNCOMMITTED_ENTRIES_MAX } from './uncommitted';
import { closedUnion } from './vocabulary';
import { OperationIdSchema } from '../operations/progress';

/**
 * Most uncommitted files the Git state names. The Engine tells at most 500 files apart
 * (`incompleteCause` above it) and does not count history files, see {@link UNCOMMITTED_ENTRIES_MAX}.
 */
export const CHECKOUT_FILES_MAX = UNCOMMITTED_ENTRIES_MAX;

/**
 * What an uncommitted file is (ADR 0029): `saved` SpecFlow saved it and it holds what SpecFlow wrote
 * (Run with agent does not wait for it, Close does); `outside` it changed outside SpecFlow (Run with
 * agent and Close wait); `attempt` an agent attempt's work whose commit failed or has not run, the
 * work of an attempt the owner took over, or of an open agent attempt (no outcome yet) one of whose
 * Turns settled. Of another Specification's agent it is only the work a failed or pending commit or a
 * held suspension holds (without `attemptId`). SpecFlow's own records (the manifest, the execution
 * state, the Task index and each Task's `task.yaml`) are never an attempt's work: they are `saved` or
 * `outside`.
 */
export const CHECKOUT_FILE_KINDS = ['saved', 'outside', 'attempt'] as const;
export type CheckoutFileKind = (typeof CHECKOUT_FILE_KINDS)[number];

/**
 * Why a file cannot be committed here. `other-owner` is committed elsewhere: a saved file of another
 * Specification or of the definitions, or the work another Specification's attempt holds;
 * `attempt-commit-pending` and `document-save-pending` are SpecFlow's own commit or save of it, under
 * way; `held-suspension` is the owner's decision on the agent's suspension; `document-commit-failed`
 * is a save whose commit is retried in Documents.
 */
export const CHECKOUT_FILE_LOCKS = [
  'other-owner',
  'oversize',
  'folder',
  'symlink',
  'attempt-commit-pending',
  'held-suspension',
  'document-save-pending',
  'document-commit-failed',
] as const;

/**
 * Why an action waits in the checkout, the first that applies: `git-operation-in-progress` a merge,
 * rebase, cherry-pick or revert is not finished (`operation`), whatever the files; `agent-working`
 * an agent's Turn holds the checkout, `agent-outcome-unknown` one SpecFlow cannot tell the outcome
 * of; `attempt-commit-failed` and `attempt-commit-pending` an agent attempt's commit failed or has
 * not run (a pending one also of another Specification whose files are in the way); `held-suspension`
 * an agent's suspension waits for the owner; `document-commit-failed` the commit of a saved document
 * failed; `document-save-pending` SpecFlow still saves and commits every file there is; `attempt-open`
 * only the work of open agent attempts is in the way, and SpecFlow commits it when their step ends;
 * `other-specification` only files another Specification of the checkout commits are in the way, the
 * work of its failed attempt commit included; `uncommitted-files` files the action does not accept. Only `attempt-commit-failed` and `uncommitted-files` are answered by a commit
 * of the owner here ({@link OWNER_COMMIT_WAIT_REASONS}).
 */
export const CHECKOUT_WAIT_REASONS = [
  'git-operation-in-progress',
  'agent-working',
  'agent-outcome-unknown',
  'attempt-commit-failed',
  'attempt-commit-pending',
  'held-suspension',
  'document-commit-failed',
  'document-save-pending',
  'attempt-open',
  'other-specification',
  'uncommitted-files',
] as const;
export type CheckoutWaitReason = (typeof CHECKOUT_WAIT_REASONS)[number];

/** The reasons a commit of the owner here ends: nothing else asks the owner to commit. */
export const OWNER_COMMIT_WAIT_REASONS = [
  'attempt-commit-failed',
  'uncommitted-files',
] as const satisfies readonly CheckoutWaitReason[];

const WaitSchema = Type.Optional(closedUnion(CHECKOUT_WAIT_REASONS));

/** A Git operation a checkout can be in the middle of; `other` one not told apart (`git am`). */
export const GIT_OPERATION_KINDS = ['merge', 'rebase', 'cherry-pick', 'revert', 'other'] as const;
export type GitOperationKind = (typeof GIT_OPERATION_KINDS)[number];

/**
 * An unfinished Git operation: the merge of SpecFlow's own branch update (`specflow`), continued or
 * aborted there, or an operation started outside it (`git`).
 */
export const GitOperationSchema = Type.Object(
  {
    kind: closedUnion(GIT_OPERATION_KINDS),
    startedBy: closedUnion(['specflow', 'git'] as const),
  },
  { additionalProperties: false },
);
export type GitOperation = Static<typeof GitOperationSchema>;

export const CheckoutFileSchema = Type.Object(
  {
    /** Checkout-relative path. */
    path: Type.String({ minLength: 1 }),
    /** `A` new, `M` modified, `D` removed, `R` renamed, `U` in conflict. */
    status: closedUnion(['A', 'M', 'D', 'R', 'U'] as const),
    kind: closedUnion(CHECKOUT_FILE_KINDS),
    /** The agent attempt whose work it is (`kind: attempt`). */
    attemptId: Type.Optional(Type.String({ minLength: 1 })),
    /** Files saved together share a group (its first path): committed together or not at all. */
    group: Type.Optional(Type.String({ minLength: 1 })),
    locked: Type.Optional(closedUnion(CHECKOUT_FILE_LOCKS)),
  },
  { additionalProperties: false },
);
export type CheckoutFile = Static<typeof CheckoutFileSchema>;

export const CheckoutAttemptSchema = Type.Object(
  {
    attemptId: Type.String({ minLength: 1 }),
    step: Type.String({ minLength: 1 }),
    attempt: Type.Integer({ minimum: 1 }),
    taskId: Type.Optional(Type.String({ minLength: 1 })),
    /**
     * `commit-failed` and `commit-pending` hold Confirm and Reject; `suspension-held` (its agent's
     * suspension waits for the owner) holds its files until the owner decided; `taken-over` and
     * `open` (no outcome yet, one of its Turns settled) hold nothing.
     */
    state: closedUnion([
      'commit-failed',
      'commit-pending',
      'suspension-held',
      'taken-over',
      'open',
    ] as const),
    /** Its uncommitted work now (checkout-relative, sorted): what every view lists as the agent's. */
    paths: Type.Array(Type.String({ minLength: 1 }), { maxItems: CHECKOUT_FILES_MAX }),
  },
  { additionalProperties: false },
);
export type CheckoutAttempt = Static<typeof CheckoutAttemptSchema>;

/**
 * The owner's Confirm or Reject of an agent's result that is applied while files of it have no commit
 * (`code`: why): the commit failed, also when it was tried again, or left them out (`COMMIT_HELD`).
 */
export const UncommittedDecisionSchema = Type.Object(
  {
    step: Type.String({ minLength: 1 }),
    attempt: Type.Integer({ minimum: 1 }),
    taskId: Type.Optional(Type.String({ minLength: 1 })),
    decision: closedUnion(['confirm', 'reject'] as const),
    code: Type.String({ minLength: 1 }),
  },
  { additionalProperties: false },
);
export type UncommittedDecision = Static<typeof UncommittedDecisionSchema>;

/**
 * `GET /api/specs/:specId/git`: the Git state of the Specification's checkout for the owner. `off`
 * while the project has Git disabled (no Repository block). `waits` says which actions wait and why;
 * an action without a reason does not wait. An unfinished Git operation holds Run with agent, every commit
 * (Commit & switch and Commit & suspend included) and Close, and Confirm and Reject while SpecFlow
 * commits its saves itself. An agent at work in the checkout holds all of them but Confirm and Reject,
 * whose answer is saved and applied after its Turn. Otherwise Run with agent waits for a file changed outside SpecFlow or an attempt's work, never for SpecFlow's own
 * saves but those of `uncommittedDecisions`; Close waits for every file but one SpecFlow is still saving; Confirm and Reject wait for a
 * failed or pending commit of the Specification's own attempt. The agent, its commit and the files are
 * read in that order for one answer, so it never asks for a commit of what SpecFlow commits itself,
 * whichever Specification of the checkout the agent works for. Not told apart: what a stopped agent of
 * another Specification left, which reads as changed outside SpecFlow. `revision` is what a commit
 * quotes, good until the server restarts; `head` and `holder` are not part of it, so a commit does not become stale when one of them
 * changes. `holder` names the agent of `waits`, from the same read.
 */
export const CheckoutGitStateSchema = Type.Union([
  Type.Object({ git: Type.Literal('off') }, { additionalProperties: false }),
  Type.Object(
    {
      git: Type.Literal('on'),
      branch: Type.String({ minLength: 1 }),
      /** The commit of HEAD; absent before the first one. During a rebase not that of `branch`. */
      head: Type.Optional(Type.String({ pattern: '^[0-9a-f]{40,64}$' })),
      /**
       * What works in the checkout now, so that nothing can be pushed from it: `operation` one of
       * SpecFlow (a branch update, a Close), `agent` an agent's Turn. Absent: nothing.
       */
      holder: Type.Optional(closedUnion(['operation', 'agent'] as const)),
      base: Type.Optional(Type.String({ minLength: 1 })),
      revision: Type.String({ minLength: 1 }),
      files: Type.Array(CheckoutFileSchema, { maxItems: CHECKOUT_FILES_MAX }),
      /**
       * SpecFlow cannot tell the uncommitted files apart, so nothing can be committed from the UI:
       * more files than it names, records of its own or of an agent's work it cannot read, or a Git
       * status it cannot read. Absent when it can.
       */
      incompleteCause: Type.Optional(
        closedUnion(['too-many-files', 'records-unreadable', 'status-unreadable'] as const),
      ),
      /**
       * The Git operation the checkout is in the middle of: nothing can be committed until it ends.
       * During a rebase `branch` is the branch it works on.
       */
      operation: Type.Optional(GitOperationSchema),
      /** Whether the caller may commit these files: `spec.manage` on this Specification. */
      canCommit: Type.Boolean(),
      /**
       * Whether the caller may read what these files hold (`/git/worktree/changes` and `/patches`):
       * `repository.view` and `repository.view-worktree` at the project, and `spec.view` on every
       * Specification of the checkout, whose work they can be.
       */
      canViewWorktree: Type.Boolean(),
      attempts: Type.Array(CheckoutAttemptSchema, { maxItems: 100 }),
      /**
       * The owner's decisions whose files still wait for their commit. SpecFlow keeps trying a failed one;
       * files left out wait for a commit of the owner. Absent: none.
       */
      uncommittedDecisions: Type.Optional(Type.Array(UncommittedDecisionSchema, { maxItems: 100 })),
      waits: Type.Object(
        { runWithAgent: WaitSchema, commit: WaitSchema, confirm: WaitSchema, close: WaitSchema },
        { additionalProperties: false },
      ),
    },
    { additionalProperties: false },
  ),
]);
export type CheckoutGitState = Static<typeof CheckoutGitStateSchema>;

/**
 * `POST /api/specs/:specId/git/commit`: commit chosen uncommitted files as the owner, under the
 * configured Git identity. `revision` is the Git state's; a file saved together with others needs
 * all of them; the same `operationId` replays the same commit.
 */
export const CheckoutCommitInputSchema = Type.Object(
  {
    operationId: OperationIdSchema,
    paths: Type.Array(Type.String({ minLength: 1 }), {
      minItems: 1,
      maxItems: CHECKOUT_FILES_MAX,
    }),
    revision: Type.String({ minLength: 1 }),
    message: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export type CheckoutCommitInput = Static<typeof CheckoutCommitInputSchema>;

export const CheckoutCommitResultSchema = Type.Object(
  {
    operationId: OperationIdSchema,
    commit: CommitInfoSchema,
    paths: Type.Array(Type.String({ minLength: 1 }), { maxItems: CHECKOUT_FILES_MAX }),
    /** The failed agent attempts whose work this commit completed: Confirm and Reject continue. */
    released: Type.Array(Type.String({ minLength: 1 }), { maxItems: 100 }),
  },
  { additionalProperties: false },
);
export type CheckoutCommitResult = Static<typeof CheckoutCommitResultSchema>;
