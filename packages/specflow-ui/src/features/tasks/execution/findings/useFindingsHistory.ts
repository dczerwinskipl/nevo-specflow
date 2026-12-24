import { useEffect } from 'react';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { useWorkflowHistory } from '../agent/useWorkflowHistory';
import type { WorkflowSubjectRef } from '../api';
import { findingsMarkOf } from './findingsModel';

/**
 * The history that names who answered a finding and the steps. Only the projection is polled, so
 * the history is read again when the projection shows a newer attempt or finding.
 */
export function useFindingsHistory(
  subject: WorkflowSubjectRef,
  projection: WorkflowActionProjection | undefined,
  enabled = true,
) {
  const history = useWorkflowHistory(subject, enabled);
  const { refetch } = history;
  const mark = enabled && projection ? findingsMarkOf(projection) : undefined;
  useEffect(() => {
    if (mark !== undefined) {
      // A first read still on its way is shared, not repeated.
      void refetch();
    }
  }, [mark, refetch]);

  return history;
}
