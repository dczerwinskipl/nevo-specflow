import { Type, type Static } from 'typebox';

import {
  AgentNoteIdSchema,
  AgentNoteSchema,
  AGENT_NOTES_LIST_MAX,
} from '../documents/agent-note-files';
import { CommitInfoSchema } from '../documents/operations';
import { SpecIdSchema, TaskIdSchema } from '../identifiers';

/**
 * The broker result and HTTP schemas of agent notes (ADR 0031). The stored record, its bounds and
 * the agent's input live with the other stored files in `documents/agent-note-files.ts`.
 */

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
export const AgentNoteListQuerySchema = Type.Object(
  { targetTaskId: Type.Optional(TaskIdSchema) },
  { additionalProperties: false },
);
export const AgentNoteParamsSchema = Type.Object(
  { specId: SpecIdSchema, noteId: AgentNoteIdSchema },
  { additionalProperties: false },
);

/**
 * A Specification's notes, oldest first, only those about one Task when the query names it. At most
 * {@link AGENT_NOTES_LIST_MAX} are returned; `total` counts every matching note, so `total` above the
 * length of `notes` says the list was cut.
 */
export const AgentNoteListResponseSchema = Type.Object(
  {
    notes: Type.Array(AgentNoteSchema, { maxItems: AGENT_NOTES_LIST_MAX }),
    total: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
export type AgentNoteListResponse = Static<typeof AgentNoteListResponseSchema>;

export const AgentNoteResponseSchema = Type.Object(
  { note: AgentNoteSchema },
  { additionalProperties: false },
);
export type AgentNoteResponse = Static<typeof AgentNoteResponseSchema>;
