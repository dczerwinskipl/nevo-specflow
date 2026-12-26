/**
 * The write scope of an agent Turn (D11 point 6): derived from the trusted binding of the Turn,
 * never taken from a request. The Runtime broker only enforces it; the rules
 * of what a binding may do live here.
 *
 * Two bindings exist:
 *
 * - `ad-hoc`: a Turn of a Session associated with a Specification, without an agent attempt (D11b):
 *   it may create, save and classify documents of that home Specification, and record agent notes
 *   about it and change their lifecycle (`notes.*`, ADR 0031 and 0032), and create a draft Task
 *   (`tasks.create`, ADR 0042: the owner approves it; it neither edits nor removes one). A Session not associated with a Specification has no binding,
 *   so no capability and no write at all;
 * - `attempt`: a Turn of an agent attempt of a step (agent step execution): the documents of its subject
 *   Specification, Task drafts (create, edit, remove, and the documents of a draft) only when the
 *   step declares `produces: tasks`, the finish proposal of the bound attempt, and agent notes of the
 *   attempt (`notes.add`, ADR 0031: a non-blocking observation about the Specification or one of its
 *   Tasks, which grants no other write) with their lifecycle (`notes.resolve|reject|reopen|retarget|escalate`,
 *   ADR 0032; a Task subject only the notes about its Task). A Task subject writes its Task's documents, never the
 *   Specification's own, and its Task's scope (the main document `task.md`) only when the step
 *   declares `taskScope: edit`: otherwise `task.md` is read-only for the attempt, and it may only
 *   propose a change of it to the owner (`tasks.propose-change`, ADR 0026 D24; its own Task alone).
 *   An attempt whose archetype continues other agents' work (`sessionPolicy: any`) may also read
 *   the conversation of the interrupted attempts it continues (`workflow.previous`, ADR 0036): the
 *   one brokered read, served by the Runtime because only it holds the Session store. An
 *   independent archetype (`own`, `fresh`) never reads its predecessor's conversation.
 *
 * The scope is derived, never requested: the binding carries facts the Engine read from the pinned
 * step definition (`produces: tasks`, `taskScope: edit`), never a name of an archetype or a profile.
 * The Engine's Task document write refuses a read-only `task.md` itself (`specs/documents/write/task-scope.ts`); this
 * scope lets the broker refuse it early and `scope.describe` tell the agent.
 *
 * Which Task is a draft of the step (owned by it, still a draft) is the Engine's state, not the
 * binding's: the scope admits a draft's documents by shape (`draftTask` on the decision), and the
 * Engine's write judges the Task itself (`assertAgentDraftTask`).
 */

import { TASK_MAIN_DOCUMENT } from '@nevo/specflow-contracts/documents';

/**
 * Every operation an agent may be granted through the broker. A scope admits a subset. All are
 * writes except `workflow.previous`, a read only the Runtime can serve (the Session store).
 */
export const AGENT_WRITE_OPERATIONS = [
  'documents.create',
  'documents.save',
  'documents.classify',
  'documents.accept-initial',
  'documents.authoring',
  'tasks.create',
  'tasks.edit',
  'tasks.remove',
  'tasks.propose-change',
  'workflow.finish',
  'notes.add',
  'notes.resolve',
  'notes.reject',
  'notes.reopen',
  'notes.retarget',
  'notes.escalate',
  'workflow.previous',
] as const;
export type AgentWriteOperation = (typeof AGENT_WRITE_OPERATIONS)[number];

/**
 * The document writes, admitted alike: `documents.accept-initial` (accept a document's initial
 * content as it is) changes what the document's content state says, so it is admitted exactly like
 * `documents.save` of the same document (a read-only `task.md` refuses both).
 */
const DOCUMENT_OPERATIONS = [
  'documents.create',
  'documents.save',
  'documents.classify',
  'documents.accept-initial',
] as const;

/**
 * Agent notes (ADR 0031) and their lifecycle (ADR 0032): granular, so a future read-only Turn can be
 * given some of them alone. A Task subject changes only the notes about its Task: the Engine judges
 * that on the note's effective target (`WORKFLOW_NOTE_OUT_OF_SCOPE`), not the scope. `notes.escalate`
 * turns a note into a decision request (#328 S2); deciding on one is the owner's alone, so no scope
 * admits it.
 */
const NOTE_OPERATIONS = [
  'notes.add',
  'notes.resolve',
  'notes.reject',
  'notes.reopen',
  'notes.retarget',
  'notes.escalate',
] as const;

/** What a Turn is bound to, as the trusted host knows it. */
export type AgentScopeBinding =
  /** A Turn of a Session associated with `specId`, with no agent attempt (D11b). */
  | { readonly kind: 'ad-hoc'; readonly specId: string }
  /** A Turn of the agent attempt `step#attempt` of `specId` (or its Task `taskId`). */
  | {
      readonly kind: 'attempt';
      readonly specId: string;
      readonly taskId?: string;
      readonly attemptId: string;
      readonly step: string;
      readonly attempt: number;
      /** The step declares `produces: tasks`: the attempt may draft Tasks. */
      readonly producesTasks: boolean;
      /** The step declares `taskScope: edit`: a Task subject may change its `task.md`. */
      readonly taskScopeEditable: boolean;
      /**
       * The step's archetype continues other agents' work (`sessionPolicy: any`, or no archetype):
       * the attempt may read the conversation of the interrupted attempts it continues. Absent:
       * it may not.
       */
      readonly readsPredecessor?: boolean;
    };

export interface AgentWriteScope {
  readonly kind: AgentScopeBinding['kind'];
  /** The Specification every write of the Turn belongs to. */
  readonly specId: string;
  /** The attempt's Task subject; absent for a Specification subject and an ad-hoc Turn. */
  readonly taskId?: string;
  /** The bound attempt (`attempt` scope only). */
  readonly attempt?: {
    readonly attemptId: string;
    readonly step: string;
    readonly attempt: number;
  };
  /** The writes the Turn may make, in {@link AGENT_WRITE_OPERATIONS} order. */
  readonly operations: readonly AgentWriteOperation[];
  /**
   * The step produces Tasks (a Specification subject): the document writes may also name one of
   * its Task drafts (`taskId`), for example to rework a draft of an earlier attempt after a review.
   */
  readonly draftTasks?: true;
  /**
   * A Task subject's attempt only: whether it may change the Task's scope (`task.md`), as its step
   * declares (`taskScope: edit`: `editable`; absent: `read-only`).
   */
  readonly taskScope?: 'read-only' | 'editable';
}

/** The scope of a binding. Pure: the same binding always yields the same scope. */
export function deriveAgentScope(binding: AgentScopeBinding): AgentWriteScope {
  if (binding.kind === 'ad-hoc') {
    return {
      kind: 'ad-hoc',
      specId: binding.specId,
      operations: [
        ...DOCUMENT_OPERATIONS,
        'documents.authoring',
        'tasks.create',
        ...NOTE_OPERATIONS,
      ],
    };
  }

  const operations: AgentWriteOperation[] = [
    ...DOCUMENT_OPERATIONS,
    ...(binding.taskId === undefined ? ['documents.authoring' as const] : []),
    ...(binding.producesTasks ? (['tasks.create', 'tasks.edit', 'tasks.remove'] as const) : []),
    ...(binding.taskId !== undefined && !binding.taskScopeEditable
      ? ['tasks.propose-change' as const]
      : []),
    'workflow.finish',
    ...NOTE_OPERATIONS,
    ...(binding.readsPredecessor === true ? (['workflow.previous'] as const) : []),
  ];

  return {
    kind: 'attempt',
    specId: binding.specId,
    ...(binding.taskId !== undefined ? { taskId: binding.taskId } : {}),
    attempt: { attemptId: binding.attemptId, step: binding.step, attempt: binding.attempt },
    operations,
    ...(binding.producesTasks && binding.taskId === undefined ? { draftTasks: true as const } : {}),
    ...(binding.taskId !== undefined
      ? { taskScope: binding.taskScopeEditable ? ('editable' as const) : ('read-only' as const) }
      : {}),
  };
}

/** What one request of the agent asks for, before the Engine is called. */
export interface AgentOperationTarget {
  /** The operation name the client sent (any string: an unknown one is refused). */
  readonly operation: string;
  readonly specId: string;
  /**
   * The Task the request names: a Task's documents, or (`workflow.finish`) the Task subject it
   * finishes and the Task whose change it proposes (`tasks.propose-change`); it must be the scope's
   * Task subject. A Task draft's own id is not named here.
   */
  readonly taskId?: string;
  /**
   * The document a document write names by id (`documents.save`, `documents.classify`,
   * `documents.accept-initial`).
   */
  readonly documentId?: string;
}

export type AgentScopeRefusalReason =
  'operation-not-in-scope' | 'other-specification' | 'task-not-in-scope' | 'task-scope-read-only';

/** The heading of the brief's routing table, the one place that says where each message goes. */
export const AGENT_ROUTING_TITLE = 'Where each message belongs';

/**
 * Why a read-only Task scope refuses a write. The broker's early refusal and the Engine's write say
 * the same, and both leave where the text goes instead to the routing table of the brief.
 */
export function taskScopeReadOnlyMessage(taskId: string): string {
  return `task.md is the scope of Task ${taskId} and is read-only in this step. "${AGENT_ROUTING_TITLE}" in your brief says where your results, a finding or a needed change of the scope go instead (\`nevo-specflow workflow brief\` prints it).`;
}

export type AgentScopeDecision =
  | {
      readonly admitted: true;
      readonly operation: AgentWriteOperation;
      /**
       * A document write of this Task draft of the step (`draftTasks` scope): admitted by shape; the
       * caller asks the Engine whether the Task is one of the step's drafts before it writes.
       */
      readonly draftTask?: string;
    }
  | {
      readonly admitted: false;
      readonly reason: AgentScopeRefusalReason;
      /** What the agent can do about it (names no path). */
      readonly message: string;
    };

const isWriteOperation = (name: string): name is AgentWriteOperation =>
  (AGENT_WRITE_OPERATIONS as readonly string[]).includes(name);

const subjectOf = (scope: AgentWriteScope): string =>
  scope.taskId === undefined
    ? `Specification ${scope.specId}`
    : `Task ${scope.taskId} of Specification ${scope.specId}`;

/** Whether `target` is inside `scope`, with a reason an agent can act on when it is not. */
export function admitAgentOperation(
  scope: AgentWriteScope,
  target: AgentOperationTarget,
): AgentScopeDecision {
  const allowed = scope.operations.join(', ');
  if (target.operation === 'workflow.previous' && !scope.operations.includes(target.operation)) {
    return {
      admitted: false,
      reason: 'operation-not-in-scope',
      message:
        scope.kind === 'attempt'
          ? "This step's agent judges independently (its archetype's sessionPolicy is own or fresh), so it never reads a previous attempt's conversation. Its work, notes and history are in `workflow context`."
          : 'Only an agent attempt that continues interrupted work reads the previous attempt here; read it in the Session view.',
    };
  }

  if (!isWriteOperation(target.operation) || !scope.operations.includes(target.operation)) {
    return {
      admitted: false,
      reason: 'operation-not-in-scope',
      message: `This Turn may not run ${target.operation}; it may run only: ${allowed}. Ask the owner in the Session to do it.`,
    };
  }

  if (target.specId !== scope.specId) {
    return {
      admitted: false,
      reason: 'other-specification',
      message: `This Turn writes only for Specification ${scope.specId}, not for ${target.specId}. Ask the owner in the Session to change the other Specification.`,
    };
  }

  // Documents and the finish proposal name the attempt's own subject (a Task's documents for a Task
  // subject); a Task draft and an agent note name no subject (a note's target Task is its content).
  const expectedTask =
    (target.operation.startsWith('tasks.') && target.operation !== 'tasks.propose-change') ||
    target.operation.startsWith('notes.')
      ? undefined
      : scope.taskId;
  if (
    scope.draftTasks &&
    target.taskId !== undefined &&
    expectedTask === undefined &&
    (DOCUMENT_OPERATIONS as readonly string[]).includes(target.operation)
  ) {
    return { admitted: true, operation: target.operation, draftTask: target.taskId };
  }

  if (target.taskId !== expectedTask) {
    return {
      admitted: false,
      reason: 'task-not-in-scope',
      message:
        target.taskId === undefined
          ? `This Turn works on ${subjectOf(scope)}; name it in the command.`
          : `This Turn works on ${subjectOf(scope)}, not on the documents or the step of Task ${target.taskId}. Ask the owner to start the Task's step.`,
    };
  }

  // The Task's scope document is read-only unless the step declares `taskScope: edit`. The
  // Engine's Task document write refuses it too (it resolves the document itself); this is the early,
  // explained refusal.
  if (
    scope.taskScope === 'read-only' &&
    target.taskId === scope.taskId &&
    target.documentId === TASK_MAIN_DOCUMENT.id &&
    (DOCUMENT_OPERATIONS as readonly string[]).includes(target.operation)
  ) {
    return {
      admitted: false,
      reason: 'task-scope-read-only',
      message: taskScopeReadOnlyMessage(scope.taskId!),
    };
  }

  return { admitted: true, operation: target.operation };
}
