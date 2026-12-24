import {
  AGENT_NOTE_DECISION_EVENT_SCHEMA_VERSION,
  AGENT_NOTE_EVENT_SCHEMA_VERSION,
  AGENT_NOTE_OWNER_SCHEMA_VERSION,
  AGENT_NOTE_PLANNING_EVENT_SCHEMA_VERSION,
  AGENT_NOTE_SCHEMA_VERSION,
  AgentNoteEventSchema,
  AgentNoteSchema,
  isDecisionEventChange,
  isOwnerNoteSource,
  isPlanningEventChange,
  isTaskResolutionChange,
  type AgentNote,
  type AgentNoteEvent,
} from '@nevo/specflow-contracts/documents';
import { Value } from 'typebox/value';
import { parse, stringify, YAMLParseError } from 'yaml';

import { WorkflowError } from '../errors';
import { RESOURCE_BYTES_MAX } from '../limits';

/**
 * Text format of an agent note (`.execution/notes/<id>.yaml`, ADR 0031) and of an event of its
 * lifecycle (`.execution/notes/<noteId>.<eventId>.yaml`, ADR 0032): YAML records with the published
 * `AgentNote` and `AgentNoteEvent` shapes. A read validates the whole shape and that the file holds the note it
 * is named after, so a hand-edited or truncated note fails closed (`WORKFLOW_STATE_CORRUPT`); a write
 * validates the text it produces the same way, so a note that would not read back is never stored.
 */

/** A file of the notes folder that does not read back; `reason` says why, without its path. */
export class InvalidNoteFileError extends WorkflowError {
  readonly reason: string;

  constructor(name: string, reason: string) {
    super('WORKFLOW_STATE_CORRUPT', `The agent note "${name}" is not valid: ${reason}`);
    this.reason = reason;
  }
}

/** Longest reason kept of what the schema says. */
const REASON_LENGTH_MAX = 300;

/** The value of a record's YAML text; the reason says what broke and where, never the file's text. */
function parsedYaml(name: string, text: string): unknown {
  try {
    return parse(text);
  } catch (error) {
    const at = error instanceof YAMLParseError ? error.linePos?.[0] : undefined;
    const problem =
      error instanceof YAMLParseError
        ? `: ${error.code.toLowerCase().replaceAll('_', ' ')}${at !== undefined ? ` (line ${String(at.line)}, column ${String(at.col)})` : ''}`
        : '';

    throw new InvalidNoteFileError(name, `Not valid YAML${problem}.`);
  }
}

/** Refuses a parsed value that is not the record its file is named after. */
function corrupt(
  name: string,
  schema: typeof AgentNoteSchema | typeof AgentNoteEventSchema,
  value: unknown,
): never {
  const [first] = [...Value.Errors(schema, value)];

  throw new InvalidNoteFileError(
    name,
    (first !== undefined
      ? `${first.instancePath || '/'} ${first.message}.`
      : 'Its id or schema version does not match its file name and content.'
    ).slice(0, REASON_LENGTH_MAX),
  );
}

function invalid(
  schema: typeof AgentNoteSchema | typeof AgentNoteEventSchema,
  value: unknown,
  what: string,
): never {
  const [first] = [...Value.Errors(schema, value)];

  throw new WorkflowError(
    'WORKFLOW_INPUT_INVALID',
    `The ${what} is not valid${first ? `: ${first.instancePath || '/'} ${first.message}` : ''}.`,
  );
}

function bounded(text: string, what: string): string {
  if (Buffer.byteLength(text, 'utf8') > RESOURCE_BYTES_MAX) {
    throw new WorkflowError('WORKFLOW_INPUT_INVALID', `The ${what} is too large to store.`);
  }

  return text;
}

/**
 * The schema version a note is stored with: 2 exactly for a note the owner created (#328 S2), so a
 * binary that knows only version 1 refuses it rather than reading it as an agent's.
 */
export function agentNoteSchemaVersion(note: Pick<AgentNote, 'source'>): 1 | 2 {
  return isOwnerNoteSource(note.source)
    ? AGENT_NOTE_OWNER_SCHEMA_VERSION
    : AGENT_NOTE_SCHEMA_VERSION;
}

/**
 * The schema version an event is stored with: 3 when it plans or postpones the note or gives it to a
 * Task, 2 for any other use of the decision-request vocabulary (#328 S2), so a binary that does not
 * know it refuses it rather than skipping it.
 */
export function agentNoteEventSchemaVersion(event: Pick<AgentNoteEvent, 'change'>): 1 | 2 | 3 {
  return isPlanningEventChange(event.change) || isTaskResolutionChange(event.change)
    ? AGENT_NOTE_PLANNING_EVENT_SCHEMA_VERSION
    : isDecisionEventChange(event.change)
      ? AGENT_NOTE_DECISION_EVENT_SCHEMA_VERSION
      : AGENT_NOTE_EVENT_SCHEMA_VERSION;
}

/**
 * Whether a stored event has a version its change is read with: the one it is stored with now, or
 * for a Task resolution the one it had before version 3 covered it. The fold reads both alike.
 */
function readableVersion(event: AgentNoteEvent): boolean {
  return (
    event.schemaVersion === agentNoteEventSchemaVersion(event) ||
    (isTaskResolutionChange(event.change) &&
      event.schemaVersion ===
        (isDecisionEventChange(event.change)
          ? AGENT_NOTE_DECISION_EVENT_SCHEMA_VERSION
          : AGENT_NOTE_EVENT_SCHEMA_VERSION))
  );
}

/** The note in `text`, which must be the note `id`. */
export function parseAgentNote(text: string, id: string): AgentNote {
  const value = parsedYaml(id, text);
  if (
    !Value.Check(AgentNoteSchema, value) ||
    value.id !== id ||
    value.schemaVersion !== agentNoteSchemaVersion(value)
  ) {
    corrupt(id, AgentNoteSchema, value);
  }

  return value;
}

/** The stored text of a note; refused (`WORKFLOW_INPUT_INVALID`) when it is not a valid note. */
export function serializeAgentNote(note: AgentNote): string {
  if (!Value.Check(AgentNoteSchema, note)) {
    invalid(AgentNoteSchema, note, 'agent note');
  }

  if (note.schemaVersion !== agentNoteSchemaVersion(note)) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      'The agent note has the wrong schema version.',
    );
  }

  return bounded(stringify(note, { lineWidth: 0 }), 'agent note');
}

/**
 * The event in `text`, which must be the event `eventId` of the note `noteId` (the names of its file);
 * anything else fails closed (`WORKFLOW_STATE_CORRUPT`).
 */
export function parseAgentNoteEvent(text: string, noteId: string, eventId: string): AgentNoteEvent {
  const value = parsedYaml(`${noteId}.${eventId}`, text);
  if (
    !Value.Check(AgentNoteEventSchema, value) ||
    value.id !== eventId ||
    value.noteId !== noteId ||
    !readableVersion(value)
  ) {
    corrupt(`${noteId}.${eventId}`, AgentNoteEventSchema, value);
  }

  return value;
}

/** The stored text of an event; refused (`WORKFLOW_INPUT_INVALID`) when it is not a valid event. */
export function serializeAgentNoteEvent(event: AgentNoteEvent): string {
  if (!Value.Check(AgentNoteEventSchema, event)) {
    invalid(AgentNoteEventSchema, event, 'change of the agent note');
  }

  if (!readableVersion(event)) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      'The change of the agent note has the wrong schema version.',
    );
  }

  return bounded(stringify(event, { lineWidth: 0 }), 'change of the agent note');
}

/** Oldest first, then by id: the order every list of notes has. */
export function byCreation(left: AgentNote, right: AgentNote): number {
  return left.createdAt === right.createdAt
    ? left.id.localeCompare(right.id)
    : left.createdAt < right.createdAt
      ? -1
      : 1;
}
