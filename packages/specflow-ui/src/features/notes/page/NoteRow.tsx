import type { ReactNode } from 'react';
import { Icon } from '@nevo/ui';
import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import { OperationalRow } from '../../../shared/operational-list';
import { productIcons } from '../../../shared/product-icons';
import type { InterruptedResolution } from '../read-model';
import { NoteNextLine } from './NoteNextLine';
import { noteNext } from './noteEntries';
import type { NoteText } from './useNoteText';

/**
 * One note in a list (the Notes page, the Overview preview, the Task screen): its kind's mark, its
 * title (opens the note), its kind and when it was recorded, and one line saying what happens next
 * with it, or what closed it. Where it was found is in the details only. While notes are selected its
 * checkbox takes the mark's place, and a refused change says why under it.
 */
export function NoteRow({
  entry,
  text,
  specId,
  selected = false,
  clampTitle = false,
  ownTaskId,
  specEnded,
  held = false,
  interrupted,
  checkbox,
  refusal,
  onOpen,
}: {
  readonly entry: AgentNoteEntry;
  readonly text: NoteText;
  readonly specId: string;
  readonly selected?: boolean;
  /** At most two lines of title where the row is narrow (the Overview preview). */
  readonly clampTitle?: boolean;
  /** The Task whose screen shows the row. */
  readonly ownTaskId?: string;
  readonly specEnded: boolean;
  /** An agent works in the checkout of the Specification. */
  readonly held?: boolean;
  /** Decided by an attempt the owner interrupted (c1-design §6a): its line says so. */
  readonly interrupted?: InterruptedResolution;
  readonly checkbox?: ReactNode;
  /** Why the last change of several notes left this one out. */
  readonly refusal?: string;
  readonly onOpen: (noteId: string) => void;
}) {
  const { note } = entry;

  return (
    <OperationalRow
      leading={
        checkbox ?? (
          <Icon
            name={note.kind === 'issue' ? productIcons.noteIssue : productIcons.noteIdea}
            size="sm"
            className="text-content-secondary"
          />
        )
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
      compactFacts={[text.kind(note), text.age(note) ?? '']}
      supporting={
        <>
          <NoteNextLine
            entry={entry}
            text={text}
            specId={specId}
            specEnded={specEnded}
            held={held}
            {...(interrupted ? { interrupted } : {})}
            {...(ownTaskId ? { ownTaskId } : {})}
          />
          {refusal ? (
            <span className="block font-medium text-status-attention" data-note-refused="">
              {refusal}
            </span>
          ) : null}
        </>
      }
      dataAttributes={{
        'data-agent-note': note.id,
        'data-note-next': noteNext(entry, { specEnded, held }),
        'aria-current': selected ? 'true' : undefined,
        ...(interrupted ? { 'data-note-interrupted': interrupted.work } : {}),
      }}
    />
  );
}
