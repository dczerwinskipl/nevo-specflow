import { Type, type Static } from 'typebox';

import {
  AGENT_NOTE_BATCH_MAX,
  AddAgentNoteInputSchema,
  AgentNoteCountsSchema,
  AgentNoteEntrySchema,
  AgentNoteEventIdSchema,
  AgentNoteIdSchema,
  AgentNoteStateSchema,
  DecideAgentNoteInputSchema,
  EscalateAgentNoteInputSchema,
  PlanAgentNoteInputSchema,
  PostponeAgentNoteInputSchema,
  RejectAgentNoteInputSchema,
  ReopenAgentNoteInputSchema,
  ResolveAgentNoteInputSchema,
  RetargetAgentNoteInputSchema,
} from '../documents/agent-note-files';
import { CommitInfoSchema } from '../documents/operations';
import { SpecIdSchema, TaskIdSchema } from '../identifiers';
import { PostActionResultSchema } from '../workflow/commands';
import { NoteFileCauseSchema } from '../workflow/projection';

/**
 * The broker result and HTTP schemas of agent notes (ADR 0031, lifecycle ADR 0032). The stored
 * records, their bounds, the agents' inputs and the folded read model (`AgentNoteEntry`, which the
 * Engine builds) live with the other stored files in `documents/agent-note-files.ts`.
 */
export {
  AgentNoteCountsSchema,
  AgentNoteEntrySchema,
  AgentNoteStateSchema,
  type AgentNoteCounts,
  type AgentNoteEntry,
  type AgentNoteState,
} from '../documents/agent-note-files';

/**
 * `recorded`: a new note; `replayed`: the same request again, the stored note unchanged. `commit`:
 * for a note of a Session's ad-hoc Turn, the commit state of its own document operation as a document
 * write reports it (`pending` while the queue commits it, `uncommitted` with automatic commits off,
 * `committed`, `failed`); absent for an attempt's note (its attempt commit takes it) and when Git is
 * off.
 */
export const AddAgentNoteResultSchema = Type.Object(
  {
    noteId: AgentNoteIdSchema,
    kind: Type.Union([Type.Literal('recorded'), Type.Literal('replayed')]),
    commit: Type.Optional(CommitInfoSchema),
  },
  { additionalProperties: false },
);
export type AddAgentNoteResult = Static<typeof AddAgentNoteResultSchema>;

export const AgentNoteListParamsSchema = Type.Object(
  { specId: SpecIdSchema },
  { additionalProperties: false },
);
/**
 * Which notes a list returns: by EFFECTIVE status (`all` by default), and about one Task
 * (`targetTaskId`) or about the whole Specification only (`scope=specification`), never both.
 */
export const AgentNoteListQuerySchema = Type.Object(
  {
    status: Type.Optional(
      Type.Union([
        Type.Literal('open'),
        Type.Literal('done'),
        Type.Literal('rejected'),
        Type.Literal('outside'),
        Type.Literal('all'),
      ]),
    ),
    /**
     * Only the open notes that need the owner's attention, or the open ones that do not (`planned`: in
     * Tasks, carried out by a step, or postponed).
     */
    view: Type.Optional(Type.Union([Type.Literal('attention'), Type.Literal('planned')])),
    targetTaskId: Type.Optional(TaskIdSchema),
    scope: Type.Optional(Type.Literal('specification')),
    /**
     * Only decision requests (#328 S2): open ones waiting for the owner (`awaiting-owner`), open ones
     * decided and not carried out yet (`awaiting-execution`), or every decision request (`any`).
     */
    decision: Type.Optional(
      Type.Union([
        Type.Literal('awaiting-owner'),
        Type.Literal('awaiting-execution'),
        Type.Literal('any'),
      ]),
    ),
  },
  { additionalProperties: false },
);
export const AgentNoteParamsSchema = Type.Object(
  { specId: SpecIdSchema, noteId: AgentNoteIdSchema },
  { additionalProperties: false },
);

/**
 * Every note of a Specification matching the query, oldest first; the list is never cut. `counts`
 * cover every note of the Specification, whatever the query. `unreadable`: the note files that do not
 * read back, whatever the query; their notes are in neither. Absent when every file reads.
 */
export const AgentNoteListResponseSchema = Type.Object(
  {
    notes: Type.Array(AgentNoteEntrySchema),
    counts: AgentNoteCountsSchema,
    unreadable: Type.Optional(
      Type.Array(
        Type.Object(
          {
            noteId: AgentNoteIdSchema,
            path: Type.String(),
            reason: Type.String(),
            cause: Type.Optional(NoteFileCauseSchema),
          },
          { additionalProperties: false },
        ),
      ),
    ),
  },
  { additionalProperties: false },
);
export type AgentNoteListResponse = Static<typeof AgentNoteListResponseSchema>;

export const AgentNoteResponseSchema = Type.Object(
  { note: AgentNoteEntrySchema },
  { additionalProperties: false },
);
export type AgentNoteResponse = Static<typeof AgentNoteResponseSchema>;

/**
 * The result of a note change (`notes.resolve|reject|reopen|retarget`, the owner's HTTP and CLI
 * changes): `recorded` a new event, `replayed` the same request again (its stored event unchanged),
 * with the note's state after it. `commit`: for an ad-hoc Turn's or the owner's change, the commit
 * state of its document operation (the event id) when one is recorded; absent for an attempt's change
 * (its attempt commit takes it) and when Git is off. `postActions`: the owner's commit after an owner
 * change (`commit-execution-state`, automatic commits off), where the host runs it.
 */
export const ChangeAgentNoteResultSchema = Type.Object(
  {
    noteId: AgentNoteIdSchema,
    eventId: AgentNoteEventIdSchema,
    kind: Type.Union([Type.Literal('recorded'), Type.Literal('replayed')]),
    state: AgentNoteStateSchema,
    commit: Type.Optional(CommitInfoSchema),
    postActions: Type.Optional(Type.Array(PostActionResultSchema)),
  },
  { $id: 'ChangeAgentNoteResult', additionalProperties: false },
);
export type ChangeAgentNoteResult = Static<typeof ChangeAgentNoteResultSchema>;

/**
 * The owner's request id of an HTTP note change: the same request again is the same change
 * (`replayed`). The event id is derived from it and the note.
 */
const RequestIdSchema = Type.String({
  pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
});

export const ResolveAgentNoteBodySchema = Type.Object(
  { requestId: RequestIdSchema, ...ResolveAgentNoteInputSchema.properties },
  { additionalProperties: false },
);
export type ResolveAgentNoteBody = Static<typeof ResolveAgentNoteBodySchema>;
export const RejectAgentNoteBodySchema = Type.Object(
  { requestId: RequestIdSchema, ...RejectAgentNoteInputSchema.properties },
  { additionalProperties: false },
);
export type RejectAgentNoteBody = Static<typeof RejectAgentNoteBodySchema>;
export const ReopenAgentNoteBodySchema = Type.Object(
  { requestId: RequestIdSchema, ...ReopenAgentNoteInputSchema.properties },
  { additionalProperties: false },
);
export type ReopenAgentNoteBody = Static<typeof ReopenAgentNoteBodySchema>;
export const RetargetAgentNoteBodySchema = Type.Object(
  { requestId: RequestIdSchema, ...RetargetAgentNoteInputSchema.properties },
  { additionalProperties: false },
);
export type RetargetAgentNoteBody = Static<typeof RetargetAgentNoteBodySchema>;
export const EscalateAgentNoteBodySchema = Type.Object(
  { requestId: RequestIdSchema, ...EscalateAgentNoteInputSchema.properties },
  { additionalProperties: false },
);
export type EscalateAgentNoteBody = Static<typeof EscalateAgentNoteBodySchema>;
export const DecideAgentNoteBodySchema = Type.Union([
  Type.Object(
    { requestId: RequestIdSchema, ...DecideAgentNoteInputSchema.anyOf[0].properties },
    { additionalProperties: false },
  ),
  Type.Object(
    { requestId: RequestIdSchema, ...DecideAgentNoteInputSchema.anyOf[1].properties },
    { additionalProperties: false },
  ),
]);
export type DecideAgentNoteBody = Static<typeof DecideAgentNoteBodySchema>;

/**
 * Starts an agent in a Session of the Specification to carry out the decision in force (`decision`,
 * its event id). Without a provider the agent that asked does it; one is needed when none is known.
 */
export const CarryOutDecisionBodySchema = Type.Object(
  {
    requestId: RequestIdSchema,
    decision: AgentNoteEventIdSchema,
    provider: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    model: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    effort: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
  },
  { additionalProperties: false },
);
export type CarryOutDecisionBody = Static<typeof CarryOutDecisionBodySchema>;
export const CarryOutDecisionResultSchema = Type.Object(
  { sessionId: Type.String({ minLength: 1 }), turnId: Type.String({ minLength: 1 }) },
  { $id: 'CarryOutDecisionResult', additionalProperties: false },
);
export type CarryOutDecisionResult = Static<typeof CarryOutDecisionResultSchema>;

/**
 * The owner's new note (#328 S2): an ordinary note, or with `decision` a decision request about the
 * whole Specification (no `targetTaskId`, no recommended checkpoint: the owner decides it). The note
 * id is derived from the Specification and `requestId`, so the same request again is the same note.
 */
export const AddOwnerAgentNoteBodySchema = Type.Object(
  {
    requestId: RequestIdSchema,
    kind: AddAgentNoteInputSchema.properties.kind,
    title: AddAgentNoteInputSchema.properties.title,
    body: AddAgentNoteInputSchema.properties.body,
    targetTaskId: AddAgentNoteInputSchema.properties.targetTaskId,
    refs: AddAgentNoteInputSchema.properties.refs,
    decision: Type.Optional(Type.Object({}, { additionalProperties: false })),
  },
  { additionalProperties: false },
);
export type AddOwnerAgentNoteBody = Static<typeof AddOwnerAgentNoteBodySchema>;

/**
 * The owner's new note: `recorded` or `replayed` (the same request again), with the note and its
 * state, the commit state of its document operation where recorded, and the owner's commit
 * (`postActions`) with automatic commits off.
 */
export const AddOwnerAgentNoteResultSchema = Type.Object(
  {
    noteId: AgentNoteIdSchema,
    kind: Type.Union([Type.Literal('recorded'), Type.Literal('replayed')]),
    note: AgentNoteEntrySchema,
    commit: Type.Optional(CommitInfoSchema),
    postActions: Type.Optional(Type.Array(PostActionResultSchema)),
  },
  { additionalProperties: false },
);
export type AddOwnerAgentNoteResult = Static<typeof AddOwnerAgentNoteResultSchema>;

export const PlanAgentNoteBodySchema = Type.Object(
  { requestId: RequestIdSchema, ...PlanAgentNoteInputSchema.properties },
  { additionalProperties: false },
);
export const PostponeAgentNoteBodySchema = Type.Object(
  { requestId: RequestIdSchema, ...PostponeAgentNoteInputSchema.properties },
  { additionalProperties: false },
);
export type PlanAgentNoteBody = Static<typeof PlanAgentNoteBodySchema>;
export type PostponeAgentNoteBody = Static<typeof PostponeAgentNoteBodySchema>;

/**
 * The owner's one change of several notes at once, without an agent: `plan` (give them to Tasks),
 * `postpone`, `resolve` or `reject`. `revision` is the note's `state.revision` the owner saw: a note
 * changed since is refused alone, the others go through.
 */
export const ChangeAgentNotesBodySchema = Type.Object(
  {
    requestId: RequestIdSchema,
    notes: Type.Array(
      Type.Object(
        {
          noteId: AgentNoteIdSchema,
          revision: AgentNoteStateSchema.properties.revision,
        },
        { additionalProperties: false },
      ),
      { minItems: 1, maxItems: AGENT_NOTE_BATCH_MAX },
    ),
    change: Type.Union([
      Type.Object(
        { kind: Type.Literal('plan'), ...PlanAgentNoteInputSchema.properties },
        { additionalProperties: false },
      ),
      Type.Object(
        { kind: Type.Literal('postpone'), ...PostponeAgentNoteInputSchema.properties },
        { additionalProperties: false },
      ),
      Type.Object(
        {
          kind: Type.Literal('resolve'),
          resolution: ResolveAgentNoteInputSchema.properties.resolution,
          reason: ResolveAgentNoteInputSchema.properties.reason,
          taskId: ResolveAgentNoteInputSchema.properties.taskId,
        },
        { additionalProperties: false },
      ),
      Type.Object(
        { kind: Type.Literal('reject'), reason: RejectAgentNoteInputSchema.properties.reason },
        { additionalProperties: false },
      ),
    ]),
  },
  { additionalProperties: false },
);
export type ChangeAgentNotesBody = Static<typeof ChangeAgentNotesBodySchema>;

/**
 * The result of a batch change, one entry per note in the order of the request: `recorded`,
 * `replayed` (the same request again) or `refused` with why; nothing of a refused note changed.
 * `commit`: the state of the batch's one document operation (`operationId`), and `postActions` the
 * owner's commit after it, as for a single change; both absent when nothing was recorded.
 */
export const ChangeAgentNotesResultSchema = Type.Object(
  {
    operationId: Type.String({ minLength: 1 }),
    notes: Type.Array(
      Type.Union([
        Type.Object(
          {
            noteId: AgentNoteIdSchema,
            kind: Type.Union([Type.Literal('recorded'), Type.Literal('replayed')]),
            eventId: AgentNoteEventIdSchema,
            state: AgentNoteStateSchema,
          },
          { additionalProperties: false },
        ),
        Type.Object(
          {
            noteId: AgentNoteIdSchema,
            kind: Type.Literal('refused'),
            code: Type.String({ minLength: 1 }),
            message: Type.String({ minLength: 1 }),
          },
          { additionalProperties: false },
        ),
      ]),
    ),
    commit: Type.Optional(CommitInfoSchema),
    postActions: Type.Optional(Type.Array(PostActionResultSchema)),
  },
  { $id: 'ChangeAgentNotesResult', additionalProperties: false },
);
export type ChangeAgentNotesResult = Static<typeof ChangeAgentNotesResultSchema>;
