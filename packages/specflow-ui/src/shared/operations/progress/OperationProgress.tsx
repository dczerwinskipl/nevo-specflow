import { useId, useState, type ReactNode } from 'react';
import {
  Icon,
  ProgressDistribution,
  Spinner,
  Typography,
  cn,
  type ProgressDistributionTone,
} from '@nevo/ui';
import type { OperationStepStatus } from '@nevo/specflow-contracts/operations';
import { useTranslation } from 'react-i18next';

import { useMessage, type Message } from '../../../i18n/message';
import { DisclosureToggle } from '../../actions';
import { currentStep } from './progressState';

/**
 * A step's state: the stream's statuses, `not-done` for a step the operation ended without doing (it
 * concluded, but this part did not happen; the owner explains why next to it) and `failed` for the
 * one that stopped it (the owner says why in `children`).
 */
export type OperationProgressStepStatus = OperationStepStatus | 'not-done' | 'failed';

/** One step. The operation's feature owns the copy: every text is a typed Message. */
export interface OperationProgressStep {
  readonly id: string;
  readonly label: Message;
  /** What the line under the bar says for it, where the label is too long for a phone. */
  readonly short?: Message;
  /** In the list, one quiet line under the label: what is happening, what happened. */
  readonly description?: Message;
  readonly status: OperationProgressStepStatus;
}

/** The single honest row shown while no step is known: it names the operation, never invents steps. */
export interface OperationProgressNeutral {
  readonly label: Message;
  readonly description?: Message;
}

export interface OperationProgressProps {
  /** Steps to draw (skipped ones are filtered by the caller). Empty: the neutral row or nothing. */
  readonly steps: readonly OperationProgressStep[];
  /** Accessible name of the group, owned by the operation's feature. */
  readonly label: Message;
  /** While there are no steps (before the first snapshot, or no live stream): ONE running row. */
  readonly neutral?: OperationProgressNeutral;
  /** Offers the whole list of steps behind a closed "Show": for an operation of minutes. */
  readonly list?: boolean;
  /** In the place of the line that names the step: why it failed and what to do. */
  readonly children?: ReactNode;
  readonly className?: string;
}

const TONES = {
  done: 'success',
  skipped: 'success',
  running: 'info',
  pending: 'track',
  'not-done': 'muted',
  failed: 'danger',
} as const satisfies Record<OperationProgressStepStatus, ProgressDistributionTone>;

const rowClassName = 'grid min-w-0 grid-cols-[1.25rem_minmax(0,1fr)] items-start gap-x-3';
const markerClassName = 'inline-flex size-5 items-center justify-center';

function StepText({
  label,
  description,
  status,
  children,
}: {
  label: string;
  description?: string;
  status: OperationProgressStepStatus;
  children?: ReactNode;
}) {
  const pending = status === 'pending';

  return (
    <div className="grid min-w-0 gap-0.5">
      <Typography
        as="span"
        variant="body-md"
        className={cn(
          'min-w-0 break-words',
          pending ? 'text-content-muted' : 'text-content-primary',
          status === 'running' && 'font-semibold',
        )}
      >
        {label}
        {children}
      </Typography>
      {description && (
        <Typography
          as="span"
          variant="body-sm"
          className={cn(
            'min-w-0 break-words',
            pending ? 'text-content-muted' : 'text-content-secondary',
          )}
        >
          {description}
        </Typography>
      )}
    </div>
  );
}

/** Every step with its state in words: a spinner, a check, a muted dot or an attention marker. */
function StepList({ id, steps }: { id: string; steps: readonly OperationProgressStep[] }) {
  const { t } = useTranslation();
  const text = useMessage();

  return (
    <ol id={id} className="m-0 grid min-w-0 list-none gap-4 p-0">
      {steps.map((step) => (
        <li
          key={step.id}
          className={rowClassName}
          aria-current={step.status === 'running' ? 'step' : undefined}
        >
          <span className={markerClassName} aria-hidden="true">
            {step.status === 'running' ? (
              <Spinner size="md" className="text-status-info" />
            ) : step.status === 'done' ? (
              <Icon name="check" size="sm" className="text-status-success" />
            ) : step.status === 'not-done' ? (
              <Icon name="circle-alert" size="sm" className="text-status-attention" />
            ) : step.status === 'failed' ? (
              <Icon name="circle-alert" size="sm" className="text-status-danger" />
            ) : (
              <span className="size-2 rounded-full bg-content-muted" />
            )}
          </span>
          <StepText
            label={text(step.label)}
            description={step.description ? text(step.description) : undefined}
            status={step.status}
          >
            <span className="sr-only">
              {' '}
              {t(
                step.status === 'not-done'
                  ? 'operations.progress.status.notDone'
                  : `operations.progress.status.${step.status === 'skipped' ? 'done' : step.status}`,
              )}
            </span>
          </StepText>
        </li>
      ))}
    </ol>
  );
}

/**
 * Compact progress of a long-running operation, driven only by the steps it receives (it knows no
 * operation kind): a segment for each step and, under them, one line that names the step it is at.
 * It has the same height from the first step to the last, so what stands below does not move. An
 * operation of one step has no bar, only the line. It is a labelled group, not a live region: the
 * owner announces changes once through its own announcer.
 */
export function OperationProgress({
  steps,
  label,
  neutral,
  list = false,
  children,
  className,
}: OperationProgressProps) {
  const { t } = useTranslation();
  const text = useMessage();
  const listId = useId();
  const [open, setOpen] = useState(false);
  if (steps.length === 0 && !neutral) {
    return null;
  }

  if (steps.length === 0 && neutral) {
    return (
      // As tall as the bar with its line, also without a description.
      <div
        role="group"
        aria-label={text(label)}
        className={cn('grid min-h-8.5 min-w-0 content-start', className)}
      >
        <div className={rowClassName} data-operation-progress="neutral">
          <span className={markerClassName} aria-hidden="true">
            <Spinner size="md" className="text-status-info" />
          </span>
          <StepText
            label={text(neutral.label)}
            description={neutral.description ? text(neutral.description) : undefined}
            status="running"
          />
        </div>
      </div>
    );
  }

  const count = steps.length;
  const current = currentStep(steps);
  const title = current ? text(current.short ?? current.label) : t('operations.progress.finished');
  const hasBar = count > 1;

  return (
    <div role="group" aria-label={text(label)} className={cn('grid min-w-0 gap-3', className)}>
      <div className="grid min-w-0 gap-2">
        {hasBar ? (
          <ProgressDistribution
            parts={steps.map((step) => ({
              // Between two steps none is running: the operation is at the next one.
              tone: TONES[step === current && step.status === 'pending' ? 'running' : step.status],
              count: 1,
            }))}
            aria-label={
              current
                ? t('operations.progress.at', { step: steps.indexOf(current) + 1, count, title })
                : t('operations.progress.allDone', { count })
            }
          />
        ) : null}
        {children ?? (
          <div className="flex min-w-0 items-center gap-2 text-body-md text-content-primary">
            {current === undefined ? (
              <Icon name="circle-check" size="sm" className="shrink-0 text-status-success" />
            ) : current.status === 'not-done' ? (
              <Icon name="circle-alert" size="sm" className="shrink-0 text-status-attention" />
            ) : current.status === 'failed' ? (
              <Icon name="circle-alert" size="sm" className="shrink-0 text-status-danger" />
            ) : (
              <Spinner size="sm" className="shrink-0 text-status-info" />
            )}
            {/* The bar has it in its name. */}
            <span
              className="min-w-0 flex-1 truncate"
              title={title}
              data-operation-progress="current"
              aria-hidden={hasBar || undefined}
            >
              {title}
            </span>
            {list ? (
              <DisclosureToggle
                className="shrink-0"
                expanded={open}
                aria-controls={open ? listId : undefined}
                onClick={() => setOpen(!open)}
              >
                {t(open ? 'operations.progress.hide' : 'operations.progress.show')}
              </DisclosureToggle>
            ) : null}
          </div>
        )}
      </div>
      {list && open ? <StepList id={listId} steps={steps} /> : null}
    </div>
  );
}
