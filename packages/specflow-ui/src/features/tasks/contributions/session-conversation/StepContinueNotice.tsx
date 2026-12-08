import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from '@tanstack/react-router';
import { Button } from '@nevo/ui';
import type {
  AgentStepExecutionResult,
  WorkflowActionProjection,
} from '@nevo/specflow-contracts/workflow';
import type { SessionWorkflowNoticeContext } from '../../../sessions';
import { TextAction } from '../../../../shared/actions';
import { useSpecificationActions } from '../../read-model';
import { useTaskActions } from '../../authoring/useTaskAuthoring';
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

/**
 * How often an old Session reads where its step goes on (only while it says so): that work ends
 * without anything happening in this Session, and nothing else reads it again here.
 */
export const ELSEWHERE_POLL_MS = 30_000;

/** The workflow projection of the Session's subject: its Task's, else its Specification's. */
function useSubjectProjection(specId: string, taskId: string | undefined, enabled: boolean) {
  const specification = useSpecificationActions(specId, enabled && taskId === undefined);
  const task = useTaskActions(specId, taskId ?? '', enabled && taskId !== undefined);

  return taskId === undefined ? specification : task;
}

/** The step's active attempt works in another Session than this one. */
function goesOnElsewhere(
  projection: WorkflowActionProjection | undefined,
  sessionId: string,
  stepId: string,
): boolean {
  const view = projection?.agentAttempt;

  return (
    projection?.position.kind === 'active' &&
    view !== undefined &&
    view.sessionId !== sessionId &&
    view.step === stepId
  );
}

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
  const navigate = useNavigate();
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
  // Where the step goes on is read again slowly while this Session says so: that work ends
  // elsewhere, and only this one query is read.
  const elsewhere = current && goesOnElsewhere(projection, sessionId, step.stepId);
  usePolling(elsewhere, () => refetch(), ELSEWHERE_POLL_MS);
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
  if (view.sessionId !== sessionId) {
    if (!elsewhere) {
      return null;
    }

    return (
      <SessionNoticeLayout
        label={stepTitle}
        title={stepTitle}
        meta={[
          t('workflowExecution.sessionNotice.elsewhere'),
          // Verified: with no open attempt here, a message starts the Session's own Turn.
          ...(canManage ? [t('workflowExecution.sessionNotice.chatHere')] : []),
        ]}
        actions={
          openSession ? (
            <Button size="sm" onClick={() => openSession(view.sessionId)}>
              {t('workflowExecution.sessionNotice.openElsewhere')}
            </Button>
          ) : undefined
        }
      />
    );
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
  const showStep = () =>
    void (taskId === undefined
      ? navigate({ to: '/specs/$specId', params: { specId }, search: { collection } })
      : navigate({
          to: '/specs/$specId/tasks/$taskId',
          params: { specId, taskId },
          search: { collection },
        }));
  const showStepLabel = t('workflowExecution.sessionNotice.showStep');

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
