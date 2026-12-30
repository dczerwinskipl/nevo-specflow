import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Alert, Button } from '@nevo/ui';
import type { SpecificationWorkspaceData } from '../../specs/read-model';
import { NewTaskDialog } from '../authoring/NewTaskDialog';
import { taskStepTitlesOf, useSpecificationActions } from '../read-model';
import { emptyTasks } from '../overview/tasksStepLine';
import { usePolling } from '../execution/agent/usePolling';
import { openRequestOf } from '../execution/automation/automationModel';
import { useAutomationControls } from '../execution/automation/useAutomationControls';
import { taskKeys } from '../queries';
import { activeWorkOf } from './activeWorkState';
import { TasksPage } from './TasksPage';
import { useTaskListState } from './useTaskListState';

/** How often the Tasks are read again while automation is on. */
export const TASKS_REFRESH_MS = 10_000;

export interface TasksScreenProps {
  readonly specId: string;
  readonly collection: 'current' | 'archive';
  readonly data: SpecificationWorkspaceData;
  readonly blocking: boolean;
  readonly group?: string;
  readonly fullTaskHref: (taskId: string) => string;
  readonly onOpenTask: (taskId: string) => void;
  readonly onClearFilter: () => void;
  /** Opens a note on the Notes page (the decision request automation's panel names). */
  readonly onOpenNote: (noteId: string) => void;
}

/**
 * The Tasks page of a Specification with its data and New task: the Specification projection
 * decides whether a Task may be created (`specification.createTask`) and with which types (a
 * current Specification).
 */
export function TasksScreen({
  specId,
  collection,
  data,
  blocking,
  group,
  fullTaskHref,
  onOpenTask,
  onClearFilter,
  onOpenNote,
}: TasksScreenProps) {
  const { t } = useTranslation();
  // One filter at a time (the route keeps them apart): blocking, else a group.
  const state = useTaskListState(
    specId,
    blocking ? { blocking: 'specification' } : group ? { group } : {},
  );
  const actions = useSpecificationActions(specId, collection === 'current');
  const [open, setOpen] = useState(false);
  const specification = actions.data?.specification;
  // The same empty line as the Overview's Tasks.
  const empty = emptyTasks(
    t,
    actions.data,
    data.closing !== undefined || data.closedAt !== undefined,
  );

  const request = openRequestOf(data.attentionItems);
  const automation = useAutomationControls({
    specId,
    // While the Specification is being closed, every start would be refused.
    enabled:
      actions.data !== undefined && actions.data.position.kind !== 'terminal' && !data.closing,
    waiting: actions.data?.position.kind === 'waiting',
    step: actions.data?.outline?.current?.title,
    activeWorks: data.activeWorks ?? [],
    request: request && { title: request.title, onOpen: () => onOpenNote(request.noteId) },
    onOpenTask,
  });

  // What automation does is followed by its state; this is for what others do to the Tasks meanwhile.
  const queryClient = useQueryClient();
  usePolling(
    automation.automation?.state === 'on',
    () => queryClient.invalidateQueries({ queryKey: taskKeys.lists(specId) }),
    TASKS_REFRESH_MS,
  );

  const inProgress = data.taskOverview?.rows.find((row) => row.groupId === 'in-progress')?.count;
  const ready = data.taskOverview?.rows.find((row) => row.groupId === 'ready')?.count;

  return (
    <>
      <TasksPage
        state={state}
        blocking={blocking}
        {...(group ? { group } : {})}
        fullTaskHref={fullTaskHref}
        onOpenTask={onOpenTask}
        onClearFilter={onClearFilter}
        specificationTitle={data.title}
        stepTitleOf={taskStepTitlesOf(specification?.taskTypes)}
        workOf={activeWorkOf(data.activeWorks)}
        choiceScope={specId}
        queued={automation.queued}
        {...(automation.open
          ? {
              automation: {
                label: t(`automation.open.${automation.look ?? 'off'}`),
                onOpen: automation.open,
              },
            }
          : {})}
        {...(inProgress !== undefined ? { inProgress } : {})}
        {...(ready !== undefined ? { ready } : {})}
        empty={empty}
        {...(specification?.createTask.kind === 'allowed'
          ? { onNewTask: () => setOpen(true) }
          : {})}
        notice={
          actions.isError ? (
            <Alert
              tone="attention"
              title={t('taskAuthoring.tasks.actionsFailed')}
              actions={
                <Button size="sm" variant="secondary" onClick={() => void actions.refetch()}>
                  {t('common.retry')}
                </Button>
              }
            />
          ) : null
        }
      />
      {automation.panel}
      {specification ? (
        <NewTaskDialog
          specId={specId}
          specTitle={data.title}
          open={open}
          onOpenChange={setOpen}
          taskTypes={specification.taskTypes}
          tasks={data.taskGroups.flatMap((taskGroup) =>
            taskGroup.tasks.map((task) => ({ id: task.id, title: task.title })),
          )}
        />
      ) : null}
    </>
  );
}
