import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  AgentStepExecutionRequest,
  WorkflowActionProjection,
} from '@nevo/specflow-contracts/workflow';
import { useAppServices } from '../../../../app/useAppServices';
import { sendRetained, type RequestAttempt } from '../../../../shared/operations/retainedRequest';
import { writeOutcomeUnknown } from '../../../../shared/http/apiErrorCode';
import { invalidateAfterTaskChange } from '../../authoring/queries';
import { useOpenSession } from '../agent/useOpenSession';

/** The step new Tasks are drafted in, when the run may go back to it now. */
export interface TasksStep {
  readonly step: string;
  readonly title: string;
}

/**
 * The step a return to which drafts new Tasks (`produces: tasks`), as the workflow declares it.
 * None while an agent's attempt or a result that waits for the owner would be ended by the return.
 */
export function tasksStepOf(
  projection: WorkflowActionProjection | undefined,
): TasksStep | undefined {
  const offer = projection?.actions.return;
  const position = projection?.position;
  if (
    !offer ||
    offer.unavailable !== undefined ||
    position?.kind === 'awaiting-confirmation' ||
    (position?.kind === 'active' && projection?.agentAttempt)
  ) {
    return undefined;
  }

  const target = offer.targets.find((candidate) => candidate.producesTasks);

  return target && { step: target.step, title: target.title || target.step };
}

type Agent = Pick<AgentStepExecutionRequest, 'provider' | 'model' | 'effort'>;
type Retained = Record<string, unknown> & { requestId: string };

/**
 * New Tasks in one go: the run returns to the step that drafts them, with what they are for as its
 * feedback, and the step's agent starts; its Session opens. A repeat never returns twice: when the
 * run already waits at that step, only the agent is started.
 */
export function useCreateTasks(specId: string) {
  const { taskAuthoringApi, workflowExecutionApi } = useAppServices();
  const queryClient = useQueryClient();
  const openSession = useOpenSession();
  /** The return was made: what is left is the agent. */
  const [returned, setReturned] = useState(false);
  const [attempt] = useState<{ current: RequestAttempt<Retained> | null }>(() => ({
    current: null,
  }));
  const create = useMutation({
    mutationFn: async ({
      step,
      reason,
      agent,
    }: {
      readonly step: string;
      readonly reason: string;
      readonly agent?: Agent;
    }) => {
      const { position } = await taskAuthoringApi.specificationActions(specId);
      const there = position.kind === 'ready' && position.next?.step.id === step;
      if (!there && attempt.current === null) {
        await workflowExecutionApi.returnTo({ specId }, { step, reason });
      }

      setReturned(true);

      return sendRetained(
        attempt,
        { expected: { step }, ...agent },
        ({ requestId }) =>
          workflowExecutionApi.startAgentExecution(
            { specId },
            { requestId, expected: { step }, ...agent },
          ),
        'requestId',
        (error) => !writeOutcomeUnknown(error),
      );
    },
    onSuccess: ({ sessionId }) => openSession?.(sessionId),
    onSettled: () => invalidateAfterTaskChange(queryClient, specId),
  });

  return {
    create,
    returned,
    reset: () => {
      attempt.current = null;
      setReturned(false);
      create.reset();
    },
  };
}
