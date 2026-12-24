import { useTranslation } from 'react-i18next';
import { InlineNote } from '@nevo/ui';
import { CommitResultNote } from '../../tasks/execution/CommitResultNote';
import type { NoteDialogTask } from '../actions/NoteActionDialog';
import type { CheckoutBusy } from '../decisions/decisionRequests';
import { NotesDialog } from './NotesDialog';
import { SelectionBar } from './SelectionBar';
import type { NoteSelectionState } from './useNoteSelection';

/**
 * Under the list: what the last change of several notes left to say (nothing when it took them all
 * and its commit), and what can be done with the ticked ones, with its dialog.
 */
export function SelectionPanel({
  state,
  tasks,
  holdsCompletion = false,
  busy,
}: {
  readonly state: NoteSelectionState;
  readonly tasks: readonly NoteDialogTask[];
  readonly holdsCompletion?: boolean;
  readonly busy?: CheckoutBusy;
}) {
  const { t } = useTranslation();
  const { outcome, selection, dialog } = state;

  return (
    <>
      {outcome ? (
        <div className="grid shrink-0 gap-2 px-4 pt-2 pb-3 empty:hidden">
          {outcome.refusals.size > 0 ? (
            <InlineNote tone="attention" role="status">
              {t('agentNotes.batch.refused.summary', {
                count: outcome.refusals.size,
                total: outcome.total,
              })}
            </InlineNote>
          ) : null}
          <CommitResultNote
            postActions={outcome.postActions}
            done={t('agentNotes.batch.done')}
            operationCommit={outcome.operationCommit}
          />
        </div>
      ) : null}
      {selection.notes.length + selection.leftOut > 0 ? (
        <SelectionBar
          selection={selection}
          total={state.total}
          {...(busy ? { busy } : {})}
          onSelectAll={state.selectAll}
          onClear={state.clear}
          onEnd={state.end}
          onAction={state.openDialog}
        />
      ) : null}
      <NotesDialog
        kind={dialog?.kind ?? null}
        notes={dialog?.notes ?? []}
        leftOut={dialog?.leftOut ?? 0}
        tasks={tasks}
        holdsCompletion={holdsCompletion}
        pending={state.pending}
        error={state.error}
        onSubmit={state.submit}
        onOpenChange={(open) => {
          if (!open) {
            state.closeDialog();
          }
        }}
      />
    </>
  );
}
