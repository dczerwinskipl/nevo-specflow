import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, cn, hitAreaBlockClassName } from '@nevo/ui';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { productIcons } from '../../../../shared/product-icons';
import type { StepperStep } from './stepperModel';
import { ResultLine } from './StepperParts';

const rowClassName = cn(
  'flex w-full min-w-0 items-center gap-3 rounded-control py-1.5 text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring',
  hitAreaBlockClassName,
);

/**
 * What the panel keeps on demand: the execution history (the existing history view) and the
 * definition's details, the only technical metadata (workflow id, version, revision, step ids with
 * where each step's results lead).
 */
export function InspectorFooter({
  workflow,
  steps,
  onOpenHistory,
}: {
  readonly workflow: WorkflowActionProjection['workflow'];
  readonly steps: readonly StepperStep[];
  readonly onOpenHistory?: () => void;
}) {
  const { t } = useTranslation();
  const [details, setDetails] = useState(false);
  const detailsId = useId();
  if (!onOpenHistory && !workflow) {
    return null;
  }

  return (
    <div className="grid min-w-0 gap-1 border-t border-divider pt-3">
      {onOpenHistory ? (
        <button type="button" onClick={onOpenHistory} className={rowClassName}>
          <span className="flex h-6 w-6 shrink-0 items-center justify-center">
            <Icon
              name={productIcons.history}
              size="sm"
              aria-hidden="true"
              className="text-content-secondary"
            />
          </span>
          <span className="min-w-0 flex-1 text-body-md text-content-primary">
            {t('workflowExecution.inspector.history')}
          </span>
          <Icon name="chevron-right" size="sm" aria-hidden="true" className="text-content-muted" />
        </button>
      ) : null}
      {workflow ? (
        <>
          <button
            type="button"
            aria-expanded={details}
            aria-controls={detailsId}
            onClick={() => setDetails((open) => !open)}
            className={rowClassName}
          >
            <span className="flex h-6 w-6 shrink-0 items-center justify-center">
              <Icon name="info" size="sm" aria-hidden="true" className="text-content-secondary" />
            </span>
            <span className="min-w-0 flex-1 text-body-md text-content-primary">
              {t('workflowExecution.inspector.details')}
            </span>
            <Icon
              name="chevron-down"
              size="sm"
              aria-hidden="true"
              className={cn('text-content-muted', details && 'rotate-180')}
            />
          </button>
          <div id={detailsId} hidden={!details}>
            {details ? <DefinitionDetails workflow={workflow} steps={steps} /> : null}
          </div>
        </>
      ) : null}
    </div>
  );
}

function DefinitionDetails({
  workflow,
  steps,
}: {
  readonly workflow: NonNullable<WorkflowActionProjection['workflow']>;
  readonly steps: readonly StepperStep[];
}) {
  const { t } = useTranslation();
  const row = (label: string, value: ReactNode) => (
    <div className="grid min-w-0 grid-cols-[minmax(0,7rem)_minmax(0,1fr)] gap-2 text-body-sm">
      <dt className="text-content-muted">{label}</dt>
      <dd className="min-w-0 text-content-secondary [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );

  return (
    <dl className="grid gap-1.5 pt-1 pb-2 pl-9" data-definition-details="">
      {row(
        t('workflowExecution.inspector.detailsWorkflow'),
        <code className="font-mono">{workflow.workflowId}</code>,
      )}
      {row(t('workflowExecution.inspector.detailsVersion'), workflow.version)}
      {row(
        t('workflowExecution.inspector.detailsRevision'),
        <code className="font-mono">{workflow.revision}</code>,
      )}
      {steps.length > 0
        ? row(
            t('workflowExecution.inspector.detailsSteps'),
            <ul className="grid gap-1.5">
              {steps.map((step) => (
                <li key={step.id} className="grid min-w-0 gap-0.5">
                  <span className="[overflow-wrap:anywhere]">
                    <code className="font-mono">{step.id}</code>
                    <span className="text-content-muted">{` · ${step.title}`}</span>
                  </span>
                  {step.results && step.results.length > 0 ? (
                    <ul className="grid gap-0.5">
                      {step.results.map((result) => (
                        <ResultLine key={result.label} result={result} />
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>,
          )
        : null}
    </dl>
  );
}
