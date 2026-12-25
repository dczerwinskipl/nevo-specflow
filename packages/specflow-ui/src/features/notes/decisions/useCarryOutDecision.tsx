import { useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { CarryOutDecisionBody } from '@nevo/specflow-contracts/notes';
import { useAppServices } from '../../../app/useAppServices';
import { apiErrorCode, writeOutcomeUnknown } from '../../../shared/http/apiErrorCode';
import { sendRetained, type RequestAttempt } from '../../../shared/operations/retainedRequest';
import { invalidateAfterTaskChange } from '../../tasks/authoring/queries';
import { useOpenSession } from '../../tasks/execution/agent/useOpenSession';
import { invalidateAgentNotes } from '../read-model';
import { RunDecisionDialog } from './RunDecisionDialog';

/** A decided request whose agent the owner starts. */
export interface CarryOutTarget {
  readonly noteId: string;
  readonly title: string;
  /** The decision in force (its `decide` event). */
  readonly decisionId: string;
  /** The agent that asked is known and could be started: it carries the decision out. */
  readonly agentKnown: boolean;
}

type AgentOfDecision = Pick<CarryOutDecisionBody, 'provider' | 'model' | 'effort'>;
type Retained = Record<string, unknown> & { requestId: string };

/**
 * "Run with agent…" of a decided request: the agent that asked starts at once; where none is known
 * the owner chooses one first, as when it cannot start now. The started agent's Session opens. A request whose answer was lost
 * keeps its id, so pressing again never starts a second agent.
 */
export function useCarryOutDecision(specId: string): {
  readonly run: (target: CarryOutTarget) => void;
  /** The note whose agent is being started now. */
  readonly startingNoteId: string | undefined;
  /** Why the agent of this note was not started, unless the dialog says it. */
  readonly failureOf: (noteId: string) => Error | undefined;
  readonly dialog: ReactNode;
} {
  const { agentNotesApi } = useAppServices();
  const queryClient = useQueryClient();
  const openSession = useOpenSession();
  const [choosing, setChoosing] = useState<CarryOutTarget>();
  const [attempt] = useState<{ current: RequestAttempt<Retained> | null }>(() => ({
    current: null,
  }));
  const start = useMutation({
    mutationFn: ({ target, agent }: { target: CarryOutTarget; agent: AgentOfDecision }) =>
      sendRetained(
        attempt,
        { noteId: target.noteId, decision: target.decisionId, ...agent },
        ({ requestId }) =>
          agentNotesApi.carryOut(specId, target.noteId, {
            requestId,
            decision: target.decisionId,
            ...agent,
          }),
        'requestId',
        (error) => !writeOutcomeUnknown(error),
      ),
    onSuccess: ({ sessionId }) => {
      setChoosing(undefined);
      openSession?.(sessionId);
    },
    onError: (error, { target }) => {
      // The agent that asked cannot start now: another one may.
      if (apiErrorCode(error) === 'WORKFLOW_AGENT_UNAVAILABLE') {
        setChoosing(target);
      }
    },
    onSettled: () =>
      Promise.all([
        invalidateAgentNotes(queryClient, specId),
        invalidateAfterTaskChange(queryClient, specId),
      ]),
  });
  const startedNoteId = start.variables?.target.noteId;

  return {
    run: (target) => {
      if (start.isPending) {
        return;
      }

      start.reset();
      if (target.agentKnown) {
        start.mutate({ target, agent: {} });
      } else {
        setChoosing(target);
      }
    },
    startingNoteId: start.isPending ? startedNoteId : undefined,
    failureOf: (noteId) =>
      start.isError && !choosing && startedNoteId === noteId ? start.error : undefined,
    dialog: (
      <RunDecisionDialog
        key={choosing?.noteId ?? ''}
        specId={specId}
        title={choosing?.title}
        pending={start.isPending}
        error={start.error}
        onStart={(agent) => choosing && start.mutate({ target: choosing, agent })}
        onClose={() => setChoosing(undefined)}
      />
    ),
  };
}
