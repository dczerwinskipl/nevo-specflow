import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAppServices } from '../../../../app/useAppServices';
import { invalidateAfterTaskChange, taskAuthoringKeys } from '../../authoring/queries';
import type { WorkflowSubjectRef } from '../api';

/**
 * The subject's set-aside and discarded work (ADR 0037), under the Specification's Task cache scope: every
 * workflow command refreshes it with the subject (`invalidateAfterTaskChange`).
 */
export const securedWorkKey = ({ specId, taskId }: WorkflowSubjectRef) =>
  [...taskAuthoringKeys.all(specId), 'secured-work', taskId ?? null] as const;

/**
 * Every set-aside and discarded work of the Specification, its Tasks' included (newest first).
 * Without data the list is not read yet, or could not be read: neither means that there is none.
 * Opening the place that shows it again reads it again (`retryOnMount`).
 */
export function useSpecificationSecuredWork(specId: string) {
  const { workflowExecutionApi } = useAppServices();

  return useQuery({
    queryKey: [...taskAuthoringKeys.all(specId), 'secured-work', 'all'] as const,
    queryFn: ({ signal }) =>
      workflowExecutionApi.listSecuredWork({ specId }, signal, { all: true }),
    retryOnMount: true,
  });
}

/**
 * The subject's set-aside and discarded work, newest first, with Restore and Drop of one of them.
 * A list without data reads as in {@link useSpecificationSecuredWork}.
 */
export function useSecuredWork(subject: WorkflowSubjectRef) {
  const { workflowExecutionApi } = useAppServices();
  const queryClient = useQueryClient();
  const list = useQuery({
    queryKey: securedWorkKey(subject),
    queryFn: ({ signal }) => workflowExecutionApi.listSecuredWork(subject, signal),
    retryOnMount: true,
  });
  const refresh = () => invalidateAfterTaskChange(queryClient, subject.specId);
  const restore = useMutation({
    mutationFn: (attemptId: string) =>
      workflowExecutionApi.restoreSecuredWork(subject, { attemptId }),
    onSettled: refresh,
  });
  const drop = useDropSecuredWork(subject);

  return { list, restore, drop };
}

/** Drop of one of the subject's set-aside or discarded attempts (destructive), without its list. */
export function useDropSecuredWork(subject: WorkflowSubjectRef) {
  const { workflowExecutionApi } = useAppServices();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (attemptId: string) =>
      workflowExecutionApi.dropSecuredWork(subject, { attemptId, confirmDestructive: true }),
    onSettled: () => invalidateAfterTaskChange(queryClient, subject.specId),
  });
}
