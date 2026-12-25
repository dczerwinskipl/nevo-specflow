import type { ActiveWork } from '@nevo/specflow-contracts/specs/workspace';
import type { NotesGateStatus, OpenDecision } from '@nevo/specflow-contracts/workflow';
import { isNotesGate, type RestOfNotesGate } from '../../../documents';
import type { DoneWhen } from '../presentation';
import { needsYouAttention, type AttentionEntry } from './AttentionWorkRow';

/** What the block's Needs you rows already show about notes: ids, and the paths of broken files. */
export interface NotesInNeedsYou {
  /** The open notes that hold the completion (`notes-open`), every one of them. */
  readonly openNotes: ReadonlySet<string>;
  /** Decision requests, which a `notes` gate never counts. */
  readonly decisions: ReadonlySet<string>;
  readonly files: ReadonlySet<string>;
}

export function notesInNeedsYou(
  attention: readonly AttentionEntry[],
  activeWorks: readonly ActiveWork[],
  /** Decided requests with a row of their own. */
  decided: readonly string[] = [],
): NotesInNeedsYou {
  const items = needsYouAttention(attention, activeWorks).map(({ item }) => item);

  const idsOf = (open: boolean) =>
    new Set(
      items
        .filter((item) => (item.code === 'notes-open') === open)
        .flatMap((item) => (item.notes ?? []).map((note) => note.noteId)),
    );

  return {
    openNotes: idsOf(true),
    decisions: new Set([...idsOf(false), ...decided]),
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
  const notes = named.filter((note) => !shown.openNotes.has(note.noteId));
  const files = (gate.unreadable ?? []).filter((path) => !shown.files.has(path));
  const unnamed = Math.max((gate.openCount ?? named.length) - named.length, 0);
  const shownNamed = named.length - notes.length;
  const shownUnnamed =
    gate.noteScope === 'all' ? Math.min(unnamed, shown.openNotes.size - shownNamed) : 0;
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

/** The open decision requests that Needs you does not name. */
export const decisionsNotShown = (
  decisions: readonly OpenDecision[],
  shown: NotesInNeedsYou | undefined,
): readonly OpenDecision[] =>
  decisions.filter(({ noteId }) => shown?.decisions.has(noteId) !== true);
