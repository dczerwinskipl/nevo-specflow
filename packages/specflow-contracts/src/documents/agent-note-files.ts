import { Type, type Static } from 'typebox';

import { TaskIdSchema } from '../identifiers';

/**
 * The stored file of an agent note (`AgentNote`, ADR 0031): a non-blocking observation an agent records while
 * it works — a defect elsewhere, a contradiction in the Specification that does not block its Task,
 * an idea. One immutable file per note, `<spec>/.execution/notes/<id>.yaml`, committed with the
 * Specification like its other execution state. Created only by an agent Turn through the broker
 * (`notes.add`): a Turn of an agent attempt, or a Turn of a Session associated with the
 * Specification outside any attempt (an ad-hoc conversation). Never edited, never deleted by
 * SpecFlow, and it has no status or lifecycle.
 *
 * `source` and `actor` are filled by the Engine from the Turn's trusted binding, never from the
 * agent's input. `target` absent (no `taskId`) means the whole Specification.
 */
export const AGENT_NOTE_SCHEMA_VERSION = 1;

/** What a note is: a problem seen (`issue`) or a suggestion (`idea`). */
export const AGENT_NOTE_KINDS = ['issue', 'idea'] as const;
export type AgentNoteKind = (typeof AGENT_NOTE_KINDS)[number];

/** Bounds of one note and of a Specification's notes, single source for the Engine and the CLI. */
export const AGENT_NOTE_TITLE_MAX_LENGTH = 200;
export const AGENT_NOTE_BODY_MAX_LENGTH = 16_000;
export const AGENT_NOTE_REFS_MAX = 20;
export const AGENT_NOTE_REF_PATH_MAX_LENGTH = 1000;
/** Notes an agent may add to one Specification (`notes.add` refuses past it); reads tolerate more. */
export const AGENT_NOTES_PER_SPECIFICATION_MAX = 500;
/** Notes one list read returns (oldest first); a longer list says how many there are. */
export const AGENT_NOTES_LIST_MAX = 500;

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

/** Where a note comes from: an agent attempt (no `kind`), or a Session's ad-hoc Turn (`kind: session`). */
export const AgentNoteSourceSchema = Type.Union([
  AgentNoteAttemptSourceSchema,
  AgentNoteSessionSourceSchema,
]);
export type AgentNoteSource = Static<typeof AgentNoteSourceSchema>;

/** Whether a note was written by a Session's ad-hoc Turn rather than an agent attempt. */
export function isSessionNoteSource(source: AgentNoteSource): source is AgentNoteSessionSource {
  return 'kind' in source && source.kind === 'session';
}

export const AgentNoteSchema = Type.Object(
  {
    schemaVersion: Type.Literal(AGENT_NOTE_SCHEMA_VERSION),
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
    /** The agent of the Turn, when known. */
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

/** What an agent sends to record a note (`notes.add`); everything else is the Engine's. */
export const AddAgentNoteInputSchema = Type.Object(
  {
    kind: AgentNoteKindSchema,
    title: AgentNoteSchema.properties.title,
    body: AgentNoteSchema.properties.body,
    /** The Task the note is about; absent: the whole Specification. */
    targetTaskId: Type.Optional(TaskIdSchema),
    refs: Type.Optional(Type.Array(AgentNoteRefSchema, { maxItems: AGENT_NOTE_REFS_MAX })),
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
