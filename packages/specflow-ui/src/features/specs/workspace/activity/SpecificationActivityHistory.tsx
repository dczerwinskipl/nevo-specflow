import {
  useSpecificationWorkflowTimeline,
  type FeedbackRef,
  type OpenCommitChanges,
} from '../../../tasks';
import { useAppServices } from '../../../../app/useAppServices';
import { useOperationsList } from '../../../../shared/operations/panel/useOperationsList';
import { specificationOperationsUrl } from '../../read-model/operations';
import { ActivityHistory, type ActivityHistoryProps } from './ActivityHistory';
import { withCreatedTime } from './presentActivity';
import { sessionTitleOf } from '../../../sessions';
import { useSpecificationWorkspace, type SessionSummary } from '../../read-model';
import type { ActivityEvent } from '../../read-model/model';

/**
 * An agent step Session's "Session started" by the name the Sessions list gives it: its step and
 * Task, the attempt left to the facts ("Review · Sign-in screen", never "Review · attempt 1 · …").
 */
function withSessionNames(
  events: readonly ActivityEvent[],
  sessions: readonly SessionSummary[] | undefined,
): readonly ActivityEvent[] {
  return events.map((event) => {
    const session =
      event.kind === 'session'
        ? sessions?.find((candidate) => candidate.id === event.targetId)
        : undefined;
    const title = session?.agentStep
      ? sessionTitleOf(event.title || undefined, session.agentStep)
      : undefined;

    return title ? { ...event, title } : event;
  });
}

/**
 * The Specification's Activity history, the same on the Overview's Secondary and on the stacked
 * phone screen: its events and its workflow history in one timeline ({@link ActivityHistory}).
 * "Specification created" says its time of day while the Runtime still records the Create that
 * made it (the manifest keeps only the date).
 */
export function SpecificationActivityHistory({
  specId,
  onOpenFeedback,
  onViewChanges,
  onOpenDoc,
  events,
  ...props
}: Omit<ActivityHistoryProps, 'workflow' | 'showHeading'> & {
  readonly specId: string;
  /** Opens a feedback in the shared Feedback view (an entry's View feedback). */
  readonly onOpenFeedback?: ((ref: FeedbackRef) => void) | undefined;
  /** Opens a committed attempt's changes (an entry's View changes). */
  readonly onViewChanges?: OpenCommitChanges | undefined;
}) {
  const workflow = useSpecificationWorkflowTimeline(specId, onOpenDoc);
  const { operationsApi, specificationApi } = useAppServices();
  const sessions = useSpecificationWorkspace(specId, specificationApi).data?.sessions;
  const operations = useOperationsList({ api: operationsApi, listUrl: specificationOperationsUrl });
  const create = operations.list?.items.find(
    (item) =>
      item.kind === 'specification-create' &&
      item.status === 'completed' &&
      item.subject?.specId === specId,
  );

  return (
    <ActivityHistory
      {...props}
      events={withSessionNames(
        withCreatedTime(events, create?.finishedAt ?? create?.updatedAt),
        sessions,
      )}
      showHeading={false}
      workflow={{ ...workflow, specId, openFeedback: onOpenFeedback, viewChanges: onViewChanges }}
      {...(onOpenDoc ? { onOpenDoc } : {})}
    />
  );
}
