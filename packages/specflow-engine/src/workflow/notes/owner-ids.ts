import { createHash } from 'node:crypto';

/**
 * The ids of the owner's note writes, derived from the client's request id (HTTP `requestId`, CLI
 * `--request-id`), so the same request again is the same note or change, whichever surface sends it.
 */

/**
 * The event id of the owner's change of a note: a name-based UUID (version 8) over the note and the
 * request id, so a request id reused for another note is another change (never another note's event).
 */
export function ownerNoteEventId(noteId: string, requestId: string): string {
  return nameBasedId('nevo-specflow/agent-note/owner-change', noteId, requestId);
}

/** The id of the owner's new note (#328 S2): over the Specification and the request id. */
export function ownerNoteId(specId: string, requestId: string): string {
  return nameBasedId('nevo-specflow/agent-note/owner-note', specId, requestId);
}

/** The operation id of the owner's one change of several notes: over the Specification and the request id. */
export function ownerNotesOperationId(specId: string, requestId: string): string {
  return nameBasedId('nevo-specflow/agent-note/owner-batch', specId, requestId);
}

function nameBasedId(namespace: string, scope: string, requestId: string): string {
  const hash = createHash('sha256')
    .update(`${namespace}\0`)
    .update(scope)
    .update('\0')
    .update(requestId)
    .digest();
  hash[6] = (hash[6]! & 0x0f) | 0x80;
  hash[8] = (hash[8]! & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');

  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-');
}
