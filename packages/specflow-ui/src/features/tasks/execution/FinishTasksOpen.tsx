import { useTranslation } from 'react-i18next';
import { InlineNote } from '@nevo/ui';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import type { TFunction } from 'i18next';
import { openTasksText, transitionLabel } from './presentation';

type FinishTransition = NonNullable<
  WorkflowActionProjection['actions']['finish']
>['transitions'][number];

/**
 * The finish dialog can take a `tasks-open` or `tasks-undecided` result itself: the Engine says the
 * finish's own input closes every open Task, or decides every undecided one (`resolvableByFinish`),
 * and each of them is a draft of this step that the dialog leaves out when it is unticked. The other
 * Tasks are decided in Tasks; the dialog sends no decisions.
 */
export function closableInFinishDialog(transition: FinishTransition): boolean {
  if (transition.unavailable === 'tasks-undecided') {
    return (
      transition.resolvableByFinish === true &&
      (transition.undecidedTasks ?? []).every((task) => task.settledBy.includes('leave-out'))
    );
  }

  return (
    transition.unavailable === 'tasks-open' &&
    transition.resolvableByFinish === true &&
    (transition.closableTasks ?? []).every((task) => task.by === 'left-out')
  );
}

/** What the Now block says of a result that waits for open or undecided Tasks. */
export function tasksWaitText(t: TFunction, transition: FinishTransition): string {
  const waiting = transition.openTasks ?? transition.undecidedTasks ?? [];
  const undecided = transition.unavailable === 'tasks-undecided';
  const result = transitionLabel(transition);
  if (closableInFinishDialog(transition)) {
    return t(`workflowExecution.now.${undecided ? 'tasksUndecidedDrafts' : 'tasksOpenDrafts'}`, {
      result,
      tasks: waiting.map((task) => task.taskId).join(', '),
    });
  }

  return t(`workflowExecution.now.${undecided ? 'tasksUndecided' : 'tasksOpen'}`, {
    result,
    tasks: openTasksText(t, waiting),
  });
}

/** The open or undecided Tasks still so after the dialog's own choices (its unticked drafts are cancelled). */
export function stillOpenAfterFinish(
  transition: FinishTransition,
  droppedDrafts: readonly string[],
) {
  return (transition.openTasks ?? transition.undecidedTasks ?? []).filter(
    (task) => !droppedDrafts.includes(task.taskId),
  );
}

/**
 * Why a result that completes the Specification waits for open Tasks, in the finish dialog: when
 * the finish can close them, which Tasks are still open after the unticked drafts and how to close
 * them (untick them here, or cancel them in Tasks); otherwise which Tasks are open.
 */
export function FinishTasksOpenNote({
  transition,
  droppedDrafts,
}: {
  readonly transition: FinishTransition;
  readonly droppedDrafts: readonly string[];
}) {
  const { t } = useTranslation();
  if (transition.resolvableByFinish !== true) {
    const pending = transition.documentChangePending ?? [];

    return (
      <InlineNote tone="attention" data-finish-tasks-open="">
        {[
          t('workflowExecution.finish.tasksOpen', {
            tasks: openTasksText(t, transition.openTasks ?? []),
          }),
          ...(pending.length > 0
            ? [t('workflowExecution.finish.tasksDocumentPending', { tasks: pending.join(', ') })]
            : []),
        ].join(' ')}
      </InlineNote>
    );
  }

  const open = stillOpenAfterFinish(transition, droppedDrafts);
  if (open.length === 0) {
    return (
      <InlineNote tone="info" data-finish-tasks-open="resolved">
        {t('workflowExecution.finish.tasksClosedByFinish')}
      </InlineNote>
    );
  }

  const leftOut = new Set(
    (transition.closableTasks ?? [])
      .filter((task) => task.by === 'left-out')
      .map((task) => task.taskId),
  );
  const untick = open.filter((task) => leftOut.has(task.taskId));
  const cancel = open.filter((task) => !leftOut.has(task.taskId));

  return (
    <InlineNote tone="attention" data-finish-tasks-open="resolvable">
      {[
        t('workflowExecution.finish.tasksStillOpen', { tasks: openTasksText(t, open) }),
        ...(untick.length > 0
          ? [
              t('workflowExecution.finish.untickToClose', {
                tasks: untick.map((task) => task.taskId).join(', '),
              }),
            ]
          : []),
        ...(cancel.length > 0
          ? [
              t('workflowExecution.finish.cancelToClose', {
                tasks: cancel.map((task) => task.taskId).join(', '),
              }),
            ]
          : []),
      ].join(' ')}
    </InlineNote>
  );
}

/**
 * Why a result that enters a wait step waits for undecided Tasks, in the finish dialog: which Tasks
 * are undecided after the unticked drafts, and which of them this finish can still leave out.
 */
export function FinishTasksUndecidedNote({
  transition,
  droppedDrafts,
}: {
  readonly transition: FinishTransition;
  readonly droppedDrafts: readonly string[];
}) {
  const { t } = useTranslation();
  const undecided = (transition.undecidedTasks ?? []).filter(
    (task) => !droppedDrafts.includes(task.taskId),
  );
  if (undecided.length === 0) {
    return (
      <InlineNote tone="info" data-finish-tasks-undecided="resolved">
        {t('workflowExecution.finish.tasksDecidedByFinish')}
      </InlineNote>
    );
  }

  const untick = undecided.filter((task) => task.settledBy.includes('leave-out'));
  const pending = transition.documentChangePending ?? [];

  return (
    <InlineNote tone="attention" data-finish-tasks-undecided="">
      {[
        t('workflowExecution.finish.tasksUndecided', { tasks: openTasksText(t, undecided) }),
        ...(untick.length > 0
          ? [
              t('workflowExecution.finish.untickToClose', {
                tasks: untick.map((task) => task.taskId).join(', '),
              }),
            ]
          : []),
        ...(pending.length > 0
          ? [t('workflowExecution.finish.tasksDecideAfterSave', { tasks: pending.join(', ') })]
          : []),
      ].join(' ')}
    </InlineNote>
  );
}
