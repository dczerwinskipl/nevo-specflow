import { isPositionJustified } from '@nevo/workflow';
import type { ExecutionCatalogue } from '../definitions/catalogue';
import type { WorkflowDefinition } from '../definitions/model';
import { WorkflowError } from '../errors';
import { carryingDefinition, definitionOfRun, pinnedDefinition } from '../state/pinned-definition';
import {
  brokenTask,
  executionTaskOf,
  subjectKey,
  type ExecutionTask,
  type WorkflowRun,
  type WorkflowSubject,
} from '../state/model';
import type { TaskManifest } from '../../tasks/resource/model';
import type { TaskRunRecord } from '../state/model';
import type { ExecutionSnapshot, Versioned, WorkflowStore } from '../state/store';
import type { SpecificationExitPort } from './actions';
import type { DecisionReader } from './decision-facts';
import type {
  AttemptCommitPathHold,
  SpecificationAttemptCommitWait,
} from '../../specs/uncommitted/attempts';
import type { ResultAnswer } from '../state/result-answer';
import type { TaskReferences } from './task-references';
import type { WorkflowPostActions } from './post-actions';

/**
 * Dependencies of the workflow operations. Every mutation runs inside `serialize` (the project control
 * lock in production) and reads, plans and applies one change there, so the plan is never computed
 * against state another writer is changing.
 */
export interface WorkflowDependencies {
  readonly store: WorkflowStore;
  readonly catalogue: ExecutionCatalogue;
  /** Reload the definitions under the project lock before re-evaluating a wait. */
  readonly reloadCatalogue?: () => Promise<ExecutionCatalogue>;
  /** Lookups outside the execution store: the archetype's live policy, context references. */
  readonly references: TaskReferences;
  /** What holds the Specification outside its execution records (`readSpecificationExitState`). */
  readonly holds: ExecutionHolds;
  readonly now: () => Date;
  readonly serialize: <T>(operation: () => Promise<T>) => Promise<T>;
  /**
   * The scope of one whole operation that does more than its `serialize` section (a finish and its
   * post actions), so the host proves what it verifies once for all of it. Runs `work` as is when absent.
   */
  readonly operation?: <T>(work: () => Promise<T>) => Promise<T>;
  /**
   * The store of an owner's decision made while the agent Turn `invocationId` works in the
   * Specification's checkout (ADR 0034): admitted beside that running Turn alone, never as its work, and
   * left uncommitted until the Turn ended. Absent: such a decision is refused like any change.
   */
  readonly storeBesideAgent?: (invocationId: string) => WorkflowStore;
  /** What automation does with the decisions of a Specification (`DecisionReader`). */
  readonly decisionAutomation?: DecisionReader['decisionAutomation'];
  /** Close/Abandon availability for the action projection; `openWorkflow` provides it. */
  readonly specificationExit?: SpecificationExitPort;
  /** What the host does after a step's finish (`./post-actions.ts`); none when absent. */
  readonly postActions?: WorkflowPostActions;
}

/**
 * Unfinished writes that hold a Specification, read without a lock (the caller holds the project
 * control lock or accepts a snapshot). The Task document changes are `TaskReferences.pendingDocumentChange`.
 */
export interface ExecutionHolds {
  /** A change of the Specification execution store did not finish publishing (its local journal). */
  pendingExecutionChange(specId: string): Promise<boolean>;
  /**
   * Another durable operation holds the Specification: a Create, Close, document change or manual
   * commit that claims it, or an unsettled external execution of the project.
   */
  operationInProgress(specId: string): Promise<boolean>;
  /**
   * An unsettled Close (Specification, Worktree or Workspace Close) names the Specification: the
   * owner's Drop and Restore of its secured work are refused meanwhile, so the set the Close
   * recorded cannot change before it deletes it (ADR 0037).
   */
  closeInProgress(specId: string): Promise<boolean>;
  /**
   * With Git on, the finished agent attempt of the Specification `specId` (or of one of its Tasks)
   * whose own commit (D15) still waits (not run yet, or failed): every workflow write of the
   * Specification is refused meanwhile (`attempt-commit-admission.ts`). `undefined` when none waits
   * or with Git off.
   * Lock-free and Git-free. Absent: the host runs no agent attempts.
   */
  attemptCommit?(specId: string): Promise<SpecificationAttemptCommitWait | undefined>;
  /**
   * With Git on, the agent suspensions held for the owner (`held-suspension`, #328 S3a) in the
   * checkout the Specification `specId` works in, of any Specification bound to it: no new attempt
   * starts there, and the held attempt is not returned, until the owner decided. Lock-free and
   * Git-free. Absent: the host runs no agent attempts.
   */
  heldSuspensions?(specId: string): Promise<readonly AttemptCommitPathHold[]>;
  /**
   * The owner's answer to the result of the agent attempt `attemptId` that is not applied (ADR 0049);
   * `undefined` when there is none. Lock-free. Absent: the host runs no agent attempts.
   */
  resultAnswer?(attemptId: string): Promise<ResultAnswer | undefined>;
}

/** One subject of a snapshot with its run, carrying the definition it is executed with. */
export interface LoadedSubject {
  readonly subject: WorkflowSubject;
  readonly run: WorkflowRun;
  readonly revision: string;
  readonly definition: WorkflowDefinition;
  readonly task?: ExecutionTask;
}

export { pinnedDefinition, pinnedDefinitionIfUnchanged } from '../state/pinned-definition';

/** The Tasks of a snapshot: the usable ones and the broken ones. */
export interface ExecutionTasks {
  /** The registered Tasks with their run that are not broken, in Task id order. */
  readonly tasks: readonly ExecutionTask[];
  /** The broken Tasks, in id order. */
  readonly broken: readonly string[];
}

/**
 * Join the Task manifests with their run records. A registered Task without a run record has not
 * started (its first start creates the record). A Task is broken when the store reports it so (an
 * index entry without its folder or manifest, a run record whose Task is not registered, a run that
 * contradicts the Task's status), or when its
 * stored position does not follow from its history under its pinned definition
 * (`isPositionJustified`). Every joined run carries its definition while that is available
 * (`carryingDefinition`).
 *
 * A Task whose definition is not available is not broken (its next operation fails with
 * `WORKFLOW_DEFINITION_CHANGED`). A broken Task is left out of `tasks`, so
 * every decision treats it alike: it never starts, finishes or changes status, is never closed, keeps
 * the Specification's wait open and blocks its dependents.
 */
export function executionTasks(
  catalogue: ExecutionCatalogue,
  snapshot: ExecutionSnapshot,
): ExecutionTasks {
  const runs = new Map(snapshot.runs.map((entry) => [entry.value.taskId, entry.value] as const));
  const reported = new Set(
    snapshot.issues
      .filter((issue) => issue.kind === 'broken' || issue.kind === 'dangling')
      .map((issue) => issue.taskId),
  );
  const tasks: ExecutionTask[] = [];
  const broken = new Set(reported);
  for (const { value: manifest } of snapshot.manifests) {
    const record = runs.get(manifest.id);
    if (reported.has(manifest.id) || (record && !isRunJustified(catalogue, record.run))) {
      broken.add(manifest.id);
    } else {
      tasks.push(
        executionTaskOf(
          snapshot.specId,
          manifest,
          record && carryingDefinition(catalogue, record.run),
        ),
      );
    }
  }

  return {
    tasks: tasks.sort((left, right) => (left.taskId < right.taskId ? -1 : 1)),
    broken: [...broken].sort(),
  };
}

/** Whether a run's stored position follows from its history; also when its definition is not available. */
export function isRunJustified(catalogue: ExecutionCatalogue, run: WorkflowRun): boolean {
  const definition = definitionOfRun(catalogue, run);

  return !definition || isPositionJustified(run, definition);
}

/** The stored parts of a Task: its manifest and its run record, each with its revision. */
export function findTask(
  snapshot: ExecutionSnapshot,
  taskId: string,
): { readonly manifest?: Versioned<TaskManifest>; readonly run?: Versioned<TaskRunRecord> } {
  const manifest = snapshot.manifests.find((entry) => entry.value.id === taskId);
  const run = snapshot.runs.find((entry) => entry.value.taskId === taskId);

  return { ...(manifest ? { manifest } : {}), ...(run ? { run } : {}) };
}

/** A registered Task that is not broken, with its run record when it has started. */
export interface LoadedTask {
  readonly task: ExecutionTask;
  readonly manifest: Versioned<TaskManifest>;
  readonly run?: Versioned<TaskRunRecord>;
}

/**
 * A Task of the snapshot; needs no Specification run. Refused when it is broken
 * (`WORKFLOW_STATE_CORRUPT`) or not registered with a manifest (`WORKFLOW_SUBJECT_NOT_FOUND`).
 */
export function loadTask(
  catalogue: ExecutionCatalogue,
  snapshot: ExecutionSnapshot,
  taskId: string,
  /** The snapshot's {@link executionTasks}, when the caller derived them already. */
  tasks: ExecutionTasks = executionTasks(catalogue, snapshot),
): LoadedTask {
  if (tasks.broken.includes(taskId)) {
    brokenTask(taskId);
  }

  const { manifest, run } = findTask(snapshot, taskId);
  if (!manifest) {
    throw new WorkflowError(
      'WORKFLOW_SUBJECT_NOT_FOUND',
      `Unknown ${subjectKey({ kind: 'task', specId: snapshot.specId, taskId })}.`,
    );
  }

  return {
    task: executionTaskOf(
      snapshot.specId,
      manifest.value,
      run && carryingDefinition(catalogue, run.value.run),
    ),
    manifest,
    ...(run ? { run } : {}),
  };
}

/**
 * A subject that has a run: the Specification once it started, a Task once it started (a Task needs
 * no Specification run). A Task that has not started has nothing to finish or return
 * (`WORKFLOW_POSITION_INVALID`); its first start is `startTaskExecution`.
 */
export function loadSubject(
  catalogue: ExecutionCatalogue,
  snapshot: ExecutionSnapshot,
  subject: WorkflowSubject,
): LoadedSubject {
  if (subject.kind === 'specification') {
    const specification = snapshot.specification;
    if (!specification) {
      throw new WorkflowError(
        'WORKFLOW_SPECIFICATION_NOT_STARTED',
        `The Specification "${subject.specId}" has no execution yet.`,
      );
    }

    const run = carryingDefinition(catalogue, specification.value.run);

    return {
      subject,
      run,
      revision: specification.revision,
      definition: pinnedDefinition(catalogue, run),
    };
  }

  const { task, run: stored } = loadTask(catalogue, snapshot, subject.taskId);
  const run = task.run;
  if (!run || !stored) {
    throw new WorkflowError(
      'WORKFLOW_POSITION_INVALID',
      `The Task "${subject.taskId}" has not started.`,
    );
  }

  return {
    subject,
    run,
    revision: stored.revision,
    definition: pinnedDefinition(catalogue, run),
    task,
  };
}

/** The words a commit subject names a subject with: nothing for the Specification, ` of task <id>`. */
export function ofSubject(subject: WorkflowSubject): string {
  return subject.kind === 'task' ? ` of task ${subject.taskId}` : '';
}

export function isoNow(dependencies: WorkflowDependencies): string {
  return dependencies.now().toISOString();
}
