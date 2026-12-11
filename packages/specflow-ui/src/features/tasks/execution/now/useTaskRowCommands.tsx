import { useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAppServices } from '../../../../app/useAppServices';
import { newId } from '../../../../shared/ids/newId';
import { invalidateAfterTaskChange, taskAuthoringKeys } from '../../authoring/queries';
import { AgentStartDialog } from '../agent/AgentStartDialog';
import type { AgentStartOutcome } from '../agent/useAgentStart';
import type { StartedSessionIntent } from '../agent/startedSessionIntent';
import { useOpenSession } from '../agent/useOpenSession';

/**
 * The Task's state moved on since the row was read: the command no longer applies (no attempt to
 * stop, no Turn to check, no step to start). The row says so and the page reads again.
 */
export class RowMovedOn extends Error {
  constructor() {
    super('The task moved on since the row was read.');
    this.name = 'RowMovedOn';
  }
}

/** What happened to the last command a row sent, until the row sends another. */
export interface RowFailure {
  readonly taskId: string;
  readonly error: unknown;
}

interface AgentDialog {
  readonly taskId: string;
  readonly step: { readonly id: string; readonly title: string };
  readonly archetype?: string;
  readonly intent: StartedSessionIntent<AgentStartOutcome>;
}

/**
 * The commands of the Specification NOW's Task rows, each the existing operation of that Task:
 * Stop agent and Check outcome act on the Task's current attempt, Run with agent opens the existing
 * `AgentStartDialog` for the step the Task can start. The Task's projection is read when the owner
 * acts (never per row on every refresh); the operation re-judges and its typed refusal says why when
 * the state moved on.
 *
 * `starting` follows an agent start from the moment it is sent until it settled (the dialog may be
 * closed meanwhile), so the row says "Creating session…" and offers no second launch; `settledAt`
 * keeps it until the workspace read after it shows the attempt.
 */
export function useTaskRowCommands(specId: string) {
  const { taskAuthoringApi, workflowExecutionApi, managedSessionsApi } = useAppServices();
  const queryClient = useQueryClient();
  const openSession = useOpenSession();
  const [dialog, setDialog] = useState<AgentDialog>();
  const [starting, setStarting] = useState<ReadonlyMap<string, number>>(new Map());
  const [settledAt, setSettledAt] = useState<ReadonlyMap<string, number>>(new Map());
  const [failure, setFailure] = useState<RowFailure>();
  // Every command says what happened when it fails (a typed refusal, or that the Task moved on), and
  // the page reads again; sending another clears it (explain before action, spec §5.6).
  const reporting = {
    onMutate: (taskId: string) => {
      setFailure((current) => (current?.taskId === taskId ? undefined : current));
    },
    onError: (error: unknown, taskId: string) => {
      setFailure({ taskId, error });
    },
  };

  const projectionOf = (taskId: string) =>
    queryClient.fetchQuery({
      queryKey: taskAuthoringKeys.taskActions(specId, taskId),
      queryFn: ({ signal }) => taskAuthoringApi.taskActions(specId, taskId, signal),
      staleTime: 0,
    });
  const refresh = () => invalidateAfterTaskChange(queryClient, specId);

  const stop = useMutation({
    mutationFn: async (taskId: string) => {
      const attemptId = (await projectionOf(taskId)).agentAttempt?.attemptId;
      if (!attemptId) {
        throw new RowMovedOn();
      }

      await workflowExecutionApi.stopAgentExecution(
        { specId, taskId },
        { requestId: newId(), attemptId },
      );
    },
    ...reporting,
    onSettled: refresh,
  });
  const checkOutcome = useMutation({
    mutationFn: async (taskId: string) => {
      const view = (await projectionOf(taskId)).agentAttempt;
      if (!view?.turn) {
        throw new RowMovedOn();
      }

      await managedSessionsApi.reconcile(view.sessionId, view.turn.turnId, newId());
    },
    ...reporting,
    onSettled: refresh,
  });
  const openAgent = useMutation({
    mutationFn: async (taskId: string) => {
      const { position } = await projectionOf(taskId);
      const next =
        position.kind === 'ready' || position.kind === 'not-started' ? position.next : undefined;
      if (!next) {
        throw new RowMovedOn();
      }

      setDialog({
        taskId,
        step: { id: next.step.id, title: next.step.title },
        ...(next.agent.launch?.archetype ? { archetype: next.agent.launch.archetype } : {}),
        intent: startIntent(taskId),
      });
    },
    ...reporting,
    onError: (error: unknown, taskId: string) => {
      reporting.onError(error, taskId);
      void refresh();
    },
  });

  /** An intent that marks the Task's row as starting while its start is in flight. */
  function startIntent(taskId: string): StartedSessionIntent<AgentStartOutcome> {
    let token = 0;
    let openOnSettle = true;
    const done = (at: number | undefined) => {
      setStarting((current) => {
        const nextMap = new Map(current);
        nextMap.delete(taskId);

        return nextMap;
      });
      if (at !== undefined) {
        setSettledAt((current) => new Map(current).set(taskId, at));
      }
    };

    return {
      arm: () => {
        token = Date.now();
        openOnSettle = true;
        setStarting((current) => new Map(current).set(taskId, token));

        return token;
      },
      cancel: () => {
        openOnSettle = false;
      },
      settle: (settled, result) => {
        if (settled !== token) {
          return;
        }

        done(Date.now());
        if (openOnSettle && result.kind !== 'earlier-attempt') {
          openSession?.(result.sessionId);
        }
      },
      release: (released) => {
        if (released === token) {
          done(undefined);
        }
      },
    };
  }

  const dialogs: ReactNode = dialog ? (
    <AgentStartDialog
      key={dialog.taskId}
      subject={{ specId, taskId: dialog.taskId }}
      step={dialog.step}
      archetype={dialog.archetype}
      open
      intent={dialog.intent}
      onOpenChange={(open) => !open && setDialog(undefined)}
    />
  ) : null;

  return {
    stop,
    checkOutcome,
    openAgent,
    /**
     * Whether the Task's start is in flight, or settled after `readAt` (the workspace read the row
     * comes from, which then does not show the attempt yet).
     */
    starting: (taskId: string, readAt: number) =>
      starting.has(taskId) || (settledAt.get(taskId) ?? -1) >= readAt,
    dialogs,
    /** The failure of the last command the Task's row sent, if it failed. */
    failureOf: (taskId: string) => (failure?.taskId === taskId ? failure.error : undefined),
  };
}
