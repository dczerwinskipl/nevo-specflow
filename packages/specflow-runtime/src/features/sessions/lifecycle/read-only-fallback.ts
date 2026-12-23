import type { EmitFact } from '../providers/driver';

/** The agent is told its Turn cannot write; the owner's message is stored without this. */
const READ_ONLY_TURN =
  'This Turn is read-only, because another Session is writing in this checkout. The tools that create or edit files are not available, and commands are not available or cannot write. Do not try to write: answer the message, or describe the change you would make.';
/** The provider conversation still holds the note above, so the agent is told it no longer applies. */
const WRITING_RESTORED =
  'Writing is available again in this Turn. The earlier note that a Turn is read-only no longer applies.';

export type WriteAccessNote = 'read-only' | 'writing-restored';

const noteText = (note: WriteAccessNote) =>
  note === 'read-only' ? READ_ONLY_TURN : WRITING_RESTORED;

/** What the provider receives: SpecFlow's note, marked as such, then the Turn's own message. */
export function withWriteAccessNote(note: WriteAccessNote, message: string): string {
  return `Note from SpecFlow, not from the owner: ${noteText(note)}\n\nThe message of this Turn:\n\n${message}`;
}

/** Shows the note in the conversation as SpecFlow's own, like its other notices. */
export async function publishWriteAccessNote(note: WriteAccessNote, emit: EmitFact): Promise<void> {
  const key = 'write-access';
  await emit({
    kind: 'work-open',
    key,
    workKind: 'commentary',
    title: note === 'read-only' ? 'Read-only Turn' : 'Writing available again',
  });
  await emit({
    kind: 'text',
    key,
    channel: 'commentary',
    text: 'SpecFlow told the agent: ' + noteText(note),
    notice: 'info',
  });
}
