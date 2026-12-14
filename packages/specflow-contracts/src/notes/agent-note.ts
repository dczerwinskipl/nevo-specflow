import { Type, type Static } from 'typebox';

import {
  AddAgentNoteInputSchema,
  AgentNoteCountsSchema,
  AgentNoteEntrySchema,
  AgentNoteEventIdSchema,
  AgentNoteIdSchema,
  AgentNoteStateSchema,
  AGENT_NOTES_LIST_MAX,
  DecideAgentNoteInputSchema,
  EscalateAgentNoteInputSchema,
  RejectAgentNoteInputSchema,
  ReopenAgentNoteInputSchema,
  ResolveAgentNoteInputSchema,
  RetargetAgentNoteInputSchema,
} from '../documents/agent-note-files';
import { CommitInfoSchema } from '../documents/operations';
import { SpecIdSchema, TaskIdSchema } from '../identifiers';
import { PostActionResultSchema } from '../workflow/commands';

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
        Type.Literal('all'),
      ]),
    ),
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
 * A Specification's notes matching the query, oldest first. At most {@link AGENT_NOTES_LIST_MAX} are
 * returned; `total` counts every matching note, so `total` above the length of `notes` says the list
 * was cut. `counts` cover every note of the Specification, whatever the query.
 */
export const AgentNoteListResponseSchema = Type.Object(
  {
    notes: Type.Array(AgentNoteEntrySchema, { maxItems: AGENT_NOTES_LIST_MAX }),
    total: Type.Integer({ minimum: 0 }),
    counts: AgentNoteCountsSchema,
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
export const DecideAgentNoteBodySchema = Type.Object(
  { requestId: RequestIdSchema, ...DecideAgentNoteInputSchema.properties },
  { additionalProperties: false },
);
export type DecideAgentNoteBody = Static<typeof DecideAgentNoteBodySchema>;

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
  { $id: 'AddOwnerAgentNoteResult', additionalProperties: false },
);
export type AddOwnerAgentNoteResult = Static<typeof AddOwnerAgentNoteResultSchema>;
