import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { InlineNote } from '@nevo/ui';
import type { CloseRefusalBlocker } from '@nevo/specflow-contracts/specs';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import {
  BlockingTasks,
  GROUP_OF,
  taskIdsOf,
  type BlockerGroup,
  type BlockerTask,
} from '../BlockerGroups';
import { Row, Rows } from './Row';

/** Where the Specification's workflow stands: its current step, and whether it waits for Tasks. */
export interface WorkflowAt {
  readonly stepTitle?: string;
  readonly waiting: boolean;
}

export function workflowAtOf(position: WorkflowActionProjection['position']): WorkflowAt {
  switch (position.kind) {
    case 'waiting':
      return { stepTitle: position.step.title, waiting: true };
    case 'active':
      return { stepTitle: position.step.title, waiting: false };
    case 'ready':
      return { stepTitle: position.next.step.title, waiting: false };
    default:
      return { waiting: false };
  }
}

export interface WorkflowReason {
  readonly group: BlockerGroup;
  readonly name: string;
  readonly taskIds: readonly string[];
}

/**
 * Why a Specification cannot close, a short name each, in a fixed order. The workflow waits for Tasks
 * only on its wait step, and then those Tasks are the reason; on any other step it is still at that
 * step and the unfinished Tasks are a reason of their own.
 */
export function closeReasons(
  t: TFunction,
  blockers: readonly CloseRefusalBlocker[],
  tasks: ReadonlyMap<string, BlockerTask>,
  at: WorkflowAt = { waiting: false },
): readonly WorkflowReason[] {
  const has = (group: BlockerGroup) => blockers.some((blocker) => GROUP_OF[blocker.kind] === group);
  const reasons: WorkflowReason[] = [];
  const add = (group: BlockerGroup, name: string, taskIds: readonly string[] = []) =>
    reasons.push({ group, name, taskIds });

  if (has('sessions')) {
    // An agent works in the worktree Close would remove (subjects are Session ids).
    const sessions = blockers
      .filter((blocker) => GROUP_OF[blocker.kind] === 'sessions')
      .reduce((count, blocker) => count + blocker.subjectIds.length, 0);
    add('sessions', t('workflowExecution.close.reason.sessions', { count: sessions }));
  }

  const unfinished = taskIdsOf(blockers, 'tasks', tasks);
  const waits = has('workflow') && at.waiting && unfinished.length > 0;
  if (has('workflow') && !waits) {
    add(
      'workflow',
      at.stepTitle !== undefined
        ? t('workflowExecution.close.reason.atStep', { step: at.stepTitle })
        : t('workflowExecution.close.reason.workflow'),
    );
  }

  if (unfinished.length > 0) {
    add(
      'tasks',
      waits
        ? t('workflowExecution.close.reason.waiting', { count: unfinished.length })
        : t('workflowExecution.close.reason.unfinished', { count: unfinished.length }),
      unfinished,
    );
  }

  if (has('broken')) {
    const broken = taskIdsOf(blockers, 'broken', tasks);
    add('broken', t('workflowExecution.close.reason.broken', { count: broken.length }), broken);
  }

  if (has('writes')) {
    const saving = taskIdsOf(blockers, 'writes', tasks);
    add(
      'writes',
      saving.length > 0
        ? t('workflowExecution.close.reason.saving', { count: saving.length })
        : t('workflowExecution.close.reason.change'),
      saving,
    );
  }

  if (has('state')) {
    add('state', t('workflowExecution.close.reason.state'));
  }

  return reasons;
}

/** What in the workflow keeps a Specification from closing: a row per reason, its Tasks behind it. */
export function WorkflowBlockers({
  blockers,
  tasks,
  workflowAt,
  onOpenTask,
  onSeeWorkflow,
  onSeeTasks,
  onAbandonInstead,
}: {
  readonly blockers: readonly CloseRefusalBlocker[];
  readonly tasks: ReadonlyMap<string, BlockerTask>;
  readonly workflowAt?: WorkflowAt | undefined;
  readonly onOpenTask: (taskId: string) => void;
  readonly onSeeWorkflow: () => void;
  readonly onSeeTasks: () => void;
  /** Abandoning needs a Close too, which meets the same repository checks: only offered here. */
  readonly onAbandonInstead?: (() => void) | undefined;
}) {
  const { t } = useTranslation();

  return (
    <div className="grid min-w-0 gap-4">
      <InlineNote tone="attention" title={t('workflowExecution.close.cannotClose')} />
      <Rows>
        {closeReasons(t, blockers, tasks, workflowAt).map(({ group, name, taskIds }) =>
          group === 'workflow' ? (
            <Row
              key={group}
              name={name}
              action={{ label: t('workflowExecution.exit.seeWorkflow'), onSelect: onSeeWorkflow }}
            />
          ) : (
            <Row
              key={group}
              name={name}
              show={
                taskIds.length > 0
                  ? t('workflowExecution.close.show')
                  : t('workflowExecution.close.whatToDo')
              }
              action={
                group === 'tasks' || group === 'broken'
                  ? { label: t('workflowExecution.exit.goToTasks'), onSelect: onSeeTasks }
                  : undefined
              }
            >
              <p>{t(`workflowExecution.exit.explanation.${group}`)}</p>
              {taskIds.length > 0 ? (
                <BlockingTasks
                  ids={taskIds}
                  group={group}
                  tasks={tasks}
                  onOpenTask={onOpenTask}
                  onSeeTasks={onSeeTasks}
                />
              ) : null}
            </Row>
          ),
        )}
        {onAbandonInstead ? (
          <Row
            name={t('workflowExecution.close.abandonPrompt')}
            action={{
              label: t('workflowExecution.close.abandonInstead'),
              onSelect: onAbandonInstead,
            }}
          />
        ) : null}
      </Rows>
    </div>
  );
}
