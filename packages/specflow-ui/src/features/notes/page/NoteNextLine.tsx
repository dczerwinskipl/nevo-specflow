import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from '@tanstack/react-router';
import { Icon } from '@nevo/ui';
import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import { useApplicationCollection } from '../../../app/navigation/ApplicationLocation';
import { productIcons } from '../../../shared/product-icons';
import type { InterruptedResolution } from '../read-model';
import { interruptedStatus } from './interruptedMark';
import { closingEvent, closingTask, noteNext } from './noteEntries';
import type { NoteText } from './useNoteText';

/** How many Tasks of a plan a row names; the details name every one. */
const ROW_TASKS = 2;

/** A Task's name as a link, with the Task mark. The mark never stands alone at the end of a line. */
export function NoteTaskLink({
  specId,
  taskId,
  title,
  onRow = false,
}: {
  readonly specId: string;
  readonly taskId: string;
  readonly title: string;
  /** In a row: above the row's own hit area, in the calm colour of the line. */
  readonly onRow?: boolean;
}) {
  const collection = useApplicationCollection();
  const [first, ...rest] = title.split(' ');

  return (
    <Link
      to="/specs/$specId/tasks/$taskId"
      params={{ specId, taskId }}
      search={{ collection }}
      className={
        onRow
          ? 'pointer-events-auto relative z-10 underline decoration-content-muted underline-offset-2 hover:text-content-link'
          : 'text-content-link underline-offset-2 [overflow-wrap:anywhere] hover:underline'
      }
    >
      <span className="whitespace-nowrap">
        <Icon
          name={productIcons.task.item}
          size="sm"
          className="mr-1 inline-block align-text-bottom"
        />
        {first}
      </span>{' '}
      {rest.join(' ')}
    </Link>
  );
}

/**
 * The row's one line: what happens next with the note, or what closed it, with a link to the real
 * Task. In the attention tone only when it waits for the owner's decision.
 */
export function NoteNextLine({
  entry,
  text,
  specId,
  specEnded,
  interrupted,
  ownTaskId,
}: {
  readonly entry: AgentNoteEntry;
  readonly text: NoteText;
  readonly specId: string;
  readonly specEnded: boolean;
  readonly interrupted?: InterruptedResolution;
  /** The Task whose screen shows the row: named "this Task", without a link. */
  readonly ownTaskId?: string;
}): ReactNode {
  const { t } = useTranslation();
  const { state } = entry;
  const taskName = (taskId: string, stored?: string) =>
    taskId === ownTaskId ? (
      t('agentNotes.next.thisTask')
    ) : (
      <NoteTaskLink specId={specId} taskId={taskId} title={text.taskName(taskId, stored)} onRow />
    );
  // The Task the reason names; without one (never written so) the reason stands alone.
  const left = state.declined ?? state.reopened ?? state.fallback;
  const clipped = (value: string) => <span className="line-clamp-2">{value}</span>;
  const next = noteNext(entry, specEnded);
  switch (next) {
    case 'decide':
    case 'came-back':
    case 'new': {
      const reason = state.attention?.reason;
      if (!reason) {
        return null;
      }

      if (left && (reason === 'task-declined' || reason === 'task-finished')) {
        const own = left.taskId === ownTaskId ? 'ThisTask' : '';

        // Longer than the other lines: the Task's name must not push out what happened.
        return (
          <span className="line-clamp-4">
            {own ? null : <>{taskName(left.taskId, left.taskTitle)} </>}
            {t(`agentNotes.next.${reason === 'task-declined' ? 'declined' : 'unsaid'}${own}`, {
              reason: state.declined?.reason ?? '',
            })}
          </span>
        );
      }

      return (
        <span className={next === 'decide' ? 'font-medium text-status-attention' : undefined}>
          {t(`agentNotes.next.attention.${reason}`)}
        </span>
      );
    }

    case 'working':
    case 'waiting': {
      const tasks = state.plan?.tasks ?? [];
      const more = tasks.length - ROW_TASKS;

      return (
        <span className="grid gap-0.5">
          {interrupted ? (
            <span className="text-status-attention">
              {interruptedStatus(t, text.status(entry, specEnded), interrupted)}
            </span>
          ) : null}
          {tasks.slice(0, ROW_TASKS).map((task) => {
            const working = task.inWork && !task.handled;
            // Why nobody starts on it, when the Task itself waits for the owner.
            const held =
              !task.handled && (task.progress === 'draft' || task.progress === 'on-hold')
                ? ` · ${t(`agentNotes.next.progress.${task.progress}`)}`
                : null;

            return (
              <span key={task.taskId}>
                {task.taskId === ownTaskId ? (
                  t(
                    working
                      ? 'agentNotes.next.inWorkOfThisTask'
                      : 'agentNotes.next.givenToThisTask',
                  )
                ) : (
                  <>
                    {t(working ? 'agentNotes.next.inWorkOf' : 'agentNotes.next.givenTo')}{' '}
                    {taskName(task.taskId, task.taskTitle)}
                  </>
                )}
                {working
                  ? null
                  : ` · ${t(`agentNotes.next.part.${task.handled ? 'handled' : 'not-started'}`)}`}
                {held}
              </span>
            );
          })}
          {more > 0 ? <span>{t('agentNotes.next.moreTasks', { count: more })}</span> : null}
        </span>
      );
    }

    case 'executing':
    case 'left-open':
      return t(`agentNotes.next.${next}`);
    case 'postponed':
    case 'outside':
      return clipped(
        next === 'outside'
          ? (state.postponed?.reason ?? t('agentNotes.status.outside'))
          : state.postponed?.reason
            ? t('agentNotes.next.postponedReason', { reason: state.postponed.reason })
            : t('agentNotes.status.postponed'),
      );
    case 'done':
    case 'rejected': {
      if (interrupted) {
        return (
          <span className="text-status-attention">
            {interruptedStatus(t, text.status(entry, specEnded), interrupted)}
          </span>
        );
      }

      const closing = closingEvent(entry);
      if (closing?.change.kind === 'reject') {
        return clipped(t('agentNotes.next.rejectedReason', { reason: closing.change.reason }));
      }

      const task = closing && closingTask(closing);

      return closing ? (
        <span>
          {t('agentNotes.next.closedBy')}{' '}
          {task ? taskName(task.taskId, task.taskTitle) : text.author(closing.author)}
        </span>
      ) : (
        text.status(entry, specEnded)
      );
    }
  }
}
