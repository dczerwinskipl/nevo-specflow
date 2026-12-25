import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AgentStepExecutionRequest,
  AgentStepExecutionResult,
} from '@nevo/specflow-contracts/workflow';
import { useAppServices } from '../../../../app/useAppServices';
import { invalidateAfterTaskChange } from '../../authoring/queries';
import type { WorkflowSubjectRef } from '../api';
import { workflowRefusalOf } from '../refusal';
import { newId } from '../../../../shared/ids/newId';
import { providerChecking } from './agentAttempt';
import { POLL_MS } from './usePolling';
import type { StartedSessionIntent } from './startedSessionIntent';

/**
 * What the owner chose: where a new attempt works (ADR 0030) and, for a new Session, its agent; a
 * Continue of the active attempt names nothing.
 */
export type AgentChoice = Pick<
  AgentStepExecutionRequest,
  'provider' | 'model' | 'effort' | 'session' | 'asRecommended'
>;

/**
 * What a start answered: the Runtime's result, or `earlier-attempt` when a request whose answer was
 * lost turned out to have started the attempt (the owner is shown that one instead).
 */
export type AgentStartOutcome = AgentStepExecutionResult | { readonly kind: 'earlier-attempt' };

function sameChoice(request: AgentStepExecutionRequest, choice: AgentChoice): boolean {
  return (
    request.provider === choice.provider &&
    request.model === choice.model &&
    request.effort === choice.effort &&
    JSON.stringify(request.session ?? null) === JSON.stringify(choice.session ?? null)
  );
}

/**
 * Run with agent for one subject: the check the dialog reads when it opens (the Runtime's answer
 * about the checkout and the agent, never cached) and the start. A refusal refreshes the subject too:
 * it usually means the position moved. `handOver` (Hand to agent): the owner's attempt the start
 * ends; the agent's next attempt of the step starts. `intent` (the screen's): what a start that
 * answered does, settled here at mutation level so it runs even once the dialog is gone (the start
 * moved the workflow on), and before the refresh.
 */
export function useAgentStart(
  subject: WorkflowSubjectRef,
  stepId: string,
  open: boolean,
  handOver?: { readonly attempt: number },
  intent?: StartedSessionIntent<AgentStartOutcome>,
) {
  const { workflowExecutionApi } = useAppServices();
  const queryClient = useQueryClient();
  const { specId, taskId } = subject;
  const target: WorkflowSubjectRef = taskId === undefined ? { specId } : { specId, taskId };
  // The request whose answer was lost: its retry resends exactly it, under the same idempotency key.
  const lost = useRef<AgentStepExecutionRequest>(undefined);
  // The request in flight, so its live stages can be watched while it runs.
  const [sending, setSending] = useState<string>();

  const check = useQuery({
    queryKey: ['workflow', 'agent-check', specId, taskId ?? null],
    queryFn: ({ signal }) => workflowExecutionApi.checkAgentExecution(target, signal),
    enabled: open,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: true,
    // A provider the Runtime is still checking (it just started) passes by itself: read again.
    refetchInterval: (query) => (providerChecking(query.state.data?.agent) ? POLL_MS : false),
    refetchIntervalInBackground: false,
  });

  // A refusal was not applied, so the next request is a new one; a lost answer keeps the request.
  const send = async (request: AgentStepExecutionRequest) => {
    setSending(request.requestId);
    try {
      const result = await workflowExecutionApi.startAgentExecution(target, request);
      lost.current = undefined;

      return result;
    } catch (error) {
      lost.current = workflowRefusalOf(error).outcomeUnknown ? request : undefined;

      throw error;
    }
  };

  const start = useMutation({
    mutationFn: async (choice: AgentChoice): Promise<AgentStartOutcome> => {
      const earlier = lost.current;
      if (earlier && sameChoice(earlier, choice)) {
        return send(earlier);
      }

      let position = check.data?.position;
      if (earlier) {
        // Another choice than the request whose answer was lost: that request is resolved first.
        // If it started an attempt, the attempt is shown; another one is never started beside it.
        const reread = await check.refetch({ throwOnError: true });
        lost.current = undefined;
        position = reread.data?.position;
        // A new attempt (a start, or a hand to the agent) that was made shows as the agent's attempt.
        if (
          (earlier.expected.attempt === undefined || earlier.expected.handOver === true) &&
          position?.step === stepId &&
          position.attempt !== undefined &&
          position.handOver !== true
        ) {
          return { kind: 'earlier-attempt' };
        }
      }

      const request: AgentStepExecutionRequest = {
        requestId: newId(),
        expected: {
          step: stepId,
          // Hand to agent names the owner's attempt it was opened for; a moved run is refused.
          ...(handOver
            ? { attempt: handOver.attempt, handOver: true as const }
            : position?.step === stepId && position.attempt !== undefined
              ? { attempt: position.attempt }
              : {}),
        },
        ...choice,
      };

      return send(request);
    },
    onMutate: () => intent?.arm(),
    onSuccess: (result, _choice, token) => intent?.settle(token, result),
    onError: (_error, _choice, token) => intent?.release(token),
    onSettled: () => invalidateAfterTaskChange(queryClient, specId),
  });

  return {
    check,
    start,
    /** The live stages of the start in flight (the Runtime's stream), when the backend has one. */
    progressUrl:
      start.isPending && sending !== undefined
        ? workflowExecutionApi.agentExecutionEventsUrl?.(target, sending)
        : undefined,
  };
}
