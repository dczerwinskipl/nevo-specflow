import { LoadingPresentation } from '../../../app/loading/LoadingPresentation';
import {
  Alert,
  AppContent,
  AppContentContainer,
  AppWorkspace,
  AppWorkspaceBody,
  Button,
  WorkspaceHeader,
} from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { FullTaskWorkspace } from './FullTaskWorkspace';
import { mapFullTaskResponse } from '../read-model/model';
import type { useSpecificationTask } from '../useSpecificationTask';
import {
  ApplicationLocationIdentity,
  ViewPageTitle,
} from '../../../app/navigation/ApplicationLocation';
import { useWorkspaceLabels } from '../../../app/navigation/useWorkspaceLabels';
import { unreadableCauseOf, unreadableCopy } from '../../../shared/unreadable/unreadable';
import { backParentTitleKey } from '../../../app/navigation/backParent';

export interface SpecificationTaskPageProps {
  readonly specId: string;
  readonly taskId: string;
  readonly taskState: ReturnType<typeof useSpecificationTask>;
  /** Where the Task was opened from: its Back and its trail's parent crumb name it. */
  readonly parent?: 'overview' | 'tasks';
  /** Returns to the Task's parent (the route resolves how: a step back or a navigation). */
  readonly onBack: () => void;
}

/** A routable Task page. Neither the Task list nor Workspace read is a prerequisite. */
export function SpecificationTaskPage({
  specId,
  taskId,
  taskState,
  parent = 'tasks',
  onBack,
}: SpecificationTaskPageProps) {
  const { t } = useTranslation();
  const workspaceLabels = useWorkspaceLabels(taskId);
  const back = {
    label: t('navigation.backTo', { parent: t(backParentTitleKey[parent]) }),
    onBack,
  };
  const trailParent = { id: parent, onNavigate: onBack };
  // Why the read failed, in plain words; an answer for another Task is an unexpected failure.
  const failed = unreadableCopy(taskState.isError ? unreadableCauseOf(taskState.error) : 'failed');
  if (
    taskState.data?.task.id === taskId &&
    !(taskState.isError && [401, 403, 404, 409].includes(taskState.errorStatus ?? 0))
  ) {
    return (
      <FullTaskWorkspace
        task={mapFullTaskResponse(taskState.data)}
        specId={specId}
        back={back}
        trailParent={trailParent}
        stale={taskState.isError}
        onRetry={() => void taskState.refetch()}
        reload={async () => {
          const latest = await taskState.refetch();

          return latest.data ? mapFullTaskResponse(latest.data) : undefined;
        }}
      />
    );
  }

  return (
    <AppWorkspace split="primary" labels={workspaceLabels}>
      <AppWorkspace.Primary
        back={back}
        header={
          <WorkspaceHeader
            title={t('specification.viewTasks')}
            as="span"
            identityContent={
              <ApplicationLocationIdentity
                title={t('specification.viewTasks')}
                specId={specId}
                view="task"
                detailLabel={taskId}
                parent={trailParent}
              />
            }
          />
        }
      >
        <AppContent className="w-content-xwide max-w-full">
          <AppWorkspaceBody scroll="area" contentClassName="py-6">
            <AppContentContainer align="start" size="full">
              <ViewPageTitle>{t('specification.viewTasks')}</ViewPageTitle>
              {taskState.isPending ? (
                <LoadingPresentation
                  shape="task"
                  label={t('loading.task')}
                  fetching={taskState.fetchStatus === 'fetching'}
                />
              ) : taskState.isError ? (
                <div className="grid max-w-content-standard gap-3">
                  <Alert
                    role="alert"
                    tone="attention"
                    title={
                      taskState.errorStatus === 403
                        ? t('specification.resourceAccessDeniedTitle')
                        : taskState.isTaskNotFound
                          ? t('specification.taskNotFoundTitle')
                          : t(failed.title)
                    }
                  >
                    {taskState.errorStatus === 403
                      ? t('specification.resourceAccessDeniedDescription')
                      : taskState.isTaskNotFound
                        ? t('specification.taskNotFoundDescription', { taskId })
                        : t(failed.description)}
                  </Alert>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" size="sm" onClick={() => void taskState.refetch()}>
                      {t('common.retry')}
                    </Button>
                  </div>
                </div>
              ) : taskState.data?.task.id !== taskId ? (
                <Alert role="alert" tone="attention" title={t(failed.title)}>
                  {t(failed.description)}
                </Alert>
              ) : (
                <Alert tone="attention" title={t(failed.title)} />
              )}
            </AppContentContainer>
          </AppWorkspaceBody>
        </AppContent>
      </AppWorkspace.Primary>
    </AppWorkspace>
  );
}
