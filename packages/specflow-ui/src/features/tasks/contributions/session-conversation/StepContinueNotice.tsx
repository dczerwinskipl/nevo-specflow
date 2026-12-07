import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from '@tanstack/react-router';
import { Button, InlineNote } from '@nevo/ui';
import type {
  AgentStepExecutionResult,
  WorkflowActionProjection,
} from '@nevo/specflow-contracts/workflow';
import type { SessionWorkflowNoticeContext } from '../../../sessions';
import { useSpecificationActions } from '../../read-model';
import { useTaskActions } from '../../authoring/useTaskAuthoring';
import type { WorkflowSubjectRef } from '../../execution/api';
import { formatWhen } from '../../execution/presentation';
import { workflowRefusalOf } from '../../execution/refusal';
import { WorkflowRefusalAlert } from '../../execution/WorkflowRefusalAlert';
import {
  answeredContinueRefusal,
  continuableAttemptOf,
  continueRefusal,
  needsPolling,
  providerChecking,
} from '../../execution/agent/agentAttempt';
import { ContinueRefused } from '../../execution/agent/ContinueRefused';
import { useAgentAttemptCommands } from '../../execution/agent/useAgentAttemptCommands';
import { useOpenSession } from '../../execution/agent/useOpenSession';
import { useStartedSessionIntent } from '../../execution/agent/startedSessionIntent';
import { usePolling } from '../../execution/agent/usePolling';

const STRONG = 'font-medium text-content-primary';

/** The workflow projection of the Session's subject: its Task's, else its Specification's. */
function useSubjectProjection(specId: string, taskId: string | undefined, enabled: boolean) {
  const specification = useSpecificationActions(specId, enabled && taskId === undefined);
  const task = useTaskActions(specId, taskId ?? '', enabled && taskId !== undefined);

  return taskId === undefined ? specification : task;
}

/**
 * Above the Composer of a Session made for a workflow step (workflow-execution.md "Continue from
 * the agent's Session"): when the step's active attempt works in this Session and its agent
 * stopped, what the Now block offers for it here, from the same projection and with the same
 * command: Resume agent (or Retry start when its Turn never started), or why it is refused. When
 * the step's active attempt works in another Session, a way there and no action. Nothing while the
 * agent works, may still run or its result is applied, and nothing for an attempt that is over.
 */
export function StepContinueNotice({
  sessionId,
  specId,
  collection,
  step,
  runningTurnId,
  messageContinuesAttempt,
  composerBusy,
}: SessionWorkflowNoticeContext) {
  const { t, i18n } = useTranslation();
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
  const commands = useAgentAttemptCommands(subject, undefined, continueIntent);
  // As in the Now block: the attempt is read again while it changes by itself, and a Continue
  // refused only while the provider was being checked gives way to the next read. Only for this
  // Session's attempt while no Turn runs here: a Turn starting or ending reads it again above, and
  // another Session's attempt is only a link.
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

  const view = projection?.agentAttempt;
  if (!current || !projection || !view || projection.position.kind !== 'active') {
    return null;
  }

  const stepTitle = projection.position.step.title;
  if (view.sessionId !== sessionId) {
    // The step goes on in another Session (a later attempt): the way there, no action here.
    if (view.step !== step.stepId) {
      return null;
    }

    return (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
        <InlineNote tone="info" className="flex-1 basis-60">
          <span className={STRONG}>{stepTitle}</span>
          {' · '}
          {t('workflowExecution.sessionNotice.elsewhere')}
        </InlineNote>
        {openSession ? (
          <Button size="sm" variant="secondary" onClick={() => openSession(view.sessionId)}>
            {t('workflowExecution.sessionNotice.openElsewhere')}
          </Button>
        ) : null}
      </div>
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
  const refusal = continueRefusal(view);
  const answeredRefusal = answeredContinueRefusal(commands.continueAttempt.error);
  const shownRefusal = refusal ?? answeredRefusal;
  const failed =
    commands.continueAttempt.isError && !answeredRefusal
      ? commands.continueAttempt.error
      : undefined;
  const continuing = commands.continueAttempt.isPending;
  const line = missing
    ? t('workflowExecution.agentAttempt.line.sessionMissing', { attempt })
    : proposal?.state === 'refused'
      ? t('workflowExecution.agentAttempt.line.refused', { attempt })
      : t('workflowExecution.agentAttempt.line.stopped', {
          attempt,
          at: formatWhen(t, view.turn.endedAt ?? view.turn.boundAt, i18n.language, {
            timeOnlyToday: true,
          }),
        });
  // The Now block keeps what this notice leaves out: the reasons, the kept work, Take over.
  const showStep = () =>
    void (taskId === undefined
      ? navigate({ to: '/specs/$specId', params: { specId }, search: { collection } })
      : navigate({
          to: '/specs/$specId/tasks/$taskId',
          params: { specId, taskId },
          search: { collection },
        }));

  return (
    <section aria-label={stepTitle} className="grid gap-3 px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <InlineNote tone={missing ? 'danger' : 'attention'} className="flex-1 basis-60">
          <span className={STRONG}>{stepTitle}</span>
          {' · '}
          {line}
        </InlineNote>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            onClick={() =>
              commands.continueAttempt.mutate({ step: view.step, attempt: view.attempt })
            }
            // A Composer message continuing the same attempt is being sent: one at a time.
            disabled={refusal !== undefined || continuing || composerBusy}
            aria-busy={continuing}
          >
            {continuing
              ? t('workflowExecution.agent.submitting')
              : missing
                ? t('workflowExecution.agentAttempt.retryStart')
                : t('workflowExecution.agentAttempt.continue')}
          </Button>
          <Button size="sm" variant="secondary" onClick={showStep}>
            {t('workflowExecution.sessionNotice.showStep')}
          </Button>
        </div>
      </div>
      {shownRefusal ? (
        <ContinueRefused
          refusal={shownRefusal}
          specId={specId}
          step={stepTitle}
          onCheckAgain={() => void commands.refresh()}
        />
      ) : null}
      {failed ? <WorkflowRefusalAlert error={failed} /> : null}
      {!missing && !shownRefusal && messageContinuesAttempt ? (
        <p className="text-body-sm text-content-secondary">
          {t('workflowExecution.sessionNotice.withNote')}
        </p>
      ) : null}
    </section>
  );
}
