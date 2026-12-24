import type { ActiveWork } from '@nevo/specflow-contracts/specs/workspace';
import type { NotesGateStatus, OpenDecision } from '@nevo/specflow-contracts/workflow';
import { isNotesGate, type RestOfNotesGate } from '../../../documents';
import type { DoneWhen } from '../presentation';
import { needsYouAttention, type AttentionEntry } from './AttentionWorkRow';

/** What the block's Needs you rows already show about notes: the note ids and the broken files. */
export interface NotesInNeedsYou {
  readonly notes: ReadonlySet<string>;
  readonly files: ReadonlySet<string>;
}

export function notesInNeedsYou(
  attention: readonly AttentionEntry[],
  activeWorks: readonly ActiveWork[],
): NotesInNeedsYou {
  const items = needsYouAttention(attention, activeWorks).map(({ item }) => item);

  return {
    notes: new Set(items.flatMap((item) => (item.notes ?? []).map((note) => note.noteId))),
    files: new Set(items.flatMap((item) => (item.noteFiles ?? []).map((file) => file.path))),
  };
}

/**
 * An unmet `notes` gate without what Needs you already shows: `undefined` when nothing is left. The
 * gate names its oldest notes only; those it counts without naming them are taken as shown only when
 * Needs you lists that many others (a gate about every note), so the gate never hides a note.
 */
function restOf(gate: NotesGateStatus, shown: NotesInNeedsYou): NotesGateStatus | undefined {
  const named = gate.notes ?? [];
  const notes = named.filter((note) => !shown.notes.has(note.noteId));
  const files = (gate.unreadable ?? []).filter((path) => !shown.files.has(path));
  const unnamed = Math.max((gate.openCount ?? named.length) - named.length, 0);
  const shownNamed = named.length - notes.length;
  const shownUnnamed =
    gate.noteScope === 'all' ? Math.min(unnamed, shown.notes.size - shownNamed) : 0;
  const openCount = notes.length + unnamed - shownUnnamed;
  if (openCount === 0 && files.length === 0) {
    return undefined;
  }

  if (shownNamed + shownUnnamed === 0 && files.length === (gate.unreadable ?? []).length) {
    return gate;
  }

  const { unreadable: _files, ...rest } = gate;
  const left: RestOfNotesGate = {
    ...rest,
    openCount,
    notes,
    ...(files.length > 0 ? { unreadable: files } : {}),
    restOnly: true,
  };

  return left;
}

/** "Done when" without what Needs you already shows about notes; a group with no gate left goes. */
export function doneWhenBeside(
  done: DoneWhen | undefined,
  shown: NotesInNeedsYou | undefined,
): DoneWhen | undefined {
  if (!done || !shown) {
    return done;
  }

  const groups = done.groups
    .map((group) => ({
      ...group,
      gates: group.gates.flatMap((gate) => {
        const kept =
          isNotesGate(gate) && gate.status === 'unsatisfied' ? restOf(gate, shown) : gate;

        return kept ? [kept] : [];
      }),
    }))
    .filter((group) => group.gates.length > 0);

  return groups.length === 0 && done.then === undefined ? undefined : { ...done, groups };
}

/** The open decision requests that neither Needs you nor a gate of "Done when" names. */
export function decisionsNotShown(
  decisions: readonly OpenDecision[],
  done: DoneWhen | undefined,
  shown: NotesInNeedsYou | undefined,
): readonly OpenDecision[] {
  const inGates = new Set(
    (done?.groups ?? []).flatMap((group) =>
      group.gates.flatMap((gate) =>
        isNotesGate(gate) ? (gate.notes ?? []).map((note) => note.noteId) : [],
      ),
    ),
  );

  return decisions.filter(
    ({ noteId }) => !inGates.has(noteId) && shown?.notes.has(noteId) !== true,
  );
}
