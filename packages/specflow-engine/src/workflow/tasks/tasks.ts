import {
  ANY_TASK_TYPE,
  type SpecificationExecution,
  type WorkflowEffect,
} from '@nevo/specflow-contracts/documents';

import type { TaskType, TaskTypes, WorkflowDefinition } from '../definitions/model';
import { WorkflowError } from '../errors';
import {
  FEEDBACK_MAX,
  TASKS_PER_FINISH_MAX,
  TASKS_PER_SPECIFICATION_MAX,
  TASK_DEPENDENCIES_MAX,
  TASK_SUMMARY_MAX,
  TASK_TITLE_MAX,
  isValidTaskId,
} from '../limits';
import { generatedTaskMainDocument, initialTaskDocument } from '../../tasks/resource/codec';
import type { TaskOrigin } from '../../tasks/resource/model';
import { dependencyCycle } from '../state/dependency-cycle';
import {
  isTaskEscalated,
  taskPosition,
  type ExecutionTask,
  type SpecificationExecutionRecord,
  type TaskStatus,
  type PendingOwnerDecisions,
} from '../state/model';

/**
 * Tasks of a Specification: drafted from the structured finish input of a step that `produces: tasks`
 * (the planner names each Task's own type), approved by the declared effect `approve-draft-tasks`,
 * held, resumed and cancelled only by explicit decisions or the Task's own escalation, and gated by
 * their dependencies. Pure.
 */

export interface TaskProposal {
  readonly id: string;
  readonly title: string;
  readonly summary?: string;
  readonly type: string;
  readonly dependsOn?: readonly string[];
}

export interface MaterializeTasksInput {
  readonly specId: string;
  readonly proposals: readonly TaskProposal[];
  readonly existing: readonly ExecutionTask[];
  readonly allowedTypes: TaskTypes;
  readonly taskType: (id: string) => TaskType | undefined;
  readonly workflow: (id: string) => WorkflowDefinition | undefined;
  /** The producing attempt: the origin of every draft it creates or revises. */
  readonly origin: Extract<TaskOrigin, { readonly kind: 'produced' }>;
  readonly at: string;
}

export interface MaterializedTasks {
  /** Every Task record the finish writes: new and revised drafts, and the drafts it cancels. */
  readonly changed: readonly ExecutionTask[];
  /** Ids of the Tasks that did not exist before. */
  readonly created: readonly string[];
}

/** The reason recorded on a draft that a later finish of a producing step no longer lists. */
export const LEFT_OUT_OF_BREAKDOWN = 'Left out of the breakdown.';

/** A kept draft that depends on a draft the same finish cancels. */
export interface DraftConflict {
  readonly kept: string;
  readonly dependsOnCancelled: string;
}

/**
 * `WORKFLOW_INPUT_INVALID` of a producing finish that keeps a draft but leaves out (cancels) a draft
 * it depends on (`draftConflicts`): keep both, or cancel both.
 */
export class DraftConflictError extends WorkflowError {
  readonly draftConflicts: readonly DraftConflict[];

  constructor(conflicts: readonly DraftConflict[]) {
    super(
      'WORKFLOW_INPUT_INVALID',
      `Kept drafts depend on drafts this finish cancels: ${conflicts
        .map((conflict) => `${conflict.kept} on ${conflict.dependsOnCancelled}`)
        .join(', ')}.`,
    );
    this.draftConflicts = conflicts;
  }
}

function invalid(message: string): never {
  throw new WorkflowError('WORKFLOW_INPUT_INVALID', message);
}

export function isTaskTypeAllowed(allowed: TaskTypes, type: string): boolean {
  return allowed[0] === ANY_TASK_TYPE || (allowed as readonly string[]).includes(type);
}

/**
 * The task types a Specification allows now (D04): the snapshot its run took when it started, else
 * the live execution binding of its archetype. An archetype without a binding, or a binding without
 * `taskTypes`, allows every type.
 */
export function effectiveTaskTypes(input: {
  readonly specification?: Pick<SpecificationExecutionRecord, 'taskTypes'>;
  readonly binding?: SpecificationExecution;
}): TaskTypes {
  return input.specification?.taskTypes ?? input.binding?.taskTypes ?? [ANY_TASK_TYPE];
}

/**
 * The live task type of a Task and the workflow it runs, for its creation and its first start:
 * `WORKFLOW_DEFINITION_MISSING` when the type or its Task workflow is not defined,
 * `WORKFLOW_TASK_TYPE_NOT_ALLOWED` when the effective policy does not allow the type.
 */
export function resolveTaskType(input: {
  readonly type: string;
  readonly allowed: TaskTypes;
  readonly taskType: (id: string) => TaskType | undefined;
  readonly workflow: (id: string) => WorkflowDefinition | undefined;
}): { readonly type: TaskType; readonly workflow: WorkflowDefinition } {
  const type = input.taskType(input.type);
  if (!type) {
    throw new WorkflowError(
      'WORKFLOW_DEFINITION_MISSING',
      `The task type "${input.type.slice(0, 80)}" is not defined.`,
    );
  }

  if (!isTaskTypeAllowed(input.allowed, type.id)) {
    throw new WorkflowError(
      'WORKFLOW_TASK_TYPE_NOT_ALLOWED',
      `The Specification does not allow Tasks of type "${type.id}".`,
    );
  }

  const workflow = input.workflow(type.workflow);
  if (workflow?.annotations.subject !== 'task') {
    throw new WorkflowError(
      'WORKFLOW_DEFINITION_MISSING',
      `The workflow "${type.workflow}" of the task type "${type.id}" is not a defined Task workflow.`,
    );
  }

  return { type, workflow };
}

/**
 * The draft Tasks after a finish of a step that produces Tasks (D06). The proposals are the complete
 * list of the drafts this producing step owns: the drafts whose origin is `produced` by the same
 * step, from any earlier attempt. Drafts created by hand, or by another step, are never touched:
 *
 * - a proposal with a new id creates a `draft`, without a run (its first start pins its workflow);
 * - a proposal with the id of a draft the step owns replaces its definition (a draft never ran);
 * - a proposal with the id of any other Task rejects the whole finish: a Task that is no longer a
 *   draft (its status is changed by a decision, never by redefining it), a manual draft or another
 *   step's draft;
 * - a draft the step owns that is not listed is `cancelled`.
 *
 * A dependency of a proposal names a Task that is not cancelled. A Task outside the list that depends
 * on a draft the finish cancels is not refused: it can no longer start, which the Specification's
 * wait reports as `tasks-stuck`.
 */
export function materializeTasks(input: MaterializeTasksInput): MaterializedTasks {
  if (input.proposals.length > TASKS_PER_FINISH_MAX) {
    invalid(`At most ${TASKS_PER_FINISH_MAX} Tasks can be drafted by one step.`);
  }

  const existing = new Map(input.existing.map((task) => [task.taskId, task] as const));
  const listed = new Set<string>();
  for (const proposal of input.proposals) {
    if (!isValidTaskId(proposal.id)) {
      invalid(`The Task id "${proposal.id.slice(0, 80)}" is not a valid id.`);
    }

    if (listed.has(proposal.id)) {
      invalid(`The Task "${proposal.id}" is listed twice.`);
    }

    const known = existing.get(proposal.id);
    if (known !== undefined && known.status !== 'draft') {
      invalid(
        `The Task "${proposal.id}" is ${known.status}, not a draft; decide its status instead.`,
      );
    }

    if (known !== undefined && !ownsDraft(input.origin, known)) {
      invalid(
        known.origin.kind === 'produced'
          ? `The Task "${proposal.id}" was drafted by the step "${known.origin.step}"; this step cannot revise it.`
          : `The Task "${proposal.id}" was created ${known.origin.kind === 'manual' ? 'by hand' : 'in a Session'}; a breakdown cannot revise it.`,
      );
    }

    const title = proposal.title.trim();
    if (!title || title.length > TASK_TITLE_MAX) {
      invalid(`The Task "${proposal.id}" needs a title of at most ${TASK_TITLE_MAX} characters.`);
    }

    if ((proposal.summary?.trim().length ?? 0) > TASK_SUMMARY_MAX) {
      invalid(`The summary of the Task "${proposal.id}" is longer than ${TASK_SUMMARY_MAX}.`);
    }

    if (new Set(proposal.dependsOn ?? []).size > TASK_DEPENDENCIES_MAX) {
      invalid(`The Task "${proposal.id}" has more than ${TASK_DEPENDENCIES_MAX} dependencies.`);
    }

    listed.add(proposal.id);
  }

  const created = input.proposals.filter((proposal) => !existing.has(proposal.id));
  if (input.existing.length + created.length > TASKS_PER_SPECIFICATION_MAX) {
    invalid(`A Specification has at most ${TASKS_PER_SPECIFICATION_MAX} Tasks.`);
  }

  const leftOut = input.existing.filter(
    (task) => ownsDraft(input.origin, task) && !listed.has(task.taskId),
  );
  const cancelled = new Set([
    ...input.existing.filter((task) => task.status === 'cancelled').map((task) => task.taskId),
    ...leftOut.map((task) => task.taskId),
  ]);
  const graph = new Map<string, readonly string[]>();
  for (const task of input.existing) {
    if (listed.has(task.taskId)) {
      continue;
    }

    graph.set(task.taskId, task.dependsOn);
  }

  for (const proposal of input.proposals) {
    graph.set(proposal.id, proposal.dependsOn ?? []);
  }

  const leftOutIds = new Set(leftOut.map((task) => task.taskId));
  const conflicts = input.proposals.flatMap((proposal) =>
    (proposal.dependsOn ?? [])
      .filter((dependency) => leftOutIds.has(dependency))
      .map((dependency) => ({ kept: proposal.id, dependsOnCancelled: dependency })),
  );
  if (conflicts.length > 0) {
    throw new DraftConflictError(conflicts);
  }

  const drafts = input.proposals.map((proposal): ExecutionTask => {
    if (!isTaskTypeAllowed(input.allowedTypes, proposal.type)) {
      invalid(`The Specification does not allow Tasks of type "${proposal.type}".`);
    }

    const type = input.taskType(proposal.type);
    if (!type || input.workflow(type.workflow)?.annotations.subject !== 'task') {
      throw new WorkflowError(
        'WORKFLOW_NOT_CONFIGURED',
        `The task type "${proposal.type}" or its workflow is not defined.`,
      );
    }

    for (const dependency of proposal.dependsOn ?? []) {
      if (dependency === proposal.id || !graph.has(dependency) || cancelled.has(dependency)) {
        invalid(
          `The Task "${proposal.id}" depends on an unknown or cancelled Task "${dependency}".`,
        );
      }
    }

    // A revised draft keeps its documents and context; only its definition is replaced.
    const revised = existing.get(proposal.id);

    const described = {
      title: proposal.title.trim(),
      ...(proposal.summary?.trim() ? { summary: proposal.summary.trim() } : {}),
    };

    return {
      specId: input.specId,
      taskId: proposal.id,
      title: described.title,
      type: type.id,
      dependsOn: [...new Set(proposal.dependsOn ?? [])],
      origin: input.origin,
      status: 'draft',
      // A new draft's task.md is generated (`initialTaskDocument`, written with the manifest): its
      // baseline. A revised draft keeps its task.md and its record as they are.
      documents: revised?.documents ?? [generatedTaskMainDocument(initialTaskDocument(described))],
      ...(revised?.context !== undefined ? { context: revised.context } : {}),
    };
  });
  const cycle = dependencyCycle(graph);
  if (cycle !== undefined) {
    invalid(`The Task dependencies form a cycle at "${cycle}".`);
  }

  return {
    changed: [
      ...drafts,
      ...leftOut.map((task): ExecutionTask => ({
        ...task,
        status: 'cancelled',
        statusChange: { source: 'decision', at: input.at, reason: LEFT_OUT_OF_BREAKDOWN },
      })),
    ],
    created: created.map((proposal) => proposal.id),
  };
}

/**
 * A draft the producing step (by its id, any attempt) drafted, so its later finishes revise it, or
 * leave it out (cancelled).
 */
export function ownsDraft(origin: { readonly step: string }, task: ExecutionTask): boolean {
  return (
    task.status === 'draft' && task.origin.kind === 'produced' && task.origin.step === origin.step
  );
}

/** A status a decision may set; `draft` is only ever the status of a new Task. */
export type TaskDecisionStatus = Exclude<TaskStatus, 'draft'>;

/** An explicit status decision of the spec writer (finish input) or the owner (`setTaskStatus`). */
export interface TaskDecision {
  readonly taskId: string;
  readonly status: TaskDecisionStatus;
  readonly reason?: string;
}

/** The status changes a decision may make; `cancelled` is final. */
const ALLOWED_DECISIONS: Readonly<Record<TaskStatus, readonly string[]>> = {
  draft: ['ready', 'cancelled'],
  ready: ['on-hold', 'cancelled'],
  'on-hold': ['ready', 'cancelled'],
  cancelled: [],
};

/** Why a status decision is not allowed (`decideTaskStatus`), or `undefined` when it is. */
export type TaskDecisionRefusal = 'ended' | 'status' | 'active-attempt';

/**
 * The rule of {@link decideTaskStatus} without the input checks: a Task whose run ended keeps its
 * status (`ended`), the status must allow the change (`status`), and a Task with an active attempt
 * is neither put on hold nor cancelled (`active-attempt`, owner decision: finish or return the
 * current step first). Pure; the action projection asks the same rule.
 */
export function taskDecisionRefusal(
  task: ExecutionTask,
  status: TaskStatus,
): TaskDecisionRefusal | undefined {
  const state = taskPosition(task).state;
  if (state === 'terminal') {
    return 'ended';
  }

  if (!ALLOWED_DECISIONS[task.status].includes(status)) {
    return 'status';
  }

  return (status === 'cancelled' || status === 'on-hold') &&
    (state === 'active' || state === 'awaiting-confirmation')
    ? 'active-attempt'
    : undefined;
}

/** The next hold of the Task: `holds` numbers it, so a decision about an earlier one is told apart. */
export function putOnHold(
  task: Pick<ExecutionTask, 'holds'>,
): Required<Pick<ExecutionTask, 'status' | 'holds'>> {
  return { status: 'on-hold', holds: (task.holds ?? 0) + 1 };
}

/**
 * The Task after a decision, or a refusal when the change is not allowed (`taskDecisionRefusal`):
 * `WORKFLOW_INPUT_INVALID` when its run ended or its status does not allow it, `WORKFLOW_TASK_BLOCKED`
 * while it has an active attempt (no hold, no cancel until the current step is finished or returned).
 */
export function decideTaskStatus(
  task: ExecutionTask,
  decision: TaskDecision,
  at: string,
): ExecutionTask {
  const reason = decision.reason?.trim();
  if ((reason?.length ?? 0) > FEEDBACK_MAX) {
    invalid(`The reason for the Task "${task.taskId}" is longer than ${FEEDBACK_MAX}.`);
  }

  const refusal = taskDecisionRefusal(task, decision.status);
  if (refusal === 'ended') {
    invalid(`The Task "${task.taskId}" has ended; its status can no longer change.`);
  }

  if (refusal === 'status') {
    invalid(
      `The Task "${task.taskId}" cannot go from ${task.status} to ${String(decision.status).slice(0, 40)}.`,
    );
  }

  if (refusal === 'active-attempt') {
    throw new WorkflowError(
      'WORKFLOW_TASK_BLOCKED',
      `The Task "${task.taskId}" has an active attempt (active-attempt); finish or return the current step before it goes ${decision.status}.`,
    );
  }

  return {
    ...task,
    ...(decision.status === 'on-hold' ? putOnHold(task) : { status: decision.status }),
    statusChange: { source: 'decision', at, ...(reason ? { reason } : {}) },
  };
}

/** Apply a list of decisions as a whole; one decision that is not allowed rejects all of them. */
export function applyTaskDecisions(
  tasks: readonly ExecutionTask[],
  decisions: readonly TaskDecision[],
  at: string,
): ExecutionTask[] {
  if (decisions.length > TASKS_PER_SPECIFICATION_MAX) {
    invalid(`At most ${TASKS_PER_SPECIFICATION_MAX} Task decisions can be made at once.`);
  }

  const byId = new Map(tasks.map((task) => [task.taskId, task] as const));
  const changed = new Map<string, ExecutionTask>();
  for (const decision of decisions) {
    const task = byId.get(decision.taskId);
    if (!task) {
      invalid(`Unknown Task "${String(decision.taskId).slice(0, 80)}".`);
    }

    if (changed.has(task.taskId)) {
      invalid(`The Task "${task.taskId}" has two decisions.`);
    }

    changed.set(task.taskId, decideTaskStatus(task, decision, at));
  }

  return [...changed.values()];
}

/** A decision of a pending result its Task no longer allows. */
export interface ConflictingDecision {
  readonly taskId: string;
  /** The status the result proposes. */
  readonly status: TaskDecisionStatus;
  /** The Task's status now; absent for a Task that cannot be read (`missing`). */
  readonly current?: TaskStatus;
  readonly cause: TaskDecisionRefusal | 'held-again' | 'missing';
}

/**
 * The Task decisions of a result that waited for the owner, on the Tasks as they are at its Confirm:
 * a decision already in effect (the owner took it on the Task meanwhile) is done and left out of
 * `open`; the others are applied by the ordinary rule (`taskDecisionRefusal`), and `conflicts` names
 * the ones it refuses. A decision applies only to the hold it was made against (`hold`, the Task's
 * `holds` then): a Task put on hold since is a conflict (`held-again`), whatever is proposed. An
 * escalated Task is not on hold by a decision, so a proposed hold of it is
 * not in effect. Asked by the Confirm, its projection and the attention. Pure.
 */
export function pendingTaskDecisions<T extends PendingOwnerDecisions['taskDecisions'][number]>(
  tasks: readonly ExecutionTask[],
  decisions: readonly T[],
): { readonly open: readonly T[]; readonly conflicts: readonly ConflictingDecision[] } {
  const byId = new Map(tasks.map((task) => [task.taskId, task] as const));
  const open = decisions.filter((decision) => {
    const task = byId.get(decision.taskId);

    return task?.status !== decision.status || isTaskEscalated(task);
  });
  const conflicts = open.flatMap(({ taskId, status, hold }): ConflictingDecision[] => {
    const task = byId.get(taskId);
    const cause =
      task === undefined
        ? 'missing'
        : task.status === 'on-hold' && task.holds !== hold
          ? 'held-again'
          : taskDecisionRefusal(task, status);

    return cause === undefined
      ? []
      : [{ taskId, status, ...(task !== undefined ? { current: task.status } : {}), cause }];
  });

  return { open, conflicts };
}

/**
 * Apply Specification effects to the Tasks; returns only the Tasks that changed.
 * `approve-draft-tasks` makes every `draft` Task `ready`.
 */
export function applyTaskEffects(
  tasks: readonly ExecutionTask[],
  effects: readonly WorkflowEffect[],
): ExecutionTask[] {
  if (!effects.includes('approve-draft-tasks')) {
    return [];
  }

  return tasks
    .filter((task) => task.status === 'draft')
    .map((task): ExecutionTask => ({ ...task, status: 'ready' }));
}

/** A closed Task no longer keeps the Specification waiting: its run ended, or it was cancelled. */
export function isTaskClosed(task: ExecutionTask): boolean {
  return taskPosition(task).state === 'terminal' || task.status === 'cancelled';
}

export type TaskReadiness =
  | { readonly kind: 'ready' }
  /** The status does not allow a start: `draft`, `on-hold` or `cancelled`. */
  | { readonly kind: 'status'; readonly status: Exclude<TaskStatus, 'ready'> }
  | { readonly kind: 'dependencies'; readonly waitingFor: readonly string[] };

/**
 * A Task may start when it is `ready` and every direct dependency completed. `tasks` holds no broken
 * Task (`executionTasks`), so a broken dependency never completes.
 */
export function taskReadiness(task: ExecutionTask, tasks: readonly ExecutionTask[]): TaskReadiness {
  if (task.status !== 'ready') {
    return { kind: 'status', status: task.status };
  }

  const byId = new Map(tasks.map((candidate) => [candidate.taskId, candidate] as const));
  const waitingFor = task.dependsOn.filter((id) => {
    const dependency = byId.get(id);
    const position = dependency ? taskPosition(dependency) : undefined;

    return position?.state !== 'terminal' || position.outcome !== 'completed';
  });

  return waitingFor.length > 0 ? { kind: 'dependencies', waitingFor } : { kind: 'ready' };
}

/**
 * The Specification's wait step is satisfied when every Task is closed (also when there is none). A
 * broken Task (`executionTasks`) is never closed.
 */
export function allTasksClosed(
  tasks: readonly ExecutionTask[],
  broken: readonly string[],
): boolean {
  return broken.length === 0 && tasks.every(isTaskClosed);
}

/**
 * The dependencies of `waitingFor` that can no longer complete: they ended without completing, were
 * cancelled, or are not among `tasks` (broken, `executionTasks`).
 */
export function unsatisfiableDependencies(
  waitingFor: readonly string[],
  tasks: readonly ExecutionTask[],
): string[] {
  return waitingFor.filter((id) => {
    const dependency = tasks.find((task) => task.taskId === id);

    return !dependency || isTaskClosed(dependency);
  });
}

/** Why an open Task keeps a stuck Specification from finishing (`tasks-stuck`). */
export const BLOCKING_TASK_CAUSES = [
  'draft',
  'on-hold',
  'broken',
  /** A direct dependency was cancelled or ended without completing. */
  'dependency-unsatisfiable',
] as const;
export type BlockingTaskCause = (typeof BLOCKING_TASK_CAUSES)[number];

export interface BlockingTask {
  readonly taskId: string;
  readonly cause: BlockingTaskCause;
}

/**
 * Why a Task is open (not closed, {@link isTaskClosed}): the {@link BLOCKING_TASK_CAUSES}, which only
 * a person resolves, and the ones that progress by themselves: `active` (an attempt is running),
 * `waiting` (`ready`, waiting for open dependencies) and `ready` (`ready` with its dependencies
 * completed: it can start, or continue with its next step).
 */
export const OPEN_TASK_CAUSES = [...BLOCKING_TASK_CAUSES, 'active', 'waiting', 'ready'] as const;
export type OpenTaskCause = (typeof OPEN_TASK_CAUSES)[number];

export interface OpenTask {
  readonly taskId: string;
  readonly cause: OpenTaskCause;
}

const BLOCKING: ReadonlySet<OpenTaskCause> = new Set(BLOCKING_TASK_CAUSES);

const byTaskId = (left: { taskId: string }, right: { taskId: string }) =>
  left.taskId < right.taskId ? -1 : left.taskId > right.taskId ? 1 : 0;

/**
 * Every open Task with why it is open, in id order: each broken Task, then by status (`draft`,
 * `on-hold`), position (`active`) and readiness (`dependency-unsatisfiable` for a direct dependency
 * that was cancelled or ended without completing, `waiting`, `ready`). A Task whose only
 * unsatisfiable dependencies are broken is `waiting` (the broken Task is listed itself). Pure.
 */
export function openTasks(tasks: readonly ExecutionTask[], broken: readonly string[]): OpenTask[] {
  const found: OpenTask[] = broken.map((taskId) => ({ taskId, cause: 'broken' as const }));
  for (const task of tasks) {
    if (isTaskClosed(task)) {
      continue;
    }

    if (task.status === 'draft' || task.status === 'on-hold') {
      found.push({ taskId: task.taskId, cause: task.status });
      continue;
    }

    const state = taskPosition(task).state;
    if (state === 'active' || state === 'awaiting-confirmation') {
      found.push({ taskId: task.taskId, cause: 'active' });
      continue;
    }

    const readiness = taskReadiness(task, tasks);
    const closed =
      readiness.kind === 'dependencies'
        ? unsatisfiableDependencies(readiness.waitingFor, tasks).filter(
            (id) => !broken.includes(id),
          )
        : [];
    found.push({
      taskId: task.taskId,
      cause:
        closed.length > 0
          ? 'dependency-unsatisfiable'
          : readiness.kind === 'dependencies'
            ? 'waiting'
            : 'ready',
    });
  }

  return found.sort(byTaskId);
}

/**
 * The Tasks a person resolves so a stuck wait can progress, in id order: each draft, each Task on
 * hold, each broken Task, and each `ready` Task with a direct dependency that was cancelled or ended
 * without completing. A Task that only waits for other open Tasks is not listed (resolving those
 * moves it), nor is one whose only unsatisfiable dependencies are broken (the broken Task is listed).
 */
export function blockingTasks(
  tasks: readonly ExecutionTask[],
  broken: readonly string[],
): BlockingTask[] {
  return openTasks(tasks, broken).filter((task): task is BlockingTask => BLOCKING.has(task.cause));
}

/**
 * Owner decision A (2026-11-15, ADR 0024): a Specification run reaches the terminal outcome
 * `completed` only when no Task is open. Every open Task counts (a draft, one that never started, a
 * running, waiting or held one, a broken one); a cancelled Task and one whose own run ended (completed
 * or abandoned) are closed. Returns the open Tasks that refuse a Specification transition to `target`,
 * none for any other subject or target. The finish (`advance`) and the action projection both ask it.
 */
export function tasksOpenAtCompletion(
  subject: { readonly kind: 'specification' | 'task' },
  target: { readonly kind: 'step' } | { readonly kind: 'terminal'; readonly outcome: string },
  tasks: readonly ExecutionTask[],
  broken: readonly string[],
): OpenTask[] {
  return subject.kind === 'specification' &&
    target.kind === 'terminal' &&
    target.outcome === 'completed'
    ? openTasks(tasks, broken)
    : [];
}

/**
 * How a finish's own input closes an open Task: `left-out` (a draft of the producing step that its
 * Task list leaves out is cancelled) or `decision` (a `taskDecisions` entry cancels it). No declared
 * effect closes a Task (`approve-draft-tasks` only approves drafts).
 */
export type FinishClosure = 'left-out' | 'decision';

export interface ClosableTask {
  readonly taskId: string;
  readonly by: FinishClosure;
}

/**
 * Whether a finish could take a transition that {@link tasksOpenAtCompletion} refuses now: the
 * finish judges the state after its own Task list, decisions and effects, so it completes when they
 * close every open Task. Plans the finish that closes the most (every owned draft left out, every
 * Task a decision may cancel cancelled, then the transition's effects, in the finish's order) with
 * the rules the finish applies (`ownsDraft`, `taskDecisionRefusal`, `applyTaskEffects`,
 * `tasksOpenAtCompletion`), and returns how each open Task closes, in id order. `undefined` when a
 * Task stays open even so: an active attempt, a broken Task, or a Task whose document change is
 * pending (`documentChangePending`: closing it writes its folder, which the store refuses with
 * `WORKFLOW_TASK_BUSY`). Pure.
 */
export function finishClosingOpenTasks(input: {
  readonly subject: { readonly kind: 'specification' | 'task' };
  readonly target: Parameters<typeof tasksOpenAtCompletion>[1];
  readonly tasks: readonly ExecutionTask[];
  readonly broken: readonly string[];
  /** The finished step when it produces Tasks (its owned drafts can be left out). */
  readonly producingStep?: string;
  /** Only a Specification finish carries `taskDecisions`. */
  readonly decisions: boolean;
  readonly effects: readonly WorkflowEffect[];
  /** The Tasks with a pending document change (D03): the finish cannot write their folder. */
  readonly documentChangePending: ReadonlySet<string>;
}): ClosableTask[] | undefined {
  const closure = (task: ExecutionTask): FinishClosure | undefined =>
    isTaskClosed(task) || input.documentChangePending.has(task.taskId)
      ? undefined
      : input.producingStep !== undefined && ownsDraft({ step: input.producingStep }, task)
        ? 'left-out'
        : input.decisions && taskDecisionRefusal(task, 'cancelled') === undefined
          ? 'decision'
          : undefined;
  const byId = new Map(input.tasks.map((task) => [task.taskId, task] as const));
  const closable: ClosableTask[] = [];
  for (const { taskId } of tasksOpenAtCompletion(
    input.subject,
    input.target,
    input.tasks,
    input.broken,
  )) {
    const task = byId.get(taskId);
    const by = task && closure(task);
    if (!by) {
      return undefined;
    }

    closable.push({ taskId, by });
  }

  // The state the finish would judge, so the projection never claims more than the finish accepts.
  const planned = new Map(
    input.tasks.map((task) => [
      task.taskId,
      closure(task) ? { ...task, status: 'cancelled' as const } : task,
    ]),
  );
  for (const task of applyTaskEffects([...planned.values()], input.effects)) {
    planned.set(task.taskId, task);
  }

  return tasksOpenAtCompletion(input.subject, input.target, [...planned.values()], input.broken)
    .length === 0
    ? closable
    : undefined;
}

/**
 * `WORKFLOW_TASKS_OPEN`: a Specification transition to `terminal completed` while Tasks are open
 * (`openTasks`), refused before anything is written ({@link tasksOpenAtCompletion}).
 */
export class TasksOpenError extends WorkflowError {
  readonly openTasks: readonly OpenTask[];

  constructor(open: readonly OpenTask[]) {
    super(
      'WORKFLOW_TASKS_OPEN',
      `The Specification cannot complete while Tasks are open: ${open
        .map((task) => `${task.taskId} (${task.cause})`)
        .join(', ')}. Finish or cancel them first; restore a broken Task from Git.`,
    );
    this.openTasks = open;
  }
}

/** Why a Task keeps the Specification out of a wait step: a draft, or on hold by its escalation. */
export const UNDECIDED_TASK_CAUSES = ['draft', 'escalated'] as const;
export type UndecidedTaskCause = (typeof UNDECIDED_TASK_CAUSES)[number];

/**
 * What decides an undecided Task: the owner approves or cancels a draft, and resumes or cancels an
 * escalated Task; a finish of the step that drafted it may leave it out (cancelled).
 */
export const TASK_SETTLEMENTS = ['approve', 'resume', 'cancel', 'leave-out'] as const;
export type TaskSettlement = (typeof TASK_SETTLEMENTS)[number];

export interface UndecidedTask {
  readonly taskId: string;
  readonly cause: UndecidedTaskCause;
  /** What decides it now; empty while a pending change of its documents keeps it as it is. */
  readonly settledBy: readonly TaskSettlement[];
}

/**
 * The Tasks that refuse the entry of a wait step, in id order: every Task has to be approved or
 * cancelled, and every escalation resolved, before its work is waited for. Asked on the Tasks as the
 * change leaves them (its Task list, decisions and effects) by `advance`, the finish and the action
 * projection. Pure.
 */
export function undecidedTasks(
  tasks: readonly ExecutionTask[],
  context: {
    /** The finished step when it produces Tasks (its owned drafts can be left out). */
    readonly producingStep?: string;
    /** The Tasks with a pending document change (D03): nothing can write their folder now. */
    readonly documentChangePending?: ReadonlySet<string>;
  } = {},
): UndecidedTask[] {
  return tasks
    .flatMap((task): UndecidedTask[] => {
      const cause =
        task.status === 'draft' ? 'draft' : isTaskEscalated(task) ? 'escalated' : undefined;
      if (cause === undefined) {
        return [];
      }

      const settledBy: TaskSettlement[] = context.documentChangePending?.has(task.taskId)
        ? []
        : [
            ...(taskDecisionRefusal(task, 'ready') === undefined
              ? [cause === 'draft' ? ('approve' as const) : ('resume' as const)]
              : []),
            ...(taskDecisionRefusal(task, 'cancelled') === undefined ? ['cancel' as const] : []),
            ...(context.producingStep !== undefined &&
            ownsDraft({ step: context.producingStep }, task)
              ? ['leave-out' as const]
              : []),
          ];

      return [{ taskId: task.taskId, cause, settledBy }];
    })
    .sort(byTaskId);
}

/**
 * `WORKFLOW_TASKS_UNDECIDED`: a Specification change that would enter a wait step while a Task is a
 * draft or escalated ({@link undecidedTasks}), refused before anything is written.
 */
export class TasksUndecidedError extends WorkflowError {
  readonly undecidedTasks: readonly UndecidedTask[];

  constructor(step: string, undecided: readonly UndecidedTask[]) {
    const ids = (cause: UndecidedTaskCause) =>
      undecided.filter((task) => task.cause === cause).map((task) => task.taskId);
    const drafts = ids('draft');
    const escalated = ids('escalated');
    super(
      'WORKFLOW_TASKS_UNDECIDED',
      `Cannot enter the wait step "${step}": ${[
        ...(drafts.length > 0 ? [`Tasks still draft: ${drafts.join(', ')}`] : []),
        ...(escalated.length > 0 ? [`Tasks escalated: ${escalated.join(', ')}`] : []),
      ].join('; ')}. ${[
        ...(drafts.length > 0 ? ['Approve or cancel each draft.'] : []),
        ...(escalated.length > 0 ? ['Resume or cancel each escalated Task.'] : []),
      ].join(
        ' ',
      )} The owner decides it on the Task; a finish of a Specification step may carry the same Task decisions (status "ready" or "cancelled"), which wait for the owner's Confirm when an agent proposes them.`,
    );
    this.undecidedTasks = undecided;
  }
}

/**
 * True when Tasks are still open but none of them can progress: none is running and none can start
 * (`ready` with its dependencies completed), so the Specification's wait step would wait forever
 * without anyone being told. Every open Task is then a draft, on hold, or waits (directly or through
 * other open Tasks) for one of them, for a broken Task or for an abandoned or cancelled Task; a
 * broken Task never progresses.
 */
export function tasksStuck(tasks: readonly ExecutionTask[], broken: readonly string[]): boolean {
  const open = tasks.filter((task) => !isTaskClosed(task));

  return (
    open.length + broken.length > 0 &&
    open.every(
      (task) =>
        taskPosition(task).state !== 'active' && taskReadiness(task, tasks).kind !== 'ready',
    )
  );
}
