import { useTranslation } from 'react-i18next';
import { Typography } from '@nevo/ui';
import type { CloseRefusalBlocker } from '@nevo/specflow-contracts/specs';
import { SemanticSupportingLine } from '../../../../shared/operational-list';
import { taskStatusSupporting } from '../../read-model/statusPresentation';
import { TextAction } from '../../../../shared/actions';

export const ITEMS_SHOWN = 5;

export type BlockerGroup = 'sessions' | 'workflow' | 'tasks' | 'broken' | 'writes' | 'state';

/** Which group each blocker kind belongs to; the group order is fixed. */
export const GROUP_OF: Record<CloseRefusalBlocker['kind'], BlockerGroup> = {
  'specification-run': 'workflow',
  'draft-tasks': 'tasks',
  'on-hold-tasks': 'tasks',
  'unfinished-tasks': 'tasks',
  'broken-tasks': 'broken',
  'pending-execution-change': 'writes',
  'pending-task-documents': 'writes',
  'operation-in-progress': 'writes',
  'execution-state-unreadable': 'state',
  'session-turn-running': 'sessions',
};

/** Pending writes first: an abandon waits only for those. */
const ORDER: readonly BlockerGroup[] = [
  'writes',
  'state',
  'sessions',
  'workflow',
  'tasks',
  'broken',
];

/** The blocking Tasks of a group. */
export const taskIdsOf = (
  blockers: readonly CloseRefusalBlocker[],
  group: BlockerGroup,
  tasks: ReadonlyMap<string, BlockerTask>,
) => [
  ...new Set(
    blockers
      .filter((blocker) => GROUP_OF[blocker.kind] === group)
      .flatMap((blocker) => blocker.subjectIds)
      .filter((id) => tasks.has(id)),
  ),
];

export interface BlockerTask {
  readonly id: string;
  readonly title: string;
  /** The status label. */
  readonly state: string;
  /** The presented status id, for the status mark (`getTaskStatePresentation`). */
  readonly statusId?: string;
  /** Why an On hold Task is held (the Tasks page row's supporting line). */
  readonly holdReason?: string;
}

/**
 * The blocking Tasks, at most five (then "and N more" where there is a way to all of them): each a
 * link with its key and why it blocks.
 */
export function BlockingTasks({
  ids,
  group,
  tasks,
  onOpenTask,
  onSeeTasks,
}: {
  readonly ids: readonly string[];
  readonly group: BlockerGroup;
  /** The Specification's Tasks by id, to name each one and its state. */
  readonly tasks: ReadonlyMap<string, BlockerTask>;
  readonly onOpenTask: (taskId: string) => void;
  readonly onSeeTasks?: () => void;
}) {
  const { t } = useTranslation();
  const shown = ids.slice(0, ITEMS_SHOWN);
  const more = ids.length - shown.length;

  return (
    <ul className="grid gap-2">
      {shown.map((id) => {
        const task = tasks.get(id);

        return (
          <li key={id} className="grid min-w-0 gap-0.5 text-body-sm" data-task-id={id}>
            {/* As on a Task row: the title, then the id on its own secondary line. */}
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <TextAction className="font-normal" onClick={() => onOpenTask(id)}>
                {task?.title ?? id}
              </TextAction>
            </span>
            {task?.title ? (
              <span
                className="min-w-0 font-mono text-content-muted [overflow-wrap:anywhere]"
                data-task-identity=""
              >
                {id}
              </span>
            ) : null}
            {/* A pending write names what is being saved, not the status of the Task. */}
            {group === 'writes' ? (
              <span className="text-content-muted">{t('workflowExecution.exit.saving')}</span>
            ) : task ? (
              <SemanticSupportingLine line={taskStatusSupporting(task.statusId, task.state)} />
            ) : null}
            {group !== 'writes' && task?.statusId === 'on-hold' && task.holdReason ? (
              <span className="text-content-secondary">{task.holdReason}</span>
            ) : null}
          </li>
        );
      })}
      {more > 0 && onSeeTasks ? (
        <li className="text-body-sm">
          <TextAction onClick={onSeeTasks}>
            {t('workflowExecution.exit.more', { count: more })}
          </TextAction>
        </li>
      ) : null}
    </ul>
  );
}

/**
 * What keeps a Specification from being abandoned, grouped in a fixed order: each group with one
 * explanation and its Tasks (the heading counts them). The Close shows its own as rows
 * (`WorkflowBlockers`).
 */
export function BlockerGroups({
  blockers,
  tasks,
  onOpenTask,
}: {
  readonly blockers: readonly CloseRefusalBlocker[];
  readonly tasks: ReadonlyMap<string, BlockerTask>;
  readonly onOpenTask: (taskId: string) => void;
}) {
  const { t } = useTranslation();
  const groups = ORDER.filter((group) =>
    blockers.some((blocker) => GROUP_OF[blocker.kind] === group),
  );

  return (
    <div className="grid gap-5">
      {groups.map((group) => {
        const title = t(`workflowExecution.exit.group.${group}`);
        const taskIds = taskIdsOf(blockers, group, tasks);

        return (
          <section key={group} className="grid gap-2" aria-label={title}>
            <div className="grid gap-0.5">
              <Typography as="h3" variant="label-sm">
                {/* Only a group that lists its Tasks counts them. */}
                {taskIds.length > 0
                  ? t('workflowExecution.exit.groupHeading', { title, count: taskIds.length })
                  : title}
              </Typography>
              <Typography as="p" variant="body-sm" className="text-content-secondary">
                {t(`workflowExecution.exit.explanation.${group}`)}
              </Typography>
            </div>
            {taskIds.length > 0 ? (
              <BlockingTasks ids={taskIds} group={group} tasks={tasks} onOpenTask={onOpenTask} />
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
