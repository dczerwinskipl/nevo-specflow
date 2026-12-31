import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CloseFilesChoice, CloseResult, PendingClose } from '@nevo/specflow-contracts/specs';
import { isApiError } from '../../../../../api';
import { useAppServices } from '../../../../../app/useAppServices';
import { closingRefresh } from '../../../../specs/read-model';
import type { CloseOperation } from '../../api';
import { workflowRefusalOf, type WorkflowRefusal } from '../../refusal';
import { closeKeys, invalidateAfterClose } from './closeQueries';

/** Whether SpecFlow goes on with it by itself. */
const goesOn = (data: PendingClose | undefined) =>
  data?.operation !== undefined && 'closing' in data.operation && Boolean(data.operation.closing);

/**
 * The Close of the Specification that is to be finished. A person who cannot close it has none. What is
 * known of it is never fresh enough: it can be the first answer of a Close that went on since.
 */
export function usePendingClose(
  specId: string,
  { enabled = true }: { readonly enabled?: boolean } = {},
) {
  const { workflowExecutionApi } = useAppServices();

  return useQuery({
    queryKey: closeKeys.pending(specId),
    queryFn: ({ signal }) => workflowExecutionApi.pendingClose(specId, signal),
    enabled,
    retry: false,
    staleTime: 0,
    refetchInterval: ({ state }) => closingRefresh(goesOn(state.data)).interval,
    refetchOnWindowFocus: ({ state }) => closingRefresh(goesOn(state.data)).onReturn,
  });
}

/**
 * What the Runtime recorded about a Close this dialog has no answer of: the one to be finished,
 * else the one it sent (absent when it changed nothing).
 */
export function useRecordedClose(
  specId: string,
  {
    enabled,
    sent,
  }: {
    readonly enabled: boolean;
    readonly sent?: Pick<CloseResult, 'kind' | 'operationId'>;
  },
) {
  const { workflowExecutionApi } = useAppServices();

  return useQuery<PendingClose>({
    queryKey: closeKeys.recorded(specId, sent?.operationId),
    queryFn: async ({ signal }) => {
      const pending = await workflowExecutionApi.pendingClose(specId, signal);
      if (pending.operation || sent === undefined) {
        return pending;
      }

      try {
        return { operation: await workflowExecutionApi.closeOperation(specId, sent, signal) };
      } catch (error) {
        if (isApiError(error) && error.kind === 'not-found') {
          return {};
        }

        throw error;
      }
    },
    enabled,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}

/** Whether a Close that stopped on its way has already archived the Specification. */
export function useIsArchived(specId: string, { enabled }: { readonly enabled: boolean }): boolean {
  const { specsOverviewApi } = useAppServices();
  const archived = useQuery({
    queryKey: closeKeys.archived(specId),
    queryFn: async ({ signal }) => {
      const { items } = await specsOverviewApi.getOverview('archive', signal);

      return items.some(({ id }) => id === specId);
    },
    enabled,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });

  return archived.data ?? false;
}

export interface ContinuedClose {
  /** The last answer; it stays while the next request runs. */
  readonly operation?: CloseOperation;
  /** The files to decide about are not the ones the person was shown. */
  readonly filesChanged: boolean;
  readonly refusal?: WorkflowRefusal;
  readonly isPending: boolean;
  /** The request that runs is not the one that keeps the worktree. */
  readonly removes: boolean;
  readonly send: (operation: CloseOperation, files?: CloseFilesChoice) => void;
  /** The same request again. */
  readonly retry: () => void;
  /** What refused it is over; the last answer stays. */
  readonly forgetRefusal: () => void;
  readonly reset: () => void;
}

/**
 * Continues an unfinished Close, mostly the removal of its worktree. The answer replaces what
 * `close/pending` says, which never lists the files.
 */
export function useContinueClose(specId: string, onCompleted?: () => void): ContinuedClose {
  const { workflowExecutionApi } = useAppServices();
  const queryClient = useQueryClient();
  const [answer, setAnswer] = useState<{
    readonly operation: CloseOperation;
    readonly filesChanged: boolean;
  }>();
  const resume = useMutation({
    mutationFn: ({
      operation,
      files,
    }: {
      readonly operation: CloseOperation;
      readonly files?: CloseFilesChoice;
    }) => workflowExecutionApi.resumeClose(specId, operation, files),
    onSuccess: (operation, sent) => {
      setAnswer({
        operation,
        filesChanged: sent.files !== undefined && operation.cleanup?.files !== undefined,
      });
      queryClient.setQueryData<PendingClose>(
        closeKeys.pending(specId),
        operation.status === 'completed' ? {} : { operation },
      );
      if (operation.status === 'completed') {
        onCompleted?.();
      }
    },
    onError: () => queryClient.invalidateQueries({ queryKey: closeKeys.pending(specId) }),
    onSettled: () => {
      // The answer shows at once; it does not wait for the lists to be read again.
      void invalidateAfterClose(queryClient, specId);
    },
  });

  return {
    ...(answer ? { operation: answer.operation } : {}),
    filesChanged: answer?.filesChanged ?? false,
    ...(resume.isError ? { refusal: workflowRefusalOf(resume.error) } : {}),
    isPending: resume.isPending,
    removes: resume.isPending && resume.variables.files?.worktree !== 'keep',
    send: (operation, files) => resume.mutate({ operation, ...(files ? { files } : {}) }),
    retry: () => resume.variables && resume.mutate(resume.variables),
    forgetRefusal: resume.reset,
    reset: () => {
      setAnswer(undefined);
      resume.reset();
    },
  };
}
