import { useCallback, useEffect, type ReactNode } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button, InlineNote } from '@nevo/ui';
import type {
  AgentAttemptView,
  AgentStepExecutionResult,
  WorkflowActionProjection,
} from '@nevo/specflow-contracts/workflow';
import { useAppServices } from '../../../../app/useAppServices';
import {
  LimitCheck,
  providerLimitsSource,
  type ComposerBusyReason,
  type SessionWorkflowNoticeContext,
} from '../../../sessions';
import { GitOperationLine } from '../../../git';
import { useGitOperationHolding } from '../../../git/read-model';
import type { WorkflowSubjectRef } from '../../execution/api';
import { WorkflowRefusalAlert } from '../../execution/WorkflowRefusalAlert';
import {
  answeredContinueRefusal,
  continuableAttemptOf,
  needsPolling,
  ownRefusal,
  providerChecking,
  shownContinueRefusal,
  waitsForAnswer,
} from '../../execution/agent/agentAttempt';
import { gitOperationOf } from '../../execution/agent/agentOption';
import { ContinueRefused, continueRefusedSummary } from '../../execution/agent/ContinueRefused';
import { useAgentAttemptCommands } from '../../execution/agent/useAgentAttemptCommands';
import { useOpenSession } from '../../execution/agent/useOpenSession';
import { useStartedSessionIntent } from '../../execution/agent/startedSessionIntent';
import { OPERATION_POLL_MS, usePolling } from '../../execution/agent/usePolling';
import { useCheckContinueAgain } from '../../execution/agent/useCheckContinueAgain';
import { useHeldSuspension } from '../../execution/agent/useHeldSuspension';
import { stopCauseText } from '../../execution/agent/stopCause';
import { useAgentTitles } from '../../execution/agent/modelTitles';
import { agentNameParts } from '../../../../shared/agents/agentDisplayName';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import {
  interruptUnavailableHint,
  limitHint,
  ownLimitHold,
  resumeRefused,
  useExhaustedLimit,
} from '../../execution/agent/switchAgent';
import type { SwitchRequest } from '../../execution/agent/SwitchAgentDialog';
import { RowCommands, type RowCommand } from '../../execution/now/TaskWorkRow';
import { HandoffMenu, HandoffSummaryRow, type HandoffMenuRoute } from './handoff/HandoffRows';
import type { HandoffMark } from '../../execution/progress/handoffMarks';
import { StepNoticeCard } from './StepNoticeCard';
import { useShowStep, useSubjectProjection } from './sessionStepState';

/**
 * Above the Composer of a Session made for a workflow step (workflow-execution.md "Continue from
 * the agent's Session"): when the step's active attempt works in this Session and its agent
 * stopped, the action the Now block offers for it, from the same projection and with the same
 * command: Resume agent (or Retry start when its Turn never started); when Continue is refused, why,
 * with what resolves it. When the step goes on in another Session, the way there. Nothing while the
 * agent works, may still run or its result is applied, and nothing for an attempt that is over.
 * An agent that ended its Turn without a result waits for the owner's answer: a message in the
 * Composer is the action, so the notice has no button and resuming without one is in the ⋯.
 * Its state line names why the agent stopped in a few words (`turn.end`), with when a limit resets;
 * the Turn's outcome event in the conversation says it in full. It is the step notice's card with
 * one row ("<step> · <state>", the lines under it, ⋯ with the commands that do not lead and the
 * subject's routes) and the actions under it, as the outcome notice once the attempt is over.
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
  expectAnswer,
  messageRefusal,
  dismissMessageRefusal,
}: SessionWorkflowNoticeContext & {
  /** Switch agent…: its dialog is the parent notice's, which outlives this stopped state. */
  readonly openSwitch: (request: SwitchRequest) => void;
}) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const titles = useAgentTitles(specId);
  const showStep = useShowStep(specId, step.taskId, collection);
  const { managedSessionsApi } = useAppServices();
  const showSpecification = useShowStep(specId, undefined, collection);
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
  const { reset: resetContinue, isPending: continuePending } = commands.continueAttempt;
  const forgetRefusal = useCallback(() => {
    resetContinue();
    dismissMessageRefusal();
  }, [resetContinue, dismissMessageRefusal]);
  const checkAgain = useCheckContinueAgain({
    refresh: commands.refresh,
    continueAttempt: { reset: forgetRefusal },
  });
  // A suspension the agent proposed here waits for the owner's decision (#328), as in the Now block.
  const suspension = useHeldSuspension({ subject, projection, commands });
  useEffect(() => {
    if (runningTurnId !== undefined && !continuePending) {
      forgetRefusal();
    }
  }, [runningTurnId, continuePending, forgetRefusal]);
  // As in the Now block: this Session's attempt is read again while it changes by itself (only
  // while no Turn runs here: a Turn starting or ending reads it above), and a Continue refused only
  // while the provider was being checked gives way to the next read.
  const continueChecking = providerChecking(
    answeredContinueRefusal(commands.continueAttempt.error) ?? messageRefusal,
  );
  const ownAttempt =
    current &&
    runningTurnId === undefined &&
    projection !== undefined &&
    projection.agentAttempt?.sessionId === sessionId;
  usePolling(ownAttempt && (needsPolling(projection) || continueChecking), async () => {
    await commands.refresh();
    if (continueChecking) {
      forgetRefusal();
    }
  });
  // A stopped agent here waits for the owner, and where the step goes on in another Session ends
  // there: neither is polled. The projection is read again when the owner comes back to the tab
  // (`useSubjectProjection`), on each Turn of this Session and after any command of this tab.
  // While this notice says the agent cannot resume, a message must not try to resume it either:
  // the Composer keeps the draft and says why in its empty field.
  const resumable = ownAttempt ? continuableAttemptOf(projection) : undefined;
  // An unfinished Git operation holds the agent, a message included; it ends in the Repository.
  const operationNow = useGitOperationHolding(specId, 'runWithAgent', {
    enabled: resumable !== undefined,
  });
  const operationRead = gitOperationOf(resumable?.view.continue);
  const operation = operationNow ?? operationRead;
  const { refresh } = commands;
  // The refused message met it before this notice's own reads did.
  const messageMetOperation = gitOperationOf(messageRefusal) !== undefined;
  useEffect(() => {
    if (messageMetOperation) {
      void refresh();
    }
  }, [messageMetOperation, refresh]);
  usePolling(operationRead !== undefined && operationNow === undefined, refresh, OPERATION_POLL_MS);
  // Only while the blocked notice is shown: a result being applied shows no notice at all.
  const refusedNow = (attemptView: AgentAttemptView) =>
    shownContinueRefusal(attemptView, commands.continueAttempt.error, messageRefusal);
  const resumeBlocked =
    resumable !== undefined &&
    !(resumable.stage.stage === 'stopped' && resumable.stage.proposal?.state === 'pending') &&
    (operation !== undefined || refusedNow(resumable.view).shown !== undefined);
  const blockedReason = t('workflowExecution.sessionNotice.composerBlocked');
  useEffect(
    () => (resumeBlocked ? blockComposer(blockedReason) : undefined),
    [resumeBlocked, blockComposer, blockedReason],
  );

  // The agent ended its Turn without a result: the owner answers in the Composer, whose own send
  // keeps the notice as it is.
  const waits =
    resumable !== undefined &&
    operation === undefined &&
    waitsForAnswer(resumable, refusedNow(resumable.view).shown) &&
    (!canManage || messageContinuesAttempt || composerBusy);
  useEffect(
    () => (waits && canManage ? expectAnswer() : undefined),
    [waits, canManage, expectAnswer],
  );

  const view = projection?.agentAttempt;
  // The limit it stopped at still reads 100%: Switch agent… leads (round 4), Resume agent stays.
  const exhausted = useExhaustedLimit(specId, view?.turn.end, view?.provider, now);
  if (!current || !projection || !view || projection.position.kind !== 'active') {
    return null;
  }

  const stepTitle = projection.position.step.title;
  // The ways to the subject's Now block (which keeps the reasons, the kept work, Take over) are in
  // the row's ⋯, as on every card of the family.
  const routes: readonly HandoffMenuRoute[] =
    taskId === undefined ? ['specification'] : ['specification', 'task'];
  const card = (parts: {
    readonly mark: HandoffMark;
    readonly result: string;
    readonly lines?: readonly ReactNode[];
    /** The commands that do not lead: in the row's ⋯, before the routes. */
    readonly menu?: readonly RowCommand[];
    readonly actions?: ReactNode;
    readonly alert?: ReactNode;
    readonly details?: { readonly trigger: string; readonly content: ReactNode };
  }) => {
    const lines = parts.lines ?? [];

    return (
      <StepNoticeCard
        label={stepTitle}
        kind="continue"
        rows={
          <HandoffSummaryRow
            mark={parts.mark}
            step={stepTitle}
            result={parts.result}
            wrapResult
            secondary={
              lines.length > 0
                ? lines.map((line, index) => (
                    <span key={index} className="block">
                      {line}
                    </span>
                  ))
                : undefined
            }
            {...(parts.menu ? { commands: parts.menu } : {})}
            {...(parts.actions ? { actions: parts.actions } : {})}
            menu={routes}
            taskId={taskId}
            onOpenSpecification={showSpecification}
            onOpenTask={showStep}
          />
        }
        alert={parts.alert}
        {...(parts.details ? { details: parts.details } : {})}
      />
    );
  };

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
        {card({
          // Waits for the owner's decision, as a result to confirm does.
          mark: 'waiting',
          result: t('workflowExecution.attemptHistory.event.suspension-held'),
          // Row 1 says a suspension is proposed: the line names only what it proposes.
          lines: [suspension.result],
          // Secondary left, primary right.
          actions: canManage ? (
            <>
              {suspension.reject}
              {suspension.confirm}
            </>
          ) : undefined,
          alert: suspension.failed ? (
            <WorkflowRefusalAlert error={suspension.failed} specId={specId} />
          ) : undefined,
          details: {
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
          },
        })}
        {suspension.dialog}
      </>
    );
  }

  const { attempt } = continuable;
  const missing = continuable.stage.stage === 'session-missing';
  const { shown, answered } = refusedNow(view);
  // Still held by the limit it stopped at: the notice of the stop says why and until when.
  const limitHold = missing ? undefined : ownLimitHold(view.turn.end, shown);
  const refusal = limitHold ? undefined : shown;
  const failed =
    commands.continueAttempt.isError && !answered ? commands.continueAttempt.error : undefined;
  const continuing = commands.continueAttempt.isPending;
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
  const limitBlocks = limitHold !== undefined;
  // Any limit that holds it can be checked at the provider, by whoever may see until when it holds.
  const limitCheck =
    canManage && !operation && shown?.cause === 'provider-limit' && shown.until !== undefined ? (
      // On the rows' text track, under the reason it is about.
      <div className="grid grid-cols-[var(--spacing-icon-md)_minmax(0,1fr)] gap-x-3">
        <div className="col-start-2 min-w-0">
          <LimitCheck
            providerId={view.provider}
            name={name.provider ?? view.provider}
            limits={providerLimitsSource(managedSessionsApi, specId, checkAgain.check)}
          />
        </div>
      </div>
    ) : undefined;
  // The provider refused to resume the conversation at the last Turn (ADR 0036): Switch agent…
  // leads while it can run; Resume agent stays available in the ⋯ with why (owner, #218 PR 2
  // option a). The same while the limit it stopped at still reads 100%. When Switch agent… cannot
  // run, Resume agent leads: it still can.
  const switchFirst =
    !missing &&
    (exhausted !== undefined || resumeRefused(view.turn.end)) &&
    view.interrupt.kind === 'available';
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
              }),
            act: true,
            ...(view.interrupt.kind === 'unavailable'
              ? { disabled: true, hint: interruptUnavailableHint(t, view.interrupt.reason) }
              : {}),
            ...(lead ? {} : { inMenu: true }),
          },
        ]
      : [];

  if (refusal && !operation) {
    // Blocked: the summary, the full reason behind a disclosure, the actions that resolve it.
    return card({
      mark: 'blocking',
      result: t('workflowExecution.sessionNotice.blocked.title'),
      lines: [
        continueRefusedSummary(t, refusal, stepTitle),
        ...(messageRefusal ? [t('workflowExecution.sessionNotice.blocked.messageKept')] : []),
      ],
      // A viewer gets the rows and the ⋯, no empty band where the actions would be.
      actions: canManage ? (
        <>
          {!limitCheck && ownRefusal(refusal) !== 'session-gone' ? (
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
          {/* Resuming is refused: Switch agent… is the notice's one primary. */}
          <RowCommands commands={switchCommand(true)} primary stale={false} subject={stepTitle} />
        </>
      ) : undefined,
      alert: limitCheck,
      details: {
        trigger: t('workflowExecution.sessionNotice.blocked.details'),
        content: <ContinueRefused refusal={refusal} specId={specId} step={stepTitle} compact />,
      },
    });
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

  // The agent stopped before it got what the owner wrote or answered: Resume agent passes it on.
  const messageWaits = canManage && view.ownerMessageWaits === true;
  const composerWaiting =
    canManage && composerBusy && !continuing
      ? t(COMPOSER_WAITING_KEY[composerBusyReason ?? 'sending'])
      : undefined;

  if (waits) {
    // Nothing went wrong, so it is a light note, as the one that another agent works here, not a card
    // that asks for a decision: the Composer below asks for the answer itself.
    const text = canManage
      ? t('workflowExecution.sessionNotice.answer.waiting')
      : t('workflowExecution.sessionNotice.answer.waitingForOthers');
    const progress = continuing ? t('workflowExecution.agent.submitting') : composerWaiting;

    return (
      <section aria-label={stepTitle} className="grid gap-2 px-4 py-3" data-step-notice="answer">
        <div className="flex min-w-0 items-start gap-2">
          <InlineNote tone="info" role="status" className="flex-1">
            {text}
            {progress ? <span className="block text-content-muted">{progress}</span> : null}
          </InlineNote>
          {/* As tall as the note's line, so the ⋯ does not make the note higher. */}
          <span className="-my-2 -mr-2 flex shrink-0">
            <HandoffMenu
              label={stepTitle}
              commands={
                canManage
                  ? [
                      {
                        id: 'resume',
                        label: t('workflowExecution.agentAttempt.continueWithoutAnswer'),
                        icon: 'circle-play',
                        onPress: () =>
                          commands.continueAttempt.mutate({
                            step: view.step,
                            attempt: view.attempt,
                          }),
                        act: true,
                        disabled: continuing || composerBusy,
                        inMenu: true,
                      },
                      ...switchCommand(false),
                    ]
                  : []
              }
              menu={routes}
              taskId={taskId}
              onOpenSpecification={showSpecification}
              onOpenTask={showStep}
            />
          </span>
        </div>
        {failed ? <WorkflowRefusalAlert error={failed} specId={specId} /> : null}
      </section>
    );
  }

  // View-only: the Session's own bar says so; nothing here acts on the attempt. One button (Resume
  // agent, or Switch agent… while its limit is used up or the provider refused to resume),
  // the other in the row's ⋯ with why it waits (owner round 4, as the Now row).
  const commandList: RowCommand[] =
    canManage && !operation
      ? [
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
                  hint: limitHint(t, view.turn.end, limitHold, i18n.language, now),
                  inMenu: true,
                }
              : switchFirst
                ? {
                    // Why it waits behind Switch agent…; while it is held for another continue,
                    // explain the composer hold rather than hiding the reason.
                    hint:
                      composerWaiting ??
                      (exhausted
                        ? limitHint(t, view.turn.end, exhausted, i18n.language, now)
                        : t('switchAgent.resumeRefusedHint')),
                    inMenu: true,
                  }
                : {}),
          },
          ...switchCommand(limitBlocks || switchFirst),
        ]
      : [];
  const lead = commandList.filter((command) => command.inMenu !== true);

  return card({
    // A stop that keeps the result from being taken (it never started, or the workflow refused
    // its result) is blocking; else the attempt waits for the owner to resume it.
    mark: missing || proposal?.state === 'refused' ? 'blocking' : 'stopped',
    result: state,
    lines: [
      ...(stopped?.reset ? [stopped.reset] : []),
      ...(operation && messageRefusal
        ? [t('workflowExecution.sessionNotice.blocked.messageKept')]
        : []),
      ...(composerWaiting ? [composerWaiting] : []),
      ...(messageWaits ? [t('workflowExecution.agentAttempt.messageWaits')] : []),
      ...(canManage &&
      !operation &&
      !missing &&
      messageContinuesAttempt &&
      !messageWaits &&
      !composerWaiting &&
      !limitBlocks &&
      !switchFirst
        ? [t('workflowExecution.sessionNotice.withMessage')]
        : []),
    ],
    actions: operation ? (
      <GitOperationLine specId={specId} operation={operation} size="sm" />
    ) : lead.length > 0 ? (
      <RowCommands
        commands={commandList}
        // Waiting for the Composer's own send it is not the action to take: no strong fill.
        primary={!(composerBusy && !continuing)}
        stale={false}
        subject={stepTitle}
        splitAlternatives
      />
    ) : undefined,
    alert: failed ? <WorkflowRefusalAlert error={failed} specId={specId} /> : limitCheck,
  });
}
