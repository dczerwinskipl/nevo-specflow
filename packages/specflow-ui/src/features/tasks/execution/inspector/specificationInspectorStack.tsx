import { createContext, useContext } from 'react';
import { defineSecondaryStack, type SecondaryData } from '@nevo/ui';
import { translateNow } from '../../../../i18n/message';
import { appI18n } from '../../../../i18n';
import {
  specificationKeys,
  useRefreshFailed,
  useSpecificationWorkspace,
} from '../../../specs/read-model';
import { useSpecificationActions } from '../../read-model';
import { useWorkflowHistory } from '../agent/useWorkflowHistory';
import { taskWorkStatesOf } from '../progress/TaskProgress';
import { useSpecificationWorkflow } from '../specification/SpecificationWorkflow';
import { outlineSteps } from './inspectorModel';
import {
  WorkflowInspectorHeader,
  WorkflowInspectorScreen,
  type WorkflowInspectorData,
  type WorkflowInspectorPages,
  type PushSecondaryStack,
} from './workflowInspectorScreen';

/**
 * How the Specification's inspector opens its execution history (the Specification's Activity
 * history, a Secondary stack its workspace owns): provided by that workspace.
 */
export const SpecificationInspectorHistory = createContext<
  ((push: PushSecondaryStack) => void) | undefined
>(undefined);

/**
 * The Specification's inspector data: its projection (the steps from `outline.steps`), its
 * `/workflow/history`, its Tasks' progress as NOW counts it, and whether the Overview is stale (the projection's or the workspace's reads
 * kept failing, F6), the same reads the Overview's NOW already makes.
 */
function useSpecificationInspectorData({
  specId,
}: {
  specId: string;
}): SecondaryData<WorkflowInspectorData> {
  const actions = useSpecificationActions(specId);
  const history = useWorkflowHistory({ specId });
  const workflow = useSpecificationWorkflow();
  const workspace = useSpecificationWorkspace(specId);
  const openHistory = useContext(SpecificationInspectorHistory);
  const workspaceStale = useRefreshFailed({
    queryKey: specificationKeys.detail(specId),
    isError: workspace.isError,
    hasData: workspace.data !== undefined,
    dataUpdatedAt: workspace.dataUpdatedAt,
    errorUpdateCount: workspace.errorUpdateCount,
  });
  const projection = actions.data;
  // The Overview's Task progress from the same workspace read (no read of its own), counted as NOW
  // counts it: the wait step then reads the same "1 of 6 tasks done" and bar.
  const tasks = workspace.data;
  const taskWork = tasks?.taskProgress
    ? {
        progress: tasks.taskProgress,
        ...taskWorkStatesOf(
          tasks.activeWorks ?? [],
          // The Runtime's "In progress" group (default id `in-progress`), as the Overview reads it.
          tasks.taskOverview?.rows.find((row) => row.groupId === 'in-progress')?.count,
        ),
      }
    : undefined;
  if (!projection) {
    return actions.isError
      ? {
          status: 'error',
          message: appI18n.t('workflowExecution.inspector.unavailable'),
          retry: () => void actions.refetch(),
        }
      : { status: 'loading' };
  }

  return {
    status: 'ready',
    data: {
      subject: { specId },
      projection,
      steps: projection.outline ? outlineSteps(projection.outline) : undefined,
      history: history.data,
      historyFailed: history.isError,
      stale: workspaceStale || (workflow?.readStale ?? false),
      ...(taskWork ? { taskWork } : {}),
      ...(openHistory ? { openHistory } : {}),
    },
  };
}

/** The Specification's Workflow inspector (NOW's "Workflow", Details' workflow line). */
export const specificationInspectorStack = defineSecondaryStack<
  { specId: string },
  WorkflowInspectorData,
  WorkflowInspectorPages
>({
  id: 'specification-workflow-inspector',
  initial: 'inspector',
  useData: useSpecificationInspectorData,
  screens: {
    inspector: {
      get title() {
        return translateNow('workflowExecution.inspector.title');
      },
      header: WorkflowInspectorHeader,
      component: WorkflowInspectorScreen,
    },
  },
});
