import { Type, type Static } from 'typebox';

import { TASK_ID_PATTERN, TASKS_PER_SPECIFICATION_MAX } from '../documents';

/**
 * Automation of a Specification: the Runtime starts the recommended agent for the next step of the
 * chosen Tasks, one at a time, until nothing it may start is left.
 */

/** What automation can be set to. `off` also after every chosen Task was completed. */
export const AUTOMATION_SETTINGS = ['on', 'paused', 'off'] as const;

/** `off` also before it was ever switched on. `unreadable`: its record says nothing, so nothing starts. */
export const AUTOMATION_STATES = [...AUTOMATION_SETTINGS, 'unreadable'] as const;
export type AutomationState = (typeof AUTOMATION_STATES)[number];

/**
 * - `damaged`: the content of the record is no record of this version. It stays so until automation is
 *   switched on again or off, which replaces it;
 * - `read-failed`: the file could not be read, for example because it is locked. Its content may be good,
 *   so nothing replaces it, and the Runtime reads it again.
 */
export const AUTOMATION_UNREADABLE = ['damaged', 'read-failed'] as const;
export type AutomationUnreadable = (typeof AUTOMATION_UNREADABLE)[number];

/** Who paused it: the owner, or a return of the Specification to an earlier step. */
export const AUTOMATION_PAUSES = ['owner', 'specification-returned'] as const;
export type AutomationPause = (typeof AUTOMATION_PAUSES)[number];

/**
 * - `running`: an agent works, or the next start follows;
 * - `waiting`: it goes on after an answer or decision, or once the checkout or a place is free;
 * - `stopped`: something failed or was stopped; it goes on once that is repaired;
 * - `finished`: no chosen Task is open;
 * - `cannot-go-on`: what is left needs Tasks that were not chosen.
 */
export const AUTOMATION_STANDINGS = [
  'running',
  'waiting',
  'stopped',
  'finished',
  'cannot-go-on',
] as const;
export type AutomationStandingKind = (typeof AUTOMATION_STANDINGS)[number];

/** Why automation does not start anything, or leaves one Task to a person. */
export const AUTOMATION_CAUSES = [
  /** The agent asks a question or for a permission in its Session. */
  'agent-asks',
  /** The owner stopped the agent; its attempt is open. */
  'agent-stopped',
  /** The agent's process ended before it had a result. */
  'agent-interrupted',
  /** The agent ended without a result. */
  'agent-no-result',
  /** The agent's Turn failed. */
  'agent-failed',
  /** The provider refuses the agent, or the reader may not see that a limit is the cause. */
  'agent-unavailable',
  /** The usage limit of the provider. Only for a reader who may see limits. */
  'provider-limit',
  /** Whether the agent still works is not known. */
  'agent-outcome-unknown',
  /** The commit of an agent's finished attempt has not run yet. */
  'attempt-commit-pending',
  /** It failed. */
  'attempt-commit-failed',
  /** An agent proposed to suspend its step with unfinished work. */
  'held-suspension',
  /** Decision requests the owner has not decided, or decided with a return that is not carried out. */
  'decision-request',
  /** The agent that automation started for a decision ended without carrying it out. */
  'decision-not-carried-out',
  /** The Specification was returned to an earlier step: the chosen Tasks may no longer fit. */
  'specification-returned',
  /** Files of the notes do not read back. */
  'notes-unreadable',
  /** An agent's result waits for Confirm or Reject. */
  'awaiting-confirmation',
  /** The owner's answer to an agent's result is saved and is applied by itself. */
  'answer-saved',
  /** The checkout has uncommitted changes. */
  'uncommitted-changes',
  /** The checkout is in the middle of a Git operation (a merge, rebase, cherry-pick or revert). */
  'git-operation-in-progress',
  /** Another agent works in the checkout. */
  'checkout-busy',
  /** Every place of the project's limit of agents is taken. */
  'agent-limit',
  /** The provider is still being checked. */
  'provider-checking',
  /** The person who switched automation on may not run agents any more. */
  'not-allowed',
  /** The start was refused for another reason. */
  'start-refused',
  /** The Runtime could not read the Specification several times in a row. */
  'look-failed',
  /** Only Tasks left to a person remain (`needsYou`). */
  'tasks-need-you',
  /** What is left waits for a document another Task writes. */
  'context-awaited',

  // Of one Task.
  /** The work was sent back too often, or its findings repeat. */
  'findings-repeat',
  /** A step was started as often as allowed, and no result sent the work back in between. */
  'started-repeatedly',
  /** The workflow leaves the next start to the owner: after a return, a rejection, an interruption. */
  'owner-action',
  'human-step',
  /** A person works on the Task's step. */
  'person-working',
  /** No agent can be chosen without the owner. */
  'agent-not-chosen',
  'session-unavailable',
  'gates-unsatisfied',
  'context-unresolved',
  'dependency-unsatisfiable',
  /** Its definitions are missing, changed or do not allow it. */
  'definition',
  'task-draft',
  'task-on-hold',
  'task-broken',
] as const;
export type AutomationCause = (typeof AUTOMATION_CAUSES)[number];

const literals = <const T extends readonly string[]>(values: T) =>
  Type.Unsafe<T[number]>(Type.Union(values.map((value) => Type.Literal(value))));

const TaskIdSchema = Type.String({ pattern: TASK_ID_PATTERN });

/** What a cause is about: a note, an attempt or a Task, so that two of the same kind are told apart. */
const SourceSchema = Type.String({ minLength: 1, maxLength: 1000 });

export const AutomationStandingSchema = Type.Object(
  {
    /** Rises whenever the standing changes; the basis of a later notification. */
    number: Type.Integer({ minimum: 1 }),
    kind: literals(AUTOMATION_STANDINGS),
    cause: Type.Optional(literals(AUTOMATION_CAUSES)),
    source: Type.Optional(SourceSchema),
    since: Type.String({ minLength: 1 }),
  },
  { additionalProperties: false },
);
export type AutomationStanding = Static<typeof AutomationStandingSchema>;

/** A Task left to a person while the others go on. */
export const AutomationNeedSchema = Type.Object(
  {
    taskId: TaskIdSchema,
    cause: literals(AUTOMATION_CAUSES),
    source: Type.Optional(SourceSchema),
  },
  { additionalProperties: false },
);
export type AutomationNeed = Static<typeof AutomationNeedSchema>;

/**
 * Automation of one Specification as it was last looked at.
 *
 * - `tasks`: the chosen Tasks;
 * - `standing`: what the last look found. Absent while `state` is `on`: the Runtime has not looked since
 *   it was switched on, continued or its choice was changed. The first look, also one that fails, sets it;
 * - `queued`: those it will start and that could start now;
 * - `starts`: how many starts it has made. A client that follows the workflow reads it again when this or
 *   anything else here changed: a step can end and the next start between two reads;
 * - `starting`: a start is being made now and an agent may still begin to work, also after a pause. It ends
 *   by itself once the agent works or the start failed or was taken back;
 * - `missing`: Tasks that were not chosen and that chosen ones need, also indirectly;
 * - `progress`: the completed ones of the chosen Tasks;
 * - `revision`: names the state a change is based on; 0 before it was ever switched on and while
 *   `unreadable`;
 * - `unreadable`: why, exactly while `state` is `unreadable`. The other fields are empty then;
 * - `capabilities.manage`: whether the caller may change it. A change checks that again.
 */
export const AutomationSchema = Type.Object(
  {
    specId: Type.String({ minLength: 1 }),
    revision: Type.Integer({ minimum: 0 }),
    state: literals(AUTOMATION_STATES),
    unreadable: Type.Optional(literals(AUTOMATION_UNREADABLE)),
    pausedBy: Type.Optional(literals(AUTOMATION_PAUSES)),
    tasks: Type.Array(TaskIdSchema),
    standing: Type.Optional(AutomationStandingSchema),
    needsYou: Type.Array(AutomationNeedSchema),
    queued: Type.Array(TaskIdSchema),
    starts: Type.Integer({ minimum: 0 }),
    starting: Type.Optional(Type.Literal(true)),
    missing: Type.Array(TaskIdSchema),
    progress: Type.Object(
      { completed: Type.Integer({ minimum: 0 }), total: Type.Integer({ minimum: 0 }) },
      { additionalProperties: false },
    ),
    capabilities: Type.Object({ manage: Type.Boolean() }, { additionalProperties: false }),
  },
  { $id: 'SpecificationAutomation', additionalProperties: false },
);
export type Automation = Static<typeof AutomationSchema>;

/** Why a Task cannot be chosen. */
export const AUTOMATION_TASK_REFUSALS = ['draft', 'closed', 'broken'] as const;

export const AutomationTaskOptionSchema = Type.Object(
  {
    taskId: TaskIdSchema,
    title: Type.Optional(Type.String()),
    /** Absent when the Task can be chosen. */
    unavailable: Type.Optional(literals(AUTOMATION_TASK_REFUSALS)),
    /** Its direct dependencies that are not completed. */
    waitsFor: Type.Array(TaskIdSchema),
    /** How many times its work may be sent back before it is left to the owner. */
    returnsToOwner: Type.Optional(Type.Integer({ minimum: 1 })),
  },
  { additionalProperties: false },
);
export type AutomationTaskOption = Static<typeof AutomationTaskOptionSchema>;

/** The Tasks automation could do, in the order of the Tasks page. */
export const AutomationOptionsSchema = Type.Object(
  { specId: Type.String({ minLength: 1 }), tasks: Type.Array(AutomationTaskOptionSchema) },
  { additionalProperties: false },
);
export type AutomationOptions = Static<typeof AutomationOptionsSchema>;

/**
 * Switch on, change the choice, continue (`on`), pause or switch off. `tasks` is the whole choice; the
 * person of the last `on` is the one the agents are started for. `expectedRevision` is the `revision`
 * the change is based on.
 */
export const SetAutomationRequestSchema = Type.Object(
  {
    state: literals(AUTOMATION_SETTINGS),
    tasks: Type.Array(TaskIdSchema, { maxItems: TASKS_PER_SPECIFICATION_MAX, uniqueItems: true }),
    expectedRevision: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
export type SetAutomationRequest = Static<typeof SetAutomationRequestSchema>;
