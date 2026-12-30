import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Typography } from '@nevo/ui';
import type { WorkflowActionProjection, WorkflowHistory } from '@nevo/specflow-contracts/workflow';
import type { WorkflowSubjectRef } from '../api';
import type { FeedbackRef } from '../feedback/feedbackRef';
import { ReturnStepDialog } from '../ReturnStepDialog';
import { useWorkflowCommands } from '../useWorkflowCommands';
import {
  CurrentStepCard,
  ReturnAction,
  type InspectorTaskWork,
  type ReturnOffer,
} from './CurrentStepCard';
import { InspectorFooter } from './InspectorFooter';
import { returnHeld, type InspectorStep } from './inspectorModel';
import { stepperOf } from './stepperModel';
import { OtherStep } from './StepperParts';

export interface WorkflowInspectorProps {
  readonly subject: WorkflowSubjectRef;
  readonly projection: WorkflowActionProjection;
  /** The definition's steps in declared order; `undefined` when they could not be read. */
  readonly steps: readonly InspectorStep[] | undefined;
  /** The subject's `/workflow/history`: `undefined` while it loads. */
  readonly history: WorkflowHistory | undefined;
  readonly historyFailed: boolean;
  /** The page shows data it could not refresh (F6): Return waits, the reading stays. */
  readonly stale: boolean;
  /**
   * The Specification's Tasks as its Overview's NOW counts them (the workspace's Task progress):
   * the wait step reads the same "1 of 6 tasks done" and bar; absent where that read is not at hand.
   */
  readonly taskWork?: InspectorTaskWork;
  /** Opens the subject's execution history (the existing history view). */
  readonly onOpenHistory?: () => void;
  /** Opens the feedback that sent the run back to its step (the shared Feedback view). */
  readonly onOpenFeedback?: (ref: FeedbackRef) => void;
}

/**
 * The Workflow inspector of a Specification or a Task (spec §5.7, F3) as one vertical stepper
 * (owner's visual review and simplification, 2026-12-11): behind NOW's named "Workflow" entry and
 * Details' workflow title, the Secondary on split layouts and its own stacked screen on Narrow.
 * Done and future steps show their state icon and name, the rest on expand; the step the run is at
 * explains the situation and offers the one operation the workflow allows here, Return, through
 * today's dialog. Execution history and the workflow's technical details on demand. Read-only otherwise:
 * it never draws the steps as progress and never derives a rule.
 */
export function WorkflowInspector({
  subject,
  projection,
  steps,
  history,
  historyFailed,
  stale,
  taskWork,
  onOpenHistory,
  onOpenFeedback,
}: WorkflowInspectorProps) {
  const { t } = useTranslation();
  const commands = useWorkflowCommands(subject);
  const [returning, setReturning] = useState(false);
  const stepper = stepperOf(projection, steps, history);
  const returnTargets = projection.actions.return?.targets ?? [];
  const { position } = projection;
  // The step a return to which starts it again: the one the run is at (never "back to" it).
  const runningStepId =
    position.kind === 'active' ||
    position.kind === 'awaiting-confirmation' ||
    position.kind === 'waiting'
      ? position.step.id
      : undefined;
  const only = returnTargets.length === 1 ? returnTargets[0] : undefined;
  const held = returnTargets.length > 0 ? returnHeld(projection, stale) : undefined;
  const returnOffer: ReturnOffer | undefined =
    returnTargets.length > 0
      ? {
          label: only
            ? only.step === runningStepId
              ? t('workflowExecution.inspector.startAgain', { step: only.title || only.step })
              : t('workflowExecution.inspector.returnTo', { step: only.title || only.step })
            : t('workflowExecution.inspector.returnEarlier'),
          ...(held ? { held } : {}),
          pending: commands.returnTo.isPending,
          onReturn: () => {
            commands.returnTo.reset();
            setReturning(true);
          },
        }
      : undefined;

  return (
    <div className="grid min-w-0 gap-4" data-workflow-inspector="">
      {stepper.terminal ? (
        <Typography as="p" variant="body-md" className="font-medium">
          {stepper.terminal === 'abandoned'
            ? t('workflowExecution.now.terminal.abandoned')
            : t(
                `workflowExecution.now.terminal.${projection?.subject.kind === 'specification' ? 'workDone' : 'completed'}`,
              )}
        </Typography>
      ) : null}

      <ol className="grid min-w-0" aria-label={t('workflowExecution.inspector.stepsLabel')}>
        {stepper.steps.map((step, index) => {
          const last = index === stepper.steps.length - 1;

          return step.state === 'current' && stepper.current ? (
            <CurrentStepCard
              key={step.id}
              step={step}
              current={stepper.current}
              last={last}
              {...(taskWork ? { taskWork } : {})}
              {...(returnOffer ? { returnOffer } : {})}
              {...(onOpenFeedback ? { onOpenFeedback } : {})}
            />
          ) : (
            <OtherStep key={step.id} step={step} last={last} />
          );
        })}
      </ol>

      {/* No step to hang it on (a blocked run with no next step): Return stays reachable. */}
      {returnOffer && !stepper.current ? <ReturnAction offer={returnOffer} /> : null}

      {steps === undefined || historyFailed || history?.truncated ? (
        <div className="grid gap-1">
          {steps === undefined ? (
            <Typography as="p" variant="body-sm" className="text-content-secondary">
              {t('workflowExecution.inspector.stepsUnavailable')}
            </Typography>
          ) : null}
          {historyFailed ? (
            <Typography as="p" variant="body-sm" className="text-content-secondary">
              {t('workflowExecution.inspector.attemptsFailed')}
            </Typography>
          ) : history?.truncated ? (
            <Typography as="p" variant="body-sm" className="text-content-muted">
              {t('workflowExecution.inspector.attemptsTruncated')}
            </Typography>
          ) : null}
        </div>
      ) : null}

      <InspectorFooter
        workflow={projection.workflow}
        {...(onOpenHistory ? { onOpenHistory } : {})}
      />

      {projection.actions.return ? (
        <ReturnStepDialog
          open={returning}
          onOpenChange={setReturning}
          {...(position.kind === 'active'
            ? { currentTitle: position.step.title || position.step.id }
            : {})}
          targets={projection.actions.return.targets}
          pending={commands.returnTo.isPending}
          error={commands.returnTo.error}
          specId={projection.subject.specId}
          onSubmit={({ step, reason }) =>
            commands.returnTo.mutate(
              { step, ...(reason ? { reason } : {}) },
              { onSuccess: () => setReturning(false) },
            )
          }
        />
      ) : null}
    </div>
  );
}
