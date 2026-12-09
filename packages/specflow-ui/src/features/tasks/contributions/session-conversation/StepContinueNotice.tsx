import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@nevo/ui';
import type {
  AgentStepExecutionResult,
  WorkflowActionProjection,
} from '@nevo/specflow-contracts/workflow';
import type { SessionWorkflowNoticeContext } from '../../../sessions';
import { TextAction } from '../../../../shared/actions';
import type { WorkflowSubjectRef } from '../../execution/api';
import { workflowRefusalOf } from '../../execution/refusal';
import { WorkflowRefusalAlert } from '../../execution/WorkflowRefusalAlert';
import {
  continuableAttemptOf,
  needsPolling,
  ownRefusal,
  providerChecking,
  shownContinueRefusal,
} from '../../execution/agent/agentAttempt';
import { ContinueRefused, continueRefusedSummary } from '../../execution/agent/ContinueRefused';
import { useAgentAttemptCommands } from '../../execution/agent/useAgentAttemptCommands';
import { useOpenSession } from '../../execution/agent/useOpenSession';
import { useStartedSessionIntent } from '../../execution/agent/startedSessionIntent';
import { usePolling } from '../../execution/agent/usePolling';
import { useCheckContinueAgain } from '../../execution/agent/useCheckContinueAgain';
import { SessionNoticeLayout } from './SessionNoticeLayout';
import {
  goesOnElsewhere,
  openSubjectLabel,
  useShowStep,
  useSubjectProjection,
} from './sessionStepState';

/**
 * The slow poll while the step waits for the owner here: this Session's agent stopped, a result
 * waits for Confirm, or the next step waits to be started. Off: the projection is read again when
 * the owner comes back to the tab, on each Turn of this Session and after any command of this tab.
 * `30_000` turns a 30 s poll on for exactly these states.
 */
export const OWNER_WAIT_POLL_MS: number | false = false;

/**
 * Above the Composer of a Session made for a workflow step (workflow-execution.md "Continue from
 * the agent's Session"): when the step's active attempt works in this Session and its agent
 * stopped, the action the Now block offers for it, from the same projection and with the same
 * command: Resume agent (or Retry start when its Turn never started); when Continue is refused, why,
 * with what resolves it. When the step goes on in another Session, the way there. Nothing while the
 * agent works, may still run or its result is applied, and nothing for an attempt that is over.
 * The Turn's own outcome stays in the conversation; this notice does not repeat it.
 */
export function StepContinueNotice({
  sessionId,
  specId,
  collection,
  step,
  runningTurnId,
  messageContinuesAttempt,
  composerBusy,
  canManage,
  holdComposer,
  blockComposer,
}: SessionWorkflowNoticeContext) {
  const { t } = useTranslation();
  const showStep = useShowStep(specId, step.taskId, collection);
  const { taskId } = step;
  const subject: WorkflowSubjectRef = taskId === undefined ? { specId } : { specId, taskId };
  // An archived Specification's workflow offers nothing: its projection is not read.
  const current = collection === 'current';
  const read = useSubjectProjection(specId, taskId, current);
  const projection: WorkflowActionProjection | undefined = read.data;
  const { refetch } = read;
  // A Turn of this Session started or ended (a Composer message continued the attempt, or the
  // agent stopped): the attempt's state changed with it, so it is read again.
  useEffect(() => {
    if (current) {
      void refetch({ cancelRefetch: false });
    }
  }, [current, runningTurnId, refetch]);
  // Continue reuses this Session: the owner already is where the agent works. Another Session
  // named by the answer opens; leaving the Session withdraws that.
  const openSession = useOpenSession();
  const continueIntent = useStartedSessionIntent<AgentStepExecutionResult>(
    `${sessionId}:${specId}:${taskId ?? ''}`,
    (result) => {
      if (result.sessionId !== sessionId) {
        openSession?.(result.sessionId);
      }
    },
  );
  // While Resume agent is sent, the Composer holds: a message would continue the same attempt.
  const commands = useAgentAttemptCommands(subject, undefined, continueIntent, holdComposer);
  // A Turn started here (this Resume, or a message from the Composer): an earlier answer's refusal
  // or failure belongs to the past and must not come back when the agent stops again.
  const checkAgain = useCheckContinueAgain(commands);
  const { reset: resetContinue, isPending: continuePending } = commands.continueAttempt;
  useEffect(() => {
    if (runningTurnId !== undefined && !continuePending) {
      resetContinue();
    }
  }, [runningTurnId, continuePending, resetContinue]);
  // As in the Now block: this Session's attempt is read again while it changes by itself (only
  // while no Turn runs here: a Turn starting or ending reads it above), and a Continue refused only
  // while the provider was being checked gives way to the next read.
  const continueChecking =
    commands.continueAttempt.isError &&
    providerChecking(workflowRefusalOf(commands.continueAttempt.error).agent);
  const ownAttempt =
    current &&
    runningTurnId === undefined &&
    projection !== undefined &&
    projection.agentAttempt?.sessionId === sessionId;
  usePolling(ownAttempt && (needsPolling(projection) || continueChecking), async () => {
    await commands.refresh();
    if (continueChecking) {
      commands.continueAttempt.reset();
    }
  });
  // This Session's stopped agent waits for the owner: read again when the owner comes back to the
  // tab, slowly only when OWNER_WAIT_POLL_MS says so. Where the step goes on in another Session is
  // read again only when the owner comes back.
  usePolling(
    ownAttempt && !needsPolling(projection) && !continueChecking,
    () => refetch(),
    OWNER_WAIT_POLL_MS,
  );
  // While this notice says the agent cannot resume, a message must not try to resume it either:
  // the Composer keeps the draft and says why in its empty field.
  const resumable = ownAttempt ? continuableAttemptOf(projection) : undefined;
  // Only while the blocked notice is shown: a result being applied shows no notice at all.
  const resumeBlocked =
    resumable !== undefined &&
    !(resumable.stage.stage === 'stopped' && resumable.stage.proposal?.state === 'pending') &&
    shownContinueRefusal(resumable.view, commands.continueAttempt.error).shown !== undefined;
  const blockedReason = t('workflowExecution.sessionNotice.composerBlocked');
  useEffect(
    () => (resumeBlocked ? blockComposer(blockedReason) : undefined),
    [resumeBlocked, blockComposer, blockedReason],
  );

  const view = projection?.agentAttempt;
  if (!current || !projection || !view || projection.position.kind !== 'active') {
    return null;
  }

  const stepTitle = projection.position.step.title;
  // The step going on in another Session is nothing to act on here: the flat entry at the end of
  // this Session's attempt says so (`ElsewhereNotice`).
  if (view.sessionId !== sessionId) {
    return null;
  }

  // While a Turn runs here the Session shows the agent's work itself.
  const continuable = runningTurnId === undefined ? continuableAttemptOf(projection) : undefined;
  const proposal = continuable?.stage.stage === 'stopped' ? continuable.stage.proposal : undefined;
  if (!continuable || proposal?.state === 'pending') {
    return null;
  }

  const { attempt } = continuable;
  const missing = continuable.stage.stage === 'session-missing';
  const { shown: refusal, answered } = shownContinueRefusal(view, commands.continueAttempt.error);
  const failed =
    commands.continueAttempt.isError && !answered ? commands.continueAttempt.error : undefined;
  const continuing = commands.continueAttempt.isPending;
  // The Now block keeps what this notice leaves out: the reasons, the kept work, Take over.
  const showStepLabel = openSubjectLabel(t, taskId);

  if (refusal) {
    // Blocked: the summary, the full reason behind a disclosure, the actions that resolve it.
    return (
      <SessionNoticeLayout
        label={stepTitle}
        title={t('workflowExecution.sessionNotice.blocked.title')}
        meta={[continueRefusedSummary(t, refusal, stepTitle)]}
        actions={
          <>
            {canManage && ownRefusal(refusal) !== 'session-gone' ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={checkAgain.check}
                disabled={checkAgain.checking}
                aria-busy={checkAgain.checking}
              >
                {checkAgain.checking
                  ? t('workflowExecution.agent.checkingAgain')
                  : t('workflowExecution.agent.checkAgain')}
              </Button>
            ) : null}
            <Button size="sm" variant="secondary" onClick={showStep}>
              {showStepLabel}
            </Button>
          </>
        }
        details={{
          trigger: t('workflowExecution.sessionNotice.blocked.details'),
          content: <ContinueRefused refusal={refusal} specId={specId} step={stepTitle} compact />,
        }}
      />
    );
  }

  const state = t(
    missing
      ? 'workflowExecution.sessionNotice.state.missing'
      : proposal?.state === 'refused'
        ? 'workflowExecution.sessionNotice.state.refused'
        : 'workflowExecution.sessionNotice.state.stopped',
    { attempt },
  );

  return (
    <SessionNoticeLayout
      label={stepTitle}
      title={stepTitle}
      meta={[
        state,
        ...(canManage && !missing && messageContinuesAttempt
          ? [t('workflowExecution.sessionNotice.withMessage')]
          : []),
      ]}
      alert={failed ? <WorkflowRefusalAlert error={failed} /> : undefined}
      actions={
        <>
          <TextAction className="text-body-sm" onClick={showStep}>
            {showStepLabel}
          </TextAction>
          {/* View-only: the Session's own bar says so; nothing here acts on the attempt. */}
          {canManage ? (
            <Button
              size="sm"
              leadingIcon="circle-play"
              // Waiting for the Composer's own send it is not the action to take: no strong fill.
              variant={composerBusy && !continuing ? 'secondary' : 'primary'}
              onClick={() =>
                commands.continueAttempt.mutate({ step: view.step, attempt: view.attempt })
              }
              // One continue at a time: the Composer's own send, kept request or unknown outcome.
              disabled={continuing || composerBusy}
              aria-busy={continuing}
            >
              {continuing
                ? t('workflowExecution.agent.submitting')
                : missing
                  ? t('workflowExecution.agentAttempt.retryStart')
                  : t('workflowExecution.agentAttempt.continue')}
            </Button>
          ) : null}
        </>
      }
    />
  );
}

/**
 * The step this Session worked on goes on in another Session: said once, flat at the end of the
 * Turn that finished this Session's attempt, with the way there. The Composer's own placeholder
 * says that a message here is an ordinary conversation.
 */
export function ElsewhereNotice({
  projection,
  sessionId,
  stepId,
}: {
  readonly projection: WorkflowActionProjection;
  readonly sessionId: string;
  readonly stepId: string;
}) {
  const { t } = useTranslation();
  const openSession = useOpenSession();
  const view = projection.agentAttempt;
  if (
    !view ||
    projection.position.kind !== 'active' ||
    !goesOnElsewhere(projection, sessionId, stepId)
  ) {
    return null;
  }

  const stepTitle = projection.position.step.title;

  return (
    <SessionNoticeLayout
      label={stepTitle}
      title={stepTitle}
      meta={[t('workflowExecution.sessionNotice.elsewhere')]}
      actions={
        openSession ? (
          <Button size="sm" variant="secondary" onClick={() => openSession(view.sessionId)}>
            {t('workflowExecution.sessionNotice.openElsewhere')}
          </Button>
        ) : undefined
      }
    />
  );
}
