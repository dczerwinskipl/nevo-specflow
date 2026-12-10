import { Icon } from '@nevo/ui';
import { OperationalRow } from '../../../shared/operational-list';
import { productIcons } from '../../../shared/product-icons';
import type { AgentNoteEntry } from './noteEntries';
import type { NoteText } from './useNoteText';

/**
 * One note in a list (the Notes page, the Overview preview): its kind's mark, its title (opens the
 * note), `Issue · Open · 2 hours ago` (its latest change) and `where it came from · what it is about`. The same row in both
 * places; no disclosure, the details are the note's own pane.
 */
export function NoteRow({
  entry,
  text,
  selected = false,
  onOpen,
}: {
  readonly entry: AgentNoteEntry;
  readonly text: NoteText;
  readonly selected?: boolean;
  readonly onOpen: (noteId: string) => void;
}) {
  const { note, state } = entry;

  return (
    <OperationalRow
      leading={
        <span
          aria-hidden="true"
          className="inline-flex size-4 shrink-0 items-center justify-center"
        >
          <Icon
            name={note.kind === 'issue' ? productIcons.noteIssue : productIcons.noteIdea}
            size="sm"
            className="text-content-secondary"
          />
        </span>
      }
      primary={note.title}
      onPrimaryClick={() => onOpen(note.id)}
      selected={selected}
      factsLayout="inline"
      compactFacts={[text.kind(note), text.status(entry), text.changed(entry)]}
      supporting={`${text.source(note)} · ${text.target(state.target.taskId)}`}
      dataAttributes={{ 'data-agent-note': note.id, 'aria-current': selected ? 'true' : undefined }}
    />
  );
}
