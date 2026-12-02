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
import { invalidateSpecificationWorkspace, specificationKeys } from './read-model/queries';
import { unreadableCauseOf, unreadableCopy } from '../../shared/unreadable/unreadable';

import type { SpecificationWorkspaceData } from './read-model/model';
import { SpecificationWorkspace } from './workspace/SpecificationWorkspace';
import { useSpecificationWorkspace } from './read-model/useSpecificationWorkspace';
import type { TaskSection, TasksPageTarget } from './workspace/WorkspaceContext';

export interface SpecificationSurfaceProps {
  readonly specId: string;
  readonly collection?: 'current' | 'archive';
  readonly onOpenDocuments?: () => void;
  readonly onOpenSessions?: () => void;
  readonly onOpenRepository?: () => void;
  readonly onOpenChanges?: (source?: 'base' | 'uncommitted' | 'mr') => void;
  readonly onOpenTask?: (taskId: string, section?: TaskSection) => void;
  /** Opens the Tasks page, optionally filtered to the blocking Tasks or at one group. */
  readonly onOpenTasks?: (target?: TasksPageTarget) => void;
  readonly onOpenFullDocument?: (documentId: string) => void;
  readonly data?: SpecificationWorkspaceData;
  readonly onRefresh?: () => void | Promise<void>;
  readonly onOpenSession?: (sessionId: string) => void;
  readonly onNewSession?: () => void;
}

/**
 * How long reads must keep failing after the last good one before the Overview says its data may be
 * stale: longer than one background re-read (every 10 s), so one failed tick (a blip, a 429) is not
 * shown, and two in a row are.
 */
export const STALE_AFTER_MS = 15_000;

/**
 * Whether the Overview says it could not refresh: the owner's own Refresh failed and nothing was read
 * since, or background reads have kept failing for {@link STALE_AFTER_MS} since the last good one.
 * Pure.
 */
export function refreshFailedOf(read: {
  readonly isError: boolean;
  readonly hasData: boolean;
  readonly dataUpdatedAt: number;
  readonly errorUpdatedAt: number;
  /** When the owner's own Refresh failed, if it did. */
  readonly ownFailedAt: number | undefined;
}): boolean {
  if (!read.isError || !read.hasData) {
    return false;
  }

  return (
    (read.ownFailedAt !== undefined && read.ownFailedAt >= read.dataUpdatedAt) ||
    read.errorUpdatedAt - read.dataUpdatedAt >= STALE_AFTER_MS
  );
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
  onOpenSessions,
  onOpenRepository,
  onOpenChanges,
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
    errorUpdatedAt,
  } = useSpecificationWorkspace(specId);
  // Only a Refresh the owner asked for says "Refreshing"; the Overview's background re-reads
  // (every 10 s) land quietly.
  const [refreshing, setRefreshing] = useState(false);
  const [ownFailedAt, setOwnFailedAt] = useState<number>();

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
                <ViewPageTitle className="mb-0">{t('specification.title')}</ViewPageTitle>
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
            <AppWorkspaceBody scroll="area" contentClassName="py-6">
              <AppContentContainer align="start" size="full" className="grid gap-6">
                <ViewPageTitle>{t('specification.title')}</ViewPageTitle>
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
      await (onRefresh ?? (() => invalidateSpecificationWorkspace(queryClient, specId)))();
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
      onOpenSessions={onOpenSessions}
      onOpenRepository={onOpenRepository}
      onOpenChanges={onOpenChanges}
      onOpenTask={onOpenTask}
      onOpenFullDocument={onOpenFullDocument}
      onRefresh={refreshWorkspace}
      onOpenTasks={onOpenTasks}
      onOpenSession={onOpenSession}
      onNewSession={onNewSession}
      refreshFailed={refreshFailedOf({
        isError,
        hasData: Boolean(data),
        dataUpdatedAt,
        errorUpdatedAt,
        ownFailedAt,
      })}
      refreshing={refreshing}
    />
  );
}
