import { useEffect } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@nevo/ui';
import type {
  AgentStepExecutionResult,
  WorkflowActionProjection,
} from '@nevo/specflow-contracts/workflow';
import type { ComposerBusyReason, SessionWorkflowNoticeContext } from '../../../sessions';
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
import { useHeldSuspension } from '../../execution/agent/useHeldSuspension';
import { stopCauseText } from '../../execution/agent/stopCause';
import { useAgentTitles } from '../../execution/agent/modelTitles';
import { agentNameParts } from '../../../../shared/agents/agentDisplayName';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import {
  interruptUnavailableHint,
  limitHint,
  resumeRefused,
  useExhaustedLimit,
} from '../../execution/agent/switchAgent';
import type { SwitchRequest } from '../../execution/agent/SwitchAgentDialog';
import { RowCommands, type RowCommand } from '../../execution/now/TaskWorkRow';
import { SessionNoticeLayout } from './SessionNoticeLayout';
import { openSubjectLabel, useShowStep, useSubjectProjection } from './sessionStepState';

/**
 * Above the Composer of a Session made for a workflow step (workflow-execution.md "Continue from
 * the agent's Session"): when the step's active attempt works in this Session and its agent
 * stopped, the action the Now block offers for it, from the same projection and with the same
 * command: Resume agent (or Retry start when its Turn never started); when Continue is refused, why,
 * with what resolves it. When the step goes on in another Session, the way there. Nothing while the
 * agent works, may still run or its result is applied, and nothing for an attempt that is over.
 * Its state line names why the agent stopped in a few words (`turn.end`), with when a limit resets;
 * the Turn's outcome event in the conversation says it in full.
 */
const COMPOSER_WAITING_KEY = {
  sending: 'workflowExecution.sessionNotice.composerWaiting.sending',
  'pending-message': 'workflowExecution.sessionNotice.composerWaiting.pendingMessage',
  'pending-unreadable': 'workflowExecution.sessionNotice.composerWaiting.pendingUnreadable',
  'unknown-turn': 'workflowExecution.sessionNotice.composerWaiting.unknownTurn',
} as const satisfies Record<ComposerBusyReason, string>;

export function StepContinueNotice({
  openSwitch,
  sessionId,
  specId,
  collection,
  step,
  runningTurnId,
  messageContinuesAttempt,
  composerBusy,
  composerBusyReason,
  canManage,
  holdComposer,
  blockComposer,
}: SessionWorkflowNoticeContext & {
  /** Switch agent…: its dialog is the parent notice's, which outlives this stopped state. */
  readonly openSwitch: (request: SwitchRequest) => void;
}) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const titles = useAgentTitles(specId);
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
  // A suspension the agent proposed here waits for the owner's decision (#328), as in the Now block.
  const suspension = useHeldSuspension({ subject, projection, commands });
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
  // A stopped agent here waits for the owner, and where the step goes on in another Session ends
  // there: neither is polled. The projection is read again when the owner comes back to the tab
  // (`useSubjectProjection`), on each Turn of this Session and after any command of this tab.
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
  // A stop at the provider's limit that is still exhausted: Switch agent… leads (round 4).
  const exhausted = useExhaustedLimit(specId, view?.turn.end, view?.provider, now);
  if (!current || !projection || !view || projection.position.kind !== 'active') {
    return null;
  }

  const stepTitle = projection.position.step.title;
  // The step going on in another Session is nothing to act on here: the record at the end of this
  // Session's attempt says where it was handed (`AttemptHandoffEntry`).
  if (view.sessionId !== sessionId) {
    return null;
  }

  // While a Turn runs here the Session shows the agent's work itself.
  const continuable = runningTurnId === undefined ? continuableAttemptOf(projection) : undefined;
  const proposal = continuable?.stage.stage === 'stopped' ? continuable.stage.proposal : undefined;
  if (!continuable || proposal?.state === 'pending') {
    return null;
  }

  if (suspension && proposal?.state === 'held') {
    const { held } = suspension;

    return (
      <>
        <SessionNoticeLayout
          label={stepTitle}
          title={stepTitle}
          meta={[t('workflowExecution.suspension.title', { result: suspension.result })]}
          alert={suspension.failed ? <WorkflowRefusalAlert error={suspension.failed} /> : undefined}
          actions={
            <>
              <TextAction className="text-body-sm" onClick={showStep}>
                {openSubjectLabel(t, taskId)}
              </TextAction>
              {canManage ? (
                <>
                  {suspension.confirm}
                  {suspension.reject}
                </>
              ) : null}
            </>
          }
          details={{
            trigger: t('workflowExecution.suspension.details'),
            content: (
              <>
                {t('workflowExecution.suspension.body', { count: held.count })}
                {held.feedback?.trim() ? (
                  <span className="mt-1 block">
                    {t('workflowExecution.suspension.reason', { reason: held.feedback.trim() })}
                  </span>
                ) : null}
              </>
            ),
          }}
        />
        {suspension.dialog}
      </>
    );
  }

  const { attempt } = continuable;
  const missing = continuable.stage.stage === 'session-missing';
  const { shown: refusal, answered } = shownContinueRefusal(view, commands.continueAttempt.error);
  const failed =
    commands.continueAttempt.isError && !answered ? commands.continueAttempt.error : undefined;
  const continuing = commands.continueAttempt.isPending;
  // The Now block keeps what this notice leaves out: the reasons, the kept work, Take over.
  const showStepLabel = openSubjectLabel(t, taskId);
  const name = agentNameParts({
    provider: view.provider,
    model: view.model,
    providerTitle: titles.session?.(view.sessionId)?.providerTitle,
    modelTitle: titles.session?.(view.sessionId)?.modelTitle,
    catalogue: titles.catalogue,
  });
  const cause =
    !missing && view.turn.end
      ? stopCauseText(t, view.turn.end, i18n.language, now, name.provider).text
      : undefined;
  const limitBlocks = !missing && exhausted !== undefined;
  // The provider refused to resume the conversation at the last Turn (ADR 0036): Switch agent…
  // leads while it can run; Resume agent stays available in the ⋯ with why (owner, #218 PR 2
  // option a). When Switch agent… cannot run, Resume agent leads: it still can.
  const switchFirst =
    !missing && resumeRefused(view.turn.end) && view.interrupt.kind === 'available';
  // Switch agent… opens the same dialog as on the Task, here, without leaving the Session; it is
  // always reachable (the one button while resuming is blocked, else in the notice's ⋯).
  const switchCommand = (lead: boolean): RowCommand[] =>
    canManage
      ? [
          {
            id: 'switch',
            label: t('switchAgent.action'),
            icon: ArrowLeftRight,
            onPress: () =>
              openSwitch({
                step: view.step,
                stepTitle,
                attempt: view.attempt,
                attemptId: view.attemptId,
                agent: [name.provider, name.model].filter(Boolean).join(' · '),
                provider: view.provider,
                ...(cause ? { cause } : {}),
                ...(view.turn.end?.limit ? { limit: view.turn.end.limit.kind } : {}),
                providerBlocked: limitBlocks,
              }),
            act: true,
            ...(view.interrupt.kind === 'unavailable'
              ? { disabled: true, hint: interruptUnavailableHint(t, view.interrupt.reason) }
              : {}),
            ...(lead ? {} : { inMenu: true }),
          },
        ]
      : [];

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
            {/* Resuming is refused: Switch agent… is the notice's one primary. */}
            <RowCommands commands={switchCommand(true)} primary stale={false} subject={stepTitle} />
          </>
        }
        details={{
          trigger: t('workflowExecution.sessionNotice.blocked.details'),
          content: <ContinueRefused refusal={refusal} specId={specId} step={stepTitle} compact />,
        }}
      />
    );
  }

  // Why it stopped, from the Session's record of its Turn (the conversation's outcome event says it
  // in full); the reset only while it is ahead.
  const stopped =
    !missing && !proposal && view.turn.end
      ? stopCauseText(
          t,
          view.turn.end,
          i18n.language,
          now,
          agentNameParts({
            provider: view.provider,
            providerTitle: titles.session?.(view.sessionId)?.providerTitle,
            catalogue: titles.catalogue,
          }).provider,
        )
      : undefined;
  const state = stopped
    ? t('workflowExecution.sessionNotice.state.cause', { attempt, cause: stopped.text })
    : t(
        missing
          ? 'workflowExecution.sessionNotice.state.missing'
          : proposal?.state === 'refused'
            ? 'workflowExecution.sessionNotice.state.refused'
            : 'workflowExecution.sessionNotice.state.stopped',
        { attempt },
      );

  const composerWaiting =
    canManage && composerBusy && !continuing
      ? t(COMPOSER_WAITING_KEY[composerBusyReason ?? 'sending'])
      : undefined;

  return (
    <SessionNoticeLayout
      label={stepTitle}
      title={stepTitle}
      meta={[
        state,
        ...(stopped?.reset ? [stopped.reset] : []),
        ...(composerWaiting ? [composerWaiting] : []),
        ...(canManage && !missing && messageContinuesAttempt && !composerWaiting
          ? [t('workflowExecution.sessionNotice.withMessage')]
          : []),
      ]}
      alert={failed ? <WorkflowRefusalAlert error={failed} /> : undefined}
      actions={
        <>
          <TextAction className="text-body-sm" onClick={showStep}>
            {showStepLabel}
          </TextAction>
          {/* View-only: the Session's own bar says so; nothing here acts on the attempt. One
              button (Resume agent, or Switch agent… while the limit is still exhausted or the
              provider refused to resume), the
              other in the notice's ⋯ with why it waits (owner round 4, as the Now row). */}
          {canManage ? (
            <RowCommands
              commands={[
                {
                  id: 'resume',
                  label: continuing
                    ? t('workflowExecution.agent.submitting')
                    : missing
                      ? t('workflowExecution.agentAttempt.retryStart')
                      : t('workflowExecution.agentAttempt.continue'),
                  icon: 'circle-play' as const,
                  onPress: () =>
                    commands.continueAttempt.mutate({ step: view.step, attempt: view.attempt }),
                  act: true,
                  // One continue at a time: the Composer's own send, kept request or unknown outcome.
                  disabled: continuing || composerBusy || limitBlocks,
                  busy: continuing,
                  ...(limitBlocks
                    ? {
                        hint: limitHint(t, view.turn.end, exhausted, i18n.language, now),
                        inMenu: true,
                      }
                    : switchFirst
                      ? {
                          // Why it waits behind Switch agent…; while it is held for another
                          // continue, explain the composer hold rather than hiding the reason.
                          hint: composerWaiting ?? t('switchAgent.resumeRefusedHint'),
                          inMenu: true,
                        }
                      : {}),
                },
                ...switchCommand(limitBlocks || switchFirst),
              ].sort((a, b) => Number(a.inMenu === true) - Number(b.inMenu === true))}
              // Waiting for the Composer's own send it is not the action to take: no strong fill.
              primary={!(composerBusy && !continuing)}
              stale={false}
              subject={stepTitle}
            />
          ) : null}
        </>
      }
    />
  );
}
