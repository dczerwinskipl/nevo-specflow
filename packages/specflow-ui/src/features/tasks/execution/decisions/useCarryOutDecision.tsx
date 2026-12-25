import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { DecisionCarrier } from '@nevo/specflow-contracts/documents';
import type { CarryOutDecisionBody } from '@nevo/specflow-contracts/notes';
import { useAppServices } from '../../../../app/useAppServices';
import { writeOutcomeUnknown } from '../../../../shared/http/apiErrorCode';
import { sendRetained, type RequestAttempt } from '../../../../shared/operations/retainedRequest';
import { invalidateAfterTaskChange } from '../../authoring/queries';
import { useOpenSession } from '../agent/useOpenSession';
import { invalidateAgentNotes } from '../../../notes/read-model';
import { RunDecisionDialog } from './RunDecisionDialog';
import { anotherAgentHelps } from './StartFailure';

/** A decided request whose agent the owner starts. */
interface CarryOutTarget {
  readonly noteId: string;
  readonly title: string;
  /** The decision in force (its `decide` event). */
  readonly decisionId: string;
  /** The agent that asked is known and could be started: it carries the decision out. */
  readonly agentKnown: boolean;
}

/** What the page shows of a decision now: the one in force, and who carries it out. */
interface DecisionNow {
  readonly decisionId: string;
  readonly carrier: DecisionCarrier | undefined;
}

/** The last Session that worked on a decision. */
const lastSessionOf = (carrier: DecisionCarrier | undefined) =>
  carrier?.kind === 'session' || carrier?.kind === 'owner' ? carrier.sessionId : undefined;

type AgentOfDecision = Pick<CarryOutDecisionBody, 'provider' | 'model' | 'effort'>;
type Retained = Record<string, unknown> & { requestId: string };

/**
 * "Run with agent" of a decided request: the agent that asked starts at once; where none is known
 * the owner chooses one first, as when only another one can start now. The started agent's Session
 * opens. A request whose answer was lost keeps its id, so pressing again never starts a second agent,
 * until `now` shows a Session of that decision that was not there before.
 */
export function useCarryOutDecision(
  specId: string,
  now: (noteId: string) => DecisionNow | undefined,
): {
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
    mutationFn: ({
      target,
      agent,
    }: {
      target: CarryOutTarget;
      agent: AgentOfDecision;
      sessionBefore: string | undefined;
    }) =>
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
      if (anotherAgentHelps(error)) {
        setChoosing(target);
      }
    },
    onSettled: () =>
      Promise.all([
        invalidateAgentNotes(queryClient, specId),
        invalidateAfterTaskChange(queryClient, specId),
      ]),
  });
  const started = start.variables;
  const startedNoteId = started?.target.noteId;
  const shown = startedNoteId === undefined ? undefined : now(startedNoteId);
  // Somebody else carries the decision out, a Session worked on it since, or it is another decision.
  const movedOn =
    start.isError &&
    (shown?.carrier?.kind !== 'owner' ||
      shown.decisionId !== started?.target.decisionId ||
      lastSessionOf(shown.carrier) !== started.sessionBefore);
  const { reset } = start;
  useEffect(() => {
    if (movedOn) {
      attempt.current = null;
      reset();
      setChoosing(undefined);
    }
  }, [movedOn, attempt, reset]);

  const send = (target: CarryOutTarget, agent: AgentOfDecision) =>
    start.mutate({ target, agent, sessionBefore: lastSessionOf(now(target.noteId)?.carrier) });

  return {
    run: (target) => {
      if (start.isPending) {
        return;
      }

      start.reset();
      if (target.agentKnown) {
        send(target, {});
      } else {
        setChoosing(target);
      }
    },
    startingNoteId: start.isPending ? startedNoteId : undefined,
    failureOf: (noteId) =>
      start.isError && !movedOn && !choosing && startedNoteId === noteId ? start.error : undefined,
    dialog: (
      <RunDecisionDialog
        key={choosing?.noteId ?? ''}
        specId={specId}
        title={choosing?.title}
        pending={start.isPending}
        error={start.error}
        onStart={(agent) => choosing && send(choosing, agent)}
        onClose={() => setChoosing(undefined)}
      />
    ),
  };
}
