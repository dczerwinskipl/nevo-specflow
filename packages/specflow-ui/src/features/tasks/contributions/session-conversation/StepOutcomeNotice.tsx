import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Button, Icon } from '@nevo/ui';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import type { SessionWorkflowNoticeContext } from '../../../sessions';
import { TextAction } from '../../../../shared/actions';
import type { WorkflowSubjectRef } from '../../execution/api';
import { AgentStartDialog } from '../../execution/agent/AgentStartDialog';
import { agentUnavailableWhy } from '../../execution/agent/agentBlockerKey';
import { archetypeTitle, offersAgent } from '../../execution/agent/agentOption';
import { useOpenSession } from '../../execution/agent/useOpenSession';
import { useStartedSessionIntent } from '../../execution/agent/startedSessionIntent';
import type { AgentStartOutcome } from '../../execution/agent/useAgentStart';
import { ClampedLine } from './ClampedLine';
import { SessionNoticeLayout } from './SessionNoticeLayout';
import { sessionAttemptEnd, useShowStep } from './sessionStepState';

type StartableStep = Extract<
  WorkflowActionProjection['position'],
  { kind: 'ready' | 'not-started' }
>['next'];

/**
 * Who does the next step and where, in one quiet line: the agent's role and its Session ("Reviewer ·
 * Independent review · New session"), "· or you" when the owner may do it too; the owner alone.
 */
function whoLine(t: TFunction, next: StartableStep, sessionId: string): string {
  const agent = next.agent;
  if (!offersAgent(agent)) {
    return t('workflowExecution.sessionNotice.next.whoYou');
  }

  const launch = agent.launch;
  const title = launch ? archetypeTitle(launch.archetype) : '';
  const role = title === '' ? t('workflowExecution.sessionNotice.next.roleFallback') : title;
  const session =
    launch?.session.mode === 'reuse'
      ? launch.session.sessionId === sessionId
        ? t('workflowExecution.sessionNotice.next.session.here')
        : t('workflowExecution.sessionNotice.next.session.reuse')
      : t('workflowExecution.sessionNotice.next.session.fresh');
  if (agent.kind === 'available' && agent.independent) {
    return t('workflowExecution.sessionNotice.next.whoIndependent', { role, session });
  }

  return next.human
    ? t('workflowExecution.sessionNotice.next.whoAgent', { role, session })
    : t('workflowExecution.sessionNotice.next.whoAgentOnly', { role, session });
}

/**
 * Above the Composer of a Session whose step attempt is over (workflow-execution.md "Continue from
 * the agent's Session", What comes next), from the projection alone, in four states said apart:
 * - the agent finished, its work is being saved (or was not saved): nothing to do yet here;
 * - the agent finished and its result waits for the owner's acceptance: Review result leads to the
 *   Now block, where Confirm and Reject are (they apply effects the owner reads there first);
 * - the step is done and the workflow moved on: the next step's briefing (its purpose, who does it)
 *   with Run with agent when an agent may start it now, or why not, or where it already runs;
 * - the whole workflow is completed (or abandoned).
 * Nothing starts without the owner's click; what the owner does themselves is in the Now block.
 */
export function StepOutcomeNotice({
  context,
  projection,
  onRead,
}: {
  readonly context: SessionWorkflowNoticeContext;
  readonly projection: WorkflowActionProjection;
  /** Reads the projection again (a start that turned out to be an earlier attempt). */
  readonly onRead: () => void;
}) {
  const { t } = useTranslation();
  const { sessionId, specId, collection, step: session, canManage } = context;
  const { taskId } = session;
  const subject: WorkflowSubjectRef = taskId === undefined ? { specId } : { specId, taskId };
  const showStep = useShowStep(specId, taskId, collection);
  const openSession = useOpenSession();
  // A start the owner sent opens the agent's new Session; an earlier attempt it turned out to be
  // (no Session named) is read again here. Closing the dialog or leaving withdraws it.
  const startIntent = useStartedSessionIntent<AgentStartOutcome>(
    `${sessionId}:next:${specId}:${taskId ?? ''}`,
    (result) => {
      if (result.kind === 'earlier-attempt') {
        onRead();
      } else {
        openSession?.(result.sessionId);
      }
    },
  );
  const [starting, setStarting] = useState(false);

  const end = sessionAttemptEnd(projection, {
    sessionId,
    specId,
    taskId,
    stepId: session.stepId,
    attempt: session.attempt,
  });
  if (!end) {
    return null;
  }

  const { position, actions, attemptCommit, handoff } = projection;
  const label = session.title;
  const showStepLabel = t('workflowExecution.sessionNotice.showStep');
  const quietShowStep = (
    <TextAction className="text-body-sm" onClick={showStep}>
      {showStepLabel}
    </TextAction>
  );
  const showStepButton = (text: string = showStepLabel) => (
    <Button size="sm" variant="secondary" onClick={showStep}>
      {text}
    </Button>
  );
  // Only the owner who manages the Session gets buttons; a viewer gets the way to the step.
  const notice = (parts: {
    readonly lead: ReactNode;
    readonly kicker?: string;
    readonly title: string;
    readonly meta?: readonly ReactNode[];
    readonly actions?: ReactNode;
  }) => (
    <SessionNoticeLayout
      label={label}
      lead={parts.lead}
      {...(parts.kicker ? { kicker: parts.kicker } : {})}
      title={parts.title}
      meta={parts.meta ?? []}
      actions={canManage ? parts.actions : quietShowStep}
    />
  );

  // (a), (b): the agent finished; its result is not the workflow's yet. Never "done" here.
  const agentFinished = t('workflowExecution.sessionNotice.next.agentFinished', {
    step:
      end === 'confirmation' && position.kind === 'awaiting-confirmation'
        ? position.step.title
        : (attemptCommit?.stepTitle ?? label),
  });
  if (end === 'confirmation' && position.kind === 'awaiting-confirmation') {
    const result = position.proposal.transition.label ?? position.proposal.transition.id;

    return notice({
      lead: agentFinished,
      title: t('workflowExecution.sessionNotice.next.confirm'),
      meta: [t('workflowExecution.sessionNotice.next.proposed', { result })],
      actions: (
        <Button size="sm" onClick={showStep}>
          {t('workflowExecution.sessionNotice.next.reviewResult')}
        </Button>
      ),
    });
  }

  // Every write waits for the attempt's commit: nothing to offer until it ran (it is read again).
  if (end === 'commit' && attemptCommit) {
    return attemptCommit.reason === 'attempt-commit-pending'
      ? notice({ lead: agentFinished, title: t('workflowExecution.sessionNotice.next.saving') })
      : notice({
          lead: agentFinished,
          title: t('workflowExecution.sessionNotice.next.saveFailed'),
          meta: canManage ? [t('workflowExecution.sessionNotice.next.saveFailedHint')] : [],
          actions: showStepButton(),
        });
  }

  // (c), (d): the step is done; the workflow took its result.
  if (handoff?.kind !== 'transition') {
    return null;
  }

  const result = handoff.label ?? handoff.transition;
  const lead = (
    <>
      <Icon name="check" size="sm" aria-hidden="true" className="shrink-0" />
      {t('workflowExecution.sessionNotice.next.stepDone', { step: handoff.from.title, result })}
    </>
  );

  if (position.kind === 'ready' || position.kind === 'not-started') {
    const { next } = position;
    const stepTitle = next.step.title || next.step.id;
    const agent = next.agent;
    // An agent may start it now: the Start action is the viewer's and nothing holds it.
    const canRun =
      agent.kind === 'available' && actions.start !== undefined && !actions.start.unavailable;
    // The agent is offered but cannot start now: the reason, as the start dialog would say it; or
    // the agent could, but an agent's work in the Specification waits for its commit.
    const why =
      offersAgent(agent) && agent.kind === 'unavailable'
        ? agentUnavailableWhy(agent, t, stepTitle)
        : agent.kind === 'available' && actions.start?.unavailable
          ? t('workflowExecution.sessionNotice.next.startWaitsForCommit', { step: stepTitle })
          : undefined;

    return (
      <>
        {notice({
          lead,
          kicker: t('workflowExecution.sessionNotice.next.nextStep'),
          title: stepTitle,
          meta: [
            ...(next.step.purpose ? [<ClampedLine key="purpose" text={next.step.purpose} />] : []),
            why ?? whoLine(t, next, sessionId),
          ],
          actions: canRun ? (
            <>
              {quietShowStep}
              <Button size="sm" onClick={() => setStarting(true)}>
                {t('workflowExecution.now.runWithAgent')}
              </Button>
            </>
          ) : (
            showStepButton()
          ),
        })}
        {canRun && starting ? (
          <AgentStartDialog
            subject={subject}
            step={{ id: next.step.id, title: stepTitle }}
            archetype={agent.launch.archetype}
            open
            intent={startIntent}
            onOpenChange={(open) => !open && setStarting(false)}
          />
        ) : null}
      </>
    );
  }

  if (position.kind === 'blocked') {
    return notice({
      lead,
      title: position.next
        ? t('workflowExecution.sessionNotice.next.blocked', {
            step: position.next.step.title || position.next.step.id,
          })
        : t('workflowExecution.sessionNotice.next.blockedNone'),
      actions: showStepButton(),
    });
  }

  if (position.kind === 'waiting') {
    return notice({
      lead,
      title: t('workflowExecution.sessionNotice.next.waiting', { step: position.step.title }),
      actions: showStepButton(),
    });
  }

  if (position.kind === 'terminal') {
    const forTask = taskId !== undefined;
    const open = showStepButton(
      forTask
        ? t('workflowExecution.sessionNotice.next.openTask')
        : t('workflowExecution.sessionNotice.next.openSpecification'),
    );

    return position.outcome === 'completed'
      ? notice({
          lead,
          title: forTask
            ? t('workflowExecution.sessionNotice.next.completedTask')
            : t('workflowExecution.sessionNotice.next.completedSpecification'),
          // A Specification is closed by its own Close, on its page.
          meta:
            !forTask && canManage
              ? [t('workflowExecution.sessionNotice.next.closeSpecification')]
              : [],
          actions: open,
        })
      : notice({
          lead,
          title: forTask
            ? t('workflowExecution.sessionNotice.next.abandonedTask')
            : t('workflowExecution.sessionNotice.next.abandonedSpecification'),
          actions: open,
        });
  }

  // The next step's result (another Session's) waits for the owner: the way to the Now block.
  if (position.kind === 'awaiting-confirmation') {
    return notice({
      lead,
      title: t('workflowExecution.sessionNotice.next.nextConfirm', { step: position.step.title }),
      actions: showStepButton(),
    });
  }

  // Someone already started the next step: the way there.
  const elsewhere = projection.agentAttempt?.sessionId;

  return notice({
    lead,
    title: t('workflowExecution.sessionNotice.next.active', { step: position.step.title }),
    actions:
      elsewhere !== undefined && elsewhere !== sessionId && openSession ? (
        <Button size="sm" onClick={() => openSession(elsewhere)}>
          {t('workflowExecution.sessionNotice.openElsewhere')}
        </Button>
      ) : (
        showStepButton()
      ),
  });
}
