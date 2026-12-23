import { useState } from 'react';
import {
  AGENT_NOTE_BATCH_MAX,
  type AgentNoteEntry,
  type CommitInfo,
} from '@nevo/specflow-contracts/documents';
import type { PostAction } from '../../tasks/execution/commitResult';
import { allSelectable, isSelectable, selectionOf, toggled } from './noteSelection';
import type { NotesDialogKind } from './NotesDialog';
import { useNotesBatch, type NotesBatchChange } from './useNotesBatch';

interface BatchOutcome {
  readonly postActions: readonly PostAction[];
  readonly operationCommit?: { readonly operationId: string; readonly commit: CommitInfo };
  /** The notes the change left out, with the refusal's code. */
  readonly refusals: ReadonlyMap<string, string>;
  readonly total: number;
}

const NOTHING: ReadonlySet<string> = new Set();
const NO_REFUSALS: ReadonlyMap<string, string> = new Map();

/**
 * Selecting several listed notes and changing them at once. Starting ticks every note of the list;
 * only notes still listed count. After a change the refused notes stay ticked with their reason, and
 * with none refused the selection ends.
 */
export function useNoteSelection(specId: string, listed: readonly AgentNoteEntry[]) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>();
  // The notes as they were when the dialog opened: their revisions are what the owner saw, and a
  // repeated request stays the same one.
  const [dialog, setDialog] = useState<{
    kind: NotesDialogKind;
    notes: readonly AgentNoteEntry[];
    leftOut: number;
  }>();
  const [outcome, setOutcome] = useState<BatchOutcome>();
  const batch = useNotesBatch(specId);
  const selection = selectionOf(listed, ticked ?? NOTHING);

  return {
    active: ticked !== undefined,
    ticked: ticked ?? NOTHING,
    selection,
    /** As many listed notes are ticked as one change takes; the bar says so. */
    atLimit: selection.notes.length + selection.leftOut >= AGENT_NOTE_BATCH_MAX,
    /** How many listed notes can be ticked. */
    total: listed.filter(isSelectable).length,
    dialog,
    outcome,
    refusals: outcome?.refusals ?? NO_REFUSALS,
    pending: batch.isPending,
    error: batch.error,
    start: () => {
      setOutcome(undefined);
      setTicked(allSelectable(listed));
    },
    end: () => {
      setOutcome(undefined);
      setTicked(undefined);
    },
    selectAll: () => setTicked(allSelectable(listed)),
    clear: () => setTicked(NOTHING),
    toggle: (noteId: string) => setTicked((current) => toggled(listed, current ?? NOTHING, noteId)),
    openDialog: (kind: NotesDialogKind) => {
      batch.reset();
      setOutcome(undefined);
      setDialog({ kind, notes: selection.notes, leftOut: selection.leftOut });
    },
    closeDialog: () => setDialog(undefined),
    submit: (change: NotesBatchChange) =>
      batch.mutate(
        {
          notes: (dialog?.notes ?? []).map(({ note, state }) => ({
            noteId: note.id,
            revision: state.revision,
          })),
          change,
        },
        {
          onSuccess: (result) => {
            const refusals = new Map(
              result.notes.flatMap((item): [string, string][] =>
                item.kind === 'refused' ? [[item.noteId, item.code]] : [],
              ),
            );
            setDialog(undefined);
            setTicked(refusals.size > 0 ? new Set(refusals.keys()) : undefined);
            setOutcome({
              postActions: result.postActions ?? [],
              ...(result.commit
                ? { operationCommit: { operationId: result.operationId, commit: result.commit } }
                : {}),
              refusals,
              total: result.notes.length,
            });
          },
        },
      ),
  };
}

export type NoteSelectionState = ReturnType<typeof useNoteSelection>;
