import { AGENT_NOTE_BATCH_MAX, type AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import { noteNext } from '../page/noteEntries';

/**
 * Whether a note can be ticked: an open one, except a decision request the owner answered already
 * (its step or Task carries it out). A request still waiting for the owner can be ticked with the
 * rest of its list; the change then leaves it out and says so.
 */
export function isSelectable(entry: AgentNoteEntry): boolean {
  switch (noteNext(entry, { specEnded: false, held: false })) {
    case 'decide':
      return entry.state.decision?.phase === 'awaiting-owner';
    case 'came-back':
    case 'new':
    case 'postponed':
      return true;
    case 'working':
    case 'waiting':
      return entry.state.decision === undefined;
    default:
      return false;
  }
}

/**
 * `ticked` with every note of a group ticked, or with none of it when all of them were. Never more
 * than one change takes: the notes that no longer fit stay unticked.
 */
export function groupToggled(
  listed: readonly AgentNoteEntry[],
  ticked: ReadonlySet<string>,
  group: readonly AgentNoteEntry[],
): ReadonlySet<string> {
  const ids = group.filter(isSelectable).map((entry) => entry.note.id);
  const shown = listed
    .filter((entry) => ticked.has(entry.note.id) && isSelectable(entry))
    .map((entry) => entry.note.id);
  const others = shown.filter((id) => !ids.includes(id));
  const room = AGENT_NOTE_BATCH_MAX - others.length;
  const chosen = ids.filter((id) => ticked.has(id));
  const result =
    chosen.length >= Math.min(ids.length, room)
      ? others
      : [...others, ...[...chosen, ...ids.filter((id) => !ticked.has(id))].slice(0, room)];
  // Ticks a search hides stay as long as there is room: they are no part of a change made now.
  const hidden = [...ticked].filter((id) => !shown.includes(id));

  return new Set([...hidden.slice(0, AGENT_NOTE_BATCH_MAX - result.length), ...result]);
}

/**
 * `ticked` with `noteId` ticked or unticked. Never more than one change takes: at the limit another
 * listed note is not ticked, and ticks a search hides give way first.
 */
export function toggled(
  listed: readonly AgentNoteEntry[],
  ticked: ReadonlySet<string>,
  noteId: string,
): ReadonlySet<string> {
  const changed = new Set(ticked);
  if (changed.delete(noteId)) {
    return changed;
  }

  if (changed.size < AGENT_NOTE_BATCH_MAX) {
    return changed.add(noteId);
  }

  const shown = listed.filter((entry) => ticked.has(entry.note.id) && isSelectable(entry));

  return shown.length < AGENT_NOTE_BATCH_MAX
    ? new Set([...shown.map((entry) => entry.note.id), noteId])
    : ticked;
}

export interface NoteSelection {
  /** The ticked notes a change is made of. */
  readonly notes: readonly AgentNoteEntry[];
  /** How many ticked notes wait for the owner's decision and are left out. */
  readonly leftOut: number;
  /** How many of `notes` are planned or postponed already. */
  readonly planned: number;
}

/** What the ticked notes among the listed ones mean for a change. */
export function selectionOf(
  listed: readonly AgentNoteEntry[],
  ticked: ReadonlySet<string>,
): NoteSelection {
  const chosen = listed.filter((entry) => ticked.has(entry.note.id) && isSelectable(entry));
  const notes = chosen.filter((entry) => entry.state.decision === undefined);

  return {
    notes,
    leftOut: chosen.length - notes.length,
    planned: notes.filter((entry) => entry.state.attention === undefined).length,
  };
}
