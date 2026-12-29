import {
  ATTENTION_REASONS,
  type ContinuationLaunch,
  type LaunchBlocker,
} from '../continuation/resolve';
import type { FindingSignal } from '../findings/signals';
import type { UnreadableNoteFile } from '../state/store';
import type { WorkflowSubject } from '../state/model';
import type { BlockingTask } from '../tasks/tasks';

export { BLOCKING_TASK_CAUSES, type BlockingTask, type BlockingTaskCause } from '../tasks/tasks';

/**
 * Why a subject needs a person. The continuation reasons (`ATTENTION_REASONS`) come from what a
 * finished attempt, a return or the wait step decided; the others come from the state of a Task:
 *
 * - `task-broken`: the Task's files are inconsistent;
 * - `definition-changed`: the definition its run started with is not available: the run carries
 *   none (it started before runs did, ADR 0041) and the loaded one is missing or changed;
 * - `on-hold-blocking`: a Task on hold (not by its own escalation) that holds up progress now: an open
 *   Task waits on it directly, or the Specification's active step cannot finish to `completed`
 *   while it is open (`blocks`). An escalated hold is `task-escalated` instead (on the Task when no
 *   Specification item names it and no Specification work step decides it, or its decision request
 *   is answered and no agent works on that step), and a hold the Specification's `tasks-stuck` names
 *   gets no Task item. A hold that nothing waits on and that blocks no finish is not attention;
 * - and the start blockers of an approved Task that has not started that need a person
 *   (`context-unresolved`, `dependency-unsatisfiable`, `type-not-allowed`, `definition-missing`,
 *   `entry-gate-unsatisfied`). Waiting for dependencies that can still complete, an awaited process
 *   artifact, being ready to start and being a draft are not attention;
 * - `awaiting-confirmation`: an agent's result waits for the owner's Confirm or Reject (D17), on
 *   the Specification or the Task whose run waits (`confirmationAttempt`);
 * - `decision-required` (#328 S2): decision requests wait for the owner's decision (`notes`);
 *   `decision-unexecuted`: none waits for the owner, but a decision is not carried out and no
 *   Specification agent step comes to carry it out (`notes`). At most one of the two per
 *   Specification, beside its workflow item: the one exception to one item per subject;
 * - `notes-open`: the step the Specification is at completes it, and open notes nobody accounted for
 *   hold that (`notes`, `WORKFLOW_NOTES_OPEN`). Beside its workflow item too;
 * - `notes-unreadable`: files of the notes do not read back (`noteFiles`), at any step. They hold the
 *   completion only, so the item stands beside the workflow item too.
 */
export const ATTENTION_ITEM_REASONS = [
  ...ATTENTION_REASONS,
  'task-broken',
  'wait-ready-to-settle',
  'wait-transition-missing',
  'definition-changed',
  'on-hold-blocking',
  'context-unresolved',
  'dependency-unsatisfiable',
  'type-not-allowed',
  'definition-missing',
  'entry-gate-unsatisfied',
  'awaiting-confirmation',
  'decision-required',
  'decision-unexecuted',
  'notes-open',
  'notes-unreadable',
  'findings-repeat',
] as const;
export type AttentionItemReason = (typeof ATTENTION_ITEM_REASONS)[number];

/** An action an item offers; a surface maps it to its own command or page. */
export const ATTENTION_ACTIONS = [
  /** Start (or resume) the step the item names. */
  'start-step',
  /** Return the run to an earlier step (the workflow menu). */
  'return-to-step',
  'reevaluate-wait',
  /** Choose a provider or model, or fix the agent archetype, of the step. */
  'configure-archetype',
  /** Open the Specification's Tasks the item names (`taskIds`) and decide them. */
  'review-tasks',
  /** Restore the files of the broken Task (the item's own, or the dependencies it names) from Git. */
  'restore-task',
  /** Review the workflow revision the run is pinned to (re-pinning is not supported yet). */
  'confirm-definition',
  'edit-context',
  'edit-dependencies',
  /** The task types and workflows are project definitions: open the project settings. */
  'open-project-settings',
  'cancel-task',
  /** Resume the Task on hold the item is about (`on-hold → ready`, `setTaskStatus`). */
  'resume-task',
  /** Make an entry gate of the step hold (for example write the document it names). */
  'satisfy-gate',
  /** Confirm the agent's result that waits for the owner (D17, `confirmationAttempt`). */
  'confirm-result',
  /** Reject it: the step goes back to ready with the owner's feedback. */
  'reject-result',
  /** Open the decision request the item names first (`notes`) and decide it there. */
  'open-decision',
  /** Start an agent that carries the decision out. */
  'carry-out-decision',
  /** Read the findings that repeat (`findingSignals`) and decide how to go on. */
  'review-findings',
  /** Read the result that sent the work back: the run has no findings to open. */
  'view-result',
  /** Open the Specification's notes that need the owner. */
  'review-notes',
] as const;
export type AttentionAction = (typeof ATTENTION_ACTIONS)[number];

/**
 * `on-hold-blocking`: what the held Task holds up now, never nothing: `taskIds` (never empty), the
 * open Tasks that wait on it directly (their `dependencyWait.waitingFor` names it), in id order;
 * `finish`, the Specification's active step whose finish to `completed` it refuses
 * (`unavailable: tasks-open`, ADR 0024 decision 12), which Close needs.
 */
export type HeldTaskBlocks =
  { readonly taskIds: readonly string[]; readonly finish?: string } | { readonly finish: string };

/** Who has to act. The Engine derives owner items only today; `agent` is reserved for agent steps. */
export type AttentionActor = 'owner' | 'agent';

/**
 * A subject a person has to act on. Never stored: it is derived from the canonical runs, the
 * pinned definitions, the current archetypes and (for start blockers) the action projection on
 * every read, so it always describes the subject's current state, whatever changed it (an
 * operation, a branch switch, a pull). At most one item exists per subject (plus at most one
 * decision item, #328 S2, one `notes-open` and one `notes-unreadable` item per Specification, and one
 * item per run whose findings repeat, ADR 0040), none (but these) for a subject that is being worked
 * on, and fixing the cause removes it by construction.
 */
export interface AttentionItem {
  readonly subject: WorkflowSubject;
  /** The step the item is about; absent when none resolves (a broken Task, an unknown type). */
  readonly step?: string;
  /** The step's title, from the definition. */
  readonly stepTitle?: string;
  readonly waitAttempt?: { readonly step: string; readonly attempt: number };
  /** `awaiting-confirmation`: the attempt whose result waits for the owner. */
  readonly confirmationAttempt?: { readonly step: string; readonly attempt: number };
  /** `awaiting-confirmation`: the owner's saved answer could not be applied (ADR 0049). */
  readonly answer?: 'needs-review';
  readonly reason: AttentionItemReason;
  readonly actor: AttentionActor;
  /** The one primary action. */
  readonly action: AttentionAction;
  /** An alternative when the primary one is not wanted (for example `cancel-task`). */
  readonly secondaryAction?: AttentionAction;
  /** One English sentence for surfaces without their own copy (CLI, MCP); display only. */
  readonly message: string;
  /**
   * `task-escalated` on the Specification: every escalated Task (none on a Task's own item);
   * `tasks-stuck`: the Tasks to resolve (`blocking`);
   * `dependency-unsatisfiable`: the dependencies that can no longer complete. In id order.
   */
  readonly taskIds?: readonly string[];
  /**
   * `dependency-unsatisfiable` with `restore-task`: the broken Tasks among `taskIds`, which
   * restoring their files fixes. In id order.
   */
  readonly brokenTaskIds?: readonly string[];
  /** `tasks-stuck`: each Task of `taskIds` with why it blocks (always set, possibly empty). */
  readonly blocking?: readonly BlockingTask[];
  /** `on-hold-blocking`: what the held Task holds up (`step` is then the finish step, if any). */
  readonly blocks?: HeldTaskBlocks;
  /**
   * `decision-required`, `decision-unexecuted`: the decision requests, oldest first;
   * `notes-open`: the open notes that hold the completion, oldest first.
   */
  readonly notes?: readonly { readonly noteId: string; readonly title: string }[];
  /** `notes-unreadable`: the files (paths in the repository) and why each does not read back. */
  readonly noteFiles?: readonly UnreadableNoteFile[];
  /** `findings-repeat`: the patterns that repeat (always set, never empty). */
  readonly findingSignals?: readonly FindingSignal[];
  readonly archetype?: string;
  readonly provider?: string;
  readonly blocker?: LaunchBlocker;
  readonly suggestion?: ContinuationLaunch;
}
