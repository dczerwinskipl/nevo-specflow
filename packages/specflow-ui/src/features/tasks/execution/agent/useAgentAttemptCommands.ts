import { useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { AgentStepExecutionResult } from '@nevo/specflow-contracts/workflow';
import { useAppServices } from '../../../../app/useAppServices';
import { invalidateAfterTaskChange } from '../../authoring/queries';
import type { WorkflowSubjectRef } from '../api';
import { commitResultKey } from '../commitResult';
import { workflowRefusalOf } from '../refusal';
import { newId } from '../../../../shared/ids/newId';
import { checkTurnOutcome } from './checkTurnOutcome';
import type { StartedSessionIntent } from './startedSessionIntent';

/**
 * One idempotency key per request, tied to its payload. A request whose answer was lost is sent
 * again with the same payload under the same key (the Runtime returns the recorded answer); another
 * payload is another request with a key of its own (a key is never reused for a different request).
 * Any other outcome ends it.
 */
export function useRequestKey() {
  const sent = useRef<{ readonly key: string; readonly payload: string }>(undefined);
  const lost = useRef(false);

  return {
    next: (payload: unknown) => {
      const shape = JSON.stringify(payload);
      const earlier = sent.current;
      sent.current =
        lost.current && earlier?.payload === shape ? earlier : { key: newId(), payload: shape };

      return sent.current.key;
    },
    settled: (error: unknown) => {
      lost.current = error !== undefined && workflowRefusalOf(error).outcomeUnknown;
    },
  };
}

export interface ConfirmRequest {
  readonly step: string;
  readonly attempt: number;
  readonly confirmsDigest: string;
  /** A held suspension's work (ADR 0037): set aside or discarded instead of committed, confirmed in its dialog. */
  readonly work?: 'commit' | 'set-aside' | 'discard';
  readonly confirmDestructive?: true;
}

export interface RejectRequest {
  readonly step: string;
  readonly attempt: number;
  readonly feedback: string;
  /** A held suspension's digest as shown: a Reject decides only the suspension the owner saw. */
  readonly rejectsDigest?: string;
}

/**
 * What the owner can do about an agent's attempt of one subject: stop it, continue it, check the
 * outcome of a Turn that may still run, retry the commit of its work, and confirm or reject its
 * result. Every command refreshes the subject afterwards (a refusal usually means the position moved).
 * `continueIntent` (the screen's): what a Continue or Retry start that answered does, settled at
 * mutation level before the refresh, whether or not the control that sent it is still shown.
 * `continueHold`: taken while a Continue or Retry start is in flight and released once it settled,
 * also at mutation level (the agent's Session holds its Composer with it).
 */
export function useAgentAttemptCommands(
  subject: WorkflowSubjectRef,
  headingId?: string,
  continueIntent?: StartedSessionIntent<AgentStepExecutionResult>,
  continueHold?: () => () => void,
) {
  const { workflowExecutionApi, managedSessionsApi } = useAppServices();
  const queryClient = useQueryClient();
  const { specId, taskId } = subject;
  const target: WorkflowSubjectRef = taskId === undefined ? { specId } : { specId, taskId };
  const refresh = () =>
    Promise.all([
      invalidateAfterTaskChange(queryClient, specId),
      queryClient.invalidateQueries({ queryKey: ['workflow', 'history', specId] }),
    ]);
  // After a command settles the control that was pressed may be gone: focus moves to the Now heading.
  const settle = async () => {
    await refresh();
    if (headingId) {
      document.getElementById(headingId)?.focus({ preventScroll: true });
    }
  };

  const stopKey = useRequestKey();
  const continueKey = useRequestKey();
  const confirmKey = useRequestKey();
  const rejectKey = useRequestKey();
  const outcomeKey = useRequestKey();

  const stop = useMutation({
    mutationFn: (attemptId: string) =>
      workflowExecutionApi.stopAgentExecution(target, {
        requestId: stopKey.next(attemptId),
        attemptId,
      }),
    onSettled: (_result, error) => {
      stopKey.settled(error ?? undefined);

      return settle();
    },
  });
  // A Continue, with the owner's note for the agent when they wrote one (same Turn of the attempt).
  const continueAttempt = useMutation({
    mutationFn: ({
      note,
      ...expected
    }: {
      readonly step: string;
      readonly attempt: number;
      readonly note?: string;
    }) =>
      workflowExecutionApi.startAgentExecution(target, {
        requestId: continueKey.next({ expected, note }),
        expected,
        ...(note !== undefined ? { message: note } : {}),
      }),
    onMutate: () => ({ token: continueIntent?.arm(), release: continueHold?.() }),
    onSuccess: (result, _request, context) => continueIntent?.settle(context?.token, result),
    onError: (_error, _request, context) => continueIntent?.release(context?.token),
    onSettled: (_result, error, _request, context) => {
      context?.release?.();
      continueKey.settled(error ?? undefined);

      return settle();
    },
  });
  const checkOutcome = useMutation({
    mutationFn: (turn: { readonly sessionId: string; readonly turnId: string }) =>
      checkTurnOutcome(managedSessionsApi, turn, outcomeKey.next(turn)),
    onSettled: (_result, error) => {
      outcomeKey.settled(error ?? undefined);

      return settle();
    },
  });
  const retryCommit = useMutation({
    mutationKey: commitResultKey(target, 'retry'),
    mutationFn: (attempt: { readonly step: string; readonly attempt: number }) =>
      workflowExecutionApi.retryAttemptCommit(target, attempt),
    onSettled: settle,
  });
  const confirm = useMutation({
    mutationKey: commitResultKey(target, 'confirm'),
    mutationFn: (request: ConfirmRequest) =>
      workflowExecutionApi.confirmResult(target, {
        requestId: confirmKey.next(request),
        ...request,
      }),
    onSettled: (_result, error) => {
      confirmKey.settled(error ?? undefined);

      return settle();
    },
  });
  const reject = useMutation({
    mutationKey: commitResultKey(target, 'reject'),
    mutationFn: (request: RejectRequest) =>
      workflowExecutionApi.rejectResult(target, { requestId: rejectKey.next(request), ...request }),
    onSettled: (_result, error) => {
      rejectKey.settled(error ?? undefined);

      return settle();
    },
  });

  const takeOver = useMutation({
    mutationFn: (attempt: { readonly step: string; readonly attempt: number }) =>
      workflowExecutionApi.takeOverAgentExecution(target, attempt),
    onSettled: settle,
  });

  return {
    stop,
    continueAttempt,
    checkOutcome,
    retryCommit,
    confirm,
    reject,
    takeOver,
    refresh,
    settle,
  };
}
