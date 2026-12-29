import { WORKFLOW_CORE_ERROR_CODES, WorkflowError as CoreWorkflowError } from '@nevo/workflow';

import type { UnfinishedGitOperation } from '../version-control/git/unfinished-operation';

/**
 * Machine-readable workflow failures: the core's codes (thrown by the coordinator) and the ones the
 * SpecFlow adapter adds. Every contradiction fails closed with one of these codes and never falls
 * back to a best-effort transition. The core throws its own `WorkflowError`; this subclass only
 * types the adapter's codes, so callers match on `code` (or the core class), not on this subclass.
 */
export const WORKFLOW_ERROR_CODES = [
  ...WORKFLOW_CORE_ERROR_CODES,
  /** The Specification archetype has no execution binding, or a referenced definition is missing. */
  'WORKFLOW_NOT_CONFIGURED',
  'WORKFLOW_SUBJECT_NOT_FOUND',
  /** The Specification run must exist (and have created the Task) first. */
  'WORKFLOW_SPECIFICATION_NOT_STARTED',
  'WORKFLOW_TASK_BLOCKED',
  'WORKFLOW_DEPENDENCY_UNSATISFIED',
  /** Stored state does not match the expected revision (a concurrent writer). */
  'WORKFLOW_STATE_CONFLICT',
  /** A Task with the id exists already, or its folder, index entry or run record is in the way. */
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
  /** The task type is not allowed by the effective policy (the Specification run's snapshot, else the archetype). */
  'WORKFLOW_TASK_TYPE_NOT_ALLOWED',
  /** A Task's type is fixed at creation; an edit may not change it. */
  'WORKFLOW_TASK_TYPE_IMMUTABLE',
  /** The task type, or the workflow it runs, is not defined (any more). */
  'WORKFLOW_DEFINITION_MISSING',
  /** Context references that do not resolve: refused on create/edit, required ones block a start. */
  'WORKFLOW_TASK_CONTEXT_UNRESOLVED',
  /** The Task changed since the revision the caller planned its edit or removal against. */
  'WORKFLOW_TASK_REVISION_CONFLICT',
  /** The Task started, has dependents, a pending document change or files the Engine does not know. */
  'WORKFLOW_TASK_NOT_REMOVABLE',
  /** A change of one of the Task's documents is pending (D03): its files cannot be written now. */
  'WORKFLOW_TASK_BUSY',
  /** The Specification's workflow ended already: completed, or abandoned (for another reason). */
  'WORKFLOW_SPECIFICATION_ENDED',
  /**
   * Another writer holds the Specification: an agent Session Turn's claim on its checkout, or an
   * unsettled Close of it. Thrown as {@link SpecificationBusyError}, which names the holder.
   */
  'WORKFLOW_SPECIFICATION_BUSY',
  /** Unfinished work or pending writes hold the Specification; the error lists them (`blockers`). */
  'WORKFLOW_EXIT_BLOCKED',
  /** A declared entry or exit gate of the step does not hold; the error lists them (`gates`). */
  'WORKFLOW_GATE_UNSATISFIED',
  /** A Specification cannot complete while Tasks are open; the error lists them (`openTasks`). */
  'WORKFLOW_TASKS_OPEN',
  /**
   * A Specification cannot enter a wait step while a Task is a draft or escalated; the error lists
   * them (`undecidedTasks`). Thrown as `TasksUndecidedError`.
   */
  'WORKFLOW_TASKS_UNDECIDED',
  /**
   * A Specification cannot complete while decision requests are open (#328 S2); the error lists them
   * (`openDecisions`). Thrown as `DecisionsOpenError`.
   */
  'WORKFLOW_DECISIONS_OPEN',
  /**
   * A Specification cannot complete while notes nobody accounted for are open; the error
   * lists them (`openNotes`). Thrown as `NotesOpenError`.
   */
  'WORKFLOW_NOTES_OPEN',
  /**
   * An agent's finish that completes its Task while an open note its brief offered has no statement
   * (done, or not done and why); the message names each one with the commands that make it.
   */
  'WORKFLOW_NOTES_UNACCOUNTED',
  /**
   * A result that passes the judged work while blocking findings the step raised are open
   * (ADR 0040); the message names each one and what settles it.
   */
  'WORKFLOW_FINDINGS_OPEN',
  /** The owner's decision about a finding that is not open any more. */
  'WORKFLOW_FINDING_STATE_INVALID',
  /**
   * An agent's finish proposal takes a decision only the owner takes: a transition with an
   * owner-authority effect or `confirmation: owner`, or status decisions on Tasks.
   */
  'WORKFLOW_OWNER_DECISION_REQUIRED',
  /**
   * The owner's Confirm of an agent's result names a `confirmsDigest` that is not what Confirm would
   * apply now (a draft added, removed or edited since the owner was shown it).
   */
  'WORKFLOW_CONFIRMATION_CHANGED',
  /**
   * The owner's answer to an agent's result is saved and not applied yet (ADR 0049): another answer to
   * that result, and the start of an agent in that checkout, are refused until it was applied or
   * withdrawn.
   */
  'WORKFLOW_ANSWER_SAVED',
  /**
   * With Git on, the owner's Confirm of an agent's result while the attempt's own commit (D15) has
   * not run (`pending`) or failed: Confirm would commit the owner's transition before, or together
   * with, the agent's work. Retry the attempt commit first (Retry commit).
   */
  'WORKFLOW_ATTEMPT_COMMIT_REQUIRED',
  /**
   * An agent proposed to suspend its step with uncommitted work and that waits for the owner (#328):
   * a new attempt in that checkout, a Continue or a Return of the held attempt, or an abandon of its
   * Specification is refused until the owner confirmed or rejected it (or took the attempt over).
   */
  'WORKFLOW_SUSPENSION_HELD',
  /**
   * The owner's Confirm of a held suspension: files of the agent's work changed since the agent
   * stopped (or cannot be verified); nothing is committed. The error names the paths; nothing is
   * adopted: undo the change, or reject the suspension.
   */
  'WORKFLOW_SUSPENDED_WORK_CHANGED',
  /**
   * The owner interrupted the agent attempt (ADR 0036): its Turns, Continue, Take over, Return and
   * owner messages are refused from the first record of the interrupt on.
   */
  'WORKFLOW_ATTEMPT_INTERRUPTED',
  /**
   * The interrupt of an agent attempt: its work cannot be attributed to it now; nothing was written.
   * Thrown as an attribution refusal naming the paths.
   */
  'WORKFLOW_INTERRUPT_WORK_CHANGED',
  /**
   * Set-aside or discard of an agent's work (#328, ADR 0037): a file of it cannot be secured exactly (a symbolic
   * link, a submodule, a Git filter, unmerged, partially staged, too large, changed since it was
   * judged), or a secured file cannot be cleaned; thrown as an attribution refusal naming the paths.
   * Nothing is lost: nothing was written, or the secured version is kept.
   */
  'WORKFLOW_WORK_UNSUPPORTED',
  /**
   * Restore of set-aside or discarded work: a file of it changed in the commits since, has uncommitted changes
   * now, or collides by case; thrown as an attribution refusal naming the paths. Nothing was written
   * and the work stays secured.
   */
  'WORKFLOW_WORK_RESTORE_REFUSED',
  /** Restore or Drop of secured work that is not there (already restored or dropped). */
  'WORKFLOW_WORK_NOT_FOUND',
  /**
   * Agent step execution attribution (B3, B6), thrown as `AttributionRefusalError` naming the paths: the
   * checkout has changes the Engine cannot attribute at an agent attempt's start
   * (`WORKFLOW_DIRTY_BASELINE`), files changed since the attempt's last Turn ended at Continue
   * (`WORKFLOW_BASELINE_CHANGED`), and at an agent finish new files of a Specification directory
   * without a document type (`WORKFLOW_UNREGISTERED_DOCUMENTS`, D14), Engine-written files whose
   * bytes are not the Engine's (`WORKFLOW_ENGINE_FILE_EDITED`), or changed files the proposal does
   * not declare exactly (`WORKFLOW_UNDECLARED_CHANGES`).
   */
  'WORKFLOW_DIRTY_BASELINE',
  'WORKFLOW_BASELINE_CHANGED',
  'WORKFLOW_UNREGISTERED_DOCUMENTS',
  'WORKFLOW_ENGINE_FILE_EDITED',
  /** An agent finish: project files that control agents (instructions, profiles, definitions, configuration) were changed. */
  'WORKFLOW_PROJECT_CONFIG_EDITED',
  'WORKFLOW_UNDECLARED_CHANGES',
  /** An untracked Git repository inside the attempt's checkout: nothing in it can be attributed. */
  'WORKFLOW_NESTED_REPOSITORY',
  /**
   * Hand to agent: the checkout has uncommitted changes besides the owner's workflow state the hand
   * commits (the owner's own work in the step, or what an earlier attempt left), thrown as
   * `AttributionRefusalError` naming them. The agent's attempt would take them as its own, so the
   * owner commits or undoes them first.
   */
  'WORKFLOW_OWNER_WORK_UNCOMMITTED',
  /**
   * A new agent attempt: SpecFlow's workflow state of the Specification holds uncommitted changes
   * the start does not commit (it commits only the owner's own workflow state of the subject, #259),
   * thrown as `AttributionRefusalError` naming them. The owner commits them from Repository first.
   */
  'WORKFLOW_OWNER_STATE_UNCOMMITTED',
  /**
   * The checkout is in the middle of a Git operation (a merge, rebase, cherry-pick or revert): no
   * agent starts or continues, and no decision that commits the agent's work is recorded. Nothing
   * was written; it can be tried again once the operation ended. Thrown as
   * {@link GitOperationInProgressError}, which names the operation.
   */
  'WORKFLOW_GIT_OPERATION_IN_PROGRESS',
] as const;
export type WorkflowErrorCode = (typeof WORKFLOW_ERROR_CODES)[number];

export class WorkflowError extends CoreWorkflowError<WorkflowErrorCode> {}

/**
 * `WORKFLOW_SUBJECT_NOT_FOUND`: the checkout the Specification belongs to reads, and does not hold it (another
 * branch is checked out, for example).
 */
export class SpecificationMissingError extends WorkflowError {
  constructor(message: string) {
    super('WORKFLOW_SUBJECT_NOT_FOUND', message);
  }
}

/** `WORKFLOW_GIT_OPERATION_IN_PROGRESS`, and the operation. */
export class GitOperationInProgressError extends WorkflowError {
  readonly operation: Pick<UnfinishedGitOperation, 'kind' | 'startedBy'>;

  constructor(message: string, { kind, startedBy }: GitOperationInProgressError['operation']) {
    super('WORKFLOW_GIT_OPERATION_IN_PROGRESS', message);
    this.operation = { kind, startedBy };
  }
}

/**
 * `WORKFLOW_TASK_BUSY`: a change of the Task's documents is not final. `ownerClears`: its commit failed or
 * needs recovery, so nothing goes on until the owner acts.
 */
export class TaskBusyError extends WorkflowError {
  readonly ownerClears: boolean;

  constructor(message: string, ownerClears: boolean) {
    super('WORKFLOW_TASK_BUSY', message);
    this.ownerClears = ownerClears;
  }
}

/**
 * `WORKFLOW_ATTEMPT_MISMATCH` of a withdrawal that came too late: how the owner decided the result, for
 * a host that says it in its own words.
 */
export class ResultDecidedError extends WorkflowError {
  readonly decision: 'confirm' | 'reject';

  constructor(message: string, decision: ResultDecidedError['decision']) {
    super('WORKFLOW_ATTEMPT_MISMATCH', message);
    this.decision = decision;
  }
}

/**
 * Why a Specification is busy (`WORKFLOW_SPECIFICATION_BUSY`): an agent Turn's claim (`agent-turn`,
 * or `agent-turn-unknown` once that Turn ended without a verified outcome), a write naming an owned
 * execution whose claim is not held (`claim-not-held`: its Turn settled, or the claim never existed),
 * an unsettled Close
 * (`close`), or a busy cause of the workflow state's commit admission (the documents' `SPEC_BUSY`
 * causes). `other`: a busy refusal whose cause this list does not know, kept as a refusal rather than
 * dropped. The Runtime's contract test keeps the contracts' list equal to this one.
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
 * What holds a busy Specification, the `details` of `WORKFLOW_SPECIFICATION_BUSY`: the cause and,
 * for an agent Turn's claim, its Session.
 */
export interface SpecificationBusy {
  readonly cause: SpecificationBusyCause;
  readonly sessionId?: string;
}

/**
 * `WORKFLOW_SPECIFICATION_BUSY`: the workflow of the Specification cannot change now, and why. The
 * message names the holder and the remedy. `claim` is the execution claim met (in-process only, for
 * a host that reacts to its own agent's claim; it is never sent).
 */
export class SpecificationBusyError extends WorkflowError {
  readonly busy: SpecificationBusy;
  readonly claim: { readonly operationId: string; readonly sessionId: string } | undefined;

  constructor(
    message: string,
    busy: SpecificationBusy,
    claim?: { readonly operationId: string; readonly sessionId: string },
  ) {
    super('WORKFLOW_SPECIFICATION_BUSY', message);
    this.busy = busy;
    this.claim = claim;
  }
}
