import { useState } from 'react';
import {
  AGENT_NOTE_BATCH_MAX,
  type AgentNoteEntry,
  type CommitInfo,
} from '@nevo/specflow-contracts/documents';
import type { PostAction } from '../../tasks/execution/commitResult';
import { groupToggled, isSelectable, selectionOf, toggled } from './noteSelection';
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
 * Ticking several listed notes and changing them at once; only notes still listed count. After a
 * change the refused notes stay ticked with their reason, and with none refused nothing is ticked.
 */
export function useNoteSelection(specId: string, listed: readonly AgentNoteEntry[]) {
  const [ticked, setTicked] = useState(NOTHING);
  // The notes as they were when the dialog opened: their revisions are what the owner saw, and a
  // repeated request stays the same one.
  const [dialog, setDialog] = useState<{
    kind: NotesDialogKind;
    notes: readonly AgentNoteEntry[];
    leftOut: number;
  }>();
  const [outcome, setOutcome] = useState<BatchOutcome>();
  const batch = useNotesBatch(specId);
  const selection = selectionOf(listed, ticked);
  // What the last change left to say goes once the owner starts over.
  const tick = (next: ReadonlySet<string>) => {
    if (ticked.size === 0 || next.size === 0) {
      setOutcome(undefined);
    }

    setTicked(next);
  };

  return {
    ticked,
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
    clear: () => tick(NOTHING),
    toggle: (noteId: string) => tick(toggled(listed, ticked, noteId)),
    toggleGroup: (group: readonly AgentNoteEntry[]) => tick(groupToggled(listed, ticked, group)),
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
            setTicked(refusals.size > 0 ? new Set(refusals.keys()) : NOTHING);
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
