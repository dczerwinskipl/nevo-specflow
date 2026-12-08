import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Button, Spinner } from '@nevo/ui';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import type { SessionWorkflowNoticeContext } from '../../../sessions';
import { TextAction } from '../../../../shared/actions';
import { archetypeTitle, offersAgent } from '../../execution/agent/agentOption';
import { useOpenSession } from '../../execution/agent/useOpenSession';
import { ClampedLine } from './ClampedLine';
import { SessionNoticeLayout } from './SessionNoticeLayout';
import { sessionAttemptEnd, useShowStep } from './sessionStepState';

type StartableStep = Extract<
  WorkflowActionProjection['position'],
  { kind: 'ready' | 'not-started' }
>['next'];

/** The next step Run with agent opens its dialog for: kept as it was when the owner clicked. */
export interface NextStepStart {
  readonly id: string;
  readonly title: string;
  readonly archetype: string | undefined;
}

/**
 * Who does the next step and where, in one quiet line: the agent's role and its Session ("Reviewer ·
 * Independent review · New session"), "Reviewer (new session) or you" when the owner may do it too;
 * the owner alone. Role names come from the project's configuration and are not translated.
 */
function whoLine(t: TFunction, next: StartableStep, sessionId: string): string {
  const agent = next.agent;
  if (!offersAgent(agent)) {
    return t('workflowExecution.sessionNotice.next.whoYou');
  }

  const launch = agent.launch;
  const title = launch ? archetypeTitle(launch.archetype) : '';
  const role = title === '' ? t('workflowExecution.sessionNotice.next.roleFallback') : title;
  const where =
    launch?.session.mode === 'reuse'
      ? launch.session.sessionId === sessionId
        ? 'here'
        : 'reuse'
      : 'fresh';
  // Literal keys, so the catalogue check sees each of them.
  const session = {
    here: t('workflowExecution.sessionNotice.next.session.here'),
    reuse: t('workflowExecution.sessionNotice.next.session.reuse'),
    fresh: t('workflowExecution.sessionNotice.next.session.fresh'),
  }[where];
  // An unavailable option says so too: its dialog explains why it cannot start yet.
  if (agent.independent) {
    return t('workflowExecution.sessionNotice.next.whoIndependent', { role, session });
  }

  if (!next.human) {
    return t('workflowExecution.sessionNotice.next.whoAgentOnly', { role, session });
  }

  // In the sentence's middle ("Reviewer (new session) or you").
  const sessionInline = {
    here: t('workflowExecution.sessionNotice.next.sessionInline.here'),
    reuse: t('workflowExecution.sessionNotice.next.sessionInline.reuse'),
    fresh: t('workflowExecution.sessionNotice.next.sessionInline.fresh'),
  }[where];

  return t('workflowExecution.sessionNotice.next.whoAgent', { role, session: sessionInline });
}

/**
 * Above the Composer of a Session whose step attempt is over (workflow-execution.md "Continue from
 * the agent's Session", What comes next), from the projection alone, in four states said apart:
 * - the agent finished, its work is being saved (or was not saved): nothing to do yet here;
 * - the agent finished and its result waits for the owner's confirmation: Review result leads to the
 *   Now block, where Confirm and Reject are (they apply effects the owner reads there first);
 * - the step is done and the workflow moved on: the next step's briefing (its purpose, who does it)
 *   with Run with agent when an agent may start it now, or why not, or where it already runs;
 * - the whole workflow is completed (or abandoned).
 * Nothing starts without the owner's click; what the owner does themselves is in the Now block.
 */
export function StepOutcomeNotice({
  context,
  projection,
  onRun,
}: {
  readonly context: SessionWorkflowNoticeContext;
  readonly projection: WorkflowActionProjection;
  /** Run with agent: the Session's notice opens the start dialog for this step (and keeps it). */
  readonly onRun: (next: NextStepStart) => void;
}) {
  const { t } = useTranslation();
  const { sessionId, specId, collection, step: session, canManage } = context;
  const { taskId } = session;
  const showStep = useShowStep(specId, taskId, collection);
  const openSession = useOpenSession();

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
    readonly title: ReactNode;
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
      ? notice({
          lead: agentFinished,
          // The compact busy mark after the words: every line keeps the same start.
          title: (
            <span className="inline-flex items-center gap-2">
              {t('workflowExecution.sessionNotice.next.saving')}
              <Spinner size="sm" />
            </span>
          ),
        })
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

  // The step and the result its definition names ("Implementation · Done"), as configured.
  const lead = t('workflowExecution.sessionNotice.next.stepDone', {
    step: handoff.from.title,
    result: handoff.label ?? handoff.transition,
  });

  if (position.kind === 'ready' || position.kind === 'not-started') {
    const { next } = position;
    const stepTitle = next.step.title || next.step.id;
    const agent = next.agent;
    const start = actions.start;
    // As the Now block: Run with agent whenever the step's executors include an agent and the
    // viewer may start it. An agent that cannot start yet (no agent chosen, a dirty checkout…) is
    // explained by the dialog before anything is sent; it lets the owner choose one where they may.
    const offered = offersAgent(agent) && start !== undefined;
    // Only the commit of an agent's work holds every start in the Specification: still running
    // (it is read again), or failed (its retry is on its own step).
    const held = offered ? start.unavailable?.reason : undefined;
    const canRun = offered && held === undefined;
    const why =
      held === 'attempt-commit-pending'
        ? t('workflowExecution.sessionNotice.next.startWaitsForCommit', { step: stepTitle })
        : held === 'attempt-commit-failed'
          ? t('workflowExecution.sessionNotice.next.startCommitFailed', { step: stepTitle })
          : undefined;

    return notice({
      lead,
      kicker: t('workflowExecution.sessionNotice.next.nextStep'),
      title: stepTitle,
      meta: [
        ...(next.step.purpose
          ? [
              <ClampedLine
                key="purpose"
                text={next.step.purpose}
                label={t('workflowExecution.sessionNotice.next.purpose', { step: stepTitle })}
              />,
            ]
          : []),
        why ?? whoLine(t, next, sessionId),
        // A message here is a conversation with this Session's agent: it never starts the step.
        ...(canManage
          ? [t('workflowExecution.sessionNotice.next.messageHere', { step: stepTitle })]
          : []),
      ],
      actions: canRun ? (
        <>
          {quietShowStep}
          <Button
            size="sm"
            onClick={() =>
              onRun({ id: next.step.id, title: stepTitle, archetype: agent.launch?.archetype })
            }
          >
            {t('workflowExecution.now.runWithAgent')}
          </Button>
        </>
      ) : (
        showStepButton()
      ),
    });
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
