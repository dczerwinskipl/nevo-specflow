import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import type {
  SessionWorkflowHistoryContext,
  SessionWorkflowNoticeContext,
} from '../../../sessions';
import { usePolling } from '../../execution/agent/usePolling';
import { AttemptHandoffEntry } from './AttemptHandoffEntry';
import { HandoffSkeleton } from './handoff/HandoffRows';
import { TaskChangeClosed } from './TaskChangeClosed';
import { TaskChangeConsent } from './TaskChangeConsent';
import { StepContinueNotice } from './StepContinueNotice';
import { useSwitchAgentDialog } from '../../execution/agent/SwitchAgentDialog';
import { outcomePlacement, StepOutcomeNotice } from './StepOutcomeNotice';
import { useNextStepStart } from './useNextStepStart';
import {
  goesOnElsewhere,
  latestSessionAttempt,
  sessionAttemptEnd,
  sessionStepState,
  useSubjectProjection,
  type NoticePlacement,
  type SessionAttempt,
  type SessionStepState,
} from './sessionStepState';

/**
 * The context with the Session's latest attempt of its subject as its step: a Session reused for a
 * later step (or the step again) speaks of that attempt, not of the one it was made for
 * (`agentStep`), which stands until the Session's attempts are read.
 */
function withLatestStep<Context extends SessionWorkflowNoticeContext>(context: Context): Context {
  const latest = latestSessionAttempt(context.attempts, context.step.taskId);

  return latest
    ? {
        ...context,
        step: {
          ...context.step,
          stepId: latest.stepId,
          title: latest.stepTitle,
          attempt: latest.attempt,
        },
      }
    : context;
}

/**
 * What of the subject's workflow the Session's step attempts follow: where the run is, which agent
 * attempt is open, and which attempt the last hand-off came from. A text, tool or Session metadata
 * change never changes it.
 */
function executionKey(projection: WorkflowActionProjection): string {
  const { position, agentAttempt, handoff } = projection;

  return JSON.stringify([
    position.kind,
    'step' in position
      ? position.step.id
      : position.kind === 'ready'
        ? position.next.step.id
        : null,
    position.kind === 'active' || position.kind === 'awaiting-confirmation'
      ? position.attempt.number
      : null,
    agentAttempt?.attemptId ?? null,
    agentAttempt?.taskChange?.proposalId ?? null,
    handoff?.kind ?? null,
    handoff?.kind === 'transition' ? [handoff.from.step, handoff.from.attempt] : null,
    handoff?.kind === 'return' ? handoff.at : (handoff?.from.at ?? null),
  ]);
}

/** What the workflow says of the Session's step now: its projection and the state it is in. */
function useSessionStep(
  context: SessionWorkflowNoticeContext,
  /** A Turn running here keeps the Continue notice's state (the notice above the Composer). */
  runningKeepsContinue: boolean,
) {
  const { sessionId, specId, collection, step, runningTurnId } = context;
  const current = collection === 'current';
  const read = useSubjectProjection(specId, step.taskId, current);
  const projection: WorkflowActionProjection | undefined = current ? read.data : undefined;
  const attempt: SessionAttempt = {
    sessionId,
    specId,
    taskId: step.taskId,
    stepId: step.stepId,
    attempt: step.attempt,
  };
  // While a Turn runs here the Session shows the work itself; the Continue notice keeps its state.
  // The history keeps what it says while the owner writes on in an ordinary conversation.
  const state =
    runningKeepsContinue && runningTurnId !== undefined
      ? 'continue'
      : sessionStepState(projection, attempt);

  return { read, current, projection, attempt, state };
}

/** Where the Session's notice belongs now; `undefined`: nothing to say. */
function placementOf(
  state: SessionStepState,
  projection: WorkflowActionProjection | undefined,
  context: SessionWorkflowNoticeContext,
  attempt: SessionAttempt,
): NoticePlacement | undefined {
  if (state === 'continue') {
    return projection && goesOnElsewhere(projection, context.sessionId, context.step.stepId)
      ? 'history'
      : 'composer';
  }

  if (!projection || state === 'none') {
    return undefined;
  }

  return state === 'stale'
    ? 'history'
    : outcomePlacement(projection, sessionAttemptEnd(projection, attempt), context.canManage);
}

/**
 * The workflow's one notice above the Composer of a Session made for a workflow step
 * (workflow-execution.md "Continue from the agent's Session"): it reads the step's projection and
 * shows the state the owner can act on here: while an agent attempt of the step is open here, the
 * Continue notice; once this Session's attempt is over, a result to confirm, its commit, or the next
 * step to start. What leaves nothing to do here (the step goes on elsewhere, the workflow moved on,
 * the next step runs, is blocked or the workflow ended) is the flat entry at the end of the Turn
 * that finished the attempt ({@link SessionStepHistoryEntry}), not a notice here. Nothing before the
 * projection is read, and nothing for an archived Specification (whose workflow is not read).
 */
export function SessionStepNotice(made: SessionWorkflowNoticeContext) {
  const context = withLatestStep(made);
  const { sessionId, specId, step, runningTurnId, attempts, refreshAttempts } = context;
  const { read, current, projection, attempt, state } = useSessionStep(context, true);
  const { refetch } = read;
  // A Turn of this Session started or ended: the step's state may have changed with it.
  useEffect(() => {
    if (current) {
      void refetch({ cancelRefetch: false });
    }
  }, [current, runningTurnId, refetch]);
  // What finishes by itself is read again until it did: this attempt's own commit (or its result's,
  // while that waits for confirmation), the owner's saved answer, or the commit a next step's start
  // waits for.
  const end = state === 'ended' && projection ? sessionAttemptEnd(projection, attempt) : undefined;
  const settling =
    (end === 'commit' && projection?.attemptCommit?.reason === 'attempt-commit-pending') ||
    (end === 'confirmation' &&
      projection?.actions.confirm?.unavailable?.reason === 'attempt-commit-pending') ||
    // A saved answer is applied by itself once the agent in the checkout ended.
    projection?.actions.withdrawAnswer !== undefined ||
    (end !== undefined &&
      projection?.actions.start?.unavailable?.reason === 'attempt-commit-pending');
  usePolling(settling, () => refetch());
  // The Session's step attempts (`stepAttempts`, from the Session read only) change with the
  // workflow: an attempt starts here, ends, is taken over, rejected, confirmed, or the next step
  // starts. Whenever the projection read here (again on each Turn's start and end, by the polling
  // above and the Continue notice's while an attempt settles, and after any command of this tab,
  // which refreshes the shared projection) shows such a change, the Session is read again. It
  // follows the projection, never the Turn event alone: a Turn may settle before the attempt's end
  // is written, and the projection shows that end only once the run record holding it is written,
  // so the Session read that follows finds it too.
  // The first projection may also show an end the Session's last read did not know yet: when the
  // notice belongs in the transcript and its attempt's finishing Turn is unknown, once.
  const execution = projection ? executionKey(projection) : undefined;
  const placement = placementOf(state, projection, context, attempt);
  const anchorMissing =
    placement === 'history' &&
    latestSessionAttempt(attempts, step.taskId)?.finishedTurnId === undefined;
  const seenExecution = useRef<string | undefined>(undefined);
  const queryClient = useQueryClient();
  useEffect(() => {
    if (execution === undefined || execution === seenExecution.current) {
      return;
    }

    const first = seenExecution.current === undefined;
    seenExecution.current = execution;
    // The same change wrote the subject's history: the hand-off records read it again (who took
    // the work over, a result confirmed or rejected).
    if (!first) {
      void queryClient.invalidateQueries({ queryKey: ['workflow', 'history', specId] });
    }

    if (!first || anchorMissing) {
      void refreshAttempts();
    }
  }, [execution, anchorMissing, refreshAttempts, queryClient, specId]);
  // Anything else changes when someone acts, possibly in another Session or tab: the projection is
  // read again when the owner comes back to this tab (`useSubjectProjection`), never on a timer.
  // Run with agent belongs to this notice, not to the outcome it is offered in: the projection may
  // change while its dialog is open or its start is sent, and neither may be lost or redirected.
  const start = useNextStepStart({
    place: 'next',
    sessionId,
    specId,
    taskId: step.taskId,
    enabled: current,
    refetch,
  });

  // Switch agent… belongs here too: its interrupt ends the stopped state the Continue notice shows,
  // and its start is still sent and followed after that.
  const switching = useSwitchAgentDialog(
    step.taskId === undefined ? { specId } : { specId, taskId: step.taskId },
  );

  const { taskChanges } = context;
  const asked = taskChanges?.changes.find((change) => change.state === 'open');
  const notice = () => {
    // The agent waits for this answer, whether or not its Turn still runs: nothing else to do first.
    if (taskChanges && asked) {
      return (
        <TaskChangeConsent
          key={asked.proposalId}
          specId={specId}
          attemptId={taskChanges.attemptId}
          change={asked}
          canAnswer={taskChanges.canAnswer}
          refreshSession={refreshAttempts}
        />
      );
    }

    if (state === 'continue') {
      return <StepContinueNotice {...context} openSwitch={switching.open} />;
    }

    // The step's state is being read and no Turn shows the work: the notice's card in place (it
    // gives way to the notice, or to nothing when the attempt goes on or its record is in history).
    if (current && read.isPending && runningTurnId === undefined) {
      return <HandoffSkeleton label={step.title} />;
    }

    if (!projection || state !== 'ended') {
      return null;
    }

    return <StepOutcomeNotice context={context} projection={projection} onRun={start.run} />;
  };

  return (
    <>
      {notice()}
      {start.dialog}
      {switching.dialog}
    </>
  );
}

/**
 * One ended attempt of the Session as the record of its hand-off, flat at the end of the Turn that
 * finished it ({@link AttemptHandoffEntry}): every earlier attempt of its subject, and the latest
 * one once nothing is left to do here (the notice above the Composer has what can be done). What the
 * workflow is doing now is never said here.
 */
export function SessionStepHistoryEntry(made: SessionWorkflowHistoryContext) {
  const { taskChanges } = made;
  const unanswered =
    taskChanges?.attemptId === made.attemptId
      ? taskChanges.changes.findLast((change) => change.state === 'closed')
      : undefined;

  return (
    <>
      <AttemptRecord {...made} />
      {unanswered ? (
        <TaskChangeClosed
          specId={made.specId}
          collection={made.collection}
          noteId={unanswered.noteId}
        />
      ) : null}
    </>
  );
}

function AttemptRecord(made: SessionWorkflowHistoryContext) {
  const context = withLatestStep(made);
  const { step, attempts, attemptId } = context;
  const { projection, attempt, state } = useSessionStep(context, false);
  const index = attempts.findIndex((candidate) => candidate.attemptId === attemptId);
  const own = attempts[index];
  if (!own || own.taskId !== step.taskId) {
    return null;
  }

  if (latestSessionAttempt(attempts, step.taskId)?.attemptId !== attemptId) {
    const next = attempts.slice(index + 1).find((candidate) => candidate.taskId === step.taskId);

    return next ? <AttemptHandoffEntry context={context} attempt={own} /> : null;
  }

  if (!projection || placementOf(state, projection, context, attempt) !== 'history') {
    return null;
  }

  return <AttemptHandoffEntry context={context} attempt={own} />;
}
