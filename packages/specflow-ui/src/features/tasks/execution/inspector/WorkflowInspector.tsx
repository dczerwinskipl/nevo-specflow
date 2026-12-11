import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Icon, Typography, cn } from '@nevo/ui';
import type { WorkflowActionProjection, WorkflowHistory } from '@nevo/specflow-contracts/workflow';
import { WorkspaceSection } from '../../../../shared/workspace-section';
import { productIcons } from '../../../../shared/product-icons';
import type { WorkflowSubjectRef } from '../api';
import { ReturnStepDialog } from '../ReturnStepDialog';
import { useWorkflowCommands } from '../useWorkflowCommands';
import {
  nextTransitions,
  pathSoFar,
  returnHeld,
  whereNow,
  type InspectorStep,
  type InspectorTransitionTarget,
} from './inspectorModel';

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
}

/**
 * The Workflow inspector of a Specification or a Task (spec §5.7, F3): behind NOW's named
 * "Workflow" entry, the Secondary on split layouts and its own stacked screen on Narrow. It keeps
 * four facts apart and never draws the steps as progress: where the run is now, what can happen
 * next from there (the step's results, or the wait's own way on, and Return when the projection
 * allows it, with today's dialog), the path actually taken (the executed history, repeats
 * numbered) and the definition's steps. Read-only apart from Return, an existing command.
 */
export function WorkflowInspector({
  subject,
  projection,
  steps,
  history,
  historyFailed,
  stale,
}: WorkflowInspectorProps) {
  const { t } = useTranslation();
  const ids = useId();
  const commands = useWorkflowCommands(subject);
  const [returning, setReturning] = useState(false);
  const known = steps ?? [];
  const now = whereNow(projection, known);
  const nexts = nextTransitions(projection);
  const returnTargets = projection.actions.return?.targets ?? [];
  const held = returnTargets.length > 0 ? returnHeld(projection, stale) : undefined;
  const heldId = `${ids}-return-held`;
  const workflow = projection.workflow;
  const currentStepId = now?.kind === 'step' ? now.id : undefined;
  const { position } = projection;
  const runningStepId =
    position.kind === 'active' || position.kind === 'waiting' ? position.step.id : undefined;

  const target = (to: InspectorTransitionTarget['to']) =>
    to.kind === 'step'
      ? t('workflowExecution.inspector.goesTo', { step: to.title })
      : t('workflowExecution.inspector.endsWorkflow');
  const returnButton = (
    <Button
      size="sm"
      variant="secondary"
      className="shrink-0"
      onClick={() => {
        commands.returnTo.reset();
        setReturning(true);
      }}
      disabled={held !== undefined || commands.returnTo.isPending}
      aria-busy={commands.returnTo.isPending}
      {...(held ? { 'aria-describedby': heldId } : {})}
    >
      {t('workflowExecution.inspector.returnAction')}
    </Button>
  );

  return (
    <div className="grid gap-6" data-workflow-inspector="">
      {workflow ? (
        <div className="grid gap-1">
          <Typography as="p" variant="title-sm" className="[overflow-wrap:anywhere]">
            {workflow.title}
          </Typography>
          <Typography
            as="p"
            variant="body-sm"
            className="text-content-muted [overflow-wrap:anywhere]"
          >
            {currentStepId
              ? t('workflowExecution.inspector.pinStep', {
                  version: workflow.version,
                  revision: workflow.revision,
                  step: currentStepId,
                })
              : t('workflowExecution.inspector.pin', {
                  version: workflow.version,
                  revision: workflow.revision,
                })}
          </Typography>
        </div>
      ) : null}

      {now ? (
        <WorkspaceSection aria-labelledby={`${ids}-now`}>
          <WorkspaceSection.Header
            id={`${ids}-now`}
            title={t('workflowExecution.inspector.whereNow')}
            icon={productIcons.now}
            headingTag="h3"
          />
          {now.kind === 'terminal' ? (
            <Typography as="p" variant="body-md" className="font-medium">
              {now.outcome === 'abandoned'
                ? t('workflowExecution.now.terminal.abandoned')
                : t('workflowExecution.now.terminal.completed')}
            </Typography>
          ) : (
            <div className="grid gap-1">
              <Typography as="p" variant="body-md" className="font-medium [overflow-wrap:anywhere]">
                {now.title}
              </Typography>
              <Typography as="p" variant="body-sm" className="text-content-muted">
                {[
                  ...(now.upcoming ? [t('workflowExecution.inspector.upcoming')] : []),
                  ...(now.position
                    ? [
                        t('workflowExecution.now.progress', {
                          position: now.position.index,
                          total: now.position.total,
                        }),
                      ]
                    : []),
                  ...(now.wait ? [t('workflowExecution.inspector.taskExecution')] : []),
                ].join(' · ')}
              </Typography>
              {now.purpose ? (
                <Typography
                  as="p"
                  variant="body-sm"
                  className="text-content-secondary [overflow-wrap:anywhere]"
                >
                  {now.purpose}
                </Typography>
              ) : null}
            </div>
          )}
        </WorkspaceSection>
      ) : null}

      {nexts.length > 0 || returnTargets.length > 0 ? (
        <WorkspaceSection aria-labelledby={`${ids}-next`}>
          <WorkspaceSection.Header
            id={`${ids}-next`}
            title={t('workflowExecution.inspector.canGoNext')}
            icon="arrow-right"
            headingTag="h3"
          />
          <ul className="grid gap-3">
            {nexts.map((next, index) => (
              <TransitionRow
                key={`next-${String(index)}`}
                icon="arrow-right"
                title={
                  next.kind === 'automatic'
                    ? next.to
                      ? t('workflowExecution.inspector.goesTo', { step: next.to })
                      : t('workflowExecution.inspector.goesOn')
                    : target(next.to)
                }
                detail={
                  next.kind === 'automatic'
                    ? `${t('workflowExecution.inspector.automatically')} · ${t(
                        'workflowExecution.inspector.openTasks',
                        { count: next.openTasks },
                      )}`
                    : next.kind === 'proposal'
                      ? t('workflowExecution.inspector.afterConfirm', { result: next.label })
                      : t('workflowExecution.inspector.whenFinished', { result: next.label })
                }
              />
            ))}
            {returnTargets.map((candidate) => (
              <TransitionRow
                key={`return-${candidate.step}`}
                icon="undo"
                // A return to the step the run is at starts it again: say so, never "back to"
                // where it already is.
                title={
                  candidate.step === runningStepId
                    ? t('workflowExecution.inspector.startsAgain', {
                        step: candidate.title || candidate.step,
                      })
                    : t('workflowExecution.inspector.goesBack', {
                        step: candidate.title || candidate.step,
                      })
                }
                detail={
                  candidate.step === runningStepId
                    ? t('workflowExecution.inspector.restartDetail')
                    : t('workflowExecution.inspector.byYou', {
                        label: candidate.label ?? t('workflowExecution.now.return'),
                      })
                }
                // One target: Return… on its row; several: one Return… under them (its dialog
                // asks which).
                action={returnTargets.length === 1 ? returnButton : undefined}
              />
            ))}
          </ul>
          {returnTargets.length > 1 ? <div>{returnButton}</div> : null}
          {held ? (
            <Typography
              as="p"
              variant="body-sm"
              id={heldId}
              className="text-content-secondary"
              data-inspector-return-held={held}
            >
              {t(`workflowExecution.inspector.returnHeld.${held}`)}
            </Typography>
          ) : null}
        </WorkspaceSection>
      ) : null}

      <WorkspaceSection aria-labelledby={`${ids}-path`}>
        <WorkspaceSection.Header
          id={`${ids}-path`}
          title={t('workflowExecution.inspector.pathSoFar')}
          icon={productIcons.history}
          headingTag="h3"
        />
        <PathSoFar history={history} failed={historyFailed} projection={projection} />
      </WorkspaceSection>

      <WorkspaceSection aria-labelledby={`${ids}-steps`}>
        <WorkspaceSection.Header
          id={`${ids}-steps`}
          title={t('workflowExecution.inspector.allSteps')}
          icon={productIcons.workflowStep}
          headingTag="h3"
          {...(steps ? { count: steps.length } : {})}
        />
        {steps ? (
          <ul className="grid gap-2">
            {steps.map((step) => (
              <li key={step.id} className="grid min-w-0 gap-0.5 text-body-sm">
                <span
                  className={cn(
                    'font-medium [overflow-wrap:anywhere]',
                    step.id === currentStepId ? 'text-status-info' : 'text-content-primary',
                  )}
                  title={step.id}
                  {...(step.id === currentStepId ? { 'aria-current': 'step' as const } : {})}
                >
                  {step.title}
                  {step.kind === 'wait' ? (
                    <span className="font-normal text-content-muted">
                      {` · ${t('workflowExecution.inspector.waitStep')}`}
                    </span>
                  ) : null}
                </span>
                {step.transitions && step.transitions.length > 0 ? (
                  <span className="text-content-muted [overflow-wrap:anywhere]">
                    {step.transitions
                      .map(
                        (transition) =>
                          `${transition.label} → ${
                            transition.to.kind === 'step'
                              ? transition.to.title
                              : t('workflowExecution.inspector.endsWorkflow')
                          }`,
                      )
                      .join(' · ')}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <Typography as="p" variant="body-sm" className="text-content-secondary">
            {t('workflowExecution.inspector.stepsUnavailable')}
          </Typography>
        )}
      </WorkspaceSection>

      {projection.actions.return ? (
        <ReturnStepDialog
          open={returning}
          onOpenChange={setReturning}
          {...(projection.position.kind === 'active'
            ? { currentTitle: projection.position.step.title || projection.position.step.id }
            : {})}
          targets={projection.actions.return.targets}
          pending={commands.returnTo.isPending}
          error={commands.returnTo.error}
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

function TransitionRow({
  icon,
  title,
  detail,
  action,
}: {
  readonly icon: 'arrow-right' | 'undo';
  readonly title: string;
  readonly detail: string;
  readonly action?: ReactNode;
}) {
  return (
    <li className="flex min-w-0 items-start gap-3">
      <span className="flex h-6 shrink-0 items-center">
        <Icon name={icon} size="sm" aria-hidden="true" className="text-content-secondary" />
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="text-body-md text-content-primary [overflow-wrap:anywhere]">{title}</span>
        <span className="text-body-sm text-content-muted [overflow-wrap:anywhere]">{detail}</span>
      </span>
      {action}
    </li>
  );
}

function PathSoFar({
  history,
  failed,
  projection,
}: {
  readonly history: WorkflowHistory | undefined;
  readonly failed: boolean;
  readonly projection: WorkflowActionProjection;
}) {
  const { t } = useTranslation();
  if (!history) {
    return failed ? (
      <Typography as="p" variant="body-sm" className="text-content-secondary">
        {t('workflowExecution.inspector.pathFailed')}
      </Typography>
    ) : null;
  }

  const path = pathSoFar(history, projection);
  if (path.length === 0) {
    return (
      <Typography as="p" variant="body-sm" className="text-content-secondary">
        {t('workflowExecution.inspector.pathEmpty')}
      </Typography>
    );
  }

  return (
    <>
      {history.truncated ? (
        <Typography as="p" variant="body-sm" className="text-content-muted">
          {t('workflowExecution.inspector.pathTruncated')}
        </Typography>
      ) : null}
      <ol className="grid gap-0.5">
        {path.map((entry) =>
          entry.kind === 'return' ? (
            <li
              key={entry.key}
              className="flex min-w-0 items-center gap-3 py-0.5 text-body-sm text-content-secondary"
            >
              <Icon name="undo" size="sm" aria-hidden="true" className="text-content-muted" />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {t('workflowExecution.inspector.returnedTo', { step: entry.to })}
              </span>
            </li>
          ) : (
            <li
              key={entry.key}
              className="flex min-w-0 items-center gap-3 py-0.5 text-body-sm"
              {...(entry.current ? { 'aria-current': 'step' as const } : {})}
            >
              <Icon
                name={entry.current ? productIcons.now : 'circle-check'}
                size="sm"
                aria-hidden="true"
                className={entry.current ? 'text-status-info' : 'text-content-muted'}
              />
              <span
                className={cn(
                  'min-w-0 [overflow-wrap:anywhere]',
                  entry.current ? 'font-medium text-content-primary' : 'text-content-secondary',
                )}
              >
                {entry.title}
                {entry.attempt !== undefined ? (
                  <span className="text-content-muted">
                    {` · ${t('workflowExecution.inspector.attempt', { attempt: entry.attempt })}`}
                  </span>
                ) : null}
                {entry.current ? (
                  <span className="text-status-info">{` · ${t('workflowExecution.inspector.now')}`}</span>
                ) : null}
              </span>
            </li>
          ),
        )}
      </ol>
    </>
  );
}
