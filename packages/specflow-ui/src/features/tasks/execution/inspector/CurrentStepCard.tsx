import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, ProgressDistribution, Typography, cn } from '@nevo/ui';
import type { TaskProgressData } from '../../../specs/read-model';
import { DisclosureToggle, TextAction } from '../../../../shared/actions';
import type { FeedbackRef } from '../feedback/feedbackRef';
import { personLabel } from '../presentation';
import { taskWorkParts } from '../progress/TaskProgress';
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

/** The Specification's Tasks as NOW's Task bar counts them (`NowTaskProgress`). */
export interface InspectorTaskWork {
  readonly progress: TaskProgressData;
  readonly running: number;
  readonly started: number;
}

/**
 * The step the run is at, on a soft background, with only what explains the situation (owner's
 * simplification, 2026-12-11): its state, its goal, the wait step's Task count, the attempt number,
 * its possible outcomes (collapsed, when the read names them), on a return why it came back with
 * its feedback, the earlier attempts (collapsed) and Return.
 */
export function CurrentStepCard({
  step,
  current,
  last,
  taskWork,
  returnOffer,
  onOpenFeedback,
}: {
  readonly step: StepperStep;
  readonly current: CurrentStep;
  readonly last: boolean;
  readonly taskWork?: InspectorTaskWork;
  readonly returnOffer?: ReturnOffer;
  readonly onOpenFeedback?: (ref: FeedbackRef) => void;
}) {
  const { t } = useTranslation();
  const [earlier, setEarlier] = useState(false);
  const [outcomes, setOutcomes] = useState(false);
  // Where its results lead, when the read says (a Task's steps): collapsed, so the card stays short.
  const results = step.results ?? [];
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
  // The wait reads as NOW's Task progress on the same screen ("1 of 6 tasks done", the same bar),
  // never a second count of its own: the projection's wait counts a cancelled Task as closed over
  // every Task. Without the workspace's progress, the Tasks that keep it open (the same number).
  const shared = wait && taskWork && taskWork.progress.total > 0 ? taskWork : undefined;
  const waitText = shared
    ? t('taskOverview.progress.tasksDone', {
        completed: shared.progress.completed,
        total: shared.progress.total,
      })
    : wait
      ? t('workflowExecution.inspector.tasksOpen', { count: wait.open })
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

          {results.length > 0 ? (
            <div className="grid min-w-0 justify-items-start gap-2" data-current-outcomes="">
              <DisclosureToggle
                expanded={outcomes}
                onClick={() => setOutcomes((value) => !value)}
                className="text-body-sm text-content-secondary hover:text-content-primary"
              >
                {t('workflowExecution.inspector.possibleOutcomes')}
              </DisclosureToggle>
              {outcomes ? (
                <ul className="grid w-full gap-0.5" data-step-results="">
                  {results.map((result) => (
                    <ResultLine key={result.label} result={result} />
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          {waitText ? (
            <div className="grid min-w-0 gap-2" data-wait-progress="">
              <Typography as="p" variant="body-sm" className="text-content-secondary">
                {waitText}
              </Typography>
              {shared ? (
                <ProgressDistribution
                  parts={taskWorkParts(shared.progress, shared)}
                  size="compact"
                  aria-label={waitText}
                />
              ) : null}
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
