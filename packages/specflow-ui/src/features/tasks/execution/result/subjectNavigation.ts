import type { TFunction } from 'i18next';
import { useNavigate } from '@tanstack/react-router';
import { useSpecificationActions } from '../../read-model';
import { useTaskActions } from '../../authoring/useTaskAuthoring';
import { SPECIFICATION_NOW_HEADING } from '../specification/SpecificationWorkflow';
import { TASK_NOW_HEADING } from '../TaskNow';

/**
 * The workflow projection of a subject: its Task's, else its Specification's. It is read again
 * whenever the owner comes back to the tab (`always`), so what another tab or Session did shows
 * without polling.
 */
export function useSubjectProjection(specId: string, taskId: string | undefined, enabled: boolean) {
  const specification = useSpecificationActions(specId, enabled && taskId === undefined, 'always');
  const task = useTaskActions(specId, taskId ?? '', enabled && taskId !== undefined, 'always');

  return taskId === undefined ? specification : task;
}

/**
 * The way to the subject's Now block, named by what it opens ("Open the Task", "Open the
 * Specification").
 */
export function openSubjectLabel(t: TFunction, taskId: string | undefined): string {
  return taskId === undefined
    ? t('workflowExecution.sessionNotice.next.openSpecification')
    : t('workflowExecution.sessionNotice.next.openTask');
}

/**
 * Leads to the subject's Now block, where the step's reasons, actions and decisions are (Confirm and
 * Reject included): on the Task, or on the Specification's Overview.
 */
export function useShowStep(
  specId: string,
  taskId: string | undefined,
  collection: 'current' | 'archive',
) {
  const navigate = useNavigate();

  return () =>
    void (taskId === undefined
      ? navigate({
          to: '/specs/$specId',
          params: { specId },
          search: { collection },
          hash: SPECIFICATION_NOW_HEADING,
        })
      : navigate({
          to: '/specs/$specId/tasks/$taskId',
          params: { specId, taskId },
          search: { collection },
          hash: TASK_NOW_HEADING,
        }));
}

/** The Specification's Tasks page, where Confirm's drafts and decisions are (Now's "See tasks"). */
export function useOpenTasks(specId: string, collection: 'current' | 'archive') {
  const navigate = useNavigate();

  return () =>
    void navigate({ to: '/specs/$specId/tasks', params: { specId }, search: { collection } });
}
