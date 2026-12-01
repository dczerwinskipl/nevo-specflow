import { useSpecificationWorkflowTimeline, type FeedbackRef } from '../../../tasks';
import { useAppServices } from '../../../../app/useAppServices';
import { useOperationsList } from '../../../../shared/operations/panel/useOperationsList';
import { specificationOperationsUrl } from '../../read-model/operations';
import { ActivityHistory, type ActivityHistoryProps } from './ActivityHistory';
import { withCreatedTime } from './presentActivity';

/**
 * The Specification's Activity history, the same on the Overview's Secondary and on the stacked
 * phone screen: its events and its workflow history in one timeline ({@link ActivityHistory}).
 * "Specification created" says its time of day while the Runtime still records the Create that
 * made it (the manifest keeps only the date).
 */
export function SpecificationActivityHistory({
  specId,
  onOpenFeedback,
  onOpenDoc,
  events,
  ...props
}: Omit<ActivityHistoryProps, 'workflow' | 'showHeading'> & {
  readonly specId: string;
  /** Opens a feedback in the shared Feedback view (an entry's View feedback). */
  readonly onOpenFeedback?: ((ref: FeedbackRef) => void) | undefined;
}) {
  const workflow = useSpecificationWorkflowTimeline(specId, onOpenDoc);
  const { operationsApi } = useAppServices();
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
      events={withCreatedTime(events, create?.finishedAt ?? create?.updatedAt)}
      showHeading={false}
      workflow={{ ...workflow, specId, openFeedback: onOpenFeedback }}
      {...(onOpenDoc ? { onOpenDoc } : {})}
    />
  );
}
