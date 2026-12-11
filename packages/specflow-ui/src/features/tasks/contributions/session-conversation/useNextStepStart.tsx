import { useState, type ReactNode } from 'react';
import { AgentStartDialog } from '../../execution/agent/AgentStartDialog';
import { useOpenSession } from '../../execution/agent/useOpenSession';
import { useStartedSessionIntent } from '../../execution/agent/startedSessionIntent';
import type { AgentStartOutcome } from '../../execution/agent/useAgentStart';
import type { NextStepStart } from './nextStep';

/**
 * Run with agent for the step that comes after a Session's attempt, the same wherever it is offered
 * (the Session's notice, the next step's preview): the Now block's start dialog, kept for the step
 * the owner clicked while the projection changes under it; the start's answer opens the agent's new
 * Session (an earlier attempt it turned out to be is read again). Closing the dialog, leaving the
 * place it was opened from or switching subject withdraws following it.
 */
export function useNextStepStart({
  place,
  sessionId,
  specId,
  taskId,
  enabled,
  refetch,
}: {
  /** Where the start is offered: each place keeps its own intent. */
  readonly place: string;
  readonly sessionId: string;
  readonly specId: string;
  readonly taskId: string | undefined;
  /** Nothing starts for an archived Specification. */
  readonly enabled: boolean;
  readonly refetch: () => unknown;
}): { readonly run: (next: NextStepStart) => void; readonly dialog: ReactNode } {
  const openSession = useOpenSession();
  const intent = useStartedSessionIntent<AgentStartOutcome>(
    `${sessionId}:${place}:${specId}:${taskId ?? ''}`,
    (result) => {
      if (result.kind === 'earlier-attempt') {
        void refetch();
      } else {
        openSession?.(result.sessionId);
      }
    },
  );
  const [starting, setStarting] = useState<NextStepStart | undefined>(undefined);
  const dialog =
    starting && enabled ? (
      <AgentStartDialog
        subject={taskId === undefined ? { specId } : { specId, taskId }}
        step={{ id: starting.id, title: starting.title }}
        archetype={starting.archetype}
        {...(starting.session ? { initialSession: starting.session } : {})}
        {...(starting.reuse ? { knownReuse: starting.reuse } : {})}
        viewedSessionId={sessionId}
        open
        intent={intent}
        onOpenChange={(open) => !open && setStarting(undefined)}
      />
    ) : null;

  return { run: setStarting, dialog };
}
