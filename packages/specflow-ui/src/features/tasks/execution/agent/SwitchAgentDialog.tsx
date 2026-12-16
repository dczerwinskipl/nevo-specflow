import { useState, type ReactNode } from 'react';

import type { WorkflowSubjectRef } from '../api';
import { AgentStartDialog } from './AgentStartDialog';
import { useStartedSessionIntent } from './startedSessionIntent';
import type { SwitchFrom } from './switchAgent';
import { useOpenSession } from './useOpenSession';
import type { AgentStartOutcome } from './useAgentStart';

/** What opens Switch agent…: attempt A as the screen shows it, and its step's title. */
export interface SwitchRequest extends SwitchFrom {
  readonly stepTitle: string;
}

/**
 * Switch agent… for one subject, hosted above the state that opened it: the interrupt moves the
 * subject from "stopped" to "ready to continue" while the dialog still starts the next agent, so
 * the dialog outlives that change. A start that answered opens the new Session, as Run with agent
 * does.
 */
export function useSwitchAgentDialog(subject: WorkflowSubjectRef): {
  readonly open: (request: SwitchRequest) => void;
  readonly dialog: ReactNode;
} {
  const openSession = useOpenSession();
  const intent = useStartedSessionIntent<AgentStartOutcome>(
    `switch:${subject.specId}:${subject.taskId ?? ''}`,
    (result) => {
      if (result.kind !== 'earlier-attempt') {
        openSession?.(result.sessionId);
      }
    },
  );
  const [request, setRequest] = useState<SwitchRequest>();

  return {
    open: setRequest,
    dialog: request ? (
      <AgentStartDialog
        key={`${request.step}:${request.attempt}:${request.discard === true ? 'discard' : 'commit'}`}
        subject={subject}
        step={{ id: request.step, title: request.stepTitle }}
        open
        intent={intent}
        switchFrom={request}
        onOpenChange={(open) => !open && setRequest(undefined)}
      />
    ) : null,
  };
}
