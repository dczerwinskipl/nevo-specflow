import {
  TASK_RESOURCE_SCHEMA_VERSION,
  TaskManifestFileSchema,
} from '@nevo/specflow-contracts/documents';
import { Value } from 'typebox/value';
import { activeAttempt, findStep } from '@nevo/workflow';
import { isDeepStrictEqual } from 'node:util';

import { foldPathKey } from '../../specs/document-rules/document-paths';
import {
  contextKey,
  generatedTaskMainDocument,
  initialTaskDocument,
  taskManifestProblems,
} from '../../tasks/resource/codec';
import {
  TASK_MAIN_DOCUMENT,
  type TaskContextEntry,
  type TaskManifest,
} from '../../tasks/resource/model';
import { unregisteredTaskFiles } from '../../tasks/resource/validate';
import { WorkflowError } from '../errors';
import { isValidTaskId, TASKS_PER_SPECIFICATION_MAX } from '../limits';
import { dependencyRule, dependencyView } from './task-dependencies';
import {
  agentAttemptBindingOf,
  taskPosition,
  type AgentActor,
  type ExecutionTask,
  type OwnerActor,
  type WorkflowSubject,
} from '../state/model';
import type { ExecutionChange, ExecutionSnapshot } from '../state/store';
import { ownsDraft, resolveTaskType } from '../tasks/tasks';
import { assertOwner } from './actors';
import {
  executionTasks,
  loadSubject,
  loadTask,
  type WorkflowDependencies,
} from './loaded-execution';
import {
  assertContextInputs,
  assertContextResolved,
  effectiveTaskTypesOf,
  staleReferences,
  effectiveContextOf,
  unresolvedContext,
  atListedPositions,
} from './task-policy';

/**
 * The owner's Task use cases (D04): create, edit and remove a Task as a resource of its
 * Specification, without a Specification run. Each runs under `serialize`, reads the execution
 * store once, checks everything, then applies one change; a refusal writes nothing. A Task created
 * here is a `draft` with the origin `{kind: manual, actorId}` and no run record: its first start
 * (`startTaskExecution`) validates the live task type and workflow and pins it.
 *
 * Every context reference must resolve when it is added (`WORKFLOW_TASK_CONTEXT_UNRESOLVED`), except
 * a process artifact (`artifact: true`), which is awaited while it is missing; a reference that stops
 * resolving later is reported as stale and, when required, blocks the next start (as does a
 * required awaited artifact). An edit and a removal name the manifest revision they were planned against
 * (`WORKFLOW_TASK_REVISION_CONFLICT` otherwise), as the inspection shows it.
 */

export interface TaskResourceResult {
  readonly subject: WorkflowSubject;
  readonly task: ExecutionTask;
  /** The manifest revision after the change, for the next edit or removal. */
  readonly revision: string;
}

export interface CreateTaskInput {
  readonly specId: string;
  /** Lowercase letters, digits and dashes; it names the Task folder. */
  readonly taskId: string;
  readonly title: string;
  readonly summary?: string;
  /** Immutable after creation. */
  readonly type: string;
  readonly dependsOn?: readonly string[];
  /** Absent: the default context. */
  readonly context?: readonly TaskContextEntry[];
  /** The first text of `task.md`; absent: the title and summary (`initialTaskDocument`). */
  readonly document?: string;
  /**
   * The owner, from trusted Runtime/CLI context; or an agent, from the trusted Runtime broker binding
   * (D11 point 7, never from a request): of the attempt `agentAttempt` of a producing step, or of the
   * Session `agentSession`.
   */
  readonly actor: OwnerActor | AgentActor;
  /** With an agent actor: the agent attempt whose Turn drafts the Task. */
  readonly agentAttempt?: AgentDraftAttempt;
  /** With an agent actor: the Session of the Specification, outside any attempt, that drafts it. */
  readonly agentSession?: { readonly sessionId: string };
}

/** The agent attempt of a producing step a Task draft is made in (named by the trusted host). */
export interface AgentDraftAttempt {
  readonly attemptId: string;
}

export interface EditTaskInput {
  readonly specId: string;
  readonly taskId: string;
  /** The manifest revision the edit was planned against. */
  readonly expectedRevision: string;
  readonly title?: string;
  /** `null` removes the summary. */
  readonly summary?: string | null;
  /** Only before the Task's first start. */
  readonly dependsOn?: readonly string[];
  /** The whole list; `null` restores the default context. */
  readonly context?: readonly TaskContextEntry[] | null;
  /** The type is immutable: naming another type is refused (`WORKFLOW_TASK_TYPE_IMMUTABLE`). */
  readonly type?: string;
  /** The owner; or the agent of `agentAttempt`, which edits only the drafts its step owns. */
  readonly actor: OwnerActor | AgentActor;
  readonly agentAttempt?: AgentDraftAttempt;
}

export interface RemoveTaskInput {
  readonly specId: string;
  readonly taskId: string;
  /** The manifest revision the removal was planned against. */
  readonly expectedRevision: string;
  /** The owner; or the agent of `agentAttempt`, which removes only the drafts its step owns. */
  readonly actor: OwnerActor | AgentActor;
  readonly agentAttempt?: AgentDraftAttempt;
}

function invalid(message: string): never {
  throw new WorkflowError('WORKFLOW_INPUT_INVALID', message);
}

function notRemovable(taskId: string, reason: string): never {
  throw new WorkflowError(
    'WORKFLOW_TASK_NOT_REMOVABLE',
    `The Task "${taskId}" cannot be removed: ${reason}.`,
  );
}

const subjectOf = (specId: string, taskId: string): WorkflowSubject => ({
  kind: 'task',
  specId,
  taskId,
});

/** The manifest must be a valid `task.yaml` (the published schema and the rules beyond it). */
function assertManifest(manifest: TaskManifest): void {
  const file = { schemaVersion: TASK_RESOURCE_SCHEMA_VERSION, ...manifest };
  if (!Value.Check(TaskManifestFileSchema, file)) {
    const [first] = [...Value.Errors(TaskManifestFileSchema, file)];
    invalid(
      `The Task "${manifest.id}" is not valid${first ? `: ${first.instancePath || '/'} ${first.message}` : ''}.`,
    );
  }

  const [problem] = taskManifestProblems(manifest);
  if (problem !== undefined) {
    invalid(`The Task "${manifest.id}" is not valid: ${problem}.`);
  }
}

/**
 * The producing attempt an agent's Task write is made in, or `undefined` for the owner's (asserted).
 * An agent drafts Tasks only in the active agent attempt `agentAttempt` of the Specification, whose
 * step declares `produces: tasks`, as that attempt's own agent (D11 points 6 and 7); the draft gets
 * the origin `produced` by that step and attempt, so the finish and D06 treat it as the step's draft.
 */
function draftingAttempt(
  dependencies: Pick<WorkflowDependencies, 'catalogue'>,
  snapshot: ExecutionSnapshot,
  input: {
    readonly specId: string;
    readonly actor: OwnerActor | AgentActor;
    readonly agentAttempt?: AgentDraftAttempt;
  },
  action: string,
): { readonly step: string; readonly attempt: number } | undefined {
  if (input.actor.class !== 'agent') {
    assertOwner(input.actor, action);

    return undefined;
  }

  const refuse = (why: string): never => {
    throw new WorkflowError('WORKFLOW_EXECUTOR_NOT_ALLOWED', `An agent ${action} only ${why}.`);
  };

  if (input.agentAttempt === undefined || snapshot.specification === undefined) {
    refuse('in an agent attempt of a step that produces Tasks');
  }

  const loaded = loadSubject(dependencies.catalogue, snapshot, {
    kind: 'specification',
    specId: input.specId,
  });
  const position = loaded.run.position;
  const active = activeAttempt(loaded.run);
  const step = position.state === 'active' ? findStep(loaded.definition, position.step) : undefined;
  if (
    position.state !== 'active' ||
    agentAttemptBindingOf(active)?.attemptId !== input.agentAttempt!.attemptId ||
    !isDeepStrictEqual(active?.actor, input.actor)
  ) {
    refuse('in the active attempt it works on');
  }

  if (step?.kind !== 'work' || step.annotations.produces !== 'tasks') {
    refuse('in a step that produces Tasks');
  }

  return position.state === 'active'
    ? { step: position.step, attempt: position.attempt }
    : refuse('in the active attempt it works on');
}

/**
 * An agent of a producing step changes only the drafts its step owns (`ownsDraft`, any attempt of
 * the step: a later attempt reworks the drafts of an earlier one). A Task that is approved or started
 * is never changed silently: the agent proposes closing it in its finish instead (`taskDecisions`),
 * which the owner confirms.
 */
function assertOwnedDraft(
  producing: { readonly step: string },
  task: ExecutionTask,
  action: string,
): void {
  if (ownsDraft(producing, task)) {
    return;
  }

  throw new WorkflowError(
    'WORKFLOW_EXECUTOR_NOT_ALLOWED',
    task.status !== 'draft'
      ? `An agent ${action} only a draft Task of the step "${producing.step}"; "${task.taskId}" is ${task.status}, so leave it as it is. To drop it, propose closing it in your finish (a task decision with the status cancelled); the owner confirms that decision.`
      : `An agent ${action} only the draft Tasks its step "${producing.step}" drafted; "${task.taskId}" is not one. Ask the owner to change it.`,
  );
}

/**
 * Refuses an agent's document write of the Task `taskId` unless it is a draft its producing step
 * owns, written in that step's active agent attempt (D11 points 6 and 7): the broker asks this
 * before it writes a Task draft's documents (`draftTask` of the scope decision).
 */
export async function assertAgentDraftTask(
  dependencies: Pick<WorkflowDependencies, 'catalogue' | 'store'>,
  input: {
    readonly specId: string;
    readonly taskId: string;
    readonly actor: AgentActor;
    readonly agentAttempt: AgentDraftAttempt;
  },
): Promise<void> {
  const snapshot = await dependencies.store.read(input.specId);
  const producing = draftingAttempt(
    dependencies,
    snapshot,
    input,
    "changes a Task draft's documents",
  );
  assertSpecificationOpen(snapshot);
  const { task } = loadTask(dependencies.catalogue, snapshot, input.taskId);
  assertOwnedDraft(producing!, task, 'changes the documents of');
}

/**
 * Dependencies of a manual change: each names a registered Task that is not broken and not the Task
 * itself; one that is newly added must not be cancelled (it would never complete); together with
 * every other Task's dependencies they form no cycle.
 */
function assertDependencies(
  dependencies: Pick<WorkflowDependencies, 'catalogue'>,
  snapshot: ExecutionSnapshot,
  taskId: string,
  dependsOn: readonly string[],
  previous: readonly string[],
): void {
  const { tasks, broken } = executionTasks(dependencies.catalogue, snapshot);
  const rule = dependencyRule(dependencyView(snapshot, tasks, broken), taskId);
  for (const dependency of dependsOn) {
    switch (rule.refusal(dependency, dependsOn, previous)) {
      case 'broken':
        invalid(`The Task "${taskId}" cannot depend on the broken Task "${dependency}".`);
        break;
      case 'unknown':
        invalid(`The Task "${taskId}" depends on an unknown Task "${dependency.slice(0, 80)}".`);
        break;
      case 'cancelled':
        invalid(`The Task "${taskId}" cannot depend on the cancelled Task "${dependency}".`);
        break;
      case 'would-create-cycle':
        invalid(`The Task dependencies would form a cycle through "${dependency}".`);
        break;
      case undefined:
        break;
    }
  }
}

/** The Task as stored after the change, with the revision the store gave its manifest. */
async function storedTask(
  dependencies: WorkflowDependencies,
  specId: string,
  taskId: string,
): Promise<TaskResourceResult> {
  const snapshot = await dependencies.store.read(specId);
  const { task, manifest } = loadTask(dependencies.catalogue, snapshot, taskId);

  return { subject: subjectOf(specId, taskId), task, revision: manifest.revision };
}

/** The Tasks of a Specification whose workflow ended (completed or abandoned) are final. */
function assertSpecificationOpen(snapshot: ExecutionSnapshot): void {
  if (snapshot.specification?.value.run.position.state === 'terminal') {
    throw new WorkflowError(
      'WORKFLOW_SPECIFICATION_ENDED',
      `The workflow of the Specification "${snapshot.specId}" ended; its Tasks can no longer change.`,
    );
  }
}

/** Who drafts the new Task: a producing step's attempt, a Session of the Specification or the owner. */
function originOf(
  dependencies: Pick<WorkflowDependencies, 'catalogue'>,
  snapshot: ExecutionSnapshot,
  input: CreateTaskInput,
): TaskManifest['origin'] {
  if (input.actor.class === 'agent' && input.agentSession !== undefined) {
    // The Session may not change the draft afterwards, so nobody but the owner could write it then.
    if (input.document === undefined || input.document.trim() === '') {
      invalid(
        'A Task created in a Session needs its text at once: write it to a file and create the Task with --content-file, or give it on standard input with --stdin.',
      );
    }

    return { kind: 'session', sessionId: input.agentSession.sessionId };
  }

  const producing = draftingAttempt(dependencies, snapshot, input, 'creates a Task');

  return producing
    ? { kind: 'produced', step: producing.step, attempt: producing.attempt }
    : { kind: 'manual', actorId: (input.actor as OwnerActor).details.actorId };
}

/**
 * Create a Task by hand, or in a Session of the Specification: a `draft` with its index entry, its manifest and its `task.md`, in one
 * change and without a run record. Its type must exist and be allowed by the effective policy (the
 * Specification run's snapshot, else the live archetype binding); its dependencies must exist and
 * stay acyclic; every context reference must resolve.
 */
export function createTask(
  dependencies: WorkflowDependencies,
  input: CreateTaskInput,
): Promise<TaskResourceResult> {
  return dependencies.serialize(async () => {
    const snapshot = await dependencies.store.read(input.specId);
    const origin = originOf(dependencies, snapshot, input);
    if (!isValidTaskId(input.taskId)) {
      invalid(`The Task id "${input.taskId.slice(0, 80)}" is not a valid id.`);
    }

    assertSpecificationOpen(snapshot);
    const ids = snapshot.index?.value.tasks.map((entry) => entry.id) ?? [];
    if (
      ids.includes(input.taskId) ||
      (await dependencies.store.taskFolderExists(input.specId, input.taskId)) ||
      snapshot.runs.some((entry) => entry.value.taskId === input.taskId)
    ) {
      throw new WorkflowError(
        'WORKFLOW_TASK_EXISTS',
        `The Specification has a Task "${input.taskId}" already, or its folder or run record.`,
      );
    }

    if (ids.length >= TASKS_PER_SPECIFICATION_MAX) {
      invalid(`A Specification has at most ${TASKS_PER_SPECIFICATION_MAX} Tasks.`);
    }

    const { type } = resolveTaskType({
      type: input.type,
      allowed: await effectiveTaskTypesOf(dependencies, snapshot),
      taskType: (id) => dependencies.catalogue.taskType(id),
      workflow: (id) => dependencies.catalogue.workflow(id),
    });
    const title = input.title.trim();
    // Given text is authored; the generated first text is the document's baseline.
    const text = input.document ?? initialTaskDocument({ title });
    const manifest: TaskManifest = {
      id: input.taskId,
      title,
      type: type.id,
      status: 'draft',
      dependsOn: [...(input.dependsOn ?? [])],
      origin,
      documents: [
        input.document === undefined ? generatedTaskMainDocument(text) : { ...TASK_MAIN_DOCUMENT },
      ],
      ...(input.context !== undefined ? { context: input.context } : {}),
    };
    assertManifest(manifest);
    assertContextInputs(manifest.id, manifest.context);
    assertDependencies(dependencies, snapshot, manifest.id, manifest.dependsOn, []);
    assertContextResolved(
      manifest.id,
      staleReferences(
        atListedPositions(
          manifest.context,
          await unresolvedContext(
            dependencies,
            input.specId,
            manifest.id,
            manifest,
            undefined,
            new Map([[TASK_MAIN_DOCUMENT.id, text]]),
          ),
        ),
      ),
      'Replace or remove them.',
    );

    await dependencies.store.apply(input.specId, {
      summary: `create task ${manifest.id}`,
      index: {
        expected: snapshot.index?.revision ?? null,
        next: { tasks: [...ids.map((id) => ({ id })), { id: manifest.id }] },
      },
      manifests: [{ taskId: manifest.id, expected: null, next: manifest }],
      documents: [
        {
          taskId: manifest.id,
          path: TASK_MAIN_DOCUMENT.path,
          text,
        },
      ],
    });

    return storedTask(dependencies, input.specId, manifest.id);
  });
}

/**
 * Edit a Task's title, summary, dependencies or context, against the manifest revision the caller
 * read. The type never changes. A cancelled Task, or one whose run ended, is not edited
 * (`WORKFLOW_TASK_BLOCKED`); dependencies change only before the first start. Only the context
 * entries the edit adds or changes must resolve: an entry kept as it was may have gone stale.
 */
export function editTask(
  dependencies: WorkflowDependencies,
  input: EditTaskInput,
): Promise<TaskResourceResult> {
  return dependencies.serialize(async () => {
    const snapshot = await dependencies.store.read(input.specId);
    const producing = draftingAttempt(dependencies, snapshot, input, 'edits a Task');
    assertSpecificationOpen(snapshot);
    const { task, manifest: stored } = loadTask(dependencies.catalogue, snapshot, input.taskId);
    if (producing) {
      assertOwnedDraft(producing, task, 'edits');
    }

    if (stored.revision !== input.expectedRevision) {
      throw new WorkflowError(
        'WORKFLOW_TASK_REVISION_CONFLICT',
        `The Task "${input.taskId}" changed since it was read; read it again and repeat the edit.`,
      );
    }

    if (input.type !== undefined && input.type !== stored.value.type) {
      throw new WorkflowError(
        'WORKFLOW_TASK_TYPE_IMMUTABLE',
        `The type of the Task "${input.taskId}" is fixed at creation; create a new Task of the type "${input.type.slice(0, 80)}" instead.`,
      );
    }

    if (task.status === 'cancelled' || taskPosition(task).state === 'terminal') {
      throw new WorkflowError(
        'WORKFLOW_TASK_BLOCKED',
        `The Task "${input.taskId}" is ${task.status === 'cancelled' ? 'cancelled' : 'ended'}; it can no longer be edited.`,
      );
    }

    const previous = stored.value;
    const dependsOn = input.dependsOn ? [...input.dependsOn] : previous.dependsOn;
    if (task.run && input.dependsOn && !sameList(dependsOn, previous.dependsOn)) {
      invalid(`The Task "${input.taskId}" has started; its dependencies can no longer change.`);
    }

    const context = input.context === null ? undefined : (input.context ?? previous.context);
    const { context: _context, ...kept } = previous;
    const manifest: TaskManifest = {
      ...kept,
      title: input.title !== undefined ? input.title.trim() : previous.title,
      dependsOn,
      ...(context !== undefined ? { context } : {}),
    };
    assertManifest(manifest);
    // Only a changed context is checked: a stored list stays editable in its other fields.
    if (input.context) {
      assertContextInputs(manifest.id, manifest.context);
    }

    assertDependencies(dependencies, snapshot, manifest.id, dependsOn, previous.dependsOn);
    // The entries already in the effective list (the default written out included) are kept as
    // they are; only the changed ones must resolve now.
    const before = new Set(
      (await effectiveContextOf(dependencies, input.specId, previous)).entries.map(keptEntryKey),
    );
    assertContextResolved(
      manifest.id,
      staleReferences(
        atListedPositions(
          manifest.context,
          await unresolvedContext(
            dependencies,
            input.specId,
            manifest.id,
            manifest,
            (manifest.context ?? []).filter((entry) => !before.has(keptEntryKey(entry))),
          ),
        ),
      ),
      'Replace or remove them.',
    );

    await dependencies.store.apply(input.specId, {
      summary: `edit task ${manifest.id}`,
      manifests: [{ taskId: manifest.id, expected: stored.revision, next: manifest }],
    });

    return storedTask(dependencies, input.specId, manifest.id);
  });
}

/** An entry is kept as it was when its reference and its `required` flag are unchanged. */
/** An entry whose reference, `required` or `artifact` changed is a changed entry of an edit. */
const keptEntryKey = (entry: TaskContextEntry) =>
  `${contextKey(entry)}|${String(entry.required)}|${String(entry.kind !== 'instructions' && entry.artifact === true)}`;

const sameList = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((value, index) => value === right[index]);

/** At most this many unknown files are named in a refusal. */
const UNKNOWN_FILES_NAMED = 10;

/**
 * Remove a Task that never started: its index entry, its manifest and its registered documents in
 * one change, so its folder goes with them. Refused with `WORKFLOW_SPECIFICATION_ENDED` once the
 * Specification's workflow ended (completed or abandoned). Refused (`WORKFLOW_TASK_NOT_REMOVABLE`,
 * nothing written) when the Task has a run record, another Task depends on it, a change of one of
 * its documents is pending, or its folder holds a file it does not register (which removing the
 * Task would leave behind as an unregistered folder). A Task that started is cancelled instead. A
 * dangling index entry (its folder or manifest is gone) is broken and not removable here: it is
 * repaired by hand.
 */
export function removeTask(
  dependencies: WorkflowDependencies,
  input: RemoveTaskInput,
): Promise<{ readonly subject: WorkflowSubject }> {
  return dependencies.serialize(async () => {
    const snapshot = await dependencies.store.read(input.specId);
    const producing = draftingAttempt(dependencies, snapshot, input, 'removes a Task');
    // Abandoned or completed work stays readable for audit: an ended Specification keeps its Tasks.
    assertSpecificationOpen(snapshot);
    const { manifest, run, task } = loadTask(dependencies.catalogue, snapshot, input.taskId);
    if (producing) {
      assertOwnedDraft(producing, task, 'removes');
    }

    if (manifest.revision !== input.expectedRevision) {
      throw new WorkflowError(
        'WORKFLOW_TASK_REVISION_CONFLICT',
        `The Task "${input.taskId}" changed since it was read; read it again before removing it.`,
      );
    }

    if (run) {
      notRemovable(input.taskId, 'it has started; cancel it instead');
    }

    const dependents = snapshot.manifests
      .filter((entry) => entry.value.dependsOn.includes(input.taskId))
      .map((entry) => entry.value.id)
      .sort();
    if (dependents.length > 0) {
      notRemovable(input.taskId, `the Tasks ${dependents.join(', ')} depend on it`);
    }

    if (await dependencies.references.pendingDocumentChange(input.specId, input.taskId)) {
      notRemovable(input.taskId, 'a change of one of its documents is pending');
    }

    const registered = new Map(
      manifest.value.documents.map((document) => [foldPathKey(document.path), document] as const),
    );
    const files = await dependencies.store.taskFiles(input.specId, input.taskId);
    const unknown = unregisteredTaskFiles(manifest.value, files);
    if (unknown.length > 0) {
      notRemovable(
        input.taskId,
        `its folder holds files it does not register (${unknown.slice(0, UNKNOWN_FILES_NAMED).join(', ')}${unknown.length > UNKNOWN_FILES_NAMED ? ', ...' : ''}); move or register them first`,
      );
    }

    const present = new Set(files.map(foldPathKey));
    const change: ExecutionChange = {
      summary: `remove task ${input.taskId}`,
      index: {
        expected: snapshot.index?.revision ?? null,
        next: {
          tasks: (snapshot.index?.value.tasks ?? []).filter((entry) => entry.id !== input.taskId),
        },
      },
      manifests: [{ taskId: input.taskId, expected: manifest.revision, next: null }],
      documents: [...registered]
        .filter(([key]) => present.has(key))
        .map(([, document]) => ({ taskId: input.taskId, path: document.path, text: null })),
    };
    await dependencies.store.apply(input.specId, change);

    return { subject: subjectOf(input.specId, input.taskId) };
  });
}
