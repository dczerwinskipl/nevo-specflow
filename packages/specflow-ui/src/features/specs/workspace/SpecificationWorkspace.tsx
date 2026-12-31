import type { NoteAction } from '../../../app/navigation/noteAction';
import { RefreshStatus } from '../../../app/loading/RefreshStatus';
import { ApplicationLocationIdentity } from '../../../app/navigation/ApplicationLocation';
import { WorkspaceRouteLeaveGuard } from '../../../app/navigation/WorkspaceRouteLeaveGuard';
import { useSecondarySplit } from '../../../app/navigation/useSecondarySplit';
import { useWorkspaceLabels } from '../../../app/navigation/useWorkspaceLabels';
import { useCallback, useMemo } from 'react';
import {
  Alert,
  AppContent,
  AppContentContainer,
  AppWorkspace,
  AppWorkspaceBody,
  AppWorkspaceProvider,
  Button,
  useSecondaryNavigation,
  useWorkspaceCapabilities,
  WorkspaceHeader,
} from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import type { SpecificationWorkspaceData } from '../read-model/model';
import { WorkView } from './WorkView';
import { OverviewVisitScroll } from './OverviewVisitScroll';
import { SpecificationActivityHistory } from './activity/SpecificationActivityHistory';
import { changesStack } from '../../git';
import { isSpecificationCreatedEvent } from './activity/presentActivity';
import {
  WorkspaceProvider,
  type TaskSection,
  type TasksPageTarget,
  type WorkspaceRuntime,
} from './WorkspaceContext';
import {
  SpecificationSecondaryDataContext,
  documentPreviewStack,
  historyStack,
  type SpecificationSecondaryContextValue,
} from './specificationSecondaryStack';
import { useActivityHistoryPanel } from './useActivityHistoryPanel';
import { EnsureSpecificationState } from '../SpecificationStateProvider';
import {
  NOW_STALE_REASON_ID,
  SpecificationWorkflowProvider,
  useSpecificationExitActions,
  feedbackStack,
  resultPreviewStack,
  findingsStack,
  SpecificationInspectorHistory,
  specificationInspectorStack,
  type CommitChangesTarget,
  type FeedbackRef,
  type NamedFindings,
  type PushSecondaryStack,
} from '../../tasks';
import { productIcons } from '../../../shared/product-icons';
import { formatRelativeTime, useNow } from '../../../shared/operations/panel/relativeTime';
import {
  isLastingCause,
  unreadableCopy,
  type UnreadableCause,
} from '../../../shared/unreadable/unreadable';

function fullTaskHref(specId: string, taskId: string, collection: 'current' | 'archive'): string {
  const search = collection === 'archive' ? '?collection=archive' : '';

  return `/specs/${encodeURIComponent(specId)}/tasks/${encodeURIComponent(taskId)}${search}`;
}

function noteHref(specId: string, noteId: string, collection: 'current' | 'archive'): string {
  const search = collection === 'archive' ? '?collection=archive' : '';

  return `/specs/${encodeURIComponent(specId)}/notes/${encodeURIComponent(noteId)}${search}`;
}

function tasksHref(
  specId: string,
  collection: 'current' | 'archive',
  target: TasksPageTarget = {},
): string {
  const search = new URLSearchParams({
    collection,
    ...(target.blocking ? { blocking: target.blocking } : {}),
    ...(target.group ? { group: target.group } : {}),
  });

  return `/specs/${encodeURIComponent(specId)}/tasks?${search}`;
}

export interface SpecificationWorkspaceProps {
  readonly specId: string;
  readonly collection?: 'current' | 'archive';
  readonly data: SpecificationWorkspaceData;
  readonly onOpenDocuments?: () => void;
  /** Opens the Notes page on the open notes, or on one note (an unmet `notes` gate in NOW). */
  readonly onOpenNotes?: (noteId?: string, action?: NoteAction) => void;
  readonly onOpenSessions?: () => void;
  readonly onOpenRepository?: (show?: 'uncommitted') => void;
  readonly onOpenTask?: (taskId: string, section?: TaskSection) => void;
  readonly onOpenTasks?: (target?: TasksPageTarget) => void;
  readonly onOpenFullDocument?: (documentId: string) => void;
  readonly onRefresh?: () => void | Promise<void>;
  readonly onOpenSession?: (sessionId: string) => void;
  /** Opens the Specification's New Session (`/specs/$specId/sessions/new`). */
  readonly onNewSession?: () => void;
  readonly refreshFailed?: boolean;
  /** Why it failed: the notice names a cause that only a person can remove. */
  readonly refreshCause?: UnreadableCause;
  /** When the data shown was read (the stale notice says it). */
  readonly readAt?: number;
  readonly refreshing?: boolean;
}

export function SpecificationWorkspace(props: SpecificationWorkspaceProps) {
  return (
    <EnsureSpecificationState>
      <AppWorkspaceProvider scopeKey={props.specId}>
        <WorkspaceRouteLeaveGuard />
        <SpecificationWorkflowProvider key={props.specId} specId={props.specId}>
          <SpecificationWorkspaceInner {...props} />
        </SpecificationWorkflowProvider>
      </AppWorkspaceProvider>
    </EnsureSpecificationState>
  );
}

function SpecificationWorkspaceInner({
  specId,
  data,
  collection = 'current',
  onOpenDocuments,
  onOpenNotes,
  onOpenSessions,
  onOpenRepository,
  onOpenTask,
  onOpenTasks,
  onOpenFullDocument,
  onRefresh,
  onOpenSession,
  onNewSession,
  refreshFailed,
  refreshCause,
  readAt,
  refreshing = false,
}: SpecificationWorkspaceProps) {
  const { t } = useTranslation();
  const workspaceLabels = useWorkspaceLabels(t('specification.viewOverview'));
  const secondaryNavigation = useSecondaryNavigation();
  const { supportsSplit } = useWorkspaceCapabilities();
  // Close and Abandon (project Runtime): overflow actions after the Overview's own.
  const exitActions = useSpecificationExitActions();
  // The created event alone is no reason to open the history: only a Session (later Task or
  // document) event is.
  const historyPanel = useActivityHistoryPanel(
    specId,
    data.activityEvents.some((event) => !isSpecificationCreatedEvent(event)),
  );

  // A document preview and the review findings take half of the workspace (the Overview reads in one
  // column beside them); every other Secondary keeps the Overview's share.
  const { split, recordOpen } = useSecondarySplit();

  const handleOpenHistory = useCallback(() => {
    recordOpen(secondaryNavigation.open(historyStack, { specId }), false);
  }, [secondaryNavigation, specId, recordOpen]);

  // The Workflow inspector: a flow over the Activity history (split), a stacked screen (Narrow).
  const handleOpenWorkflow = useCallback(() => {
    recordOpen(secondaryNavigation.open(specificationInspectorStack, { specId }), false);
  }, [secondaryNavigation, specId, recordOpen]);
  // Its "Execution history" pushes the Activity history over it: Back returns to the Workflow.
  const openInspectorHistory = useCallback(
    (push: PushSecondaryStack) => push(historyStack, { specId }),
    [specId],
  );

  const handleOpenFeedback = useCallback(
    (ref: FeedbackRef, taskId?: string) => {
      // The one Feedback view: Back (or Close) returns to where the reader came from.
      recordOpen(
        secondaryNavigation.open(feedbackStack, { specId, ...(taskId ? { taskId } : {}), ref }),
        false,
      );
    },
    [secondaryNavigation, specId, recordOpen],
  );

  const handleReviewResult = useCallback(
    (target: {
      readonly taskId?: string | undefined;
      readonly sessionId?: string | undefined;
      readonly stepId?: string | undefined;
      readonly attempt?: number | undefined;
      readonly result: string;
      readonly onSubjectScreen?: boolean | undefined;
    }) => {
      recordOpen(
        secondaryNavigation.open(resultPreviewStack, {
          specId,
          collection: 'current',
          ...target,
        }),
        false,
      );
    },
    [secondaryNavigation, specId, recordOpen],
  );

  // The review findings of the Specification or of one of its Tasks, as the Feedback view.
  const handleOpenFindings = useCallback(
    (taskId?: string, named?: NamedFindings) => {
      recordOpen(
        secondaryNavigation.open(findingsStack, {
          specId,
          ...(taskId ? { taskId } : {}),
          ...(named ? { named } : {}),
        }),
        true,
      );
    },
    [secondaryNavigation, specId, recordOpen],
  );

  // An attempt commit's changes, as the Feedback view: Back (or Close) returns to the Overview.
  const handleOpenCommitChanges = useCallback(
    (target: CommitChangesTarget) => {
      recordOpen(secondaryNavigation.open(changesStack, target), false);
    },
    [secondaryNavigation, recordOpen],
  );

  const handleOpenFullTask = useCallback(
    (taskId: string, section?: TaskSection) => {
      void secondaryNavigation.close();
      if (onOpenTask) {
        onOpenTask(taskId, section);

        return;
      }

      // Standalone presentation surfaces also promote Full Task to its canonical route.
      window.location.assign(fullTaskHref(specId, taskId, collection));
    },
    [secondaryNavigation, onOpenTask, collection, specId],
  );

  const handleOpenDoc = useCallback(
    (docId: string, _origin: 'work' | 'documents' = 'work') => {
      recordOpen(
        secondaryNavigation.open(documentPreviewStack, { specId, documentId: docId }),
        true,
      );
    },
    [secondaryNavigation, specId, recordOpen],
  );

  const secondaryContextValue: SpecificationSecondaryContextValue = useMemo(
    () => ({
      specId,
      data,
      openFullTask: handleOpenFullTask,
      openFullDocument: (documentId: string) => {
        void secondaryNavigation.close();
        if (onOpenFullDocument) {
          onOpenFullDocument(documentId);
        }
      },
      openSession: onOpenSession,
      openDoc: (docId) => handleOpenDoc(docId, 'work'),
      retry: onRefresh ? () => void onRefresh() : undefined,
    }),
    [
      onRefresh,
      specId,
      data,
      handleOpenFullTask,
      onOpenFullDocument,
      secondaryNavigation,
      onOpenSession,
      handleOpenDoc,
    ],
  );

  const runtime: WorkspaceRuntime = useMemo(
    () => ({
      openTask: handleOpenFullTask,
      openTasks: (target) => {
        void secondaryNavigation.close();
        onOpenTasks?.(target);
      },
      openSession: (id) => onOpenSession?.(id),
      openSessionsView: () => onOpenSessions?.(),
      openDoc: (docId, origin = 'work') => handleOpenDoc(docId, origin),
      openDocumentsView: () => onOpenDocuments?.(),
      ...(onOpenNotes
        ? {
            openNotes: onOpenNotes,
            noteHref: (noteId: string) => noteHref(specId, noteId, collection),
          }
        : {}),
      openRepository: () => onOpenRepository?.(),
      openUncommittedFiles: () => onOpenRepository?.('uncommitted'),
      openHistory: handleOpenHistory,
      openWorkflow: handleOpenWorkflow,
      openFeedback: handleOpenFeedback,
      openReviewResult: handleReviewResult,
      openFindings: handleOpenFindings,
      openCommitChanges: handleOpenCommitChanges,
      openNewSession: () => onNewSession?.(),
      refresh: () => {
        if (!refreshing) {
          return onRefresh?.();
        }
      },
      canOpenSession: Boolean(onOpenSession),
      fullTaskHref: (taskId) => fullTaskHref(specId, taskId, collection),
      tasksHref: (target) => tasksHref(specId, collection, target),
    }),
    [
      handleOpenFullTask,
      onOpenSession,
      onOpenDocuments,
      onOpenNotes,
      onOpenSessions,
      onOpenRepository,
      handleOpenDoc,
      handleOpenHistory,
      handleOpenWorkflow,
      handleOpenFeedback,
      handleReviewResult,
      handleOpenFindings,
      handleOpenCommitChanges,
      onOpenTasks,
      secondaryNavigation,
      onRefresh,
      refreshing,
      onNewSession,
      collection,
      specId,
    ],
  );

  return (
    <SpecificationSecondaryDataContext.Provider value={secondaryContextValue}>
      <WorkspaceProvider runtime={runtime}>
        <SpecificationInspectorHistory.Provider value={openInspectorHistory}>
          <AppWorkspace split={split} fit="available" labels={workspaceLabels}>
            <AppWorkspace.Primary
              header={
                <WorkspaceHeader
                  title={t('specification.viewOverview')}
                  as="span"
                  identityContent={
                    <div className="flex min-w-0 items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <ApplicationLocationIdentity
                          title={t('specification.viewOverview')}
                          view="overview"
                          specId={specId}
                        />
                      </div>
                      <RefreshStatus active={refreshing} label={t('specifications.refreshing')} />
                    </div>
                  }
                  icon={productIcons.overview}
                  labels={{ moreActions: t('common.moreActions') }}
                  actions={[
                    // Narrow: history opens as a contextual flow. Split: the declarative history
                    // Secondary is shown or hidden by a toggle, the way back when it starts closed.
                    supportsSplit
                      ? {
                          id: 'history',
                          icon: productIcons.history,
                          presentation: 'icon' as const,
                          label: t('specification.activityHistory'),
                          pressed: historyPanel.visible,
                          direct: 'always' as const,
                          onPress: () => void historyPanel.toggle(),
                        }
                      : {
                          id: 'history',
                          icon: productIcons.history,
                          label: t('specification.activityHistory'),
                          onPress: handleOpenHistory,
                        },
                    ...(onRefresh
                      ? [
                          {
                            id: 'refresh',
                            icon: 'refresh' as const,
                            label: t(
                              refreshing ? 'specifications.refreshing' : 'specifications.refresh',
                            ),
                            disabled: refreshing,
                            onPress: () => {
                              if (!refreshing) {
                                void onRefresh();
                              }
                            },
                          },
                        ]
                      : []),
                    ...exitActions,
                  ]}
                />
              }
            >
              {/* The scroller fills the pane. Overview is a left-aligned reading column inside it,
              or two columns filling it once the pane is wide enough (WorkView). */}
              <AppContent className="w-full">
                <AppWorkspaceBody scroll="area" padding="page">
                  <AppContentContainer align="start" size="full" className="grid gap-6">
                    {refreshFailed ? (
                      <StaleNotice
                        readAt={readAt}
                        cause={refreshCause}
                        refreshing={refreshing}
                        {...(onRefresh ? { onRefresh } : {})}
                      />
                    ) : null}

                    {/* Specification Overview contributions. Primary destinations belong to Router. */}
                    <OverviewVisitScroll />
                    <WorkView
                      specId={specId}
                      data={data}
                      archived={collection === 'archive'}
                      stale={refreshFailed === true}
                    />
                  </AppContentContainer>
                </AppWorkspaceBody>
              </AppContent>
            </AppWorkspace.Primary>

            {/* Declarative base Secondary: Activity history on split-capable layouts, open by
            default only when it has entries (useActivityHistoryPanel). */}
            <AppWorkspace.Secondary
              open={historyPanel.open}
              onOpenChange={historyPanel.setOpen}
              header={<WorkspaceHeader as="h2" title={t('specification.activityHistory')} />}
            >
              <AppContent>
                <AppWorkspaceBody padding="none" scroll="area">
                  {/* The same Activity history as the stacked screen: one timeline. */}
                  <SpecificationActivityHistory
                    specId={specId}
                    events={data.activityEvents}
                    availability={data.sectionAvailability?.activity ?? 'available'}
                    unavailableReason={data.sectionUnavailableReason?.activity}
                    onRetry={onRefresh ? () => void onRefresh() : undefined}
                    onOpenTask={(taskId) => handleOpenFullTask(taskId)}
                    onOpenSession={onOpenSession}
                    onOpenDoc={(docId) => handleOpenDoc(docId, 'work')}
                    onOpenFeedback={handleOpenFeedback}
                    // Over the history, as the Feedback view: Back or Close returns to it.
                    onViewChanges={(target) => void secondaryNavigation.open(changesStack, target)}
                  />
                </AppWorkspaceBody>
              </AppContent>
            </AppWorkspace.Secondary>
          </AppWorkspace>
        </SpecificationInspectorHistory.Provider>
      </WorkspaceProvider>
    </SpecificationSecondaryDataContext.Provider>
  );
}

/**
 * The one page notice of a stale Overview (spec §5.6): when the page was read and why it may be out of
 * date, or what a person has to put right first; and that NOW's state-changing commands are off until
 * it is read again (the reason every disabled command carries). Retry reads it again.
 */
function StaleNotice({
  readAt,
  cause,
  refreshing,
  onRefresh,
}: {
  readonly readAt: number | undefined;
  readonly cause: UnreadableCause | undefined;
  readonly refreshing: boolean;
  readonly onRefresh?: () => void | Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const causeCopy = cause && isLastingCause(cause) ? unreadableCopy(cause) : undefined;
  const read = readAt !== undefined && readAt > 0 ? readAt : undefined;
  // A read under a minute old is "moments ago", not "now": the page is stale, not current.
  const title = causeCopy
    ? t(causeCopy.title)
    : read === undefined
      ? t('specification.staleDataTitle')
      : now - read < 60_000
        ? t('specification.staleReadTitleRecent')
        : t('specification.staleReadTitle', {
            ago: formatRelativeTime(new Date(read).toISOString(), now, i18n.language),
          });

  return (
    <Alert
      tone="attention"
      role="status"
      title={title}
      className="max-w-content-standard"
      data-stale-notice=""
      {...(onRefresh
        ? {
            actions: (
              <Button
                variant="secondary"
                size="sm"
                leadingIcon="refresh"
                disabled={refreshing}
                onClick={() => void onRefresh()}
              >
                {t('workflowExecution.now.readRetry')}
              </Button>
            ),
          }
        : {})}
    >
      <span id={NOW_STALE_REASON_ID}>
        {causeCopy
          ? `${t(causeCopy.description)} ${t('specification.staleOlderDataCommandsOff')}`
          : `${t('specification.staleReadBody')} ${t('specification.staleCommandsOff')}`}
      </span>
    </Alert>
  );
}
