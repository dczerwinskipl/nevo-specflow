import type { GitOperation } from '@nevo/specflow-contracts/documents';
import { gitOperationName } from '@nevo/specflow-engine';
import type { EmitFact } from '../providers/driver';

/** The agent is told its Turn cannot write; the owner's message is stored without this. */
const readOnlyTurn = (gitOperation: GitOperation | undefined) =>
  `This Turn is read-only, because ${
    gitOperation
      ? `${gitOperationName(gitOperation)} in this checkout is not finished`
      : 'another Session is writing in this checkout'
  }. The tools that create or edit files are not available, and commands are not available or cannot write. Do not try to write${
    gitOperation ? ', nor to finish or abort it' : ''
  }: answer the message, or describe the change you would make.`;
/** The provider conversation still holds the note above, so the agent is told it no longer applies. */
const WRITING_RESTORED =
  'Writing is available again in this Turn. The earlier note that a Turn is read-only no longer applies.';

/** `gitOperation`: the unfinished Git operation a Turn is read-only for; else another Session writes. */
export type WriteAccessNote =
  | { readonly access: 'read-only'; readonly gitOperation?: GitOperation }
  | { readonly access: 'writing-restored' };

const noteText = (note: WriteAccessNote) =>
  note.access === 'read-only' ? readOnlyTurn(note.gitOperation) : WRITING_RESTORED;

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
    title: note.access === 'read-only' ? 'Read-only Turn' : 'Writing available again',
  });
  await emit({
    kind: 'text',
    key,
    channel: 'commentary',
    text: 'SpecFlow told the agent: ' + noteText(note),
    notice: 'info',
  });
}
