import { AgentNoteSchema, type AgentNote } from '@nevo/specflow-contracts/documents';
import { Value } from 'typebox/value';
import { parse, stringify } from 'yaml';

import { WorkflowError } from '../errors';
import { RECORD_BYTES_MAX } from '../limits';

/**
 * Text format of an agent note (`.execution/notes/<id>.yaml`, ADR 0031): a YAML record with the
 * published `AgentNote` shape. A read validates the whole shape and that the file holds the note it
 * is named after, so a hand-edited or truncated note fails closed (`WORKFLOW_STATE_CORRUPT`); a write
 * validates the text it produces the same way, so a note that would not read back is never stored.
 */

function corrupt(name: string): never {
  throw new WorkflowError('WORKFLOW_STATE_CORRUPT', `The agent note "${name}" is not valid.`);
}

/** The note in `text`, which must be the note `id`. */
export function parseAgentNote(text: string, id: string): AgentNote {
  let value: unknown;
  try {
    value = parse(text);
  } catch {
    corrupt(id);
  }

  if (!Value.Check(AgentNoteSchema, value) || value.id !== id) {
    corrupt(id);
  }

  return value;
}

/** The stored text of a note; refused (`WORKFLOW_INPUT_INVALID`) when it is not a valid note. */
export function serializeAgentNote(note: AgentNote): string {
  if (!Value.Check(AgentNoteSchema, note)) {
    const [first] = [...Value.Errors(AgentNoteSchema, note)];

    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      `The agent note is not valid${first ? `: ${first.instancePath || '/'} ${first.message}` : ''}.`,
    );
  }

  const text = stringify(note, { lineWidth: 0 });
  if (Buffer.byteLength(text, 'utf8') > RECORD_BYTES_MAX) {
    throw new WorkflowError('WORKFLOW_INPUT_INVALID', 'The agent note is too large to store.');
  }

  return text;
}

/** Oldest first, then by id: the order every list of notes has. */
export function byCreation(left: AgentNote, right: AgentNote): number {
  return left.createdAt === right.createdAt
    ? left.id.localeCompare(right.id)
    : left.createdAt < right.createdAt
      ? -1
      : 1;
}
