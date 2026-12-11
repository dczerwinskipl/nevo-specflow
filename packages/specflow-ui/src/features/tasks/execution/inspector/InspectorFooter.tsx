import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, cn, hitAreaBlockClassName } from '@nevo/ui';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { productIcons } from '../../../../shared/product-icons';
import { CopyableIdentifier } from '../../../../shared/clipboard/CopyableIdentifier';

const rowClassName = cn(
  'flex w-full min-w-0 items-center gap-3 rounded-control py-1.5 text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring',
  hitAreaBlockClassName,
);

/**
 * What the panel keeps on demand: the execution history (the existing history view) and the
 * technical details: the workflow's identifier, version and revision (shortened, copied in full).
 * Steps and where their results lead are the stepper's, not repeated here.
 */
export function InspectorFooter({
  workflow,
  onOpenHistory,
}: {
  readonly workflow: WorkflowActionProjection['workflow'];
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
            {details ? <TechnicalDetails workflow={workflow} /> : null}
          </div>
        </>
      ) : null}
    </div>
  );
}

function TechnicalDetails({
  workflow,
}: {
  readonly workflow: NonNullable<WorkflowActionProjection['workflow']>;
}) {
  const { t } = useTranslation();
  // Label on the left, value on the right, one row each (owner's correction, 2026-12-11).
  const row = (label: string, value: ReactNode) => (
    <div className="flex min-w-0 items-center justify-between gap-3 text-body-sm">
      <dt className="shrink-0 text-content-muted">{label}</dt>
      <dd className="min-w-0 text-right text-content-secondary [overflow-wrap:anywhere]">
        {value}
      </dd>
    </div>
  );

  return (
    <dl className="grid gap-1.5 pt-1 pb-2 pl-9" data-technical-details="">
      {row(
        t('workflowExecution.inspector.detailsIdentifier'),
        <code className="font-mono">{workflow.workflowId}</code>,
      )}
      {row(t('workflowExecution.inspector.detailsVersion'), workflow.version)}
      {row(
        t('workflowExecution.inspector.detailsRevision'),
        // The revision is a long hash: its first 8 characters identify it here, the copy action
        // copies all of it.
        <CopyableIdentifier
          value={workflow.revision}
          displayValue={workflow.revision.slice(0, 8)}
          copyLabel={t('workflowExecution.inspector.detailsCopyRevision')}
          copiedLabel={t('workflowExecution.inspector.detailsRevisionCopied')}
          failedLabel={t('workflowExecution.inspector.detailsRevisionCopyFailed')}
          className="justify-end text-content-secondary"
        />,
      )}
    </dl>
  );
}
