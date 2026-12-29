import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { WorkspaceVisitScroll } from '../../../app/navigation/WorkspaceVisitScroll';
import {
  Alert,
  AppContent,
  AppContentContainer,
  AppWorkspace,
  AppWorkspaceBody,
  Button,
  WorkspaceHeader,
  useSecondaryNavigation,
  type AppWorkspaceBack,
  type WorkspaceHeaderAction,
} from '@nevo/ui';
import type { TaskResourceFacts } from '@nevo/specflow-contracts/tasks';
import {
  ApplicationLocationIdentity,
  type LocationParent,
} from '../../../app/navigation/ApplicationLocation';
import { useWorkspaceLabels } from '../../../app/navigation/useWorkspaceLabels';
import { TaskDocumentEditorHost, taskDocumentStack } from '../../documents';
import { useSpecificationWorkspace } from '../../specs/read-model';
import type { FullTaskData } from '../read-model/model';
import { useQueryClient } from '@tanstack/react-query';
import { invalidateAfterTaskDocumentSave } from '../authoring/queries';
import { contextView as viewOf } from '../authoring/context/contextModel';
import { entryName, type ContextNames } from '../authoring/context/contextPresentation';
import { EditTaskDetailsDialog, type TaskDetailsVersion } from '../authoring/EditTaskDetailsDialog';
import { useTaskLifecycle } from '../authoring/lifecycle/useTaskLifecycle';
import { TaskAuthoringView } from '../authoring/TaskAuthoringView';
import { useTaskActions, useTaskDocumentTree } from '../authoring/useTaskAuthoring';
import { FullTaskView } from './FullTaskView';
import type { FeedbackRef } from '../execution/feedback/feedbackRef';
import type { NamedFindings } from '../execution/findings/findingsModel';
import type { OpenCommitChanges } from '../execution/changes/commitChanges';
import { productIcons } from '../../../shared/product-icons';

export interface ProjectTaskWorkspaceProps {
  readonly specId: string;
  readonly task: FullTaskData;
  readonly resource: TaskResourceFacts;
  /** The header Back of the stacked page (Narrow): "Back to Tasks" or "Back to Overview". */
  readonly back: AppWorkspaceBack;
  /** The trail's parent crumb: the screen the Task was opened from (Back's own target). */
  readonly trailParent?: LocationParent;
  /** How the page shares its width with the Secondary it opened. */
  readonly split: 'primary' | 'balanced';
  readonly stale?: boolean;
  readonly onRetry?: () => void;
  /** Reads the Task again (revision conflicts); resolves with the latest Task. */
  readonly reload: () => Promise<FullTaskData | undefined>;
  /** Narrow: opens the Task history as a pushed page (the header's history toggle). */
  readonly onOpenHistory: () => void;
  /** Opens the Task's Workflow inspector (Secondary on split layouts, a stacked screen on Narrow). */
  readonly onOpenWorkflow?: () => void;
  /** Opens a hand-off's feedback in the shared Feedback view ("View feedback"). */
  readonly onOpenFeedback: (ref: FeedbackRef) => void;
  /** Opens the full Review result panel for a pending confirmation. */
  readonly onReviewResult?: (ref: {
    readonly step: string;
    readonly attempt: number;
    readonly result: string;
  }) => void;
  /** Opens the Task's review findings beside it ("View findings"). */
  readonly onOpenFindings: (named?: NamedFindings) => void;
  /** Opens a committed attempt's changes from Now ("View changes"): it replaces the Secondary. */
  readonly onViewChanges?: OpenCommitChanges;
}

function versionOf(task: FullTaskData | undefined): TaskDetailsVersion | undefined {
  return task ? { revision: task.resource.revision, title: task.title } : undefined;
}

/**
 * The Full Task of a project Runtime: Task authoring in the Primary, the Task history as the
 * Secondary base and Task documents as Secondary tabs (pushed pages on Narrow).
 */
export function ProjectTaskWorkspace(props: ProjectTaskWorkspaceProps) {
  const writable =
    useTaskDocumentTree(props.specId, props.task.id).data?.capabilities.save !== false;
  const queryClient = useQueryClient();

  return (
    <TaskDocumentEditorHost
      specId={props.specId}
      taskId={props.task.id}
      writable={writable}
      onSaved={() => void invalidateAfterTaskDocumentSave(queryClient, props.specId)}
    >
      <Workspace {...props} />
    </TaskDocumentEditorHost>
  );
}

function Workspace({
  specId,
  task,
  resource,
  back,
  trailParent,
  split,
  stale,
  onRetry,
  reload,
  onOpenHistory,
  onOpenWorkflow,
  onOpenFeedback,
  onReviewResult,
  onOpenFindings,
  onViewChanges,
}: ProjectTaskWorkspaceProps) {
  const { t } = useTranslation();
  const navigation = useSecondaryNavigation();
  const workspaceLabels = useWorkspaceLabels(task.title || task.id);
  const projection = useTaskActions(specId, task.id);
  const workspace = useSpecificationWorkspace(specId);
  const [editing, setEditing] = useState(false);
  const typeTitle = task.snapshot?.taskType?.label ?? resource.type;
  const names: ContextNames = {
    taskDocuments: new Map(resource.documents.map((document) => [document.id, document.path])),
    specificationDocuments: new Map(
      // Entries are named by the file name, as the Overview Documents name them (overview.md).
      (workspace.data?.documents ?? []).map((document) => [
        document.id,
        document.filename ?? document.title,
      ]),
    ),
  };
  const view = viewOf(resource, projection.data?.taskAuthoring);
  const openDocument = (documentId: string) => {
    const path = resource.documents.find((document) => document.id === documentId)?.path;
    void navigation.openTab(taskDocumentStack, {
      documentId,
      name: path?.split('/').at(-1) ?? documentId,
    });
  };

  const lifecycle = useTaskLifecycle({
    specId,
    taskId: task.id,
    revision: resource.revision,
    lifecycle: projection.data?.task,
    missingContext: view.blocking.map((row) => entryName(row.entry, names)),
    onEditDetails: () => setEditing(true),
    onRemoved: () => void back.onBack(),
  });
  // The history is closed by default; the header's clock opens it at every width (UX contract).
  const historyAction: WorkspaceHeaderAction[] = [
    {
      id: 'history',
      label: t('specification.taskFullHistoryHeading'),
      icon: productIcons.history,
      presentation: 'icon',
      direct: 'always',
      onPress: onOpenHistory,
    },
  ];
  const current = versionOf(task);

  return (
    <>
      {/* Fills the width like the Overview: its Main + 320 px column reflow by container width, so
          sizing to content would collapse them beside the history or the Workflow inspector. */}
      <AppWorkspace split={split} fit="available" labels={workspaceLabels}>
        <AppWorkspace.Primary
          back={back}
          header={
            <WorkspaceHeader
              title={t('specification.viewTasks')}
              as="span"
              identityContent={
                <ApplicationLocationIdentity
                  title={t('specification.viewTasks')}
                  view="task"
                  specId={specId}
                  detailLabel={task.id}
                  {...(trailParent ? { parent: trailParent } : {})}
                />
              }
              icon={productIcons.task.item}
              labels={{ moreActions: t('common.moreActions') }}
              actions={[...historyAction, ...lifecycle.actions]}
            />
          }
        >
          <AppContent className="w-full">
            <AppWorkspaceBody scroll="area" padding="page">
              <WorkspaceVisitScroll
                key={`${specId}:${task.id}`}
                id="specification-task"
                resetWhenUnremembered
              />
              <AppContentContainer align="start" size="full">
                {stale ? (
                  <Alert
                    className="max-w-content-standard"
                    tone="attention"
                    title={t('taskDetails.pageFailed')}
                  >
                    <Button variant="secondary" size="sm" onClick={onRetry}>
                      {t('common.retry')}
                    </Button>
                  </Alert>
                ) : null}
                <FullTaskView>
                  <TaskAuthoringView
                    specId={specId}
                    task={task}
                    resource={resource}
                    typeTitle={typeTitle}
                    projection={projection.data}
                    projectionFailed={projection.isError}
                    onRetryProjection={() => void projection.refetch()}
                    workspace={workspace.data}
                    contextView={view}
                    contextNames={names}
                    lifecycleError={lifecycle.directError}
                    {...(lifecycle.primary ? { lifecyclePrimary: lifecycle.primary } : {})}
                    {...(projection.data?.task?.cancel.kind === 'allowed'
                      ? { onCancelTask: () => lifecycle.request('cancel') }
                      : {})}
                    {...(projection.data?.task?.remove.kind === 'allowed'
                      ? { onRemoveTask: () => lifecycle.request('remove') }
                      : {})}
                    onOpenDocument={openDocument}
                    onOpenHistory={onOpenHistory}
                    {...(onOpenWorkflow ? { onOpenWorkflow } : {})}
                    onOpenFeedback={onOpenFeedback}
                    {...(onReviewResult ? { onReviewResult } : {})}
                    onOpenFindings={onOpenFindings}
                    {...(onViewChanges ? { onViewChanges } : {})}
                    onReload={() => void reload()}
                  />
                </FullTaskView>
              </AppContentContainer>
            </AppWorkspaceBody>
          </AppContent>
        </AppWorkspace.Primary>
      </AppWorkspace>
      {lifecycle.dialogs}
      {current ? (
        <EditTaskDetailsDialog
          specId={specId}
          taskId={task.id}
          typeTitle={typeTitle}
          open={editing}
          onOpenChange={setEditing}
          current={current}
          reload={async () => versionOf(await reload())}
        />
      ) : null}
    </>
  );
}
