import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import type {
  SessionWorkflowHistoryContext,
  SessionWorkflowNoticeContext,
} from '../../../sessions';
import { TextAction } from '../../../../shared/actions';
import { usePolling } from '../../execution/agent/usePolling';
import { EarlierAttemptEntry } from './EarlierAttemptEntry';
import { movedOnLine } from './nextStep';
import { SessionNoticeLayout } from './SessionNoticeLayout';
import { ElsewhereNotice, OWNER_WAIT_POLL_MS, StepContinueNotice } from './StepContinueNotice';
import { outcomePlacement, StepOutcomeNotice } from './StepOutcomeNotice';
import { useNextStepStart } from './useNextStepStart';
import {
  goesOnElsewhere,
  latestSessionAttempt,
  openSubjectLabel,
  sessionAttemptEnd,
  sessionStepState,
  useShowStep,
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
  // while that waits for confirmation), or the commit a next step's start waits for.
  const end = state === 'ended' && projection ? sessionAttemptEnd(projection, attempt) : undefined;
  const settling =
    (end === 'commit' && projection?.attemptCommit?.reason === 'attempt-commit-pending') ||
    (end === 'confirmation' &&
      projection?.actions.confirm?.unavailable?.reason === 'attempt-commit-pending') ||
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
  useEffect(() => {
    if (execution === undefined || execution === seenExecution.current) {
      return;
    }

    const first = seenExecution.current === undefined;
    seenExecution.current = execution;
    if (!first || anchorMissing) {
      refreshAttempts();
    }
  }, [execution, anchorMissing, refreshAttempts]);
  // Anything else changes when someone acts, possibly in another Session or tab: the projection is
  // read again when the owner comes back to this tab (`useSubjectProjection`), never on a timer for
  // a Session the workflow moved past or a workflow that ended. A result waiting for Confirm, or
  // the next step waiting to be started, waits for the owner: slowly polled only when
  // OWNER_WAIT_POLL_MS says so.
  const waitsForOwner =
    !settling &&
    state === 'ended' &&
    (projection?.position.kind === 'awaiting-confirmation' ||
      projection?.position.kind === 'ready');
  usePolling(waitsForOwner, () => refetch(), OWNER_WAIT_POLL_MS);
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

  const notice = () => {
    if (state === 'continue') {
      return <StepContinueNotice {...context} />;
    }

    if (!projection || state !== 'ended') {
      return null;
    }

    return (
      <StepOutcomeNotice
        context={context}
        projection={projection}
        placement="composer"
        onRun={start.run}
      />
    );
  };

  return (
    <>
      {notice()}
      {start.dialog}
    </>
  );
}

/**
 * What the workflow says of one ended attempt of the Session, flat at the end of the Turn that
 * finished it: for the Session's latest attempt of its subject, the Session's notice once nothing is
 * left to do here (where the step goes on, where the workflow moved, the next step's state); for an
 * earlier one, what it ended with and what ran here after it. It reads nothing the notice above the
 * Composer does not read already, and is read again with it.
 */
export function SessionStepHistoryEntry(made: SessionWorkflowHistoryContext) {
  const context = withLatestStep(made);
  const { t } = useTranslation();
  const { sessionId, specId, collection, step, attempts, attemptId } = context;
  const { projection, attempt, state } = useSessionStep(context, false);
  const showStep = useShowStep(specId, step.taskId, collection);
  const index = attempts.findIndex((candidate) => candidate.attemptId === attemptId);
  const own = attempts[index];
  if (!own || own.taskId !== step.taskId) {
    return null;
  }

  if (latestSessionAttempt(attempts, step.taskId)?.attemptId !== attemptId) {
    const next = attempts.slice(index + 1).find((candidate) => candidate.taskId === step.taskId);

    return next ? <EarlierAttemptEntry context={context} attempt={own} next={next} /> : null;
  }

  if (!projection || placementOf(state, projection, context, attempt) !== 'history') {
    return null;
  }

  if (state === 'continue') {
    return <ElsewhereNotice projection={projection} sessionId={sessionId} stepId={step.stepId} />;
  }

  if (state === 'ended') {
    return (
      <StepOutcomeNotice
        context={context}
        projection={projection}
        placement="history"
        // Nothing starts from the history: a start is the notice's above the Composer.
        onRun={() => undefined}
      />
    );
  }

  // The workflow moved past this Session's attempt: where it is now, and the way to it.
  return (
    <SessionNoticeLayout
      label={step.title}
      meta={[movedOnLine(t, projection, attempt)]}
      actions={
        <TextAction className="text-body-sm" onClick={showStep}>
          {openSubjectLabel(t, step.taskId)}
        </TextAction>
      }
    />
  );
}
