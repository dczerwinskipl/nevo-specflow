import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Alert, Button, EmptyState, InformationList } from '@nevo/ui';
import { useAppServices } from '../../../app/useAppServices';
import { useApplicationCollection } from '../../../app/navigation/ApplicationLocation';
import { asApiError } from '../../../api';
import { productIcons } from '../../../shared/product-icons';
import { WorkspaceSection } from '../../../shared/workspace-section';
import type { SpecificationWorkspaceData } from '../../specs/read-model';
import { sessionAssociationsOperation } from '../associations/api';
import { sessionAssociationKeys } from '../associations/queries';
import { startSessionOffered } from '../associations/startSessionGate';
import { sessionErrorCode } from '../managed/api';
import { SessionListRow } from './SessionListRow';
import { sessionsDisabled } from '../navigation/summary';

/** The Sessions a Task screen lists: its 10 with the latest activity. */
export const TASK_SESSIONS = 10;

/**
 * The Task screen's Sessions (spec §5.5): the Sessions associated with this Task, by last activity
 * (`GET /api/sessions?specId=&taskId=&order=activity`), at most {@link TASK_SESSIONS}, on the
 * Specification Sessions list's row. "All sessions" shows only when the read has more
 * (`nextCursor`) and opens the Sessions page filtered to the Task; New session (`+`, when the
 * workspace offers the start) creates the Session with this Task. Forbidden, failed and empty are
 * distinct; Sessions turned off show nothing.
 */
export function TaskSessionsSection({
  specId,
  taskId,
  workspace,
}: {
  readonly specId: string;
  readonly taskId: string;
  /** The Specification's workspace read: whether Sessions are on and the start is offered. */
  readonly workspace: SpecificationWorkspaceData | undefined;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const collection = useApplicationCollection();
  const { sessionAssociationsApi } = useAppServices();
  const disabled = workspace ? sessionsDisabled(workspace) : false;
  const query = useQuery({
    enabled: !disabled,
    queryKey: sessionAssociationKeys.task(specId, taskId),
    queryFn: ({ signal }) =>
      sessionAssociationsApi.list(
        { specId, taskId, archived: 'exclude', order: 'activity', limit: TASK_SESSIONS },
        signal,
      ),
  });
  if (disabled || sessionErrorCode(query.error) === 'SESSION_DISABLED') {
    return null;
  }

  const openSessions = (filtered: boolean) =>
    void navigate({
      to: '/specs/$specId/sessions',
      params: { specId },
      search: { collection, ...(filtered ? { taskId } : {}) },
    });
  const forbidden =
    query.isError &&
    asApiError(query.error, { operation: sessionAssociationsOperation, method: 'GET' })?.status ===
      403;
  const page = query.data;

  return (
    <WorkspaceSection aria-labelledby="task-sessions-heading" data-task-sessions="">
      <WorkspaceSection.Header
        id="task-sessions-heading"
        headingTag="h2"
        title={t('specification.sessionsHeading')}
        icon={productIcons.session.collection}
        // Only when the Task has more Sessions than the section shows (owner, Q6).
        {...(page?.nextCursor
          ? {
              viewAll: {
                label: t('specification.allSessionsLink'),
                onPress: () => openSessions(true),
              },
            }
          : {})}
        {...(startSessionOffered(workspace?.startSession)
          ? {
              add: {
                label: t('sessions.list.newSession'),
                onPress: () =>
                  void navigate({
                    to: '/specs/$specId/sessions/new',
                    params: { specId },
                    search: { collection, taskId },
                  }),
              },
            }
          : {})}
      />
      {forbidden ? (
        <Alert role="status" tone="attention" title={t('sessions.list.forbiddenSpecification')} />
      ) : query.isError && !page ? (
        <Alert role="alert" tone="attention" title={t('sessions.list.failed')}>
          <Button variant="secondary" size="sm" onClick={() => void query.refetch()}>
            {t('common.retry')}
          </Button>
        </Alert>
      ) : !page ? null : page.items.length === 0 ? (
        <EmptyState variant="inline" title={t('sessions.list.emptyTask')} />
      ) : (
        <InformationList aria-labelledby="task-sessions-heading">
          {page.items.map((item) => (
            <SessionListRow
              key={item.sessionId}
              item={item}
              // On the Task's own screen, "1 task" would only repeat the screen it is on.
              ownTaskId={taskId}
              onOpen={(sessionId) =>
                void navigate({
                  to: '/sessions/$sessionId',
                  params: { sessionId },
                  search: { collection },
                })
              }
            />
          ))}
        </InformationList>
      )}
    </WorkspaceSection>
  );
}
