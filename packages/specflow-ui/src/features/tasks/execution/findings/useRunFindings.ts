import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useAppServices } from '../../../../app/useAppServices';
import type { WorkflowSubjectRef } from '../api';

/**
 * Every finding of the subject's run, for its closed ones (the projection only counts them). The
 * count is part of the key, so a finding closed meanwhile is read as soon as the projection counts
 * it; the previous list stays in view until then.
 */
export function useRunFindings(subject: WorkflowSubjectRef, closed: number, enabled: boolean) {
  const { workflowExecutionApi } = useAppServices();

  return useQuery({
    queryKey: ['workflow', 'findings', subject.specId, subject.taskId ?? null, closed] as const,
    queryFn: ({ signal }) => workflowExecutionApi.findings(subject, signal),
    placeholderData: keepPreviousData,
    retry: false,
    enabled,
  });
}
