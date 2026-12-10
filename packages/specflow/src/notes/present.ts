import { isSessionNoteSource, type AgentNote } from '@nevo/specflow-contracts/documents';

const targetOf = (note: AgentNote): string =>
  note.target.taskId === undefined ? 'Specification' : `Task ${note.target.taskId}`;

const sourceOf = ({ source }: AgentNote): string =>
  isSessionNoteSource(source)
    ? `Session ${source.sessionId} (a conversation outside a workflow step)`
    : `${source.taskId !== undefined ? `Task ${source.taskId}, ` : ''}step ${source.step} attempt ${String(source.attempt)}`;

/** One line per note of `notes list`. */
export function noteListLines(notes: readonly AgentNote[]): string[] {
  return notes.length === 0
    ? ['No agent notes.']
    : notes.map(
        (note) =>
          `${note.id}  ${note.kind}  ${note.title}  (about ${targetOf(note)}; from ${sourceOf(note)}; ${note.createdAt})`,
      );
}

/** The whole note for `notes read`. */
export function noteLines(note: AgentNote): string[] {
  return [
    `Note: ${note.id}`,
    `Kind: ${note.kind}`,
    `Title: ${note.title}`,
    `About: ${targetOf(note)}`,
    `From: ${sourceOf(note)}`,
    `Created: ${note.createdAt}`,
    ...note.refs.map(
      (ref) =>
        `Ref: ${ref.path}${ref.line !== undefined ? `:${String(ref.line)}` : ''}${ref.endLine !== undefined ? `-${String(ref.endLine)}` : ''}`,
    ),
    '',
    note.body,
  ];
}
