import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, Flag } from 'lucide-react';
import { Icon, Typography, cn, hitAreaBlockClassName } from '@nevo/ui';
import { DisclosureToggle } from '../../../../shared/actions';
import type { StepperAttempt, StepperResult, StepperStep } from './stepperModel';
import { useStepperText } from './useStepperText';

/*
 * The stepper's parts: the step marker on its rail, a result and where it leads (information only:
 * neutral text with a direction glyph, never a button), the attempt list, and a step the run is not
 * at — its state icon and name, everything else behind its chevron (owner's simplification).
 */

/** The step marker in its fixed 24 px column: done, the step the run is at, or still to come. */
export function StepMarker({
  state,
  tone = 'info',
}: {
  readonly state: StepperStep['state'];
  readonly tone?: 'info' | 'attention';
}) {
  if (state === 'done') {
    return (
      <Icon name="circle-check" size="sm" aria-hidden="true" className="text-status-success" />
    );
  }

  return state === 'current' ? (
    <span
      aria-hidden="true"
      className={cn(
        'flex size-4 items-center justify-center rounded-full border-2',
        tone === 'attention' ? 'border-status-attention' : 'border-status-info',
      )}
    >
      <span
        className={cn(
          'size-2 rounded-full',
          tone === 'attention' ? 'bg-status-attention' : 'bg-status-info',
        )}
      />
    </span>
  ) : (
    <span aria-hidden="true" className="size-3.5 rounded-full bg-content-muted/60" />
  );
}

/** The rail from a marker down to the next step. */
export function StepRail({ last }: { readonly last: boolean }) {
  return last ? null : (
    <span aria-hidden="true" className="absolute top-7 bottom-1 left-[11px] w-px bg-divider" />
  );
}

/** One result and where it leads. */
export function ResultLine({ result }: { readonly result: StepperResult }) {
  const { t } = useTranslation();
  const glyph =
    result.direction === 'back'
      ? 'undo'
      : result.direction === 'end'
        ? Flag
        : result.direction === 'next'
          ? ArrowDown
          : 'arrow-right';

  return (
    <li
      className="flex min-w-0 items-start gap-2 text-body-sm"
      data-result-direction={result.direction}
    >
      <span className="flex h-5 shrink-0 items-center">
        <Icon name={glyph} size="sm" aria-hidden="true" className="text-content-muted" />
      </span>
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <span className={result.attention ? 'text-status-attention' : 'text-content-primary'}>
          {result.label}
        </span>
        {result.to ? (
          <>
            <span className="text-content-muted">{' → '}</span>
            <span className="text-content-secondary">
              {result.to.kind === 'step'
                ? result.to.title
                : t('workflowExecution.inspector.finish')}
            </span>
          </>
        ) : null}
      </span>
    </li>
  );
}

/**
 * A step's possible outcomes, each result and where it leads, collapsed behind "Possible outcomes"
 * so the step stays short: the current step's card and a done step opened in the stepper.
 */
export function PossibleOutcomes({ results }: { readonly results: readonly StepperResult[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <div className="grid min-w-0 justify-items-start gap-2" data-possible-outcomes="">
      <DisclosureToggle
        expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="text-body-sm text-content-secondary hover:text-content-primary"
      >
        {t('workflowExecution.inspector.possibleOutcomes')}
      </DisclosureToggle>
      {open ? (
        <ul className="grid w-full gap-0.5" data-step-results="">
          {results.map((result) => (
            <ResultLine key={result.label} result={result} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** The finished attempts of a step, oldest first, each with why it ran again. */
export function AttemptList({ attempts }: { readonly attempts: readonly StepperAttempt[] }) {
  const { t } = useTranslation();
  const text = useStepperText();
  const numbered = attempts.length > 1 || attempts.some((attempt) => attempt.attempt > 1);

  return (
    <ol className="grid gap-2" data-attempts="">
      {attempts.map((attempt) => {
        const result = attempt.end.kind === 'result' ? attempt.end.result : undefined;

        return (
          <li key={attempt.attempt} className="grid min-w-0 gap-0.5 text-body-sm">
            {attempt.arrived ? (
              <span className="text-content-muted [overflow-wrap:anywhere]">
                {text.arrival(attempt.arrived)}
              </span>
            ) : null}
            <span className="[overflow-wrap:anywhere]">
              {numbered ? (
                <span className="text-content-secondary">
                  {`${t('workflowExecution.inspector.attempt', { attempt: attempt.attempt })} · `}
                </span>
              ) : null}
              <span
                className={
                  result?.attention || attempt.end.kind === 'rejected'
                    ? 'text-status-attention'
                    : 'text-content-primary'
                }
              >
                {text.end(attempt.end)}
              </span>
              {result?.to ? (
                <span className="text-content-muted">
                  {` → ${
                    result.to.kind === 'step'
                      ? result.to.title
                      : t('workflowExecution.inspector.finish')
                  }`}
                </span>
              ) : null}
            </span>
            <span className="text-content-muted [overflow-wrap:anywhere]">
              {[...(attempt.actor ? [text.actor(attempt.actor)] : []), text.ago(attempt.at)].join(
                ' · ',
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** A step the run is not at: its state icon and name; the chevron opens what is known about it. */
export function OtherStep({ step, last }: { readonly step: StepperStep; readonly last: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const latest = step.attempts.at(-1);
  // A step still to come that ran before says how it last ended ("Changes requested in previous
  // attempt"): the one fact that explains why the run is back before it.
  const ranBefore =
    step.state === 'todo' && latest?.end.kind === 'result'
      ? t('workflowExecution.inspector.inPreviousAttempt', { result: latest.end.result.label })
      : undefined;
  // Where its results lead: listed for a step still to come; for a done step after what it did,
  // collapsed as on the current step, so no transition is lost once a step is past.
  const results = step.results ?? [];
  const expandable = step.purpose !== undefined || step.attempts.length > 0 || results.length > 0;
  const header = (
    <>
      <span className="flex h-6 w-6 shrink-0 items-center justify-center">
        <StepMarker state={step.state} />
      </span>
      <span
        className={cn(
          'min-w-0 flex-1 text-body-md [overflow-wrap:anywhere]',
          step.state === 'done' ? 'text-content-primary' : 'text-content-secondary',
        )}
      >
        {step.title}
      </span>
      {expandable ? (
        <Icon
          name="chevron-down"
          size="sm"
          aria-hidden="true"
          className={cn(
            'mt-1 shrink-0 text-content-muted transition-transform motion-reduce:transition-none',
            open && 'rotate-180',
          )}
        />
      ) : null}
    </>
  );

  return (
    <li className="relative grid min-w-0 pb-4" data-step-state={step.state}>
      <StepRail last={last} />
      {expandable ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((value) => !value)}
          className={cn(
            'flex min-w-0 items-start gap-3 rounded-control text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring',
            hitAreaBlockClassName,
          )}
        >
          {header}
        </button>
      ) : (
        <div className="flex min-w-0 items-start gap-3">{header}</div>
      )}
      {ranBefore ? (
        <Typography
          as="p"
          variant="body-sm"
          className="pl-9 text-content-muted [overflow-wrap:anywhere]"
        >
          {ranBefore}
        </Typography>
      ) : null}
      <div className="grid min-w-0 gap-2 pt-1 pl-9" id={bodyId} hidden={!open}>
        {open ? (
          <>
            {step.purpose ? (
              <Typography
                as="p"
                variant="body-sm"
                className="text-content-primary [overflow-wrap:anywhere]"
              >
                {step.purpose}
              </Typography>
            ) : null}
            {step.attempts.length > 0 ? <AttemptList attempts={step.attempts} /> : null}
            {results.length > 0 && step.state === 'done' ? (
              <PossibleOutcomes results={results} />
            ) : results.length > 0 ? (
              <ul className="grid gap-0.5" data-step-results="">
                {results.map((result) => (
                  <ResultLine key={result.label} result={result} />
                ))}
              </ul>
            ) : null}
          </>
        ) : null}
      </div>
    </li>
  );
}
