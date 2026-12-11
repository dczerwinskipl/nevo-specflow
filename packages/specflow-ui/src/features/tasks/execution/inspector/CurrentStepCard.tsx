import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, ProgressDistribution, Typography, cn } from '@nevo/ui';
import { DisclosureToggle, TextAction } from '../../../../shared/actions';
import type { FeedbackRef } from '../feedback/feedbackRef';
import { personLabel } from '../presentation';
import { useViewer } from '../useViewer';
import type { ReturnHeld } from './inspectorModel';
import type { CurrentStep, StepperStep } from './stepperModel';
import { AttemptList, ResultLine, StepMarker, StepRail } from './StepperParts';

export interface ReturnOffer {
  /** The label of the one operation the panel offers ("Return to Design…"). */
  readonly label: string;
  readonly held?: ReturnHeld;
  readonly pending: boolean;
  readonly onReturn: () => void;
}

/**
 * The step the run is at, on a soft background, with only what explains the situation (owner's
 * simplification, 2026-12-11): its state, its goal, the wait step's Task count, the attempt number,
 * on a return why it came back with its feedback, the earlier attempts (collapsed) and Return.
 */
export function CurrentStepCard({
  step,
  current,
  last,
  returnOffer,
  onOpenFeedback,
}: {
  readonly step: StepperStep;
  readonly current: CurrentStep;
  readonly last: boolean;
  readonly returnOffer?: ReturnOffer;
  readonly onOpenFeedback?: (ref: FeedbackRef) => void;
}) {
  const { t } = useTranslation();
  const [earlier, setEarlier] = useState(false);
  const confirm = current.status === 'confirm';
  const actor = current.attempt?.actor;
  const state =
    current.status === 'confirm'
      ? t('workflowExecution.inspector.awaitingConfirmation')
      : current.status === 'upcoming'
        ? t('workflowExecution.inspector.upcoming')
        : current.status === 'working' && actor
          ? actor.class === 'agent'
            ? t('workflowExecution.inspector.agentWorking')
            : undefined
          : undefined;
  const wait = current.wait;
  const done = wait ? Math.max(0, wait.total - wait.open) : 0;
  const waitText = wait
    ? t('workflowExecution.inspector.tasksCompleted', { done, count: wait.total })
    : undefined;
  const arrived = current.arrived;
  const feedback = arrived?.feedback;

  return (
    <li className="relative grid min-w-0 pb-4" data-step-state="current" aria-current="step">
      <StepRail last={last} />
      <div className="flex min-w-0 items-start gap-3">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center pt-3">
          <StepMarker state="current" tone={confirm ? 'attention' : 'info'} />
        </span>
        <div
          className={cn(
            'grid min-w-0 flex-1 gap-2 rounded-surface px-4 py-3',
            confirm ? 'bg-status-attention/10' : 'bg-status-info/10',
          )}
          data-current-card=""
        >
          <div className="flex min-w-0 items-baseline justify-between gap-3">
            <Typography
              as="p"
              variant="body-md"
              className={cn(
                'min-w-0 font-medium [overflow-wrap:anywhere]',
                confirm ? 'text-status-attention' : 'text-status-info',
              )}
            >
              {step.title}
            </Typography>
            {current.attempt && current.attempt.number > 1 ? (
              <span className="shrink-0 text-body-sm text-content-secondary">
                {t('workflowExecution.inspector.attempt', { attempt: current.attempt.number })}
              </span>
            ) : null}
          </div>

          {state ? (
            <Typography
              as="p"
              variant="body-sm"
              className={cn(
                'flex items-center gap-1.5',
                confirm ? 'text-status-attention' : 'text-status-info',
              )}
            >
              {current.status === 'working' ? (
                <Icon
                  name="loader"
                  size="sm"
                  aria-hidden="true"
                  className="shrink-0 animate-spin motion-reduce:animate-none"
                />
              ) : null}
              {state}
            </Typography>
          ) : current.status === 'working' && actor?.class === 'human' ? (
            <WorkingPerson actorId={actor.details.actorId} />
          ) : null}

          {step.purpose ? (
            <Typography
              as="p"
              variant="body-md"
              className="text-content-primary [overflow-wrap:anywhere]"
            >
              {step.purpose}
            </Typography>
          ) : null}

          {wait && waitText ? (
            <div className="grid min-w-0 gap-2" data-wait-progress="">
              <Typography as="p" variant="body-sm" className="text-content-secondary">
                {waitText}
              </Typography>
              <ProgressDistribution
                parts={[
                  { tone: 'success', count: done },
                  { tone: 'track', count: wait.open },
                ]}
                size="compact"
                aria-label={waitText}
              />
              <Typography as="p" variant="body-sm" className="text-content-primary">
                {t('workflowExecution.inspector.continuesWhenDone')}
              </Typography>
            </div>
          ) : null}

          {arrived ? (
            <div className="grid min-w-0 justify-items-start gap-1" data-current-arrival="">
              <span
                className={cn(
                  'flex min-w-0 items-start gap-2 text-body-sm',
                  arrived.attention ? 'text-status-attention' : 'text-content-secondary',
                )}
              >
                <Icon name="undo" size="sm" aria-hidden="true" className="mt-0.5 shrink-0" />
                <span className="[overflow-wrap:anywhere]">
                  {arrived.reason ?? t('workflowExecution.inspector.returnedHere')}
                </span>
              </span>
              {feedback && onOpenFeedback ? (
                <TextAction className="text-body-sm" onClick={() => onOpenFeedback(feedback)}>
                  {t('workflowExecution.nowGrammar.viewFeedback')}
                </TextAction>
              ) : null}
            </div>
          ) : null}

          {confirm && current.proposal ? (
            <div className="grid min-w-0 gap-1">
              <Typography as="p" variant="label-sm" className="text-content-muted">
                {t('workflowExecution.inspector.proposal')}
              </Typography>
              <ul className="grid gap-0.5">
                <ResultLine result={current.proposal} />
              </ul>
              <Typography as="p" variant="body-sm" className="text-content-secondary">
                {t('workflowExecution.inspector.decideInNow')}
              </Typography>
            </div>
          ) : null}

          {step.attempts.length > 0 || returnOffer ? (
            <div className="grid min-w-0 justify-items-start gap-2 border-t border-divider pt-3">
              {step.attempts.length > 0 ? (
                <div className="grid w-full min-w-0 gap-2">
                  <DisclosureToggle
                    expanded={earlier}
                    onClick={() => setEarlier((value) => !value)}
                    className="text-body-sm text-content-secondary hover:text-content-primary"
                  >
                    {t('workflowExecution.inspector.earlierAttempts', {
                      count: step.attempts.length,
                    })}
                  </DisclosureToggle>
                  {earlier ? <AttemptList attempts={step.attempts} /> : null}
                </div>
              ) : null}
              {returnOffer ? <ReturnAction offer={returnOffer} /> : null}
            </div>
          ) : null}
        </div>
      </div>
    </li>
  );
}

/** Return, the one operation the panel offers; held with its visible reason. */
export function ReturnAction({ offer }: { readonly offer: ReturnOffer }) {
  const { t } = useTranslation();
  const heldId = useId();

  return (
    <div className="grid min-w-0 gap-0.5" data-return="">
      <TextAction
        className="inline-flex w-fit items-center gap-1.5 text-body-sm disabled:text-content-muted disabled:no-underline"
        disabled={offer.held !== undefined || offer.pending}
        aria-busy={offer.pending}
        {...(offer.held ? { 'aria-describedby': heldId } : {})}
        onClick={offer.onReturn}
      >
        <Icon name="undo" size="sm" aria-hidden="true" className="shrink-0" />
        {offer.label}
      </TextAction>
      {offer.held ? (
        <Typography
          as="p"
          variant="body-sm"
          id={heldId}
          className="text-content-secondary [overflow-wrap:anywhere]"
          data-inspector-return-held={offer.held}
        >
          {t(`workflowExecution.inspector.returnHeld.${offer.held}`)}
        </Typography>
      ) : null}
    </div>
  );
}

/** "You’re working on it" or "Ann is working on it": a person's attempt. */
function WorkingPerson({ actorId }: { readonly actorId: string }) {
  const { t } = useTranslation();
  const you = t('workflowExecution.actor.you');
  const name = personLabel(t, actorId, useViewer());

  return (
    <Typography as="p" variant="body-sm" className="text-status-info">
      {name === you
        ? t('workflowExecution.inspector.youWorking')
        : t('workflowExecution.inspector.personWorking', { actor: name })}
    </Typography>
  );
}
