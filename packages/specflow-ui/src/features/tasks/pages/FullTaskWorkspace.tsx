import { translateNow } from '../../../i18n/message';
import { createContext, useContext } from 'react';
import {
  AppContent,
  AppWorkspaceBody,
  AppWorkspaceProvider,
  defineSecondaryStack,
  useSecondaryNavigation,
  useSecondaryStack,
  type SecondaryData,
  type AppWorkspaceBack,
  type SecondaryScreenProps,
} from '@nevo/ui';
import { useSecondarySplit } from '../../../app/navigation/useSecondarySplit';
import { WorkspaceRouteLeaveGuard } from '../../../app/navigation/WorkspaceRouteLeaveGuard';
import type { FullTaskData } from '../read-model/model';
import {
  TaskHistoryResourceInspection,
  type TaskHistoryResourceParams,
} from '../detail/history/TaskHistoryResourceInspection';
import { TaskHistory } from '../detail/history/TaskHistory';
import { TaskHistoryHeader, TaskResourceHeader } from '../detail/history/TaskReferenceInspection';
import { taskDocumentStack } from '../../documents';
import { changesStack } from '../../git';
import { ProjectTaskWorkspace } from './ProjectTaskWorkspace';
import { TaskViewStateProvider } from '../detail/TaskViewState';
import { feedbackStack } from '../execution/feedback/feedbackStack';
import { resultPreviewStack } from '../execution/result/ResultPreview';
import { findingsStack } from '../execution/findings/findingsStack';
import { useTaskActions } from '../authoring/useTaskAuthoring';
import { taskAuthoringKeys } from '../authoring/queries';
import { useWorkflowHistory } from '../execution/agent/useWorkflowHistory';
import { definitionSteps } from '../execution/inspector/inspectorModel';
import {
  WorkflowInspectorHeader,
  WorkflowInspectorScreen,
  type WorkflowInspectorData,
  type WorkflowInspectorPages,
} from '../execution/inspector/workflowInspectorScreen';
import { useRefreshFailed } from '../../specs/read-model';
import { appI18n } from '../../../i18n';
import type { LocationParent } from '../../../app/navigation/ApplicationLocation';

interface TaskContextData {
  task: FullTaskData;
  specId: string;
  /** The Task read kept failing while the last one is shown. */
  stale?: boolean;
  historyResource?: TaskHistoryResourceParams;
}
interface RootParams {
  taskId: string;
  historyResource?: TaskHistoryResourceParams;
}
const Context = createContext<TaskContextData | null>(null);
interface Pages {
  history: Record<never, never>;
  historyResource: TaskHistoryResourceParams;
}
function useTaskContext(params: RootParams): SecondaryData<TaskContextData> {
  const data = useContext(Context);

  return data
    ? {
        status: 'ready',
        data: { ...data, historyResource: params.historyResource },
      }
    : { status: 'loading' };
}

function HistoryResourceScreen({
  data,
  params,
}: SecondaryScreenProps<TaskContextData, TaskHistoryResourceParams>) {
  return (
    <AppContent className="w-content-standard max-w-full">
      <AppWorkspaceBody padding="none" scroll="area">
        <div className="p-4">
          <TaskHistoryResourceInspection
            specId={data.specId}
            taskId={data.task.id}
            snapshot={data.task.snapshot}
            params={data.historyResource ?? params}
          />
        </div>
      </AppWorkspaceBody>
    </AppContent>
  );
}

function HistoryScreen({ data }: SecondaryScreenProps<TaskContextData, Record<never, never>>) {
  const nav = useSecondaryStack<Pages>();
  const navigation = useSecondaryNavigation();
  // The agent's paths are checkout-relative; the Task's documents are its folder's.
  const openDocument = (path: string) => {
    const document = data.task.resource.documents.find((item) => path.endsWith(`/${item.path}`));
    if (document) {
      void navigation.openTab(taskDocumentStack, {
        documentId: document.id,
        name: document.path.split('/').at(-1) ?? document.id,
      });
    }

    return document !== undefined;
  };

  return (
    <AppContent className="w-content-standard max-w-full">
      {/* The history restores its own position (`restoreScrollPosition`). */}
      <AppWorkspaceBody padding="none" scroll="area" scrollMemoryId={false}>
        <TaskHistory
          specId={data.specId}
          taskId={data.task.id}
          snapshot={data.task.snapshot}
          onOpenDocument={openDocument}
          // A feedback opened from the history is pushed: Back returns to the history.
          onOpenFeedback={(ref) =>
            void nav.navTo(feedbackStack, { specId: data.specId, taskId: data.task.id, ref })
          }
          onOpenResource={(params) => {
            void nav.navTo('historyResource', params);
          }}
          // A commit's changes are pushed too, opened wide: Back returns to the history.
          onViewChanges={(target) => void nav.navTo(changesStack, target)}
        />
      </AppWorkspaceBody>
    </AppContent>
  );
}

/** The Task history as a pushed page (Narrow), and a material of one of its entries. */
const historyStack = defineSecondaryStack<RootParams, TaskContextData, Pages>({
  id: 'task-history',
  initial: 'history',
  useData: useTaskContext,
  screens: {
    historyResource: {
      get title() {
        return translateNow('taskDetails.resource');
      },
      header: TaskResourceHeader,
      component: HistoryResourceScreen,
    },
    history: {
      get title() {
        return translateNow('taskDetails.historyTitle');
      },
      header: TaskHistoryHeader,
      component: HistoryScreen,
    },
  },
});

/**
 * The Task's inspector data: its projection, the steps of its read's definition section, its
 * `/workflow/history`, and whether the page is stale (the Task read or its projection kept
 * failing, F6), the reads the Task page already makes.
 */
function useTaskInspectorData({
  taskId,
}: {
  taskId: string;
}): SecondaryData<WorkflowInspectorData> {
  const context = useContext(Context);
  const specId = context?.specId ?? '';
  const actions = useTaskActions(specId, taskId, context !== null);
  const history = useWorkflowHistory({ specId, taskId });
  const projectionStale = useRefreshFailed({
    queryKey: taskAuthoringKeys.taskActions(specId, taskId),
    isError: actions.isError,
    hasData: actions.data !== undefined,
    dataUpdatedAt: actions.dataUpdatedAt,
    errorUpdateCount: actions.errorUpdateCount,
  });
  const projection = actions.data;
  if (!context || !projection) {
    return actions.isError
      ? {
          status: 'error',
          message: appI18n.t('workflowExecution.inspector.unavailable'),
          retry: () => void actions.refetch(),
        }
      : { status: 'loading' };
  }

  const work = context.task.snapshot?.sections.work;

  return {
    status: 'ready',
    data: {
      subject: { specId, taskId },
      projection,
      steps: work?.state === 'available' ? definitionSteps(work.data) : undefined,
      history: history.data,
      historyFailed: history.isError,
      stale: projectionStale || context.stale === true,
      // The Task's history, pushed over the inspector: Back returns to the Workflow.
      openHistory: (push) => push(historyStack, { taskId }),
    },
  };
}

/** The Task's Workflow inspector (its NOW's "Workflow"). */
const taskInspectorStack = defineSecondaryStack<
  { taskId: string },
  WorkflowInspectorData,
  WorkflowInspectorPages
>({
  id: 'task-workflow-inspector',
  initial: 'inspector',
  useData: useTaskInspectorData,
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

/** The Full Task: the Task resource its Specification lists, in any Runtime. */
export function FullTaskWorkspace(props: {
  readonly task: FullTaskData;
  readonly specId: string;
  /** The header Back of the stacked page (Narrow): "Back to Tasks" or "Back to Overview". */
  readonly back: AppWorkspaceBack;
  /** The trail's parent crumb: the screen the Task was opened from (Back's own target). */
  readonly trailParent?: LocationParent;
  readonly stale?: boolean;
  readonly onRetry?: () => void;
  /** Reads the Task again; resolves with the latest Task (revision conflicts). */
  readonly reload: () => Promise<FullTaskData | undefined>;
}) {
  return (
    <AppWorkspaceProvider scopeKey={`${props.specId}:${props.task.id}`}>
      <WorkspaceRouteLeaveGuard />
      <TaskViewStateProvider key={`${props.specId}:${props.task.id}`}>
        <Context.Provider
          value={{ task: props.task, specId: props.specId, stale: props.stale === true }}
        >
          <FullTaskWithHistory {...props} />
        </Context.Provider>
      </TaskViewStateProvider>
    </AppWorkspaceProvider>
  );
}

function FullTaskWithHistory(props: Parameters<typeof FullTaskWorkspace>[0]) {
  const navigation = useSecondaryNavigation();
  const { split, recordOpen } = useSecondarySplit();

  return (
    <ProjectTaskWorkspace
      {...props}
      split={split}
      resource={props.task.resource}
      onOpenHistory={() =>
        recordOpen(navigation.open(historyStack, { taskId: props.task.id }), false)
      }
      onOpenWorkflow={() =>
        recordOpen(navigation.open(taskInspectorStack, { taskId: props.task.id }), false)
      }
      onOpenFeedback={(ref) =>
        recordOpen(
          navigation.open(feedbackStack, { specId: props.specId, taskId: props.task.id, ref }),
          false,
        )
      }
      onReviewResult={(ref) =>
        recordOpen(
          navigation.open(resultPreviewStack, {
            specId: props.specId,
            taskId: props.task.id,
            collection: 'current',
            stepId: ref.step,
            attempt: ref.attempt,
            result: ref.result,
            onSubjectScreen: true,
          }),
          false,
        )
      }
      onOpenFindings={(named) =>
        recordOpen(
          navigation.open(findingsStack, {
            specId: props.specId,
            taskId: props.task.id,
            ...(named ? { named } : {}),
          }),
          true,
        )
      }
      // From Now the viewer replaces the Secondary, as the Feedback view: Back or Close returns.
      onViewChanges={(target) => recordOpen(navigation.open(changesStack, target), false)}
    />
  );
}
