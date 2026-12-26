import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  AgentOption,
  AgentStepExecutionRequest,
  WorkflowActionProjection,
} from '@nevo/specflow-contracts/workflow';
import { AGENT_OWNER_NOTE_MAX_LENGTH } from '@nevo/specflow-contracts/documents';
import { useAppServices } from '../../../../app/useAppServices';
import { sendRetained, type RequestAttempt } from '../../../../shared/operations/retainedRequest';
import { writeOutcomeUnknown } from '../../../../shared/http/apiErrorCode';
import { invalidateAfterTaskChange } from '../../authoring/queries';
import { useOpenSession } from '../agent/useOpenSession';

/** The step new Tasks are drafted in, when the run may go back to it now. */
export interface TasksStep {
  readonly step: string;
  readonly title: string;
  /** The run waits at that step already: nothing goes back. */
  readonly here?: true;
}

/**
 * The step in which an agent drafts new Tasks (`produces: tasks`), as the workflow declares it.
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

  return (
    target && {
      step: target.step,
      title: target.title || target.step,
      ...(waitsAt(projection, target.step) ? { here: true as const } : {}),
    }
  );
}

/** Creating Tasks is no longer possible as the dialog said; nothing was started. */
export class TasksStepGoneError extends Error {}

/** The step has no agent of its own that can start now: the owner chooses one. Nothing was started. */
export class AgentChoiceNeededError extends Error {}

type Agent = Pick<AgentStepExecutionRequest, 'provider' | 'model' | 'effort'>;
type Retained = Record<string, unknown> & { requestId: string };
type StartBody = Omit<AgentStepExecutionRequest, 'requestId'>;

/** The Session a start without a choice of the owner works in, when its agent can start in it. */
function defaultSession(option: AgentOption): AgentStepExecutionRequest['session'] {
  if (option.kind === 'unavailable') {
    // The start says why it is refused.
    return { kind: 'fresh' };
  }

  const preferred = option.session?.preferred ?? { kind: 'fresh' as const };
  const usable =
    preferred.kind === 'reuse'
      ? option.session?.reuse.find((entry) => entry.sessionId === preferred.sessionId)
          ?.available !== false
      : !option.providerRequired && !option.modelRequired;

  return usable ? preferred : undefined;
}

const waitsAt = ({ position }: WorkflowActionProjection, step: string) =>
  position.kind === 'ready' && position.next?.step.id === step;

/**
 * New Tasks in one go: the run returns to the step that drafts them, with what they are for as its
 * feedback, and the step's agent starts; its Session opens. When the run waits at that step already,
 * the agent gets it as the owner's message instead, so the feedback the step was sent back with stays.
 * A repeat after this dialog's own return only starts the agent.
 */
export function useCreateTasks(specId: string) {
  const { taskAuthoringApi, workflowExecutionApi } = useAppServices();
  const queryClient = useQueryClient();
  const openSession = useOpenSession();
  /** The return was made: what is left is the agent. */
  const [returned, setReturned] = useState(false);
  /** What was sent last was the agent's start: an error is about it. */
  const [starting, setStarting] = useState(false);
  const [sent] = useState<{
    current: RequestAttempt<Retained> | null;
    body?: StartBody;
    agent?: Agent | undefined;
    returned?: boolean;
  }>(() => ({ current: null }));

  /** Where the run has to be for the start; gives what the return did not tell the agent. */
  const prepare = async (step: string, reason: string): Promise<string | undefined> => {
    if (sent.returned) {
      return undefined;
    }

    const projection = await taskAuthoringApi.specificationActions(specId);
    if (tasksStepOf(projection)?.step !== step) {
      throw new TasksStepGoneError();
    }

    if (waitsAt(projection, step) && reason.length <= AGENT_OWNER_NOTE_MAX_LENGTH) {
      return reason;
    }

    const result = await workflowExecutionApi.returnTo({ specId }, { step, reason });
    if (result.kind === 'return-requested') {
      // An agent started meanwhile: the run returns once it has stopped.
      throw new TasksStepGoneError();
    }

    sent.returned = true;
    setReturned(true);

    return undefined;
  };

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
      // A start whose answer was lost is sent again as it was.
      const same = JSON.stringify(agent) === JSON.stringify(sent.agent);
      if (sent.current === null || !same || !sent.body) {
        setStarting(false);
        const message = await prepare(step, reason);
        setStarting(true);
        const session = agent
          ? { kind: 'fresh' as const }
          : defaultSession((await workflowExecutionApi.checkAgentExecution({ specId })).agent);
        if (!session) {
          throw new AgentChoiceNeededError();
        }

        sent.agent = agent;
        sent.body = {
          expected: { step },
          session,
          ...agent,
          ...(message !== undefined ? { message } : {}),
        };
      }

      const body = sent.body;

      return sendRetained(
        sent,
        body,
        ({ requestId }) =>
          workflowExecutionApi.startAgentExecution({ specId }, { requestId, ...body }),
        'requestId',
        (error) => !writeOutcomeUnknown(error),
      );
    },
    onSuccess: ({ sessionId }) => openSession?.(sessionId),
    onSettled: () => invalidateAfterTaskChange(queryClient, specId),
  });

  return {
    create,
    /** What the agent is told was sent already: changing it now would reach nobody. */
    locked: returned || (starting && create.isError && writeOutcomeUnknown(create.error)),
    starting,
    reset: () => {
      sent.current = null;
      delete sent.body;
      delete sent.agent;
      delete sent.returned;
      setReturned(false);
      setStarting(false);
      create.reset();
    },
  };
}
