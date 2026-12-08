import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import type { SessionWorkflowNoticeContext } from '../../../sessions';
import { TextAction } from '../../../../shared/actions';
import { usePolling } from '../../execution/agent/usePolling';
import { SessionNoticeLayout } from './SessionNoticeLayout';
import { StepContinueNotice } from './StepContinueNotice';
import { StepOutcomeNotice } from './StepOutcomeNotice';
import {
  sessionAttemptEnd,
  sessionStepState,
  useShowStep,
  useSubjectProjection,
  type SessionAttempt,
} from './sessionStepState';

/**
 * Where the workflow is now, for a Session it moved past, in one sentence; said as this step's own
 * later attempt, or its coming again, when the workflow is back at the Session's step.
 */
function movedOnLine(
  t: TFunction,
  projection: WorkflowActionProjection,
  session: SessionAttempt,
): string {
  const { position } = projection;
  if (
    (position.kind === 'active' || position.kind === 'awaiting-confirmation') &&
    position.step.id === session.stepId &&
    position.attempt.number > session.attempt
  ) {
    const later = { step: position.step.title, attempt: position.attempt.number };

    return position.kind === 'active'
      ? t('workflowExecution.sessionNotice.next.stale.laterAttempt', later)
      : t('workflowExecution.sessionNotice.next.stale.laterAttemptConfirm', later);
  }

  if (
    (position.kind === 'ready' || position.kind === 'not-started') &&
    position.next.step.id === session.stepId
  ) {
    const step = position.next.step.title || position.next.step.id;

    return projection.handoff?.kind === 'return'
      ? t('workflowExecution.sessionNotice.next.stale.returned', { step })
      : t('workflowExecution.sessionNotice.next.stale.again', { step });
  }

  switch (position.kind) {
    case 'active':
    case 'waiting':
      return t('workflowExecution.sessionNotice.next.stale.at', { step: position.step.title });
    case 'awaiting-confirmation':
      return t('workflowExecution.sessionNotice.next.stale.confirm', {
        step: position.step.title,
      });
    case 'ready':
    case 'not-started':
      return t('workflowExecution.sessionNotice.next.stale.next', {
        step: position.next.step.title || position.next.step.id,
      });
    case 'blocked':
      return t('workflowExecution.sessionNotice.next.stale.blocked');
    case 'terminal':
      return position.outcome === 'completed'
        ? t('workflowExecution.sessionNotice.next.stale.completed')
        : t('workflowExecution.sessionNotice.next.stale.abandoned');
  }
}

/**
 * The workflow's one notice above the Composer of a Session made for a workflow step
 * (workflow-execution.md "Continue from the agent's Session"): it reads the step's projection and
 * picks what the Session shows, so a Session never shows two of them. While an agent attempt of the
 * step is open (here, or in another Session), the Continue notice; once this Session's attempt is
 * over, its outcome and what comes next; once the workflow moved past it, one quiet line. Nothing
 * before the projection is read, and nothing for an archived Specification (whose workflow is not
 * read).
 */
export function SessionStepNotice(context: SessionWorkflowNoticeContext) {
  const { t } = useTranslation();
  const { sessionId, specId, collection, step, runningTurnId } = context;
  const current = collection === 'current';
  const read = useSubjectProjection(specId, step.taskId, current);
  const projection: WorkflowActionProjection | undefined = current ? read.data : undefined;
  const { refetch } = read;
  // A Turn of this Session started or ended: the step's state may have changed with it.
  useEffect(() => {
    if (current) {
      void refetch({ cancelRefetch: false });
    }
  }, [current, runningTurnId, refetch]);
  const showStep = useShowStep(specId, step.taskId, collection);
  const attempt: SessionAttempt = {
    sessionId,
    specId,
    taskId: step.taskId,
    stepId: step.stepId,
    attempt: step.attempt,
  };
  // While a Turn runs here the Session shows the work itself; the Continue notice keeps its state.
  const state = runningTurnId !== undefined ? 'continue' : sessionStepState(projection, attempt);
  // This attempt's own commit (or its result's, while that waits for acceptance) finishes by
  // itself: read again until it did. Every other ended state (another Session's work included)
  // changes only when someone acts, and a Turn here reads it again.
  const end = state === 'ended' && projection ? sessionAttemptEnd(projection, attempt) : undefined;
  usePolling(
    (end === 'commit' && projection?.attemptCommit?.reason === 'attempt-commit-pending') ||
      (end === 'confirmation' &&
        projection?.actions.confirm?.unavailable?.reason === 'attempt-commit-pending'),
    () => refetch(),
  );

  if (state === 'continue') {
    return <StepContinueNotice {...context} />;
  }

  if (!projection || state === 'none') {
    return null;
  }

  if (state === 'ended') {
    return (
      <StepOutcomeNotice context={context} projection={projection} onRead={() => void refetch()} />
    );
  }

  // The workflow moved past this Session's attempt: where it is now, and the way to it.
  return (
    <SessionNoticeLayout
      label={step.title}
      meta={[movedOnLine(t, projection, attempt)]}
      actions={
        <TextAction className="text-body-sm" onClick={showStep}>
          {t('workflowExecution.sessionNotice.showStep')}
        </TextAction>
      }
    />
  );
}
