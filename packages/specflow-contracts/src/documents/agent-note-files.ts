import { Type, type Static } from 'typebox';

import { TaskIdSchema } from '../identifiers';
import { TASK_TITLE_MAX_LENGTH } from './task-resource-files';

/**
 * The stored file of an agent note (`AgentNote`, ADR 0031): a non-blocking observation an agent records while
 * it works — a defect elsewhere, a contradiction in the Specification that does not block its Task,
 * an idea. One immutable file per note, `<spec>/.execution/notes/<id>.yaml`, committed with the
 * Specification like its other execution state. Created only by an agent Turn through the broker
 * (`notes.add`): a Turn of an agent attempt, or a Turn of a Session associated with the
 * Specification outside any attempt (an ad-hoc conversation). Never edited, never deleted by
 * SpecFlow. Its lifecycle (status, resolution, target, ADR 0032) is a list of create-only events
 * beside it ({@link AgentNoteEvent}); the note file itself is never rewritten.
 *
 * `source` and `actor` are filled by the Engine from the Turn's trusted binding, never from the
 * agent's input. `target` absent (no `taskId`) means the whole Specification.
 */
export const AGENT_NOTE_SCHEMA_VERSION = 1;
/**
 * The schema version of a note the owner created (`source.kind: owner`, decision requests #328 S2).
 * A binary that knows only version 1 refuses the file (`WORKFLOW_STATE_CORRUPT`), never skips it
 * (the file-format policy of ADR 0017: versions are added, never silently ignored).
 */
export const AGENT_NOTE_OWNER_SCHEMA_VERSION = 2;

/** What a note is: a problem seen (`issue`) or a suggestion (`idea`). */
export const AGENT_NOTE_KINDS = ['issue', 'idea'] as const;
export type AgentNoteKind = (typeof AGENT_NOTE_KINDS)[number];

/**
 * Bounds of one note, single source for the Engine and the CLI. A Specification holds any number of
 * notes, and a note takes any number of changes.
 */
export const AGENT_NOTE_TITLE_MAX_LENGTH = 200;
export const AGENT_NOTE_BODY_MAX_LENGTH = 16_000;
export const AGENT_NOTE_REFS_MAX = 20;
export const AGENT_NOTE_REF_PATH_MAX_LENGTH = 1000;

/** A note id: a UUID (the broker derives it from the Turn and the request, so a replay is the same note). */
export const AgentNoteIdSchema = Type.String({
  title: 'AgentNoteId',
  pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
});

export const AgentNoteKindSchema = Type.Union([Type.Literal('issue'), Type.Literal('idea')]);

/**
 * A checkout-relative file a note points at, optionally a line or a line range. Its shape only is
 * checked (POSIX, relative, no `..`); whether the file exists is not.
 */
export const AgentNoteRefSchema = Type.Object(
  {
    path: Type.String({ minLength: 1, maxLength: AGENT_NOTE_REF_PATH_MAX_LENGTH }),
    line: Type.Optional(Type.Integer({ minimum: 1 })),
    endLine: Type.Optional(Type.Integer({ minimum: 1 })),
  },
  { additionalProperties: false },
);
export type AgentNoteRef = Static<typeof AgentNoteRefSchema>;

/**
 * The agent attempt that wrote the note, from its trusted binding. The shape of every note stored
 * before ad-hoc notes existed, unchanged (it names no `kind`).
 */
export const AgentNoteAttemptSourceSchema = Type.Object(
  {
    step: Type.String({ minLength: 1, maxLength: 200 }),
    /** The step's title in the pinned definition when the note was recorded, for display. */
    stepTitle: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    attempt: Type.Integer({ minimum: 1 }),
    attemptId: Type.String({ minLength: 1, maxLength: 200 }),
    sessionId: Type.String({ minLength: 1, maxLength: 200 }),
    /** The attempt's Task subject; absent for a step of the Specification itself. */
    taskId: Type.Optional(TaskIdSchema),
  },
  { additionalProperties: false },
);
export type AgentNoteAttemptSource = Static<typeof AgentNoteAttemptSourceSchema>;

/**
 * A Turn of a Session associated with the Specification outside any agent attempt (an ad-hoc
 * conversation) wrote the note: only the Session, from the Turn's trusted binding. There is no step
 * or attempt; the agent is the note's `actor`.
 */
export const AgentNoteSessionSourceSchema = Type.Object(
  {
    kind: Type.Literal('session'),
    sessionId: AgentNoteAttemptSourceSchema.properties.sessionId,
  },
  { additionalProperties: false },
);
export type AgentNoteSessionSource = Static<typeof AgentNoteSessionSourceSchema>;

/**
 * The owner wrote the note in person (#328 S2): the Runtime's authenticated subject, or the CLI's
 * local OS user. Stored with schema version {@link AGENT_NOTE_OWNER_SCHEMA_VERSION}; such a note has no
 * `actor`.
 */
export const AgentNoteOwnerSourceSchema = Type.Object(
  {
    kind: Type.Literal('owner'),
    actorId: Type.String({ minLength: 1, maxLength: 200 }),
    trust: Type.Union([Type.Literal('local'), Type.Literal('authenticated')]),
  },
  { additionalProperties: false },
);
export type AgentNoteOwnerSource = Static<typeof AgentNoteOwnerSourceSchema>;

/**
 * Where a note comes from: an agent attempt (no `kind`), a Session's ad-hoc Turn (`kind: session`),
 * or the owner (`kind: owner`).
 */
export const AgentNoteSourceSchema = Type.Union([
  AgentNoteAttemptSourceSchema,
  AgentNoteSessionSourceSchema,
  AgentNoteOwnerSourceSchema,
]);
export type AgentNoteSource = Static<typeof AgentNoteSourceSchema>;

/** Whether a note was written by a Session's ad-hoc Turn rather than an agent attempt. */
export function isSessionNoteSource(source: AgentNoteSource): source is AgentNoteSessionSource {
  return 'kind' in source && source.kind === 'session';
}

/** Whether the owner wrote the note in person. */
export function isOwnerNoteSource(source: AgentNoteSource): source is AgentNoteOwnerSource {
  return 'kind' in source && source.kind === 'owner';
}

/** Whether an agent attempt wrote the note (its source names the attempt). */
export function isAttemptNoteSource(source: AgentNoteSource): source is AgentNoteAttemptSource {
  return !('kind' in source);
}

export const AgentNoteSchema = Type.Object(
  {
    /** 1, or {@link AGENT_NOTE_OWNER_SCHEMA_VERSION} exactly for a note the owner created. */
    schemaVersion: Type.Union([
      Type.Literal(AGENT_NOTE_SCHEMA_VERSION),
      Type.Literal(AGENT_NOTE_OWNER_SCHEMA_VERSION),
    ]),
    id: AgentNoteIdSchema,
    kind: AgentNoteKindSchema,
    title: Type.String({ minLength: 1, maxLength: AGENT_NOTE_TITLE_MAX_LENGTH }),
    /** Markdown. */
    body: Type.String({ minLength: 1, maxLength: AGENT_NOTE_BODY_MAX_LENGTH }),
    source: AgentNoteSourceSchema,
    /** What the note is about: a Task of the Specification, or (no `taskId`) the whole Specification. */
    target: Type.Object({ taskId: Type.Optional(TaskIdSchema) }, { additionalProperties: false }),
    refs: Type.Array(AgentNoteRefSchema, { maxItems: AGENT_NOTE_REFS_MAX }),
    createdAt: Type.String({ minLength: 20, maxLength: 40 }),
    /** The agent of the Turn, when known; absent for a note the owner created. */
    actor: Type.Optional(
      Type.Object(
        {
          archetype: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
          provider: Type.String({ minLength: 1, maxLength: 200 }),
          model: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
        },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);
export type AgentNote = Static<typeof AgentNoteSchema>;

/** Bounds of a recommendation: a short sentence the owner can accept as it is, and a short why. */
export const AGENT_NOTE_RECOMMENDATION_MAX_LENGTH = 500;
export const AGENT_NOTE_RECOMMENDATION_REASON_MAX_LENGTH = 300;

/**
 * What the asking agent would decide, and why; `none` when it says that it recommends nothing. An
 * agent always gives one of the two; the owner gives neither, and requests stored before it have none.
 * Where the decision would be carried out stays `recommendedReturn`, which `none` excludes.
 */
export const AgentNoteRecommendationSchema = Type.Union([
  Type.Literal('none'),
  Type.Object(
    {
      text: Type.String({ minLength: 1, maxLength: AGENT_NOTE_RECOMMENDATION_MAX_LENGTH }),
      reason: Type.String({ minLength: 1, maxLength: AGENT_NOTE_RECOMMENDATION_REASON_MAX_LENGTH }),
    },
    { additionalProperties: false },
  ),
]);
export type AgentNoteRecommendation = Static<typeof AgentNoteRecommendationSchema>;

/** What an agent sends to record a note (`notes.add`); everything else is the Engine's. */
export const AddAgentNoteInputSchema = Type.Object(
  {
    kind: AgentNoteKindSchema,
    title: AgentNoteSchema.properties.title,
    body: AgentNoteSchema.properties.body,
    /** The Task the note is about; absent: the whole Specification. */
    targetTaskId: Type.Optional(TaskIdSchema),
    refs: Type.Optional(Type.Array(AgentNoteRefSchema, { maxItems: AGENT_NOTE_REFS_MAX })),
    /**
     * Record the note as a decision request (#328 S2): something only the owner may decide. It is
     * always about the whole Specification (so no `targetTaskId`), recorded with its `escalate` event
     * in the same change. `recommendedReturn`: a checkpoint the agent recommends returning to, one
     * of the Specification workflow's declared returns its run reached (`workflow actions`,
     * `decisions.returns`).
     */
    decision: Type.Optional(
      Type.Object(
        {
          recommendation: Type.Optional(AgentNoteRecommendationSchema),
          recommendedReturn: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
        },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);
export type AddAgentNoteInput = Static<typeof AddAgentNoteInputSchema>;

/**
 * Whether a ref path is a checkout-relative POSIX path: not absolute, no drive, no backslash, no
 * empty, `.` or `..` segment. Shape only.
 */
export function isAgentNoteRefPath(path: string): boolean {
  if (
    path.includes(String.fromCharCode(0x5c)) ||
    path.startsWith('/') ||
    /^[A-Za-z]:/u.test(path)
  ) {
    return false;
  }

  return path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

/**
 * The lifecycle of a note (ADR 0032): append-only event files beside it,
 * `<spec>/.execution/notes/<noteId>.<eventId>.yaml`, one per change, each created once and never
 * rewritten or removed, committed like the note (an attempt's with its attempt commit, an ad-hoc
 * Turn's and the owner's by the commit policy). The note's status, resolution and target are folded
 * from its events at read time; a note with no event is `open` about its own `target`, so notes
 * stored before the lifecycle existed read unchanged.
 */
export const AGENT_NOTE_EVENT_SCHEMA_VERSION = 1;
/**
 * The schema version of an event that uses the decision-request vocabulary (#328 S2): `escalate`,
 * `decide`, or a `resolve` naming the decision it carried out (`decision`). Every other event stays
 * version 1. A binary that knows only version 1 refuses the file (`WORKFLOW_STATE_CORRUPT`), never
 * skips it, so it never reads a decision request as an ordinary note.
 */
export const AGENT_NOTE_DECISION_EVENT_SCHEMA_VERSION = 2;

/**
 * The schema version of an event with which the owner plans or postpones a note (`plan`, `postpone`),
 * and of a resolution that gives the note to a Task (`resolve` with a `taskId`): such a note is done
 * only once somebody states its outcome. A resolution stored with an earlier version (1, or 2 when it
 * names a decision) still reads back, and is read the same way. A binary that knows only the earlier versions refuses the file (`WORKFLOW_STATE_CORRUPT`), so it never reads
 * such a note as one nobody looked at, or as done because its Task ended.
 */
export const AGENT_NOTE_PLANNING_EVENT_SCHEMA_VERSION = 3;

/**
 * A stored status: `open` (no event, a `reopen`, a `plan` or a `postpone` for later), `done` (a
 * `resolve`), `rejected` (a `reject`), `outside` (a `postpone` outside the Specification: nobody
 * handles it here, and no gate waits for it).
 */
export const AGENT_NOTE_STATUSES = ['open', 'done', 'rejected', 'outside'] as const;
export type AgentNoteStatus = (typeof AGENT_NOTE_STATUSES)[number];

/**
 * How a note was handled (`resolve`): `implemented` (fixed in code), `task-created` (a Task created to
 * address it), `task-updated` (an existing Task's scope was updated to cover it), `already-addressed`
 * (nothing left to do). Retargeting a note to a Task is not a resolution: the note stays open.
 */
export const AGENT_NOTE_RESOLUTIONS = [
  'implemented',
  'task-created',
  'task-updated',
  'already-addressed',
] as const;
export type AgentNoteResolution = (typeof AGENT_NOTE_RESOLUTIONS)[number];

/** The resolutions that reference a Task (`taskId` required): the note reads open again without it. */
export const AGENT_NOTE_TASK_RESOLUTIONS: readonly AgentNoteResolution[] = [
  'task-created',
  'task-updated',
];

/** How many Tasks one `plan` names at most. */
export const AGENT_NOTE_PLAN_TASKS_MAX = 10;

/**
 * Where a note is postponed to: `later` in this Specification (it stays open and comes back once every
 * Task of the Specification has ended), or `outside` it (it never blocks its completion).
 */
export const AGENT_NOTE_POSTPONE_TARGETS = ['later', 'outside'] as const;
export type AgentNotePostponeTarget = (typeof AGENT_NOTE_POSTPONE_TARGETS)[number];

/** How many notes one change of several names at most. */
export const AGENT_NOTE_BATCH_MAX = 100;

/** Bound of a change's reason (trimmed). */
export const AGENT_NOTE_REASON_MAX_LENGTH = 4000;

export const AgentNoteEventIdSchema = Type.String({
  title: 'AgentNoteEventId',
  pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
});

export const AgentNoteStatusSchema = Type.Union([
  Type.Literal('open'),
  Type.Literal('done'),
  Type.Literal('rejected'),
  Type.Literal('outside'),
]);

export const AgentNoteResolutionSchema = Type.Union([
  Type.Literal('implemented'),
  Type.Literal('task-created'),
  Type.Literal('task-updated'),
  Type.Literal('already-addressed'),
]);

const ReasonSchema = Type.String({ minLength: 1, maxLength: AGENT_NOTE_REASON_MAX_LENGTH });
const ChangeRefsSchema = Type.Array(AgentNoteRefSchema, { maxItems: AGENT_NOTE_REFS_MAX });
const StepIdSchema = Type.String({ minLength: 1, maxLength: 200 });
/** A step's title as stored with a change: a snapshot of the history, never refreshed. */
const StepTitleSnapshotSchema = Type.String({ minLength: 1, maxLength: 200 });

/**
 * Where the owner's decision is carried out (#328 S2): `in-place` (the Specification stays where it
 * is; the next Specification agent step or a Specification Session carries it out), or `return` to a
 * checkpoint, a declared return of the Specification's workflow that its run reached, applied
 * together with the decision.
 */
export const AgentNoteDecisionRouteSchema = Type.Union([
  Type.Object({ kind: Type.Literal('in-place') }, { additionalProperties: false }),
  Type.Object(
    { kind: Type.Literal('return'), step: StepIdSchema },
    { additionalProperties: false },
  ),
]);
export type AgentNoteDecisionRoute = Static<typeof AgentNoteDecisionRouteSchema>;

/** The fields of each change, without its `kind` (the broker operations and HTTP bodies reuse them). */
const RESOLVE_FIELDS = {
  resolution: AgentNoteResolutionSchema,
  reason: ReasonSchema,
  /** Required for `task-created` and `task-updated`, absent otherwise. */
  taskId: Type.Optional(TaskIdSchema),
  refs: Type.Optional(ChangeRefsSchema),
  /**
   * A decision request: the owner's decision (its `decide` event id) this resolution carries out.
   * Required for an agent's resolution of a decision request, which is refused unless it names the
   * current decision (never a replaced, conflicting or missing one); optional for the owner, checked
   * the same way when given.
   */
  decision: Type.Optional(AgentNoteEventIdSchema),
};
const REJECT_FIELDS = { reason: ReasonSchema, refs: Type.Optional(ChangeRefsSchema) };
const REOPEN_FIELDS = { reason: ReasonSchema };
const RETARGET_FIELDS = {
  /** The new target: a Task, or `null` for the whole Specification. */
  targetTaskId: Type.Union([TaskIdSchema, Type.Null()]),
  reason: Type.Optional(ReasonSchema),
};
const ESCALATE_FIELDS = {
  /** What the owner is to decide (required). */
  reason: ReasonSchema,
  /** A checkpoint recommended for the return: a declared return of the workflow its run reached. */
  recommendedReturn: Type.Optional(StepIdSchema),
  recommendation: Type.Optional(AgentNoteRecommendationSchema),
  /**
   * The decision (its `decide` event id) an agent gives back to the owner. Required for a request the
   * owner decided, and refused unless it is the current one; absent otherwise.
   */
  decision: Type.Optional(AgentNoteEventIdSchema),
};
const DECIDE_FIELDS = {
  /** What the agent that carries it out is to do (required). */
  instruction: ReasonSchema,
  route: AgentNoteDecisionRouteSchema,
};

/**
 * The owner's two answers without own words: `recommendation` accepts what the agent recommends, text
 * and route as they are; `delegated` leaves the decision to the agent that carries it out.
 */
export const AGENT_NOTE_DECISION_ANSWERS = ['recommendation', 'delegated'] as const;
export type AgentNoteDecisionAnswer = (typeof AGENT_NOTE_DECISION_ANSWERS)[number];
const DecisionAnswerSchema = Type.Union([
  Type.Literal('recommendation'),
  Type.Literal('delegated'),
]);
const DECISION_ANSWER_FIELDS = {
  answer: DecisionAnswerSchema,
  /** The request the owner saw (`decision.escalation.eventId`): refused when a newer one replaced it. */
  escalation: AgentNoteEventIdSchema,
};

/** The instruction the Engine stores for a `delegated` answer. */
export const DELEGATED_DECISION_INSTRUCTION =
  'Decide this question yourself and carry the decision out. When you resolve the note, say what you decided and why.';
const PLAN_FIELDS = {
  /** The Tasks that will close the note, each one its part. */
  taskIds: Type.Array(TaskIdSchema, {
    minItems: 1,
    maxItems: AGENT_NOTE_PLAN_TASKS_MAX,
    uniqueItems: true,
  }),
  reason: Type.Optional(ReasonSchema),
};
const POSTPONE_FIELDS = {
  until: Type.Union([Type.Literal('later'), Type.Literal('outside')]),
  /** Required for `outside`. */
  reason: Type.Optional(ReasonSchema),
};

export const PlanAgentNoteInputSchema = Type.Object(PLAN_FIELDS, { additionalProperties: false });
export const PostponeAgentNoteInputSchema = Type.Object(POSTPONE_FIELDS, {
  additionalProperties: false,
});
export const ResolveAgentNoteInputSchema = Type.Object(RESOLVE_FIELDS, {
  additionalProperties: false,
});
export const RejectAgentNoteInputSchema = Type.Object(REJECT_FIELDS, {
  additionalProperties: false,
});
export const ReopenAgentNoteInputSchema = Type.Object(REOPEN_FIELDS, {
  additionalProperties: false,
});
export const RetargetAgentNoteInputSchema = Type.Object(RETARGET_FIELDS, {
  additionalProperties: false,
});
export const EscalateAgentNoteInputSchema = Type.Object(ESCALATE_FIELDS, {
  additionalProperties: false,
});
/** The owner's decision: in their own words, or one of the two answers. */
export const DecideAgentNoteInputSchema = Type.Union([
  Type.Object(DECIDE_FIELDS, { additionalProperties: false }),
  Type.Object(DECISION_ANSWER_FIELDS, { additionalProperties: false }),
]);
export type DecideAgentNoteInput = Static<typeof DecideAgentNoteInputSchema>;

/**
 * What one change does, as an agent or the owner sends it and as it is stored. A reason is required
 * for `resolve`, `reject` and `reopen`, optional for `retarget`. `resolve` names the Task (`taskId`)
 * exactly for `task-created` and `task-updated`. `retarget` names the new target: a Task, or `null`
 * for the whole Specification; it never changes the status (a retargeted open note stays open).
 * `escalate` turns an open note into a decision request (#328 S2) about the whole Specification;
 * `decide` records the owner's decision on one: an instruction and where it is carried out, or an
 * answer that the Engine completes from the request.
 * `plan` (the owner's) names the Tasks that will close an open note and `postpone` (the owner's) puts
 * it off; each replaces an earlier plan, Task resolution or postponement.
 */
export const AgentNoteChangeSchema = Type.Union([
  Type.Object(
    { kind: Type.Literal('resolve'), ...RESOLVE_FIELDS },
    { additionalProperties: false },
  ),
  Type.Object({ kind: Type.Literal('reject'), ...REJECT_FIELDS }, { additionalProperties: false }),
  Type.Object({ kind: Type.Literal('reopen'), ...REOPEN_FIELDS }, { additionalProperties: false }),
  Type.Object(
    { kind: Type.Literal('retarget'), ...RETARGET_FIELDS },
    { additionalProperties: false },
  ),
  Type.Object(
    { kind: Type.Literal('escalate'), ...ESCALATE_FIELDS },
    { additionalProperties: false },
  ),
  Type.Object({ kind: Type.Literal('decide'), ...DECIDE_FIELDS }, { additionalProperties: false }),
  Type.Object(
    { kind: Type.Literal('decide'), ...DECISION_ANSWER_FIELDS },
    { additionalProperties: false },
  ),
  Type.Object({ kind: Type.Literal('plan'), ...PLAN_FIELDS }, { additionalProperties: false }),
  Type.Object(
    { kind: Type.Literal('postpone'), ...POSTPONE_FIELDS },
    { additionalProperties: false },
  ),
]);
export type AgentNoteChange = Static<typeof AgentNoteChangeSchema>;
export type AgentNoteChangeKind = AgentNoteChange['kind'];

/** A Task's title as stored with a change: a snapshot of the history, never refreshed. */
const TaskTitleSnapshotSchema = Type.String({ minLength: 1, maxLength: TASK_TITLE_MAX_LENGTH });

/**
 * A change as stored in an event: the change as given, and for a resolution naming a Task
 * (`task-created`/`task-updated`) the Task's title when it was resolved (`taskTitle`), filled by the
 * Engine, never by the request, so the history can name a Task removed since. Optional: events
 * stored before it read unchanged. Likewise `stepTitle` of an `escalate` (the recommended step) and
 * a `decide` with a return (the step returned to), and `taskTitles` of a `plan` (in the order of its
 * `taskIds`). A `decide` given as an answer is stored with the instruction and route it stands for.
 */
export const AgentNoteEventChangeSchema = Type.Union([
  Type.Object(
    {
      kind: Type.Literal('resolve'),
      ...RESOLVE_FIELDS,
      taskTitle: Type.Optional(TaskTitleSnapshotSchema),
    },
    { additionalProperties: false },
  ),
  Type.Object({ kind: Type.Literal('reject'), ...REJECT_FIELDS }, { additionalProperties: false }),
  Type.Object({ kind: Type.Literal('reopen'), ...REOPEN_FIELDS }, { additionalProperties: false }),
  Type.Object(
    { kind: Type.Literal('retarget'), ...RETARGET_FIELDS },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      kind: Type.Literal('escalate'),
      ...ESCALATE_FIELDS,
      stepTitle: Type.Optional(StepTitleSnapshotSchema),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      kind: Type.Literal('decide'),
      ...DECIDE_FIELDS,
      stepTitle: Type.Optional(StepTitleSnapshotSchema),
      /** Both or neither: how the owner answered, and the request they answered. */
      answer: Type.Optional(DecisionAnswerSchema),
      escalation: Type.Optional(AgentNoteEventIdSchema),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      kind: Type.Literal('plan'),
      ...PLAN_FIELDS,
      taskTitles: Type.Array(TaskTitleSnapshotSchema, {
        minItems: 1,
        maxItems: AGENT_NOTE_PLAN_TASKS_MAX,
      }),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    { kind: Type.Literal('postpone'), ...POSTPONE_FIELDS },
    { additionalProperties: false },
  ),
]);
export type AgentNoteEventChange = Static<typeof AgentNoteEventChangeSchema>;

/**
 * Whether a stored change uses the decision-request vocabulary (schema version 2). The one
 * definition of a decision request: a note is one when any event of its history is such a change.
 * The fold, the Store's narrow read and the `notes` gate all use it, so a partial or inconsistent
 * history (a `decide` or a resolution naming a decision without its `escalate`) still counts.
 */
export function isDecisionEventChange(change: AgentNoteEventChange | AgentNoteChange): boolean {
  return (
    change.kind === 'escalate' ||
    change.kind === 'decide' ||
    (change.kind === 'resolve' && change.decision !== undefined)
  );
}

/** Whether a stored change plans or postpones the note (schema version 3). */
export function isPlanningEventChange(change: AgentNoteEventChange | AgentNoteChange): boolean {
  return change.kind === 'plan' || change.kind === 'postpone';
}

/** Whether a stored change gives the note to a Task (`task-created`, `task-updated`). */
export function isTaskResolutionChange(change: AgentNoteEventChange | AgentNoteChange): boolean {
  return change.kind === 'resolve' && change.taskId !== undefined;
}

/** The owner made the change in person (Runtime: the authenticated subject; CLI: the local OS user). */
export const AgentNoteOwnerAuthorSchema = Type.Object(
  {
    kind: Type.Literal('owner'),
    actorId: Type.String({ minLength: 1, maxLength: 200 }),
    trust: Type.Union([Type.Literal('local'), Type.Literal('authenticated')]),
  },
  { additionalProperties: false },
);

/** An agent attempt's Turn made the change: its attempt, from the trusted binding. */
export const AgentNoteAttemptAuthorSchema = Type.Object(
  { kind: Type.Literal('attempt'), ...AgentNoteAttemptSourceSchema.properties },
  { additionalProperties: false },
);

/** Who made a change, filled by the Engine from the binding or the owner's identity, never from input. */
export const AgentNoteEventAuthorSchema = Type.Union([
  AgentNoteAttemptAuthorSchema,
  AgentNoteSessionSourceSchema,
  AgentNoteOwnerAuthorSchema,
]);
export type AgentNoteEventAuthor = Static<typeof AgentNoteEventAuthorSchema>;

export const AgentNoteEventSchema = Type.Object(
  {
    /**
     * {@link AGENT_NOTE_PLANNING_EVENT_SCHEMA_VERSION} for {@link isPlanningEventChange} and
     * {@link isTaskResolutionChange}, {@link AGENT_NOTE_DECISION_EVENT_SCHEMA_VERSION} for any other
     * {@link isDecisionEventChange}, else 1. A Task resolution written before is read with 1 or 2.
     */
    schemaVersion: Type.Union([
      Type.Literal(AGENT_NOTE_EVENT_SCHEMA_VERSION),
      Type.Literal(AGENT_NOTE_DECISION_EVENT_SCHEMA_VERSION),
      Type.Literal(AGENT_NOTE_PLANNING_EVENT_SCHEMA_VERSION),
    ]),
    /** The broker operation id or the owner's request id: a replay of the change is the same event. */
    id: AgentNoteEventIdSchema,
    noteId: AgentNoteIdSchema,
    /** The note's head event when the change was made (`null`: it had none). */
    previous: Type.Union([AgentNoteEventIdSchema, Type.Null()]),
    /**
     * The other heads the change saw when the history had forked (events merged from two checkouts):
     * the change joins them, so the fork ends with it.
     */
    supersedes: Type.Optional(Type.Array(AgentNoteEventIdSchema, { minItems: 1 })),
    at: AgentNoteSchema.properties.createdAt,
    author: AgentNoteEventAuthorSchema,
    /** The agent of the Turn; absent for the owner. */
    actor: AgentNoteSchema.properties.actor,
    change: AgentNoteEventChangeSchema,
  },
  { additionalProperties: false },
);
export type AgentNoteEvent = Static<typeof AgentNoteEventSchema>;

/**
 * Why an open note about a Task is effectively about the whole Specification (`AgentNoteState.fallback`):
 * its target Task is no longer registered (`task-removed`), is cancelled (`task-cancelled`), or its
 * run ended (`task-finished`); checked in that order.
 */
export const AGENT_NOTE_FALLBACK_REASONS = [
  'task-removed',
  'task-cancelled',
  'task-finished',
] as const;
export type AgentNoteFallbackReason = (typeof AGENT_NOTE_FALLBACK_REASONS)[number];

/** The phase of an open decision request: the owner has not decided yet, or an agent carries it out. */
export const AGENT_NOTE_DECISION_PHASES = ['awaiting-owner', 'awaiting-execution'] as const;
export type AgentNoteDecisionPhase = (typeof AGENT_NOTE_DECISION_PHASES)[number];

const DecisionFactSchema = Type.Object(
  {
    /** The `decide` event: the decision's version, which an agent's resolution names. */
    eventId: AgentNoteEventIdSchema,
    at: Type.String({ minLength: 1 }),
    instruction: ReasonSchema,
    route: Type.Union([
      Type.Object({ kind: Type.Literal('in-place') }, { additionalProperties: false }),
      Type.Object(
        {
          kind: Type.Literal('return'),
          step: StepIdSchema,
          title: Type.Optional(StepTitleSnapshotSchema),
        },
        { additionalProperties: false },
      ),
    ]),
    /** How the owner answered; absent for a decision in their own words. */
    answer: Type.Optional(DecisionAnswerSchema),
  },
  { additionalProperties: false },
);

/**
 * Why a decided request needs the owner: automation is off or paused, or what it saved here cannot be
 * read, so it starts nothing; the last Session started for it
 * ended without carrying it out (`sessionId`); no agent is known, or it could not be started; the step the
 * Specification is at waits for a confirmation or a person works on it (`step`, `title`); or no step
 * will do it and nothing is known about automation (the CLI).
 */
export const DECISION_CARRIER_OWNER_REASONS = [
  'automation-off',
  'automation-paused',
  'automation-unreadable',
  'not-carried-out',
  'no-agent',
  'awaiting-confirmation',
  'person-working',
  'no-step',
] as const;
export type DecisionCarrierOwnerReason = (typeof DECISION_CARRIER_OWNER_REASONS)[number];

/**
 * Who carries out a decision, the one answer for every reader:
 *
 * - `step`: an agent of that step of the Specification, now or once the run reaches it;
 * - `automation`: automation starts a Session for it, next or once what holds automation is over;
 * - `session`: an agent in a Session that automation or the owner started for it: `working`, or `asks`
 *   when it waits for an answer;
 * - `owner`: nobody does it by itself, and why.
 */
export const DecisionCarrierSchema = Type.Union([
  Type.Object(
    {
      kind: Type.Literal('step'),
      step: StepIdSchema,
      title: Type.String({ minLength: 1 }),
    },
    { additionalProperties: false },
  ),
  Type.Object({ kind: Type.Literal('automation') }, { additionalProperties: false }),
  Type.Object(
    {
      kind: Type.Literal('session'),
      state: Type.Union([Type.Literal('working'), Type.Literal('asks')]),
      startedBy: Type.Union([Type.Literal('automation'), Type.Literal('owner')]),
      sessionId: Type.String({ minLength: 1 }),
      provider: Type.String({ minLength: 1 }),
      startedAt: Type.String({ minLength: 1 }),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      kind: Type.Literal('owner'),
      reason: Type.Unsafe<DecisionCarrierOwnerReason>(
        Type.Union(DECISION_CARRIER_OWNER_REASONS.map((reason) => Type.Literal(reason))),
      ),
      sessionId: Type.Optional(Type.String({ minLength: 1 })),
      step: Type.Optional(StepIdSchema),
      title: Type.Optional(Type.String({ minLength: 1 })),
    },
    { additionalProperties: false },
  ),
]);
export type DecisionCarrier = Static<typeof DecisionCarrierSchema>;

/**
 * The decision-request part of a note's state (#328 S2), present exactly when any event of its
 * history uses the decision vocabulary (`isDecisionEventChange`: an `escalate`, a `decide` or a
 * resolution naming a decision; a union over the whole history, so a merged fork keeps it).
 * A decision request is always about the whole Specification.
 *
 * - `phase`: only while the note is effectively open and not planned in a Task (a resolution naming a
 *   Task that still works): `awaiting-owner` when no decision is current, `awaiting-execution` when
 *   one is.
 * - `escalation`: the latest `escalate` (what is to be decided, and the recommended checkpoint);
 *   absent when the owner decided an ordinary note directly, and for a partial or inconsistent
 *   history; both still count as a decision request.
 * - `current`: the decision in force (the latest `decide` its history keeps): set by `decide`,
 *   kept by `resolve` and `reopen`, cleared by `reject` and when an agent gives the request back to
 *   the owner. Absent while the heads of a forked history hold different decisions (`conflict`): the request waits for the owner again, never decided by
 *   time.
 * - `carrier`: with `awaiting-execution` who carries the decision out, with `awaiting-owner` who would
 *   carry out a decision in place made now. Only on the reads and results that report `attention`;
 *   absent when the workflow does not say (its definition changed).
 * - `whileAgentWorks`: the owner may decide it in place, or change that decision, also while an agent
 *   holds the Specification's checkout: no agent started on it. Never a return. Reported like `carrier`.
 * - `conflict`: the decisions the heads of a forked history hold, when they differ.
 * - `raisedWith`: the `escalate` recorded together with the note (an agent's `notes add --decision`
 *   or the owner's own request), known by its id derived from the note id, never by time. A client
 *   shows the note's creation and that escalation as one History entry; a later escalation of an
 *   ordinary note has no `raisedWith` and stays its own entry. The stored events are unchanged.
 * - `heldTasks`: the Task on hold after an escalation that waits for this request, known by identity:
 *   the attempt that wrote the note (its `source`) is the attempt that escalated the Task. A request
 *   the owner, a Session or another attempt wrote has none. Deciding the request does not resume the
 *   Task.
 */
export const AgentNoteDecisionStateSchema = Type.Object(
  {
    phase: Type.Optional(
      Type.Union([Type.Literal('awaiting-owner'), Type.Literal('awaiting-execution')]),
    ),
    escalation: Type.Optional(
      Type.Object(
        {
          eventId: AgentNoteEventIdSchema,
          at: Type.String({ minLength: 1 }),
          reason: ReasonSchema,
          /** An agent gave a decided request back with this `reason`: it could not carry it out. */
          givenBack: Type.Optional(Type.Literal(true)),
          recommendation: Type.Optional(AgentNoteRecommendationSchema),
          recommendedReturn: Type.Optional(
            Type.Object(
              { step: StepIdSchema, title: Type.Optional(StepTitleSnapshotSchema) },
              { additionalProperties: false },
            ),
          ),
        },
        { additionalProperties: false },
      ),
    ),
    current: Type.Optional(DecisionFactSchema),
    carrier: Type.Optional(DecisionCarrierSchema),
    whileAgentWorks: Type.Optional(Type.Literal(true)),
    conflict: Type.Optional(
      Type.Object(
        { decisions: Type.Array(AgentNoteEventIdSchema, { minItems: 2 }) },
        { additionalProperties: false },
      ),
    ),
    raisedWith: Type.Optional(AgentNoteEventIdSchema),
    heldTasks: Type.Optional(
      Type.Array(
        Type.Object(
          { taskId: TaskIdSchema, taskTitle: TaskTitleSnapshotSchema },
          { additionalProperties: false },
        ),
        { minItems: 1 },
      ),
    ),
  },
  { additionalProperties: false },
);
export type AgentNoteDecisionState = Static<typeof AgentNoteDecisionStateSchema>;

/** How far a Task that will close a note is, as a note's plan shows it. */
export const AGENT_NOTE_PLAN_TASK_PROGRESS = [
  'draft',
  'waiting',
  'in-progress',
  'on-hold',
  'finished',
] as const;
export type AgentNotePlanTaskProgress = (typeof AGENT_NOTE_PLAN_TASK_PROGRESS)[number];

/**
 * The Tasks a note is given to, while they still work. Being given to a Task never closes a note:
 * a recorded resolution or rejection does. Derived at read time, never written.
 *
 * - `by`: `resolution` (its `task-created`/`task-updated` resolution), `target` (it is about that
 *   Task) or `plan` (the owner's `plan` event: each named Task has its part).
 * - `tasks`: in the order they were named; `handled`: that Task's agent resolved its part; `inWork`:
 *   an agent attempt of the Task started after the note was given to it, so its brief offered the
 *   note, and its finish has to say what happened to it.
 */
export const AgentNotePlanSchema = Type.Object(
  {
    by: Type.Union([Type.Literal('resolution'), Type.Literal('target'), Type.Literal('plan')]),
    tasks: Type.Array(
      Type.Object(
        {
          taskId: TaskIdSchema,
          taskTitle: TaskTitleSnapshotSchema,
          progress: Type.Union([
            Type.Literal('draft'),
            Type.Literal('waiting'),
            Type.Literal('in-progress'),
            Type.Literal('on-hold'),
            Type.Literal('finished'),
          ]),
          handled: Type.Optional(Type.Literal(true)),
          inWork: Type.Optional(Type.Literal(true)),
        },
        { additionalProperties: false },
      ),
      { minItems: 1 },
    ),
  },
  { additionalProperties: false },
);
export type AgentNotePlan = Static<typeof AgentNotePlanSchema>;

/**
 * Why a note needs the owner's attention: `decide` (a decision request) or `review` (nothing will
 * handle it unless the owner says so).
 */
export const AGENT_NOTE_ATTENTION_REASONS = {
  decide: [
    'decision-requested',
    'decisions-conflict',
    'decision-not-carried-out',
    'decision-agent-asks',
  ],
  review: [
    'new',
    'task-cancelled',
    'task-removed',
    'task-finished',
    'task-declined',
    'conflict',
    'reopened',
    'postponed-due',
  ],
} as const;
export const AgentNoteAttentionSchema = Type.Union([
  Type.Object(
    {
      kind: Type.Literal('decide'),
      reason: Type.Union([
        Type.Literal('decision-requested'),
        Type.Literal('decisions-conflict'),
        Type.Literal('decision-not-carried-out'),
        Type.Literal('decision-agent-asks'),
      ]),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      kind: Type.Literal('review'),
      reason: Type.Union([
        Type.Literal('new'),
        Type.Literal('task-cancelled'),
        Type.Literal('task-removed'),
        Type.Literal('task-finished'),
        Type.Literal('task-declined'),
        Type.Literal('conflict'),
        Type.Literal('reopened'),
        Type.Literal('postponed-due'),
      ]),
    },
    { additionalProperties: false },
  ),
]);
export type AgentNoteAttention = Static<typeof AgentNoteAttentionSchema>;

/**
 * A note's state, folded from its events (ADR 0032).
 *
 * - `status` is the EFFECTIVE status every filter, count and validation uses; `storedStatus` the one
 *   its events record. They differ for a `task-created`/`task-updated` resolution: while its Task
 *   still works the note is `open` and planned (`plan`), and when the Task is no longer registered, is
 *   cancelled or ended without a statement about the note it is `open` again with the reason in
 *   `reopened` (derived at read time, never written; a Task restored from Git restores it).
 * - `plan`: the Tasks the open note is given to; its `target` is then the first of them that has not
 *   handled its part.
 * - `declined`: an agent of that Task said it did not do the note, with the `reason`, and nothing was
 *   decided about the note since.
 * - `postponed`: the owner put it off, until the Specification has no Task left that can work or open
 *   notes hold its completion (`due`),
 *   or, with status `outside`, out of the Specification.
 * - `attention`: why the note needs the owner, on the reads and results that report a note's state;
 *   absent when it needs nothing. The one definition of "needs attention", never stored.
 * - `target` is the EFFECTIVE target every filter, count, brief, gate and scope rule uses. An open
 *   note whose recorded target is a Task that is no longer registered, is cancelled or whose run
 *   ended (`terminal`) is about the whole Specification, with the reason in `fallback` (derived at
 *   read time, never written; the recorded target is `fallback.taskId`, and the history keeps it).
 *   Only an open note falls back: a handled note keeps its target.
 * - `diverged`: the history forked (changes made in two checkouts and merged): its heads, each with
 *   the status and target its branch records. Never decided by timestamp: when the heads disagree on
 *   the status, the note is `open` (and `storedStatus` `open`) until a change joins them; when they
 *   agree, that status holds and the fork is still shown. The target is the heads' common target, or
 *   the whole Specification when they disagree.
 * - `statusEventId`: the event that set `storedStatus` (a resolve, reject or reopen), when one does.
 * - `revision`: the head event id (the note id while it has no event); `changedAt`: when it last
 *   changed (its `createdAt` while it has no event).
 * - `decision`: present for a decision request ({@link AgentNoteDecisionStateSchema}); its target is
 *   always the whole Specification (it never falls back).
 */
export const AgentNoteStateSchema = Type.Object(
  {
    status: AgentNoteStatusSchema,
    storedStatus: AgentNoteStatusSchema,
    target: Type.Object({ taskId: Type.Optional(TaskIdSchema) }, { additionalProperties: false }),
    revision: Type.String({ minLength: 1 }),
    changedAt: Type.String({ minLength: 1 }),
    statusEventId: Type.Optional(AgentNoteEventIdSchema),
    reopened: Type.Optional(
      Type.Object(
        {
          reason: Type.Union([
            Type.Literal('task-removed'),
            Type.Literal('task-cancelled'),
            Type.Literal('task-finished'),
          ]),
          taskId: TaskIdSchema,
          /**
           * The Task's title: its current one while it is registered (cancelled), else the one the
           * resolution stored; absent when neither is known (a resolution stored before titles).
           */
          taskTitle: Type.Optional(TaskTitleSnapshotSchema),
        },
        { additionalProperties: false },
      ),
    ),
    fallback: Type.Optional(
      Type.Object(
        {
          reason: Type.Union([
            Type.Literal('task-removed'),
            Type.Literal('task-cancelled'),
            Type.Literal('task-finished'),
          ]),
          /** The recorded target Task the note is no longer delivered to. */
          taskId: TaskIdSchema,
          /** The Task's current title while it is registered; absent once it is removed. */
          taskTitle: Type.Optional(TaskTitleSnapshotSchema),
        },
        { additionalProperties: false },
      ),
    ),
    declined: Type.Optional(
      Type.Object(
        {
          taskId: TaskIdSchema,
          /** The Task's current title while it is registered. */
          taskTitle: Type.Optional(TaskTitleSnapshotSchema),
          reason: ReasonSchema,
          eventId: AgentNoteEventIdSchema,
        },
        { additionalProperties: false },
      ),
    ),
    diverged: Type.Optional(
      Type.Object(
        {
          heads: Type.Array(
            Type.Object(
              {
                eventId: AgentNoteEventIdSchema,
                status: AgentNoteStatusSchema,
                target: Type.Object(
                  { taskId: Type.Optional(TaskIdSchema) },
                  { additionalProperties: false },
                ),
              },
              { additionalProperties: false },
            ),
            { minItems: 2 },
          ),
        },
        { additionalProperties: false },
      ),
    ),
    decision: Type.Optional(AgentNoteDecisionStateSchema),
    plan: Type.Optional(AgentNotePlanSchema),
    postponed: Type.Optional(
      Type.Object(
        {
          until: POSTPONE_FIELDS.until,
          eventId: AgentNoteEventIdSchema,
          reason: Type.Optional(ReasonSchema),
          /** `later` only: no Task of the Specification can work any more, so it is time to decide. */
          due: Type.Optional(Type.Literal(true)),
        },
        { additionalProperties: false },
      ),
    ),
    attention: Type.Optional(AgentNoteAttentionSchema),
  },
  { additionalProperties: false },
);
export type AgentNoteState = Static<typeof AgentNoteStateSchema>;

/** A note with its folded state and its history (its events, oldest first). */
export const AgentNoteEntrySchema = Type.Object(
  {
    note: AgentNoteSchema,
    state: AgentNoteStateSchema,
    events: Type.Array(AgentNoteEventSchema),
  },
  { additionalProperties: false },
);
export type AgentNoteEntry = Static<typeof AgentNoteEntrySchema>;

/**
 * How many notes of the whole Specification are in each effective status (filters do not apply), how
 * many of the open ones need the owner's attention and how many are planned (the rest of them:
 * `open` is their sum), and how many open decision requests are in each phase (`decisions`).
 */
export const AgentNoteCountsSchema = Type.Object(
  {
    open: Type.Integer({ minimum: 0 }),
    done: Type.Integer({ minimum: 0 }),
    rejected: Type.Integer({ minimum: 0 }),
    outside: Type.Integer({ minimum: 0 }),
    attention: Type.Integer({ minimum: 0 }),
    planned: Type.Integer({ minimum: 0 }),
    decisions: Type.Optional(
      Type.Object(
        {
          awaitingOwner: Type.Integer({ minimum: 0 }),
          awaitingExecution: Type.Integer({ minimum: 0 }),
        },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);
export type AgentNoteCounts = Static<typeof AgentNoteCountsSchema>;
