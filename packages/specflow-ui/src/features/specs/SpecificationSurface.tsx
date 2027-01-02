import type { NoteAction } from '../../app/navigation/noteAction';
import { LoadingPresentation } from '../../app/loading/LoadingPresentation';
import { useWorkspaceLabels } from '../../app/navigation/useWorkspaceLabels';
import {
  ApplicationLocationIdentity,
  ViewPageTitle,
} from '../../app/navigation/ApplicationLocation';
import {
  Alert,
  AppContent,
  AppContentContainer,
  AppWorkspace,
  AppWorkspaceBody,
  Button,
  Typography,
  WorkspaceHeader,
} from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { specificationActionsKey } from '../tasks/read-model';
import { invalidateSpecificationWorkspace, specificationKeys } from './read-model/queries';
import { useRuntimeMode } from '../../app/useRuntimeMode';
import { unreadableCauseOf, unreadableCopy } from '../../shared/unreadable/unreadable';

import type { SpecificationWorkspaceData } from './read-model/model';
import { SpecificationWorkspace } from './workspace/SpecificationWorkspace';
import { useSpecificationWorkspace } from './read-model/useSpecificationWorkspace';
import { useRefreshFailed } from './read-model/staleness';
import type { TaskSection, TasksPageTarget } from './workspace/WorkspaceContext';

export interface SpecificationSurfaceProps {
  readonly specId: string;
  readonly collection?: 'current' | 'archive';
  readonly onOpenDocuments?: () => void;
  /** Opens the Notes page on the open notes, or on the note `noteId`. */
  readonly onOpenNotes?: (noteId?: string, action?: NoteAction) => void;
  readonly onOpenSessions?: () => void;
  readonly onOpenRepository?: (show?: 'uncommitted') => void;
  readonly onOpenTask?: (taskId: string, section?: TaskSection) => void;
  /** Opens the Tasks page, optionally filtered to the blocking Tasks or at one group. */
  readonly onOpenTasks?: (target?: TasksPageTarget) => void;
  readonly onOpenFullDocument?: (documentId: string) => void;
  readonly data?: SpecificationWorkspaceData;
  readonly onRefresh?: () => void | Promise<void>;
  readonly onOpenSession?: (sessionId: string) => void;
  readonly onNewSession?: () => void;
}

/** Specification workspace screen. */
export function SpecificationSurface(props: SpecificationSurfaceProps) {
  const { data: propData } = props;

  // If explicit data is provided (e.g. from Storybook or tests), render directly.
  if (propData) {
    return <SpecificationWorkspace {...props} data={propData} />;
  }

  // Otherwise, use the canonical feature query.
  return <SpecificationSurfaceConnected {...props} />;
}

function SpecificationSurfaceConnected({
  specId,
  collection,
  onOpenDocuments,
  onOpenNotes,
  onOpenSessions,
  onOpenRepository,
  onOpenTask,
  onOpenFullDocument,
  onRefresh,
  onOpenTasks,
  onOpenSession,
  onNewSession,
}: SpecificationSurfaceProps) {
  const { t } = useTranslation();
  const workspaceLabels = useWorkspaceLabels(t('specification.viewOverview'));
  const queryClient = useQueryClient();
  const {
    data,
    isLoading,
    isError,
    error,
    errorStatus,
    isDomainNotFound,
    refetch,
    fetchStatus,
    dataUpdatedAt,
    errorUpdateCount,
  } = useSpecificationWorkspace(specId);
  // Asked with the data: when the mode comes later, the workflow mounts the page under it again and
  // most of it is read twice.
  useRuntimeMode();
  // Only a Refresh the owner asked for says "Refreshing"; the Overview's background re-reads
  // (every 10 s) land quietly.
  const [refreshing, setRefreshing] = useState(false);
  const [ownFailedAt, setOwnFailedAt] = useState<number>();
  const refreshFailed = useRefreshFailed(
    {
      queryKey: specificationKeys.detail(specId),
      isError,
      hasData: Boolean(data),
      dataUpdatedAt,
      errorUpdateCount,
    },
    ownFailedAt,
  );

  if (isError && (!data || errorStatus === 401 || errorStatus === 403 || errorStatus === 404)) {
    const failed = unreadableCopy(unreadableCauseOf(error));

    return (
      <AppWorkspace split="primary" labels={workspaceLabels}>
        <AppWorkspace.Primary
          header={
            <WorkspaceHeader
              title={t('specification.viewOverview')}
              as="span"
              identityContent={
                <ApplicationLocationIdentity
                  title={t('specification.viewOverview')}
                  view="overview"
                  specId={specId}
                />
              }
            />
          }
        >
          <AppContent className="w-content-xwide max-w-full">
            <AppWorkspaceBody scroll="area" contentClassName="py-8">
              <AppContentContainer align="start" size="full" className="grid gap-6">
                <ViewPageTitle className="mb-0" repeatsTopBar={false}>
                  {t('specification.title')}
                </ViewPageTitle>
                <Alert
                  role="alert"
                  tone="attention"
                  title={
                    errorStatus === 403
                      ? t('specification.resourceAccessDeniedTitle')
                      : isDomainNotFound
                        ? t('specification.notFoundTitle')
                        : t(failed.title)
                  }
                  className="max-w-content-standard"
                >
                  <Typography variant="body-sm" className="text-content-secondary">
                    {errorStatus === 403
                      ? t('specification.resourceAccessDeniedDescription')
                      : isDomainNotFound
                        ? t('specification.notFoundDescription', { id: specId })
                        : t(failed.description)}
                  </Typography>

                  <div className="mt-3 flex items-center gap-3">
                    <Button variant="secondary" size="sm" onClick={() => void refetch()}>
                      {t('common.retry')}
                    </Button>
                  </div>
                </Alert>
              </AppContentContainer>
            </AppWorkspaceBody>
          </AppContent>
        </AppWorkspace.Primary>
      </AppWorkspace>
    );
  }

  if (isLoading || !data) {
    return (
      <AppWorkspace split="primary" labels={workspaceLabels}>
        <AppWorkspace.Primary
          header={
            <WorkspaceHeader
              title={t('specification.viewOverview')}
              as="span"
              identityContent={
                <ApplicationLocationIdentity
                  title={t('specification.viewOverview')}
                  view="overview"
                  specId={specId}
                />
              }
            />
          }
        >
          <AppContent className="w-content-xwide max-w-full">
            <AppWorkspaceBody scroll="area" padding="page">
              <AppContentContainer align="start" size="full" className="grid gap-6">
                <ViewPageTitle repeatsTopBar={false}>{t('specification.title')}</ViewPageTitle>
                <LoadingPresentation
                  shape="specification"
                  label={t('specification.loadingWorkspace', { id: specId })}
                  fetching={fetchStatus !== 'paused' && Boolean(specId)}
                />
              </AppContentContainer>
            </AppWorkspaceBody>
          </AppContent>
        </AppWorkspace.Primary>
      </AppWorkspace>
    );
  }

  const refreshWorkspace = async () => {
    setRefreshing(true);
    try {
      // The step too: while both fail, the page's notice has the only Retry.
      await Promise.all([
        (onRefresh ?? (() => invalidateSpecificationWorkspace(queryClient, specId)))(),
        queryClient.invalidateQueries({ queryKey: specificationActionsKey(specId), exact: true }),
      ]);
      // The owner's own read: a failure is said at once (background ticks wait to be persistent).
      const state = queryClient.getQueryState(specificationKeys.detail(specId));
      setOwnFailedAt(state?.status === 'error' ? state.errorUpdatedAt : undefined);
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <SpecificationWorkspace
      specId={specId}
      collection={collection}
      data={data}
      onOpenDocuments={onOpenDocuments}
      {...(onOpenNotes ? { onOpenNotes } : {})}
      onOpenSessions={onOpenSessions}
      onOpenRepository={onOpenRepository}
      onOpenTask={onOpenTask}
      onOpenFullDocument={onOpenFullDocument}
      onRefresh={refreshWorkspace}
      onOpenTasks={onOpenTasks}
      onOpenSession={onOpenSession}
      onNewSession={onNewSession}
      refreshFailed={refreshFailed}
      {...(refreshFailed ? { refreshCause: unreadableCauseOf(error) } : {})}
      readAt={dataUpdatedAt}
      refreshing={refreshing}
    />
  );
}
