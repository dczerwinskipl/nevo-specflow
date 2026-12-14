import { Icon, Tooltip, TooltipContent, TooltipTrigger } from '@nevo/ui';
import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import { OperationalRow } from '../../../shared/operational-list';
import { productIcons } from '../../../shared/product-icons';
import type { NoteText } from './useNoteText';

/**
 * One note in a list (the Notes page, the Overview preview), simplified by the owner: its kind's mark
 * (named by its tooltip and to assistive technology, no "Issue"/"Idea" text), its title (opens the
 * note), `status · when it last changed` (no date for a derived reopen), and what it is about (a
 * Task or the Specification). Where it came from is in the details only. No disclosure: the details
 * are the note's own pane. Inside a `TooltipProvider`.
 */
export function NoteRow({
  entry,
  text,
  selected = false,
  clampTitle = false,
  showsTarget = true,
  onOpen,
}: {
  readonly entry: AgentNoteEntry;
  readonly text: NoteText;
  readonly selected?: boolean;
  /** At most two lines of title where the row is narrow (the Overview preview). */
  readonly clampTitle?: boolean;
  /** The Task the note is about, under it; off where the screen is that Task's own. */
  readonly showsTarget?: boolean;
  readonly onOpen: (noteId: string) => void;
}) {
  const { note, state } = entry;
  const kind = text.kind(note);
  const changed = text.changed(entry);

  return (
    <OperationalRow
      leading={
        <Tooltip>
          <TooltipTrigger asChild>
            {/* Above the title's whole-row hit area, so hovering the mark names the kind. */}
            <span
              role="img"
              aria-label={kind}
              className="pointer-events-auto relative z-10 inline-flex size-4 shrink-0 items-center justify-center"
              data-note-kind={note.kind}
            >
              <Icon
                name={note.kind === 'issue' ? productIcons.noteIssue : productIcons.noteIdea}
                size="sm"
                className="text-content-secondary"
              />
            </span>
          </TooltipTrigger>
          <TooltipContent>{kind}</TooltipContent>
        </Tooltip>
      }
      primary={
        clampTitle ? (
          // Wide rows keep the shared single truncated line; narrow ones wrap up to two lines.
          <span className="@max-[40rem]/info-row:line-clamp-2">{note.title}</span>
        ) : (
          note.title
        )
      }
      onPrimaryClick={() => onOpen(note.id)}
      selected={selected}
      factsLayout="inline"
      compactFacts={changed === undefined ? [text.status(entry)] : [text.status(entry), changed]}
      // A note about the whole Specification now names it even where rows leave the target out.
      supporting={showsTarget || state.fallback ? text.about(state) : undefined}
      dataAttributes={{ 'data-agent-note': note.id, 'aria-current': selected ? 'true' : undefined }}
    />
  );
}
