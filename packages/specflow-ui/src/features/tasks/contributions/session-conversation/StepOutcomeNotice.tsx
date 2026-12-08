import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Spinner, useSecondaryNavigation, useWorkspaceCapabilities } from '@nevo/ui';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import type { SessionWorkflowNoticeContext } from '../../../sessions';
import { TextAction } from '../../../../shared/actions';
import { useOpenSession } from '../../execution/agent/useOpenSession';
import { modeLine, nextStepOffer, type NextStepStart } from './nextStep';
import { nextStepPreviewStack, type NextStepPreviewRoot } from './NextStepPreview';
import { SessionNoticeLayout } from './SessionNoticeLayout';
import { sessionAttemptEnd, useShowStep } from './sessionStepState';

/**
 * Above the Composer of a Session whose step attempt is over (workflow-execution.md "Continue from
 * the agent's Session", What comes next), from the projection alone, short:
 * - the agent finished, its work is being saved (or was not saved): nothing to do yet here;
 * - the agent finished and its result waits for the owner's confirmation: Review result leads to the
 *   Now block, where Confirm and Reject are (they apply effects the owner reads there first);
 * - the step is done: "Next: Review ›" (its name opens the step's preview, where its role, Session,
 *   purpose and how it runs are), one short line ("Independent review"), and Run agent when an
 *   agent may start it now, or why not;
 * - the next step already runs, waits, is blocked, or the workflow is completed (or abandoned).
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
  const navigation = useSecondaryNavigation();
  const { supportsSplit } = useWorkspaceCapabilities();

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

  const { position, attemptCommit, handoff } = projection;
  const label = session.title;
  const showStepLabel = t('workflowExecution.sessionNotice.showStep');
  const showStepButton = (text: string = showStepLabel) => (
    <Button size="sm" variant="secondary" onClick={showStep}>
      {text}
    </Button>
  );
  const quietShowStep = (
    <TextAction className="text-body-sm" onClick={showStep}>
      {showStepLabel}
    </TextAction>
  );
  // Only the owner who manages the Session gets buttons; a viewer gets the way to the step.
  const notice = (parts: {
    readonly lead: ReactNode;
    readonly title: ReactNode;
    readonly meta?: readonly ReactNode[];
    readonly actions?: ReactNode;
    /** A viewer's way on, instead of the actions; the way to the step by default. */
    readonly viewerActions?: ReactNode;
  }) => (
    <SessionNoticeLayout
      label={label}
      lead={parts.lead}
      title={parts.title}
      meta={parts.meta ?? []}
      actions={
        canManage ? parts.actions : 'viewerActions' in parts ? parts.viewerActions : quietShowStep
      }
      actionsBeside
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
      title: t('workflowExecution.sessionNotice.next.confirm', { result }),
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
          actions: showStepButton(),
        });
  }

  // (c), (d): the step is done; the workflow took its result.
  if (handoff?.kind !== 'transition') {
    return null;
  }

  // The step and the result its definition names ("Implementation · Done"), as configured.
  const lead = (
    <span className="text-status-success">
      {t('workflowExecution.sessionNotice.next.stepDone', {
        step: handoff.from.title,
        result: handoff.label ?? handoff.transition,
      })}
    </span>
  );

  const offer = nextStepOffer(projection);
  if (offer) {
    const { next, title, canRun, held } = offer;
    // The step's name opens its preview: a tab beside the Session from the split width (the same
    // tab again on a second click), a screen over the Session below it.
    const root: NextStepPreviewRoot = {
      sessionId,
      specId,
      taskId,
      collection,
      sessionStep: { stepId: session.stepId, attempt: session.attempt },
      nextStepId: next.step.id,
      nextStepTitle: title,
      canManage,
    };
    const openPreview = () =>
      void (supportsSplit
        ? navigation.openTab(nextStepPreviewStack, root)
        : navigation.open(nextStepPreviewStack, root));

    return notice({
      lead,
      title: (
        <>
          {t('workflowExecution.sessionNotice.next.then')}{' '}
          <TextAction
            chevron="navigate"
            className="text-label-md"
            aria-label={t('workflowExecution.sessionNotice.next.openPreview', { step: title })}
            onClick={openPreview}
          >
            {title}
          </TextAction>
        </>
      ),
      // One short line: why a start is held (it comes back by itself, or after a retry), else how
      // the step runs when that is worth saying here; the role, its Session and the purpose are in
      // the preview.
      meta:
        held === 'attempt-commit-pending'
          ? [
              <span className="inline-flex items-center gap-2">
                <Spinner size="sm" />
                {t('workflowExecution.sessionNotice.next.heldPending')}
              </span>,
            ]
          : held === 'attempt-commit-failed'
            ? [t('workflowExecution.sessionNotice.next.heldFailed')]
            : (modeLine(t, next) ?? []),
      actions: canRun ? (
        <Button size="sm" onClick={() => onRun(offer.start)}>
          {t('workflowExecution.sessionNotice.next.runAgent')}
        </Button>
      ) : held === 'attempt-commit-failed' ? (
        showStepButton()
      ) : undefined,
      // The step's name already leads on.
      viewerActions: undefined,
    });
  }

  // Offered above whenever the workflow offers a next step.
  if (position.kind === 'ready' || position.kind === 'not-started') {
    return null;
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
