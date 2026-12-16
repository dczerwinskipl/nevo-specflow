import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAppServices } from '../../../../app/useAppServices';
import { invalidateAfterTaskChange, taskAuthoringKeys } from '../../authoring/queries';
import type { WorkflowSubjectRef } from '../api';

/**
 * The subject's discarded work (ADR 0037), under the Specification's Task cache scope: every
 * workflow command refreshes it with the subject (`invalidateAfterTaskChange`).
 */
export const discardedWorkKey = ({ specId, taskId }: WorkflowSubjectRef) =>
  [...taskAuthoringKeys.all(specId), 'discarded-work', taskId ?? null] as const;

/** The subject's discarded work, newest first, with Restore and Drop of one of them. */
export function useDiscardedWork(subject: WorkflowSubjectRef) {
  const { workflowExecutionApi } = useAppServices();
  const queryClient = useQueryClient();
  const list = useQuery({
    queryKey: discardedWorkKey(subject),
    queryFn: ({ signal }) => workflowExecutionApi.listDiscardedWork(subject, signal),
  });
  const refresh = () => invalidateAfterTaskChange(queryClient, subject.specId);
  const restore = useMutation({
    mutationFn: (attemptId: string) =>
      workflowExecutionApi.restoreDiscardedWork(subject, { attemptId }),
    onSettled: refresh,
  });
  const drop = useMutation({
    mutationFn: (attemptId: string) =>
      workflowExecutionApi.dropDiscardedWork(subject, { attemptId, confirmDestructive: true }),
    onSettled: refresh,
  });

  return { list, restore, drop };
}
