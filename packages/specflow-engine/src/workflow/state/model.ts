import type * as core from '@nevo/workflow';
import { newRun } from '@nevo/workflow';

import type { SessionPolicy } from '@nevo/specflow-contracts/documents';

import type { TaskManifest } from '../../tasks/resource/model';
import type { TaskTypes, WorkflowDefinition } from '../definitions/model';
import { WorkflowError } from '../errors';

/**
 * Canonical execution state of one Specification: the run of its own workflow, the Task resources
 * (`tasks/index.yaml`, `tasks/<id>/task.yaml`) and one run record per Task that has a run. Only the position and the history are stored; readiness,
 * lanes and statuses are derived (architecture `architecture.workflow.deterministic-workflow`). The
 * run format is the core's (`../core`); SpecFlow keys each run by its subject.
 */

export type WorkflowSubject =
  | { readonly kind: 'specification'; readonly specId: string }
  | { readonly kind: 'task'; readonly specId: string; readonly taskId: string };

/** Stable text key of a subject, for error messages. */
export function subjectKey(subject: WorkflowSubject): string {
  return subject.kind === 'specification'
    ? `specification:${subject.specId}`
    : `task:${subject.specId}:${subject.taskId}`;
}

/**
 * An agent working on an attempt, from trusted Runtime context (never from the agent's own input):
 * the archetype it works as, its provider and model, and the Session it runs in. An active agent
 * attempt started in a Session is resumed and finished only by that Session.
 */
export interface AgentActor {
  readonly class: 'agent';
  readonly details: {
    readonly archetype?: string;
    readonly provider: string;
    /** The provider's title (the tool, "Claude Code") in the catalogue when the attempt started. */
    readonly providerTitle?: string;
    readonly model?: string;
    /** The model's title in the provider's catalogue when the attempt started, for people. */
    readonly modelTitle?: string;
    readonly sessionId?: string;
  };
}

/**
 * The owner acting in person: built only by the Runtime (from the authenticated subject) or the CLI
 * (from the local OS user), never from a request payload. `trust` says how the person was
 * identified; `local` is not proof of a human (an agent running as the same OS user looks alike).
 */
export interface OwnerActor {
  readonly class: 'human';
  readonly details: {
    readonly actorId: string;
    readonly trust: 'local' | 'authenticated';
  };
}

/** Who works on, finishes or decides something in a SpecFlow run. */
export type WorkflowActor = AgentActor | OwnerActor;

/**
 * A run with the definition it started with. `definition` is the run's own copy (ADR 0041): the store
 * reads it with the run and checks it against the pin, and writes it with the first change of a run
 * that has none stored. Absent only for a run started before runs carried one, whose definition is
 * not available either.
 */
export type WorkflowRun = core.WorkflowRun<WorkflowActor> & {
  readonly definition?: WorkflowDefinition;
};
/** A run of `definition` that has not started: pinned to it and carrying it. */
export const newWorkflowRun = (definition: WorkflowDefinition): WorkflowRun => ({
  ...newRun<WorkflowActor>(definition),
  definition,
});

export type AttemptRecord = core.AttemptRecord<WorkflowActor>;

/**
 * The host data SpecFlow records with an agent attempt it starts for agent step execution
 * (`AttemptRecord.hostData`), committed with the run: the id of the attempt's local journal and the
 * checkout the attempt works in. The per-Turn binding (invocation and Turn ids) and the finish
 * proposal are in that journal (`workflow/agent`), never in a Git-tracked file.
 */
export interface AgentAttemptBinding {
  readonly kind: 'agent-attempt';
  readonly attemptId: string;
  readonly workspaceId: string;
  /** The digest of the step context the attempt was started with (sha256 hex), when given. */
  readonly contextDigest?: string;
  /**
   * The launch the owner started the attempt with (D18), with the provider and model of its actor:
   * a fresh Session or the continued one, and the effort when one was chosen.
   */
  readonly launch?: { readonly session: 'fresh' | 'reuse'; readonly effort?: string };
  /**
   * The model the provider itself said the attempt's latest Turn ran on, beside the configured one of
   * its actor (an alias such as `opus` names another version over time). Only what a Turn reported;
   * absent when none did.
   */
  readonly reportedModel?: string;
  /** What the attempt worked with; absent for an attempt started before it was recorded. */
  readonly configuration?: AgentAttemptConfiguration;
  /** What later Turns of the attempt were started with instead, oldest first; absent when nothing. */
  readonly configurationChanges?: readonly AgentConfigurationChange[];
}

/** Execution authority of an agent's Session; provider-neutral. */
export type AgentWorkMode = 'read-only' | 'workspace-write' | 'unrestricted';

/**
 * The execution configuration an agent attempt started with, besides its actor (provider and model)
 * and `launch` (effort, Session): recorded once, from the values its first Turn was started with, and
 * never read from the definitions again (ADR 0041), so the history tells how the agent was
 * instructed also after they change. A later Turn started with other settings adds an
 * {@link AgentConfigurationChange}. SpecFlow puts no secret and no environment value in it. The texts of
 * the archetype and the profile are in it only when they were committed already where they come from;
 * otherwise it has their digest and `textLeftOut`.
 */
export interface AgentAttemptConfiguration {
  /** The agent archetype of the step, with the title it had. */
  readonly archetype?: { readonly id: string; readonly title: string };
  /** The archetype's own instructions, as given in the brief. */
  readonly instructions?: {
    readonly sha256: string;
    /** Exactly one of `text` and `textLeftOut` is there. */
    readonly text?: string;
    readonly textLeftOut?: true;
  };
  /**
   * The profile the brief told the agent to follow; its text is the run's `RunProfile` `sha256`, unless
   * it was left out on purpose.
   */
  readonly profile?: {
    readonly path: string;
    readonly sha256: string;
    readonly textLeftOut?: true;
  };
  /**
   * The archetype's session policy (`any` when it names none): the Session of the attempt was judged
   * with it, and it decides whether the agent may read an earlier attempt's conversation.
   */
  readonly sessionPolicy?: SessionPolicy;
  /**
   * The tool rules the Turn was allowed without a prompt: the archetype's for the provider, or the
   * product's default when it lists none.
   */
  readonly permissions?: {
    readonly source: 'archetype' | 'default';
    readonly allow: readonly string[];
  };
  /** The mode the Session worked in: the provider's own mode with its title, when it has modes. */
  readonly workMode?: {
    readonly mode: AgentWorkMode;
    readonly providerModeId?: string;
    readonly title?: string;
  };
}

/**
 * What a later Turn of an agent attempt (Continue, or the first one completed after a crash) was
 * started with that the record before it does not say: only the settings that differ. A changed session
 * policy is recorded too, although the Session was chosen with the first one.
 */
export interface AgentConfigurationChange extends AgentAttemptConfiguration {
  readonly at: string;
  /** What the record before names and this Turn was started without. */
  readonly removed?: readonly ('archetype' | 'instructions' | 'profile' | 'sessionPolicy')[];
}

/** The binding of an attempt started for agent step execution; `undefined` for any other attempt. */
export function agentAttemptBindingOf(
  record: AttemptRecord | undefined,
): AgentAttemptBinding | undefined {
  const data = record?.hostData as AgentAttemptBinding | undefined;

  return data?.kind === 'agent-attempt' ? data : undefined;
}

/**
 * The host data of an agent's finish held for the owner's confirmation
 * (`AttemptRecord.confirmation.hostData`): the Task status decisions of the finish, which only the
 * owner takes (D17), applied once the owner confirms. Absent when the finish has none.
 */
export interface PendingOwnerDecisions {
  readonly kind: 'owner-decisions';
  readonly taskDecisions: readonly {
    readonly taskId: string;
    readonly status: 'ready' | 'on-hold' | 'cancelled';
    readonly reason?: string;
    /** The Task's `holds` when the agent proposed the decision; absent when it was never on hold. */
    readonly hold?: number;
  }[];
}

/** The Task decisions a held finish applies once confirmed; none when it has none. */
export function pendingOwnerDecisionsOf(
  record: AttemptRecord | undefined,
): PendingOwnerDecisions['taskDecisions'] {
  const data = record?.confirmation?.hostData as PendingOwnerDecisions | undefined;

  return data?.kind === 'owner-decisions' ? data.taskDecisions : [];
}

export interface SpecificationExecutionRecord {
  readonly specId: string;
  /** The Specification archetype whose execution binding started this run. */
  readonly archetype: string;
  /** The task types allowed when the run started. */
  readonly taskTypes: TaskTypes;
  readonly run: WorkflowRun;
}

export { TASK_STATUSES, type TaskStatus, type TaskStatusChange } from '../../tasks/resource/model';

/**
 * The run record of one Task (`.execution/tasks/<id>.yaml`): only its run. What the Task is (title,
 * type, status, dependencies, origin, documents, context) is its resource, `tasks/<id>/task.yaml`
 * (`tasks/resource`). A run record whose Task is not registered is broken.
 */
export interface TaskRunRecord {
  readonly specId: string;
  readonly taskId: string;
  readonly run: WorkflowRun;
}

/**
 * A Task as the operations see it: its manifest joined with its run record (`executionTasks`). A
 * Task without a run record has not started: its first start validates the live task type and
 * workflow and creates the record pinned to that workflow (`startTaskExecution`).
 *
 * The preparation status (`status`, `TASK_STATUSES`) says whether the Task may be worked on,
 * separately from its run position:
 * - `draft`: created by a step that produces Tasks and not approved yet; it never ran;
 * - `ready`: approved; it can start once its dependencies completed;
 * - `on-hold`: kept, but no step of it starts until a decision makes it `ready` again;
 * - `cancelled`: will not be done; final.
 *
 * Only explicit decisions (the spec writer's finish input, the owner's `setTaskStatus`), the declared
 * effect `approve-draft-tasks` and the Task's own escalation change it; a Specification return never
 * does. There is no `completed`: completion is the run reaching `terminal`.
 */
export interface ExecutionTask extends Omit<TaskManifest, 'id'> {
  readonly specId: string;
  readonly taskId: string;
  /** Absent until the first start of the Task. */
  readonly run?: WorkflowRun;
}

const NOT_STARTED: core.RunPosition = { state: 'not-started' };

/** The position of a Task's run; a Task without a run has not started. */
export function taskPosition(task: Pick<ExecutionTask, 'run'>): core.RunPosition {
  return task.run?.position ?? NOT_STARTED;
}

/** The Task is on hold because one of its steps escalated to the Specification. */
export function isTaskEscalated(task: Pick<ExecutionTask, 'status' | 'statusChange'>): boolean {
  return task.status === 'on-hold' && task.statusChange?.source === 'escalation';
}

/** The manifest part of a Task, in the field order of `task.yaml`. */
export function manifestOf(task: ExecutionTask): TaskManifest {
  return {
    id: task.taskId,
    title: task.title,
    type: task.type,
    status: task.status,
    ...(task.statusChange !== undefined ? { statusChange: task.statusChange } : {}),
    ...(task.holds !== undefined ? { holds: task.holds } : {}),
    dependsOn: task.dependsOn,
    origin: task.origin,
    documents: task.documents,
    ...(task.context !== undefined ? { context: task.context } : {}),
  };
}

/** The Task of a manifest and its run. */
export function executionTaskOf(
  specId: string,
  manifest: TaskManifest,
  run: WorkflowRun | undefined,
): ExecutionTask {
  const { id, ...rest } = manifest;

  return { specId, taskId: id, ...rest, ...(run ? { run } : {}) };
}

/** A broken Task (`executionTasks`) is refused by every operation on it. */
export function brokenTask(taskId: string): never {
  throw new WorkflowError(
    'WORKFLOW_STATE_CORRUPT',
    `The Task "${taskId}" is broken: its resource or its run record is missing, or its run does not follow from its history or its status; restore it from Git.`,
  );
}

/** The sequence of the newest history entry of a run; 0 before its first start. */
export const newestSequence = (run: WorkflowRun | undefined): number =>
  Math.max(
    0,
    ...(run?.attempts ?? []).map((entry) => entry.sequence),
    ...(run?.returns ?? []).map((entry) => entry.sequence),
  );
