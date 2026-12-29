import { useRef, useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAppServices } from '../../../../app/useAppServices';
import { newId } from '../../../../shared/ids/newId';
import { invalidateAfterTaskChange, taskAuthoringKeys } from '../../authoring/queries';
import { readWorkflowActions } from '../../read-model/readWorkflowActions';
import { AgentStartDialog } from '../agent/AgentStartDialog';
import type { AgentStartOutcome } from '../agent/useAgentStart';
import type { StartedSessionIntent } from '../agent/startedSessionIntent';
import { useOpenSession } from '../agent/useOpenSession';
import { useTranslation } from 'react-i18next';
import { stopCauseText } from '../agent/stopCause';
import type { SwitchFrom } from '../agent/switchAgent';
import { agentNameParts } from '../../../../shared/agents/agentDisplayName';
import { useAgentTitles } from '../agent/modelTitles';
import type { ActiveWork } from '@nevo/specflow-contracts/specs/workspace';
import { useResumeBlocked } from '../agent/switchAgent';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import type {
  AgentStepExecutionResult,
  AgentOption,
  SessionSelection,
} from '@nevo/specflow-contracts/workflow';
import { continuableAttemptOf } from '../agent/agentAttempt';
import { checkTurnOutcome } from '../agent/checkTurnOutcome';
import { workflowRefusalOf } from '../refusal';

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

/** The agent's Session is not here any more, so there is nothing to ask about its outcome. */
export class SessionMissing extends Error {
  constructor() {
    super('The session of the agent is missing.');
    this.name = 'SessionMissing';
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
  /** The Session the owner chose in the row's menu; absent: the default. */
  readonly session?: SessionSelection | undefined;
  /** The step's agent option when the owner clicked. */
  readonly shown?: AgentOption;
  readonly intent: StartedSessionIntent<AgentStartOutcome>;
  /** Switch agent…: the stopped attempt the dialog interrupts first. */
  readonly switchFrom?: SwitchFrom;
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
export function useTaskRowCommands(specId: string, activeWorks: readonly ActiveWork[] = []) {
  const { taskAuthoringApi, workflowExecutionApi, managedSessionsApi } = useAppServices();
  const queryClient = useQueryClient();
  const openSession = useOpenSession();
  const [dialog, setDialog] = useState<AgentDialog>();
  const [starting, setStarting] = useState<ReadonlyMap<string, number>>(new Map());
  const [settledAt, setSettledAt] = useState<ReadonlyMap<string, number>>(new Map());
  const [failure, setFailure] = useState<RowFailure>();
  /** The Tasks whose outcome is being checked: a check of another Task does not free them. */
  const [checking, setChecking] = useState<ReadonlySet<string>>(new Set());
  const { t, i18n } = useTranslation();
  const titles = useAgentTitles(specId);
  const now = useNow();
  const resumeRequests = useRef(
    new Map<
      string,
      { readonly requestId: string; readonly payload: string; outcomeUnknown: boolean }
    >(),
  );
  // Resume agent of a stopped row waits behind Switch agent… while the Runtime holds its provider.
  const resumeBlockedOf = useResumeBlocked(specId, activeWorks, t, i18n.language, now);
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
      queryFn: ({ queryKey, signal }) =>
        readWorkflowActions(queryClient, queryKey, specId, () =>
          taskAuthoringApi.taskActions(specId, taskId, signal),
        ),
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
      // Without a record of the attempt there is no Turn to ask about: its row says so once it is read.
      if (!view?.turn || view.turn.state === 'unrecorded') {
        throw new RowMovedOn();
      }

      if (!view.turn.turnId) {
        throw new SessionMissing();
      }

      await checkTurnOutcome(
        managedSessionsApi,
        { sessionId: view.sessionId, turnId: view.turn.turnId },
        newId(),
      );
    },
    ...reporting,
    onMutate: (taskId) => {
      reporting.onMutate(taskId);
      setChecking((current) => new Set(current).add(taskId));
    },
    onSettled: async (_result, _error, taskId) => {
      await refresh();
      setChecking((current) => new Set([...current].filter((id) => id !== taskId)));
    },
  });
  const resume = useMutation({
    mutationFn: async (taskId: string): Promise<AgentStepExecutionResult> => {
      const projection = await projectionOf(taskId);
      const attempt = continuableAttemptOf(projection);
      if (!attempt) {
        throw new RowMovedOn();
      }

      const expected = { step: attempt.step.id, attempt: attempt.attempt };
      const payload = JSON.stringify(expected);
      const earlier = resumeRequests.current.get(taskId);
      const requestId =
        earlier?.outcomeUnknown && earlier.payload === payload ? earlier.requestId : newId();
      resumeRequests.current.set(taskId, { requestId, payload, outcomeUnknown: false });

      return workflowExecutionApi.startAgentExecution({ specId, taskId }, { requestId, expected });
    },
    ...reporting,
    onSuccess: (result) => openSession?.(result.sessionId),
    onSettled: (_result, error, taskId) => {
      const request = resumeRequests.current.get(taskId);
      if (request && error !== undefined && workflowRefusalOf(error).outcomeUnknown) {
        resumeRequests.current.set(taskId, { ...request, outcomeUnknown: true });
      } else {
        resumeRequests.current.delete(taskId);
      }

      return refresh();
    },
  });
  const startManual = useMutation({
    mutationFn: async (taskId: string) => {
      const { actions } = await projectionOf(taskId);
      if (!actions.start || actions.start.unavailable !== undefined) {
        throw new RowMovedOn();
      }

      await workflowExecutionApi.start({ specId, taskId }, {});
    },
    ...reporting,
    onSettled: refresh,
  });
  const openAgent = useMutation({
    mutationFn: async (
      input: string | { readonly taskId: string; readonly session?: SessionSelection },
    ) => {
      const taskId = typeof input === 'string' ? input : input.taskId;
      const session = typeof input === 'string' ? undefined : input.session;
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
        ...(session ? { session } : {}),
        shown: next.agent,
        intent: startIntent(taskId),
      });
    },
    onMutate: (input) => reporting.onMutate(typeof input === 'string' ? input : input.taskId),
    onError: (error: unknown, input) => {
      reporting.onError(error, typeof input === 'string' ? input : input.taskId);
      void refresh();
    },
  });

  // Switch agent… straight from the row (owner, round 2): the Task's stopped attempt, read when the
  // owner acts, opens the same dialog as on the Task, no navigation through it.
  const openSwitch = useMutation({
    mutationFn: async (input: {
      readonly taskId: string;
      /**
       * Where to go instead when the interrupt cannot run now (the row cannot know it before it
       * reads the Task): after a refused resume, the Task's Now, where Resume agent leads.
       */
      readonly whenUnavailable?: () => void;
    }) => {
      const { position, agentAttempt: view } = await projectionOf(input.taskId);
      if (!view || position.kind !== 'active' || view.interrupt === undefined) {
        throw new RowMovedOn();
      }

      if (view.interrupt.kind === 'unavailable' && input.whenUnavailable) {
        input.whenUnavailable();

        return;
      }

      const name = agentNameParts({
        provider: view.provider,
        model: view.model,
        catalogue: titles.catalogue,
        ...(titles.session?.(view.sessionId) ?? {}),
      });
      const cause = view.turn.end
        ? stopCauseText(t, view.turn.end, i18n.language, Date.now(), name.provider).text
        : undefined;
      setDialog({
        taskId: input.taskId,
        step: { id: position.step.id, title: position.step.title },
        intent: startIntent(input.taskId),
        switchFrom: {
          step: view.step,
          attempt: view.attempt,
          attemptId: view.attemptId,
          agent: [name.provider, name.model].filter(Boolean).join(' · '),
          provider: view.provider,
          ...(cause ? { cause } : {}),
          ...(view.turn.end?.limit ? { limit: view.turn.end.limit.kind } : {}),
        },
      });
    },
    onMutate: (input) => reporting.onMutate(input.taskId),
    onError: (error: unknown, input) => {
      reporting.onError(error, input.taskId);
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
      initialSession={dialog.session}
      shown={dialog.shown}
      open
      intent={dialog.intent}
      switchFrom={dialog.switchFrom}
      onOpenChange={(open) => !open && setDialog(undefined)}
    />
  ) : null;

  return {
    stop,
    checkOutcome,
    checkingOutcome: (taskId: string) => checking.has(taskId),
    resume,
    startManual,
    openAgent,
    openSwitch,
    /** Why a stopped row's Resume agent does not lead now ("Usage limit · 14:20"), if it does not. */
    resumeBlockedOf,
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
